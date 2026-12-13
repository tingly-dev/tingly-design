"""Offline checks: compare the OpenAPI subset to calls made by the real client."""
import json
from pathlib import Path
import runpy
import subprocess
import unittest
from urllib.parse import parse_qs, urlsplit

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
probe = runpy.run_path(str(ROOT / 'script/backend-contract.py'))


class ContractTest(unittest.TestCase):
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
