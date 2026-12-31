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
let root;
window.mount = (project = 'deck', language) => {
  root = createRoot(document.querySelector('#slot'));
  root.render(<DesignProvider client={client} assetBase="/design" language={language}>
  <DesignEditor project={project} /></DesignProvider>);
};
window.unmount = () => root.unmount();
'''


def measure(page):
    return page.evaluate('''() => {
      const body = getComputedStyle(document.body);
      return { margin: body.margin, font: body.fontSize, overflow: body.overflow,
        classes: document.body.className, bodyStyle: document.body.style.cssText, rootStyle: document.documentElement.style.cssText,
        hidden: document.querySelector('#root').getAttribute('aria-hidden'),
        height: getComputedStyle(document.querySelector('#root')).height,
        button: document.querySelector('#root button').offsetHeight,
        canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas') };
    }''')


def search(page, samples=None):
    page.locator('[data-search]').first.click()
    dialog = page.locator('.ldialog.searchdlg')
    expect(dialog).to_be_visible()
    assert dialog.evaluate("el => !!getComputedStyle(el).getPropertyValue('--ldialog-width')")
    if samples is not None:
        expect(page.locator('[data-design-portals] .searchdlg')).to_be_visible()
        samples['dialog open'] = measure(page)
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)


def check_inspector(page, samples):
    # Resize only the host slot; the browser remains desktop-sized throughout.
    slot = page.locator('#slot')
    def resize(width):
        slot.evaluate("(el,w) => Object.assign(el.style, {width:w+'px', height:'680px'})", width)

    def capture(name):
        if out := os.getenv('SDK_SCREENSHOTS'):
            slot.screenshot(path=Path(out) / (name + '.png'))

    resize(390)
    page.evaluate("mount('Field-notes')")
    canvas = page.locator('.canvas')
    panel = page.locator('.panel')
    toggle = page.locator('[data-pane=inspector]')
    zoom = page.locator('.zoomval')
    expect(canvas).to_have_css('width', '390px')
    expect(panel).to_have_count(0)
    expect(zoom).to_have_text('22%')  # (390 - 2 * 64) / 1200
    capture('narrow')
    toggle.click()
    expect(panel).to_be_visible()
    expect(canvas).to_have_css('width', '390px')
    capture('open')
    search(page, samples)
    resize(400)
    expect(canvas).to_have_css('width', '400px')
    panel.locator('.tabs .x').click()
    expect(panel).to_have_count(0)
    assert page.evaluate("localStorage.getItem('dc.pane.design')") is None
    resize(1100)
    expect(panel).to_have_css('width', '312px')
    expect(canvas).to_have_css('width', '788px')
    expect(zoom).to_have_text('55%')
    capture('wide')
    resize(390)
    expect(panel).to_have_count(0)
    expect(zoom).to_have_text('22%')
    resize(1100)
    expect(panel).to_be_visible()
    toggle.click()
    expect(panel).to_have_count(0)
    resize(390)
    expect(zoom).to_have_text('22%')
    toggle.click()
    expect(panel).to_be_visible()
    resize(1100)
    expect(panel).to_have_count(0)
    assert page.evaluate("localStorage.getItem('dc.pane.design')") == 'none'
    page.evaluate('unmount()')
    resize(390)
    for project in ('deck', 'clip'):
        page.evaluate('project => mount(project)', project)
        expect(toggle).to_be_visible()
        expect(panel).to_have_count(0)
        toggle.click()
        expect(panel).to_be_visible()
        toggle.click()
        expect(panel).to_have_count(0)
        page.evaluate('unmount()')
    slot.evaluate("el => el.style.cssText='height:450px'")
    samples['after resizing'] = measure(page)


# A console like Tingly Box's: a global reset, its own font, the editor beside a 288px navigation, and a
# drawer of its own that is a role=dialog the whole time.
RESET_HOST = '''<!doctype html><style>
* { margin: 0; padding: 0; box-sizing: border-box }
body { font: 15px serif; display: flex; height: 100vh }
nav { width: 288px; flex: none }
#slot { flex: 1; min-width: 0; height: 100vh }
</style><nav role="dialog" aria-label="Host drawer"><button>Host</button></nav><div id="slot"></div>'''


def check_host_reset(browser, url, dist):
    """The editor inside a host that resets every element and keeps a dialog of its own looks and answers as standalone."""
    def ua(page):
        # what the standalone editor gets for the same controls: the browser's own margins and padding
        return page.evaluate('''() => {
          const box = document.createElement('div'); document.body.append(box);
          box.innerHTML = '<button>b</button><input type="checkbox">';
          const [b, c] = box.children; const r = [getComputedStyle(b).padding, getComputedStyle(c).margin]; box.remove(); return r;
        }''')
    page = browser.new_page()
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.goto(url + '/design/?p=deck')
    expect(page.locator('header.topbar')).to_be_visible()
    standalone = ua(page)
    page.close()

    page = browser.new_page()
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.route(url + '/host-reset', lambda r: r.fulfill(content_type='text/html', body=RESET_HOST))
    page.route(url + '/dist/*', lambda r: r.fulfill(path=dist / r.request.url.split('/')[-1]))
    page.goto(url + '/host-reset')
    page.add_style_tag(url='/dist/editor.css')
    page.add_script_tag(type='module', url='/dist/editor.js')
    page.wait_for_function('!!window.mount')
    page.evaluate("mount('deck')")
    bar = page.locator('[data-design-editor] header.topbar')
    expect(bar).to_be_visible()
    # the editor's own type, not the host's or the system's
    assert bar.evaluate("el => getComputedStyle(el).fontFamily.startsWith('\"TD-Inter Variable\"')"), bar.evaluate('el => getComputedStyle(el).fontFamily')
    # and that face is a file beside the stylesheet the host's bundler copied, which the browser loaded (not base64)
    page.wait_for_function("[...document.fonts].some(f => f.family.replace(/\"/g, '') === 'TD-Inter Variable' && f.status === 'loaded')")
    # the browser's margins and padding the editor relies on are back inside it, and only there
    inside = page.evaluate('''() => {
      const box = document.createElement('div'); document.querySelector('[data-design-editor] .app').append(box);
      box.innerHTML = '<button>b</button><input type="checkbox">';
      const [b, c] = box.children; const r = [getComputedStyle(b).padding, getComputedStyle(c).margin]; box.remove(); return r;
    }''')
    assert inside == standalone, (inside, standalone)
    assert page.locator('nav button').evaluate('el => getComputedStyle(el).padding') == '0px'
    # keys after a click on the editor's chrome (nothing focusable there), with the host's dialog open
    bar.click(position={'x': 500, 'y': 20})
    page.keyboard.press('Shift+Slash')
    keys = page.locator('[data-design-portals] [role=dialog]')
    expect(keys).to_have_count(1)
    page.keyboard.press('Escape')
    expect(keys).to_have_count(0)
    page.keyboard.press('Control+k')
    expect(page.locator('[data-design-portals] .searchdlg')).to_be_visible()
    page.keyboard.press('Escape')
    # a host's key presses outside the editor stay the host's
    page.locator('nav button').focus()
    page.keyboard.press('Shift+Slash')
    page.wait_for_timeout(300)
    expect(keys).to_have_count(0)
    # the shortcuts stay reachable from the bar; the language and look stay the host's
    bar.locator('[data-more]').click()
    menu = page.locator('[data-design-portals] [role=menu]')
    expect(menu.get_by_role('menuitem')).to_have_count(1)
    page.keyboard.press('Escape')
    page.evaluate('unmount()')
    # the host's language, not the browser's
    page.evaluate("mount('deck', 'zh-CN')")
    expect(page.locator('[data-design-editor] [data-search]').first).to_have_attribute('aria-label', '搜索')
    page.evaluate('unmount()')
    # a design system's request bar sits in the editor's box, not the window's
    page.evaluate("mount('system', 'en')")
    ask = page.locator('[data-design-editor] .dsask')
    expect(ask).to_be_visible()
    box, slot = ask.bounding_box(), page.locator('#slot').bounding_box()
    assert slot['x'] <= box['x'] and box['x'] + box['width'] <= slot['x'] + slot['width'], (box, slot)
    page.evaluate('unmount()')
    page.close()
    print('Host with a global reset: font, control spacing, keys, shortcuts, language and bar position OK')


def check(browser, url, dist):
    page = browser.new_page()
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(url + '/design/?p=Field-notes')
    expect(page.locator('.panel')).to_have_css('width', '312px')
    page.set_viewport_size({'width': 1280, 'height': 720})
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
    page.evaluate("document.body.classList.add('filedrag')")
    before = measure(page)
    page.add_style_tag(url='/dist/editor.css')
    page.add_script_tag(type='module', url='/dist/editor.js')
    page.wait_for_function('!!window.mount')
    samples = {'imported': measure(page)}
    check_inspector(page, samples)
    page.evaluate('mount()')
    expect(page.locator('[data-design-editor] [data-search]').first).to_be_visible()
    samples['mounted'] = measure(page)
    search(page, samples)
    samples['dialog closed'] = measure(page)
    portal = page.locator('[data-design-portals]')
    expect(portal).to_have_count(1)
    thumbs = page.locator('.thumb[data-slide]')
    expect(thumbs).to_have_count(1)
    thumbs.first.click(button='right')
    expect(portal.get_by_role('menu')).to_be_visible()
    samples['menu open'] = measure(page)
    page.keyboard.press('Escape')
    expect(portal.get_by_role('menu')).to_have_count(0)
    page.locator('.addslide').click()
    portal.locator('.layoutpick .lp-item').first.click()
    with page.expect_response(lambda r: r.request.method == 'PUT' and 'path=deck.json' in r.url) as saved:
        portal.locator('.layoutpick footer .btn.primary').click()
    assert saved.value.ok
    expect(thumbs).to_have_count(2)
    samples['edited'] = measure(page)
    page.locator('[data-search]').first.click()
    expect(portal.locator('.searchdlg')).to_be_visible()
    page.evaluate('unmount()')  # tear down with a modal still open
    expect(page.locator('[data-design-editor], [data-design-portals], .searchdlg')).to_have_count(0)
    samples['unmounted'] = measure(page)  # the host bundler leaves the CSS loaded
    page.evaluate('mount()')
    expect(thumbs).to_have_count(2)
    expect(portal).to_have_count(1)
    samples['remounted'] = measure(page)
    page.evaluate('unmount()')
    expect(portal).to_have_count(0)
    page.evaluate("mount('notes')")
    page.locator('.ProseMirror td').first.click(timeout=10000)
    expect(portal.locator('.cbar')).to_be_visible()
    samples['direct portal'] = measure(page)
    page.evaluate('unmount()')
    expect(page.locator('[data-design-portals], .cbar')).to_have_count(0)
    samples['last unmount'] = measure(page)
    print('baseline:', before)
    for stage, values in samples.items():
        print(stage, {k: v for k, v in values.items() if v != before[k]})
    assert all(v == before for v in samples.values()), 'SDK changed host styles'


consumer = Path(sys.argv[1]).resolve()
pkg = consumer / 'node_modules/@tingly-dev/tingly-design'
esbuild = Path(__file__).resolve().parents[3] / 'node_modules/.bin/esbuild'
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    dist = Path(tmp) / 'dist'
    subprocess.run([esbuild, '--log-level=warning', '--loader=jsx', '--jsx=automatic', '--bundle', '--format=esm',
                    '--splitting', '--loader:.woff2=file', '--outbase=.', '--entry-names=editor', f'--outdir={dist}'],
                   cwd=consumer, input=ENTRY, text=True, check=True)
    env = dict(os.environ, DC_PROJECTS=tmp + '/projects', DC_CONFIG=tmp + '/config.json',
               PORT='0', DC_BASE_PATH='/design', DC_API_TOKEN='')
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'slides', 'deck', '--global'],
                   cwd=tmp, env=env, check=True)
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'docs', 'notes', '--global'],
                   cwd=tmp, env=env, check=True)
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'canvas', 'Field-notes', '--global', '--size', '1200x720'],
                   cwd=tmp, env=env, check=True)
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'motion', 'clip', '--global'],
                   cwd=tmp, env=env, check=True)
    subprocess.run(['node', pkg / 'cli.mjs', 'new', 'design-system', 'system', '--global'],
                   cwd=tmp, env=env, check=True)
    tab = next((Path(tmp) / 'projects/notes/tabs').glob('*.md'))
    tab.write_text('| A | B |\n| --- | --- |\n| 1 | 2 |\n')
    with subprocess.Popen(['node', pkg / 'server.mjs'], env=env, cwd=tmp,
                          stdout=subprocess.PIPE, text=True) as server:
        try:
            ready = next(line for line in server.stdout if line.startswith('TINGLY_DESIGN_READY '))
            port = json.loads(ready.split(' ', 1)[1])['port']
            browser = pw.chromium.launch()
            check(browser, f'http://127.0.0.1:{port}', dist)
            check_host_reset(browser, f'http://127.0.0.1:{port}', dist)
        finally:
            server.terminate()
