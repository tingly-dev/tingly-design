"""Offline checks: compare the OpenAPI subset to calls made by the real client."""
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import unittest
from urllib.parse import parse_qs, urlsplit

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
probe = runpy.run_path(str(ROOT / 'script/backend-contract.py'))


def table(text, header):
    lines = text.split('| ' + header + ' |', 1)[1].splitlines()[2:]
    for line in lines:
        if not line.startswith('|'):
            break
        cells = [cell.strip().replace('`', '') for cell in line.strip('|').split('|')]
        if not all(cells):
            raise ValueError(f'empty matrix cell: {line}')
        yield cells


class ContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = (ROOT / 'docs/integration/backend-contract.md').read_text()
        js = """
          import ts from 'typescript';
          import {readFileSync} from 'node:fs';
          import {createApi} from './packages/api-client/src/index.ts';
          import {INDEX_FILE} from './packages/core/src/launcher.ts';
          import {PROJECT_KINDS} from './packages/core/src/kinds.ts';
          import {backendSupports} from './packages/core/src/apiTypes.ts';
          function members(file, name) {
            const src = ts.createSourceFile(file, readFileSync('packages/core/src/'+file, 'utf8'), ts.ScriptTarget.Latest);
            return src.statements.find(n => ts.isInterfaceDeclaration(n) && n.name.text === name)
              .members.map(m => m.name.text);
          }
          const flags = members('apiTypes.ts', 'BackendCapabilities');
          for (const key of flags) {
            if (backendSupports(undefined, key) !== (key !== 'duplicateProject')) throw Error('legacy: '+key);
            for (const value of [false, 1, 'true', null, undefined, true]) {
              const caps = {future: true, [key]: value};
              for (const k of flags) if (backendSupports(caps, k) !== (k !== 'duplicateProject' && k !== 'importArchive' && (k === key || (k === 'journal' && key === 'history')) && value === true))
                throw Error('allowlist: '+key+' / '+k);
            }
          }
          if (backendSupports({history:true, journal:false}, 'journal')) throw Error('journal veto');
          if (!backendSupports({importArchive:true, write:true}, 'importArchive')) throw Error('import with write');
          console.log(JSON.stringify({flags, kinds: PROJECT_KINDS, indexes: INDEX_FILE,
            methods: members('apiContract.ts', 'ApiClient'), client: Object.keys(createApi({}, ''))}));
        """
        cls.core = json.loads(subprocess.check_output(
            ['node', '--import', 'tsx', '--input-type=module', '-e', js], cwd=ROOT))

    def check_matrix(self, doc):
        schema = probe['operations']()['health'][2]['responses']['200']['content']['application/json']['schema']
        flags = schema['properties']['backendCapabilities']['properties']
        self.assertEqual(set(flags), set(self.core['flags']))
        self.assertTrue(all(v['type'] == 'boolean' for v in flags.values()))
        self.assertCountEqual([flag for flag, _ in table(doc, 'Flag')], list(flags))
        kinds = [(kind, index) for kind, index, read, edit, missing in table(doc, 'Kind')]
        self.assertCountEqual(kinds, self.core['indexes'].items())
        self.assertCountEqual([k for k, _ in kinds], self.core['kinds'])
        methods, used = [], set()
        for group, names, gate, go, missing in table(doc, 'Group'):
            methods.extend(names.split())
            if gate not in ('base', 'extra', 'url'):
                used.update(re.split(r'\+| / ', gate))
        # assets is a browser-delivery fact, importClaudeDesign a Portal import gate, templates a create option, agentBrief and
        # agentLease a host's own agent's routes and content a file the project lists: never SDK method gates.
        self.assertEqual(used, set(flags) - {'assets', 'importClaudeDesign', 'templates', 'agentBrief', 'agentLease', 'content'})
        self.assertCountEqual(methods, self.core['methods'])
        self.assertCountEqual(methods, self.core['client'])

    def test_matrix(self):
        self.check_matrix(self.doc)

    def test_matrix_drift(self):
        for original, changed in [('`put`', '`remove`'), ('`entries` `entryBytes`', '`entries`'), ('`events`', '`future`'),
                                  ('`deck.json`', '`unknown.json`'), ('`git+write`', '`git+admin`')]:
            with self.subTest(original=original), self.assertRaises(AssertionError):
                self.check_matrix(self.doc.replace(original, changed))

    def test_read_only_and_optional_services(self):
        from argparse import Namespace
        from unittest.mock import Mock, patch

        for flag in ('events', 'assets', 'private_assets', None):
            args = Namespace(base_url='http://localhost', project='demo', write=None, auth=False,
                             private_assets=False, assets=False, events=False, journal=False)
            if flag:
                setattr(args, flag, True)
            caps = {'future': True, 'assets': flag == 'private_assets'}
            args.auth = args.private_assets
            with patch.dict(os.environ, DC_API_TOKEN='fixture'):
                client = probe['Probe'](args)
            denials = [('health', 401, mode) for mode in ('none', 'wrong')]
            denials += [('files', 401, mode) for mode in ('none', 'wrong')]
            expected = denials if args.auth else []
            responses = [{'basePath': '', 'backendCapabilities': caps}, {'files': {'doc.json': {}}}]
            client.read = Mock(side_effect=[{}] * len(expected) + responses)
            client.request = Mock(side_effect=AssertionError('unexpected optional request'))
            if flag:
                with self.assertRaisesRegex(probe['Failure'], 'private raw' if args.private_assets else flag + ' not enabled'):
                    client.run(args)
            else:
                client.run(args)
            self.assertEqual([c.args for c in client.read.call_args_list], expected + [('health',), ('files',)])

    def test_client(self):
        js = '''
          import {createApi} from './packages/api-client/src/index.ts';
          const calls = {};
          let name;
          function record(path, init = {}) {
            calls[name] = [init.method ?? 'GET', path, init.body && JSON.parse(init.body)];
          }
          const api = createApi({
            call(path, init) { record(path, init); return Promise.resolve(Response.json({})); },
            events(path) { record(path); return () => {}; },
          }, '');
          const p = 'fixture';
          for (name of ['health','files','journal']) await api[name](p);
          name = 'duplicateProject'; await api.duplicateProject(p);
          if (JSON.stringify(calls[name][2]) !== '{}') throw Error('automatic name');
          await api.duplicateProject(p, 'custom');
          if (calls[name][2].name !== 'custom') throw Error('explicit name');
          name = 'events'; api.events(p, () => {}, () => {})();
          name = 'put'; await api.put(p,'Main.dc.html',{actor:'human',content:'test',baseVersion:null});
          name = 'raw'; record(api.rawUrl(p,'assets/pixel.png').slice(1));
          console.log(JSON.stringify(calls));
        '''
        calls = json.loads(subprocess.check_output(
            ['node', '--import', 'tsx', '--input-type=module', '-e', js], cwd=ROOT))
        ops = probe['operations']()
        self.assertEqual(calls.keys(), ops.keys())
        for name, (method, path, op) in ops.items():
            verb, url, body = calls[name]
            parsed = urlsplit(url)
            self.assertEqual((method, path.format(p='fixture', asset='assets/pixel.png')),
                             (verb, '/' + parsed.path))
            self.assertEqual({p['name'] for p in op.get('parameters', []) if p['in'] == 'query'},
                             set(parse_qs(parsed.query)))
            if body:
                probe['validate'](body, op['requestBody']['content']['application/json']['schema'], name)

    def test_schemas(self):
        def visit(item):
            if isinstance(item, dict):
                if '$ref' in item:
                    probe['resolve'](item)
                if 'schema' in item:
                    Draft202012Validator.check_schema(item['schema'])
                for value in item.values():
                    visit(value)
            elif isinstance(item, list):
                for value in item:
                    visit(value)
        visit(probe['SPEC'])
        for schema in probe['SPEC']['components']['schemas'].values():
            Draft202012Validator.check_schema(schema)

    def test_capabilities_and_fixture_guard(self):
        from argparse import Namespace
        from unittest.mock import Mock

        args = Namespace(base_url='http://localhost', project=None, write='sdk-contract-' + 'a' * 24,
                         auth=False, private_assets=False, assets=False, events=False, journal=False)
        for declaration, allowed in [({}, True), ({'backendCapabilities': {}}, False),
                                     ({'backendCapabilities': {'events': True}}, False),
                                     ({'backendCapabilities': {'write': True}}, True)]:
            client = probe['Probe'](args)
            client.read = Mock(side_effect=[{'basePath': '', **declaration}, {'files': {'canvas.json': {}}}])
            with self.assertRaisesRegex(probe['Failure'], 'untouched fixture' if allowed else 'write not enabled'):
                client.run(args)
            self.assertEqual(client.read.call_count, 2)
        args.write = 'existing-project'
        with self.assertRaisesRegex(probe['Failure'], 'write refused'):
            probe['Probe'](args)

    def test_conflict_requires_current(self):
        schema = probe['operations']()['put'][2]['responses']['409']['content']['application/json']['schema']
        for invalid in ({'error': 'conflict'}, {'error': 'conflict', 'current': {'content': 'lost'}}):
            with self.assertRaises(probe['Failure']):
                probe['validate'](invalid, schema, 'put')


if __name__ == '__main__':
    unittest.main()
