#!/usr/bin/env python3
"""Probe a deployment, not a checkout. See docs/integration/backend-contract.md."""
import argparse
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import quote, urlencode, urlsplit

import yaml
from jsonschema import Draft202012Validator

HERE = Path(__file__).resolve().parent
FIXTURE = HERE / 'fixtures/backend-canvas'
SPEC = yaml.safe_load((HERE.parent / 'docs/integration/backend-openapi.yaml').read_text())
BOARD = 'Main.dc.html'
CLIENT = 'sdk-contract'


class Failure(Exception):
    """Only fixed diagnostics, never URLs, credentials, response bodies or exception text."""


def require(ok, message):
    if not ok:
        raise Failure(message)


def resolve(item):
    if ref := item.get('$ref'):
        item = SPEC
        for part in ref.split('/')[1:]:
            item = item[part]
    return item


def operations():
    result = {}
    for path, group in SPEC['paths'].items():
        for method, op in group.items():
            if method == 'parameters':
                continue
            name = op['operationId']
            require(name not in result, 'duplicate operationId')
            params = [resolve(x) for x in group.get('parameters', []) + op.get('parameters', [])]
            require(set(re.findall(r'{(\w+)}', path)) == {p['name'] for p in params if p['in'] == 'path'},
                    'path parameter mismatch')
            result[name] = (method.upper(), path, {**op, 'parameters': params})
    return result


def validate(value, schema, label):
    # Retain the document root for local #/components/... references.
    validator = Draft202012Validator(SPEC).evolve(schema=schema)
    error = next(validator.iter_errors(value), None)
    if error:
        raise Failure(f'{label}: schema mismatch ({error.validator})')


class Probe:
    def __init__(self, args):
        self.ops = operations()
        self.url = urlsplit(args.base_url)
        require(self.url.scheme in ('http', 'https') and self.url.hostname and self.url.username is None
                and not self.url.query and not self.url.fragment, 'expected HTTP(S) deployment root without credentials/query')
        self.prefix = self.url.path.rstrip('/')
        self.project = args.project or args.write
        require(not self.project or self.project not in ('.', '..'), 'invalid project')
        self.token = os.environ.get('DC_API_TOKEN', '').strip()
        require(not args.auth or self.token, '--auth requires DC_API_TOKEN')
        require(not args.private_assets or args.auth, '--private-assets requires --auth')
        require(not args.write or re.fullmatch('sdk-contract-[0-9a-f]{24}', args.write),
                'write refused: expected a disposable sdk-contract-<24 hex> project')

    @contextlib.contextmanager
    def request(self, name, status=200, auth='bearer', body=None, **query):
        method, path, op = self.ops[name]
        path = path.format(p=quote(self.project or '', safe=''), asset='assets/pixel.png')
        headers = {}
        if auth == 'bearer':
            headers['x-dc-client'] = CLIENT
            if self.token:
                headers['Authorization'] = 'Bearer ' + self.token
        elif auth == 'wrong':
            headers['Authorization'] = 'Bearer ' + self.token + 'x'
        elif auth == 'query' and self.token:
            query['token'] = self.token
        if body is not None:
            validate(body, op['requestBody']['content']['application/json']['schema'], name)
            headers['Content-Type'] = 'application/json'
            body = json.dumps(body).encode()
        target = self.prefix + path + ('?' + urlencode(query) if query else '')
        cls = http.client.HTTPSConnection if self.url.scheme == 'https' else http.client.HTTPConnection
        with contextlib.closing(cls(self.url.hostname, self.url.port, timeout=8)) as conn:
            conn.request(method, target, body, headers)
            with conn.getresponse() as res:
                require(res.status == status, f'{name}: expected {status}, got {res.status}')
                content = resolve(op['responses'][str(status)])['content']
                mime = res.headers.get_content_type()
                require(mime in content, f'{name}: wrong content type')
                if mime == 'application/json':
                    data = json.loads(res.read())
                    validate(data, content[mime]['schema'], name)
                    yield data
                else:
                    yield res

    def read(self, *args, **kwargs):
        with self.request(*args, **kwargs) as data:
            return data

    def save(self, files, stream):
        require(set(files) == {'canvas.json', BOARD} and all(
            state['content'] == (FIXTURE / path).read_text() for path, state in files.items()),
            'write refused: not an untouched fixture')
        original = files[BOARD]
        content = original['content'].replace('>Before<', '>After<')
        require(content != original['content'], 'fixture missing text marker')

        def put(text, version, status=200, path=BOARD):
            return self.read('put', status, body={'actor': 'human', 'content': text, 'baseVersion': version}, path=path)

        # A missing file with a non-null precondition must not be created.
        require(put(content, original['version'], 409, 'Absent.dc.html')['current'] is None, 'expected null current')
        version = put(content, original['version'])['version']
        require(version != original['version'], 'save did not change version')
        if stream:
            event = frame(stream, 'message')
            require(event.get('type') == 'file' and event.get('path') == BOARD and event.get('by') == CLIENT
                    and event.get('content') == content and event.get('version') == version
                    and event.get('actor') == 'human', 'SSE file event mismatch')
        expected = {'content': content, 'version': version}
        require(put(original['content'], original['version'], 409)['current'] == expected, 'wrong 409 current')
        require(put(content, version)['version'] == version, 'no-op changed version')
        require(self.read('files')['files'] == {**files, BOARD: expected}, 'reopen mismatch')
        print('PASS save, stale and missing current, no-op, reopen')

    def run(self, args):
        if args.auth:
            for name in ['health'] + (['files'] if self.project else []):
                for mode in ('none', 'wrong'):
                    self.read(name, 401, mode)
        health = self.read('health')
        require(health['basePath'] == self.prefix, 'basePath mismatch')
        caps = health.get('backendCapabilities')
        print('PASS health', '(legacy)' if caps is None else '(declared)')
        if not self.project:
            require(not (args.assets or args.private_assets or args.journal or args.events), 'select a project')
            return
        files = self.read('files')['files']
        require(files, 'empty project')
        print('PASS files')
        if args.auth:
            print('PASS protected health and files')
        if caps is not None:
            for flag in ('write', 'events', 'assets'):
                require(not getattr(args, flag) or caps.get(flag) is True, f'{flag} not enabled')
        if args.journal:
            self.read('journal')
            print('PASS journal')
        if args.assets or args.private_assets:
            if args.private_assets:
                require(caps is not None and not caps.get('assets'), 'private raw must not advertise browser assets')
                self.read('raw', 401, 'none')
            with self.request('raw', auth='bearer' if args.private_assets else 'none') as raw:
                require(raw.read() == (FIXTURE / 'assets/pixel.png').read_bytes(), 'PNG mismatch')
            print('PASS raw', 'protected' if args.private_assets else 'headerless')
        with contextlib.ExitStack() as stack:
            stream = None
            if args.events:
                if args.auth:
                    self.read('events', 401, 'none')
                stream = stack.enter_context(self.request('events', auth='query'))
                require(frame(stream, 'hello') == {}, 'bad SSE hello')
                print('PASS SSE hello')
            if args.write:
                self.save(files, stream)


def frame(stream, expected):
    event, data = 'message', []
    for _ in range(64):
        line = stream.readline(1024 * 1024)
        require(line, 'SSE closed early')
        line = line.decode().rstrip('\r\n')
        if line.startswith('event:'):
            event = line[6:].strip()
        elif line.startswith('data:'):
            data.append(line[5:].lstrip())
        elif not line:
            if data and event != 'ping':
                require(event == expected, f'expected SSE {expected}')
                return json.loads('\n'.join(data))
            event, data = 'message', []
    raise Failure('SSE frame limit exceeded')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_url', help='deployment root, without /api')
    project = parser.add_mutually_exclusive_group()
    project.add_argument('--project', help='read-only project name')
    project.add_argument('--write', help='disposable fixture project name (writes After)')
    assets = parser.add_mutually_exclusive_group()
    assets.add_argument('--assets', action='store_true', help='headerless fixture PNG')
    assets.add_argument('--private-assets', action='store_true', help='Bearer-only fixture PNG')
    for flag in ('auth', 'events', 'journal'):
        parser.add_argument('--' + flag, action='store_true')
    args = parser.parse_args()
    Probe(args).run(args)


if __name__ == '__main__':
    try:
        main()
    except Failure as exc:
        sys.exit(f'FAIL {exc}')
    except Exception as exc:
        sys.exit(f'FAIL {type(exc).__name__} (details withheld)')
