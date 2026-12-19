"""Linked pages on the Go backend with a host page renderer (.design/go-linked-pages.md), in a real browser.

examples/go-host serves the Go API with its reference ChromeRenderer, which draws a page by opening this
same Vite editor in its own headless Chrome and running the Export menu's item. The editor (Playwright's
Chromium) puts a slide into a doc as a picture, a doc tab onto a canvas as a picture, and a canvas artboard
into a deck as a live copy whose poster is drawn beside it; then the check says the copies are current.

Run from the repository root after building the sandbox (node packages/sandbox/build.mjs):
  RENDER_CHROME=/path/to/chrome python3 -I apps/editor/test/backend_linked.py
RENDER_TMP=<short folder> holds that Chrome's profiles (default /tmp; Chrome's socket path must stay short);
RENDER_NO_SANDBOX=1 runs that Chrome without its sandbox where the system cannot give it one;
LINKED_SHOTS=<dir> keeps a screenshot of each result;
LINKED_EDITOR=sdk has the renderer open test/render-host.html instead, a host page that mounts the React SDK's
editor with `features.headless` (what a host that embeds the SDK, not the standalone editor, serves to its renderer)."""
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
from contextlib import ExitStack

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backend import ROOT, port, service  # noqa: E402

SAMPLES = {'canvas': 'projects/tingly-box-console-canvas', 'deck': 'projects/tingly-design-intro-slides', 'doc': 'projects/tingly-design-guide-doc'}


def png_size(path):
    data = path.read_bytes()[:24]
    assert data[:8] == b'\x89PNG\r\n\x1a\n', path
    return struct.unpack('>II', data[16:24])


def run(browser):
    chrome = os.environ['RENDER_CHROME']
    shots = os.getenv('LINKED_SHOTS')
    with ExitStack() as stack:
        work = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        projects = work / 'projects'
        for name, sample in SAMPLES.items():
            shutil.copytree(ROOT / sample, projects / name, ignore=shutil.ignore_patterns('.*', 'renders'))
        api, ui = port(), port()
        base = f'http://127.0.0.1:{ui}'
        subprocess.run(['go', 'build', '-C', 'examples/go-host', '-o', work / 'host', '.'], cwd=ROOT, check=True)
        editor = base + ('/test/render-host.html' if os.getenv('LINKED_EDITOR') == 'sdk' else '/')
        command = [work / 'host', '-projects', projects, '-addr', f'127.0.0.1:{api}', '-prefix', '',
                   '-editor', editor, '-chrome', chrome, '-sandbox', ROOT / 'packages/sandbox/dist']
        if os.getenv('RENDER_TMP'):
            command += ['-chrome-tmp', os.environ['RENDER_TMP']]
        if os.getenv('RENDER_NO_SANDBOX'):
            command.append('-chrome-no-sandbox')
        stack.enter_context(service(command, ROOT, f'http://127.0.0.1:{api}/api/health'))
        stack.enter_context(service(['node_modules/.bin/vite', '--host', '127.0.0.1', '--strictPort'],
                                    ROOT / 'apps/editor', base, PORT=str(ui), DC_SERVER_PORT=str(api)))
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        stack.callback(page.close)
        page.set_default_timeout(20000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('response', lambda r: errors.append((r.status, r.url)) if '/api/' in r.url and r.status >= 400 else None)
        caps = page.request.get(base + '/api/health').json()['backendCapabilities']
        assert caps['linkedPages'] is True, caps

        def link(project, source, pick):
            page.goto(base + f'/?p={project}&lang=en&theme=light')
            page.locator('button[aria-label="Import / Export"]').first.click()
            page.locator('.menu .mi', has_text='A page from another project').click()
            item = page.locator(f'.bpick-item[data-project="{source}"][data-pick="{pick}"]')
            expect(item).to_be_visible()
            with page.expect_response(lambda r: r.url.endswith('/link-page'), timeout=180000) as done:
                item.click()
            assert done.value.ok, done.value.text()
            return done.value.json()

        # a slide into a doc: picture mode, drawn by the host's renderer
        got = link('doc', 'deck', 'cover')
        rec = got['record']
        assert rec['mode'] == 'image' and rec['path'].startswith('uploads/linked/'), got
        width, height = png_size(projects / 'doc' / rec['path'])
        assert (width, height) == tuple(got['size']) and width >= 1280, (width, height)
        assert any(r['path'] == rec['path'] for r in json.loads((projects / 'doc/doc.json').read_text())['imports'])
        img = page.locator(f'.docfig img[data-src="../{rec["path"]}"]')
        img.scroll_into_view_if_needed()
        expect(img).to_be_visible()
        page.wait_for_function('(i) => i.complete && i.naturalWidth > 100', arg=img.element_handle())
        if shots:
            page.screenshot(path=Path(shots) / 'go-linked-doc.png')
        print('slide into a doc as a picture', (width, height), flush=True)

        # a doc tab onto a canvas: picture mode again, another kind drawn
        tab = json.loads((projects / 'doc/doc.json').read_text())['tabs'][0]['id']
        got = link('canvas', 'doc', tab)
        rec = got['record']
        width, height = png_size(projects / 'canvas' / rec['path'])
        assert rec['mode'] == 'image' and width > 100 and height > 100, got
        print('doc tab onto a canvas as a picture', (width, height), flush=True)

        # an artboard into a deck: live, with the poster drawn beside it
        got = link('deck', 'canvas', 'Glow.dc.html')
        rec = got['record']
        assert rec['mode'] == 'live' and (projects / 'deck' / rec['path']).is_file(), got
        poster = projects / 'deck' / rec['poster']
        for _ in range(240):
            if poster.is_file():
                break
            page.wait_for_timeout(500)
        width, height = png_size(poster)
        assert width > 100 and height > 100, (width, height)
        links = page.request.post(base + '/api/projects/deck/link-check', data={}).json()['links']
        assert [x['state'] for x in links] == ['current'], links
        if shots:
            page.wait_for_timeout(1500)
            page.screenshot(path=Path(shots) / 'go-linked-deck.png')
        print('artboard into a deck, live, poster', (width, height), flush=True)
        assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        run(browser)
        browser.close()
    print('go linked pages OK', flush=True)
