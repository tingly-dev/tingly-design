"""Run python3 -I apps/editor/test/host_styles.py <external npm consumer directory>.

Install the scoped release tarball, react and react-dom in that directory first.
Uses the installed CLI/server, not a dev server. Leaves the consumer unchanged.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright


HOST = '''<!doctype html><style>
body { margin: 13px; font: 18px serif; overflow: auto }
#root { height: 222px }
</style><div id="root"><button class="btn">Host</button></div>
<div id="slot" style="height: 450px"></div>'''
ENTRY = '''
import {createRoot} from 'react-dom/client';
import {DesignEditor, DesignProvider} from '@tingly-dev/tingly-design/react';
import {createDesignClient} from '@tingly-dev/tingly-design/client';
import '@tingly-dev/tingly-design/styles.css';
const client = createDesignClient({baseUrl:'/design'});
const root = createRoot(document.querySelector('#slot'));
window.mount = () => root.render(<DesignProvider client={client} assetBase="/design">
  <DesignEditor project="deck" /></DesignProvider>);
window.unmount = () => root.unmount();
'''


def measure(page):
    return page.evaluate('''() => {
      const body = getComputedStyle(document.body);
      return { margin: body.margin, font: body.fontSize, overflow: body.overflow,
        height: getComputedStyle(document.querySelector('#root')).height,
        button: document.querySelector('#root button').offsetHeight,
        canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas') };
    }''')


def search(page):
    page.locator('[data-search]').first.click()
    dialog = page.locator('.ldialog.searchdlg')
    expect(dialog).to_be_visible()
    assert dialog.evaluate("el => !!getComputedStyle(el).getPropertyValue('--ldialog-width')")
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)


def check(browser, url, dist):
    page = browser.new_page()
    page.goto(url + '/design/?p=deck')
    search(page)
    assert page.evaluate('''() => getComputedStyle(document.body).overflow === 'hidden' &&
        document.querySelector('#root').offsetHeight === innerHeight''')
    print('Standalone SPA: full height, scroll lock and styled search dialog OK')
    page.close()

    page = browser.new_page()
    page.route(url + '/host', lambda r: r.fulfill(content_type='text/html', body=HOST))
    page.route(url + '/dist/*', lambda r: r.fulfill(path=dist / r.request.url.split('/')[-1]))
    page.goto(url + '/host')
    before = measure(page)
    page.add_style_tag(url='/dist/editor.css')
    page.add_script_tag(type='module', url='/dist/editor.js')
    page.wait_for_function('!!window.mount')
    samples = {'imported': measure(page)}
    page.evaluate('mount()')
    expect(page.locator('[data-design-editor] [data-search]').first).to_be_visible()
    samples['mounted'] = measure(page)
    search(page)
    samples['dialog closed'] = measure(page)
    page.evaluate('unmount()')
    expect(page.locator('[data-design-editor]')).to_have_count(0)
    samples['unmounted'] = measure(page)  # the host bundler leaves the CSS loaded
    print('baseline:', before)
    for stage, values in samples.items():
        print(stage, {k: v for k, v in values.items() if v != before[k]})
    assert all(v == before for v in samples.values()), 'SDK changed host styles'


consumer = Path(sys.argv[1]).resolve()
pkg = consumer / 'node_modules/@tingly-dev/tingly-design'
esbuild = Path(__file__).resolve().parents[3] / 'node_modules/.bin/esbuild'
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    dist = Path(tmp) / 'dist'
    subprocess.run([esbuild, '--loader=jsx', '--jsx=automatic', '--bundle', '--format=esm',
                    '--splitting', '--outbase=.', '--entry-names=editor', f'--outdir={dist}'],
                   cwd=consumer, input=ENTRY, text=True, check=True)
    env = dict(os.environ, DC_PROJECTS=tmp + '/projects', DC_CONFIG=tmp + '/config.json',
               PORT='0', DC_BASE_PATH='/design', DC_API_TOKEN='')
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'slides', 'deck', '--global'],
                   cwd=tmp, env=env, check=True)
    with subprocess.Popen(['node', pkg / 'server.mjs'], env=env, cwd=tmp,
                          stdout=subprocess.PIPE, text=True) as server:
        try:
            ready = next(line for line in server.stdout if line.startswith('TINGLY_DESIGN_READY '))
            port = json.loads(ready.split(' ', 1)[1])['port']
            check(pw.chromium.launch(), f'http://127.0.0.1:{port}', dist)
        finally:
            server.terminate()
