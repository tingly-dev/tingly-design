"""Real Portal + SDK round trips. Run from repo root after building sandbox."""
import io
import json
import re
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import ExitStack, contextmanager
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's folder out
from stable import shield

ROOT = Path(__file__).resolve().parents[3]
SAMPLES = {
    'design': ('script/fixtures/backend-canvas', 'canvas.json'),
    'slides': ('projects/tingly-design-intro-slides', 'deck.json'),
    'docs': ('projects/tingly-design-guide-doc', 'doc.json'),
    'design-system': ('projects/tingly-design-system', 'design-system.json'),
    'dashboard': ('projects/tingly-box-usage-dashboard', 'dash.json'),
    'motion': ('projects/tingly-design-motion', 'motion.json'),
}


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


@contextmanager
def service(command, cwd, probe, **settings):
    env = {k: v for k, v in os.environ.items() if not k.startswith(('DC_', 'ANTHROPIC_'))}
    with subprocess.Popen(command, cwd=cwd, env={**env, **settings}, stdout=subprocess.DEVNULL) as proc:
        try:
            for _ in range(200):
                if proc.poll() is not None:
                    raise RuntimeError(command)
                try:
                    headers = {'Authorization': 'Bearer ' + settings['DC_API_TOKEN']} if settings.get('DC_API_TOKEN') else {}
                    with urlopen(Request(probe, headers=headers), timeout=1):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise TimeoutError(probe)
            yield proc
        finally:
            proc.terminate()


def watch(page, projects, sdk, save):
    sdk('design')
    page.evaluate("""async () => {
      window.observed = [];
      const {api} = await import('/src/api.ts');
      await new Promise(resolve => api.events('design', e => observed.push(e), s => s === 'open' && resolve()));
    }""")
    save('design', 'canvas.json', 'By hand')
    page.wait_for_function("observed.some(e => e.type === 'journal')")
    index = projects / 'design/canvas.json'
    index.write_text(json.dumps({**json.loads(index.read_text()), 'title': 'External'}))
    expect(page.locator('h1.dashtitle')).to_have_text('External', timeout=15000)
    page.wait_for_function("observed.some(e => e.entry?.actor === 'external')")
    events = page.evaluate("observed.filter(e => ['journal','file'].includes(e.type)).map(e => [e.type,e.actor || e.entry.actor])")
    print(events, flush=True)
    assert events == [['file', 'human'], ['journal', 'human'], ['file', 'external'], ['journal', 'external']]


def lifecycle(page, base, projects):
    page.goto(base)
    # Copies push the source below the fold; scrolling dismisses a card menu.
    page.locator('.lsearch input').fill('docs')
    more = page.locator('[data-more="docs"]')
    more.click()
    items = page.get_by_role('menuitem')
    expect(items).to_have_count(3)
    items.first.click()
    field = page.locator('.menu-form input')
    field.fill('Recovered title')
    with page.expect_response(lambda r: r.request.method == 'PATCH') as patch:
        field.press('Enter')
    assert patch.value.ok
    more.click()
    with page.expect_response(lambda r: r.request.method == 'DELETE') as removed:
        items.last.click()
    assert removed.value.ok
    page.locator('[data-trash-open]').wait_for()
    # Reuse the old key with another kind; restore must not overwrite it.
    created = page.request.post(base + '/api/projects', data={'name': 'docs', 'kind': 'design', 'title': 'Replacement'})
    assert created.ok
    page.locator('[data-trash-open]').click()
    expect(page.locator('[data-forever]')).to_have_count(0)
    with page.expect_response(lambda r: r.url.endswith('/restore')) as restored:
        page.locator('[data-restore="docs"]').click()
    name = restored.value.json()['name']
    assert name == 'docs-2' and (projects / 'docs/canvas.json').is_file()
    page.locator(f'[data-project="{name}"]').click()
    expect(page.locator('h1.dashtitle')).to_have_text('Recovered title')
    page.goto(base + '/?p=docs')
    expect(page.locator('h1.dashtitle')).to_have_text('Replacement')
    print('rename, trash, collision, replacement and restored project OK', flush=True)


def local_transfers(page, projects, sdk):
    """Use the actual SDK picker, converter and downloads, not just capability flags."""
    def pick(file, url):
        page.locator('[aria-label="Import / Export"]').click()
        with page.expect_file_chooser() as picker:
            page.locator('.menu [role=menuitem]').first.click()
        with page.expect_response(lambda r: r.request.method == 'PUT' and url in r.url) as saved:
            picker.value.set_files(file)
        assert saved.value.ok

    def download(label):
        page.locator('[aria-label="Import / Export"]').click()
        with page.expect_download(timeout=45000) as result:
            page.locator('.menu').get_by_text(label, exact=True).click()
        return result.value.path()

    sdk('fresh-docs')
    pick({'name': 'proof.md', 'mimeType': 'text/markdown', 'buffer': b'# Transfer proof'}, '/file?path=doc.json')
    sdk('fresh-docs')
    assert 'Transfer proof' in download('Markdown').read_text()
    sdk('fresh-slides')
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="blue"/></svg>'
    pick({'name': 'proof.svg', 'mimeType': 'image/svg+xml', 'buffer': svg}, '/file?path=slides')
    sdk('fresh-slides')
    pptx = download('PowerPoint (.pptx)')
    with zipfile.ZipFile(pptx) as archive:
        assert archive.testzip() is None and any(n.endswith('.svg') for n in archive.namelist()), archive.namelist()
    sdk('fresh-slides')
    pick({'name': 'proof.pptx', 'mimeType': 'application/octet-stream', 'buffer': pptx.read_bytes()}, '/file?path=slides%2Fpptx-')
    folder = projects / 'fresh-slides'
    order = json.loads((folder / 'deck.json').read_text())['order']
    assert len(order) == 2
    slide = (folder / 'slides' / (order[-1] + '.html')).read_text()
    assert 'fresh-slides' in slide and '<img ' in slide
    assert next(folder.glob('uploads/pptx-*/source.pptx')).read_bytes() == pptx.read_bytes()


def protected_board(page, base, projects, token='isolated'):
    """Canvas artboard pictures on a backend whose raw files need Bearer: no gateway.
    The opaque frame gets host-read data, so attributes, url() and {{holes}} all decode."""
    root = projects / 'board-pics'
    (root / 'uploads').mkdir(parents=True)
    shutil.copy(ROOT / 'script/fixtures/backend-canvas/canvas.json', root / 'canvas.json')
    png = (ROOT / 'script/fixtures/backend-canvas/assets/pixel.png').read_bytes()
    (root / 'uploads/photo-1a2b3c4d.png').write_bytes(png)
    svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60"/></svg>'
    (root / 'uploads/hole-9c0d1e2f.svg').write_text(svg)
    (root / 'Main.dc.html').write_text('<x-dc><div style="width:640px;height:360px">'
        '<img id="png" src="./uploads/photo-1a2b3c4d.png" alt=""><img id="hole" src="{{art}}" alt="">'
        '<div id="bg" style="width:8px;height:8px;background:url(uploads/photo-1a2b3c4d.png)"></div></div></x-dc>'
        '<script type="text/x-dc" data-dc-script data-props=\'{"art":{"default":"uploads/hole-9c0d1e2f.svg"}}\'>'
        'class Component extends DCLogic { renderVals() { return { art: this.props.art }; } }</script>')
    for _ in range(2):  # the second mount is a reload: nothing cached in the frame
        page.goto(base + '/test/host.html')
        page.wait_for_function('!!window.mountBackend')
        page.evaluate('(token) => mountBackend("board-pics", token)', token)
        frame = page.frame_locator('[data-board] iframe')
        decode = 'async i => { await i.decode(); return [i.naturalWidth, i.naturalHeight, i.src.slice(0, 5)] }'
        assert frame.locator('#png').evaluate(decode) == [1, 1, 'data:']
        assert frame.locator('#hole').evaluate(decode) == [80, 60, 'data:']
        expect(frame.locator('#bg')).to_have_css('background-image', re.compile(r'^url\("data:image/png'))
    for path in ['raw/uploads/photo-1a2b3c4d.png', 'raw/uploads/hole-9c0d1e2f.svg']:
        assert page.request.get(base + '/api/projects/board-pics/' + path).status == 401


def protected_slides(page, base, projects, token='isolated', prefix=''):
    """No raw gateway. Test both the PNG fallback and a primary SVG after a full reload."""
    folder = projects / 'fresh-slides'
    def mount():
        page.goto(base + '/test/host.html')
        page.wait_for_function('!!window.mountBackend')
        page.evaluate('([token, prefix]) => mountBackend("fresh-slides", token, prefix)', [token, prefix])
        page.locator('.thumb').last.click()

    def decoded(mime):
        image = page.frame_locator('.f-stage iframe').locator('img').first
        expect(image).to_have_attribute('src', re.compile('^data:' + re.escape(mime) + ';base64,'))
        assert image.evaluate('async i => { await i.decode(); return [i.naturalWidth, i.naturalHeight] }') == [80, 60]

    def menu():
        page.locator('[aria-label="Import / Export"]').click()

    mount()
    decoded('image/png')
    # Import selects the new picture. Both inspector and picker are in the host
    # document, not the sandbox; neither native img can attach a Bearer header.
    menu()
    with page.expect_file_chooser() as picker:
        page.locator('.menu [role=menuitem]').first.click()
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72"><rect width="96" height="72" fill="green"/></svg>'
    with page.expect_response(lambda r: r.request.method == 'PUT' and '/file?path=slides' in r.url) as saved:
        picker.value.set_files({'name': 'thumbnail.svg', 'mimeType': 'image/svg+xml', 'buffer': svg})
    assert saved.value.ok
    decode = 'async i => { await i.decode(); return [i.naturalWidth, i.naturalHeight] }'
    assert page.locator('.cpic-head .thumb img').first.evaluate(decode) == [96, 72]
    page.locator('.cpic-head button').first.click()
    assert page.locator('.cpicker [title*=thumbnail] img').first.evaluate(decode) == [96, 72]
    page.locator('.cpic-head button').first.click()
    # Make the SVG the only picture relationship, not an optional extension.
    package = io.BytesIO()
    with zipfile.ZipFile(next(folder.glob('uploads/pptx-*/source.pptx'))) as original, zipfile.ZipFile(package, 'w') as out:
        for name in original.namelist():
            if name.endswith('.png'):
                continue
            data = original.read(name)
            if name == 'ppt/slides/_rels/slide1.xml.rels':
                data = re.sub(rb'<Relationship [^>]*Target="[^" ]+\.png"[^>]*/>', b'', data)
            if name == 'ppt/slides/slide1.xml':
                data = re.sub(rb'<a:blip .*?</a:blip>', b'<a:blip r:embed="rId2"/>', data, flags=re.S)
            out.writestr(name, data)
    menu()
    with page.expect_file_chooser() as picker:
        page.locator('.menu [role=menuitem]').first.click()
    with page.expect_response(lambda r: r.request.method == 'PUT' and '/file?path=slides%2Fpptx-' in r.url) as saved:
        picker.value.set_files({'name': 'vector.pptx', 'mimeType': 'application/octet-stream', 'buffer': package.getvalue()})
    assert saved.value.ok
    mount()
    decoded('image/svg+xml')
    last = json.loads((folder / 'deck.json').read_text())['order'][-1]
    source = (folder / 'slides' / (last + '.html')).read_text()
    path = re.search(r'<img src="(uploads/pptx-[a-f0-9]+/media/image-1.svg)"', source)[1]
    assert 'data:image/' not in source and (not token or token not in source)
    menu()
    with page.expect_download(timeout=45000) as download:
        page.locator('.menu').get_by_text('PowerPoint (.pptx)', exact=True).click()
    with zipfile.ZipFile(download.value.path()) as result:
        assert result.testzip() is None and any(name.endswith('.svg') for name in result.namelist())
    return path


def versions(page, projects, sdk, save, title):
    """Version history on the Go backend: save one, change the doc, restore it from the dialog."""
    sdk('docs')
    before = title.inner_text()
    made = page.evaluate("""async () => {
      const {api} = await import('/src/api.ts');
      return (await api.createVersion('docs', 'UI checkpoint')).version;
    }""")
    assert made and made['trigger'] == 'manual', made
    assert (projects / 'docs/.history/versions' / (made['id'] + '.json')).is_file()
    save('docs', 'doc.json', 'After checkpoint')
    page.locator('.pmenu button.tb').last.click()
    page.locator('.menu .mi', has_text='Version history').click()
    dialog = page.locator('.versionsdlg')
    dialog.locator('.vrow', has_text='UI checkpoint').click()
    dialog.locator('[data-versions-restore]').wait_for()
    expect(dialog.locator('.vsummary')).to_have_count(1)
    if shot := os.getenv('VERSIONS_SHOT'):
        page.screenshot(path=shot, animations='disabled')
    dialog.locator('[data-versions-restore]').click()
    page.locator('.confirmdlg .btn.danger').click()
    page.locator('.toast', has_text='Version restored').wait_for(timeout=10000)
    expect(title).to_have_text(before)
    assert json.loads((projects / 'docs/doc.json').read_text())['title'] == before
    print('go versions: save, diff, restore OK', flush=True)


def design_systems(page, projects, sdk):
    """Install a design system into a deck on the Go backend and switch the deck to one of its themes."""
    sdk('slides')
    # the theme lives in the top bar's Theme button's popover (.design/theme-button.md), not a side tab
    page.locator('.topbar [data-theme-button]').click()
    tab = page.locator('.themepop .themetab')
    tab.locator('.faceadd select').select_option('design-system')
    with page.expect_response(lambda r: r.url.endswith('/design-systems') and r.request.method == 'POST') as installed:
        tab.locator('.faceadd button.btn').click()
    assert installed.value.ok, installed.value.text()
    record = installed.value.json()['record']
    deck = json.loads((projects / 'slides/deck.json').read_text())
    assert any(r['namespace'] == record['namespace'] for r in deck['designSystems']), deck.get('designSystems')
    assert (projects / 'slides/ds' / record['namespace'] / 'tokens.json').is_file()
    card = tab.locator(f'[data-theme-card^="{record["namespace"]}/"]').first
    card.click()
    page.locator('.toast', has_text='Switched to').wait_for(timeout=10000)
    expect(card).to_have_attribute('aria-pressed', 'true')
    expect(tab.locator(f'[data-ds="{record["namespace"]}"][data-update]')).to_have_attribute('data-update', 'current')
    if shot := os.getenv('DS_SHOT'):
        page.screenshot(path=shot, animations='disabled')
    print('go design systems: install, check, theme switch OK', flush=True)


def go_parity(page, base, projects, sdk):
    """Templates, Convert to Motion and both packages on the Go backend, through the editor's own menus."""
    def download(label):
        page.locator('[aria-label="Import / Export"]').click()
        with page.expect_download(timeout=45000) as result:
            page.locator('.menu').get_by_text(label, exact=True).click()
        return zipfile.ZipFile(result.value.path())

    # a starter template from the New dialog
    page.goto(base + '/?lang=en')
    page.locator('[data-new-menu]').click()
    page.locator('[data-new="slides"]').click()
    dialog = page.get_by_role('dialog')
    dialog.locator('[data-template="quarterly-review"]').click()
    dialog.locator('input.input').first.fill('Quarter')
    if shot := os.getenv('TEMPLATES_SHOT'):
        page.screenshot(path=shot, animations='disabled')
    with page.expect_response(lambda r: r.url.endswith('/api/projects') and r.request.method == 'POST') as made:
        dialog.locator('button[type=submit]').click()
    assert made.value.ok and made.value.request.post_data_json['template'] == 'quarterly-review'
    name = made.value.request.post_data_json['name']  # the page navigates before the body can be read
    assert (projects / name / 'slides/revenue.html').is_file()
    expect(page.locator('h1.dashtitle')).to_have_text('Quarter', timeout=15000)
    # both packages and the whole project
    names = download('Claude Design package (.zip)').namelist()
    assert 'project/deck.json' in names and 'README.md' in names, names
    whole = download('Whole project (.zip)')
    assert 'tingly-design.json' in whole.namelist() and json.loads(whole.read('tingly-design.json'))['journal'] is True
    # the deck as a new motion piece
    page.locator('[aria-label="Import / Export"]').click()
    page.locator('.menu').get_by_text('Convert to Motion…', exact=True).click()
    with page.expect_response(lambda r: r.url.endswith('/convert-motion')) as converted:
        page.get_by_role('dialog').locator('button[type=submit]').click()
    assert converted.value.ok
    motion = converted.value.request.post_data_json['name']
    assert (projects / motion / 'CONVERSION.md').is_file() and (projects / motion / 'motion.json').is_file()
    expect(page).to_have_url(re.compile(r'[?&]p=' + re.escape(motion)), timeout=20000)
    expect(page.locator('h1.dashtitle')).to_contain_text('Quarter', timeout=20000)
    print('go templates, packages, convert to motion OK', flush=True)


def symlinked(page, base, work, title):
    """A symbolic link in the projects folder opens as a project; trash moves the link, never its folder."""
    outside = work / 'elsewhere' / 'linked-docs'
    shutil.copytree(ROOT / SAMPLES['docs'][0], outside, ignore=shutil.ignore_patterns('.*', 'renders'))
    link = work / 'projects' / 'linked'
    link.symlink_to(outside, target_is_directory=True)
    try:
        page.goto(base + '/?lang=en')
        card = page.locator('[data-project="linked"]')
        expect(card.locator('.lsym')).to_be_visible()
        expect(card).to_contain_text('linked-docs')
        card.click()
        title.dblclick()
        field = page.locator('input.dashtitle')
        field.fill('Linked by hand')
        with page.expect_response(lambda r: '/file?path=' in r.url and r.request.method == 'PUT') as response:
            field.press('Enter')
        assert response.value.ok, response.value.text()
        index = outside / 'doc.json'
        assert json.loads(index.read_text())['title'] == 'Linked by hand' and link.is_symlink()
        # an edit made in the folder itself reaches the open editor
        index.write_text(json.dumps({**json.loads(index.read_text()), 'title': 'Linked from outside'}))
        expect(title).to_have_text('Linked from outside', timeout=15000)
        trashed = page.request.delete(base + '/api/projects/linked')
        assert trashed.ok, trashed.text()
        assert not os.path.lexists(link) and index.is_file()
        restored = page.request.post(base + '/api/trash/' + trashed.json()['id'] + '/restore')
        assert restored.json() == {'name': 'linked'} and link.is_symlink()
        print('symbolic link: listed, opened, saved, watched, trashed and restored OK', flush=True)
    finally:
        if link.is_symlink():
            link.unlink()


def run(browser, backend):
    with ExitStack() as stack:
        work = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        projects = work / 'projects'
        for kind, (sample, _) in SAMPLES.items():
            shutil.copytree(ROOT / sample, projects / kind, ignore=shutil.ignore_patterns('.*', 'renders'))
        api, ui = port(), port()
        base = f'http://127.0.0.1:{ui}'
        if backend == 'go':
            subprocess.run(['go', 'build', '-C', os.getenv('BACKEND_GO_DIR', 'go'), '-o', work / 'server', './cmd/td-server'], check=True)
            command = [work / 'server', '-addr', f'127.0.0.1:{api}']
        else:
            assert backend == 'node'
            command = ['node', '--import', 'tsx', os.getenv('BACKEND_NODE_ENTRY', 'apps/server/src/index.ts')]
        server = stack.enter_context(service(command, ROOT, f'http://127.0.0.1:{api}/api/health',
                                    DC_PROJECTS=str(projects), PORT=str(api)))
        stack.enter_context(service(['node_modules/.bin/vite', '--host', '127.0.0.1', '--strictPort'],
                                    ROOT / 'apps/editor', base, PORT=str(ui), DC_SERVER_PORT=str(api)))
        page = browser.new_page()
        shield(page, base)
        stack.callback(page.close)
        page.set_default_timeout(15000)
        errors = []
        datasets = set()
        page.on('response', lambda r: datasets.add(r.url.split('/')[-1]) if '/raw/data/' in r.url and r.ok else None)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('response', lambda r: errors.append((r.status, r.url)) if '/api/' in r.url and r.status >= 400 else None)
        # Only static sandbox files are supplied by the host. All API traffic hits the real process.
        page.route('**/sandbox/*', lambda route: route.fulfill(path=ROOT / 'packages/sandbox/dist' / Path(route.request.url).name))
        if backend == 'go':
            caps = page.request.get(base + '/api/health').json()['backendCapabilities']
            expected = {'write', 'projects', 'events', 'journal', 'assets', 'createProject', 'duplicateProject', 'renameProject',
                        'trash', 'trashProject', 'restoreTrashed', 'entries', 'assetList', 'upload', 'keepUpload', 'discardUpload', 'archive', 'importArchive', 'query', 'history', 'designSystems', 'templates', 'convertMotion', 'claudeDesign', 'archiveFull', 'audio', 'content', 'agentBrief', 'agentLease'}
            enabled = {k for k, v in caps.items() if v is True}
            assert enabled == expected, (expected - enabled, enabled - expected)
        else:
            health = page.request.get(base + '/api/health').json()
            assert health['duplicateProject'] is True and 'backendCapabilities' not in health
        title = page.locator('h1.dashtitle')

        if shots := os.getenv('DUPLICATE_SHOTS'):
            for lang in ('en', 'zh'):
                for theme in ('light', 'dark'):
                    page.goto(base + f'/?lang={lang}&theme={theme}')
                    page.locator('[data-more="design"]').click()
                    page.get_by_role('menuitem', name='Duplicate project' if lang == 'en' else '复制项目').wait_for()
                    page.screenshot(path=Path(shots) / f'copy-{lang}-{theme}.png', animations='disabled')

        def save(name, index, value):
            title.dblclick()
            field = page.locator('input.dashtitle')
            field.fill(value)
            with page.expect_response(lambda r: '/file?path=' in r.url and r.request.method == 'PUT') as response:
                field.press('Enter')
            assert response.value.ok, response.value.text()
            assert json.loads((projects / name / index).read_text())['title'] == value

        def sdk(name):
            page.goto(base + '/test/host.html')
            page.wait_for_function('typeof window.mountBackend === "function"', timeout=30000)
            page.evaluate('(p) => window.mountBackend(p)', name)
            expect(title).to_be_visible(timeout=20000)

        for kind, (_, index) in SAMPLES.items():
            page.goto(base)
            page.locator(f'[data-project="{kind}"]').click()
            save(kind, index, 'Existing ' + kind)
            page.reload()
            expect(title).to_have_text('Existing ' + kind)
            sdk(kind)
            if kind == 'dashboard':
                expect(page.frame_locator('.dashframe').locator('.tb-members')).to_contain_text('Ava', timeout=15000)
                # live queries: both query datasets answer through the backend's sqlite connector
                expect(page.frame_locator('.dashframe').locator('table.tb-providers')).to_contain_text('Anthropic', timeout=15000)
                expect(page.frame_locator('.dashframe').locator('#dailyChart svg').first).to_be_visible()
                if shot := os.getenv('QUERY_SHOT'):
                    page.wait_for_timeout(1500)
                    page.screenshot(path=shot, animations='disabled')
            expect(title).to_have_text('Existing ' + kind)
            # Reserve the first key through the SDK, then let the Portal request automatic naming.
            first = page.evaluate("""async p => {
              const {api} = await import('/src/api.ts');
              return await api.duplicateProject(p, p + '-copy');
            }""", kind)
            assert first == {'name': kind + '-copy'}
            collision = page.request.post(base + '/api/projects/' + kind + '/duplicate', data=first)
            assert collision.status == 409
            lang, action, suffix = ('zh', '复制项目', '（副本）') if kind == 'slides' else ('en', 'Duplicate project', ' (copy)')
            page.goto(base + '/?lang=' + lang)
            page.locator(f'[data-more="{kind}"]').click()
            with page.expect_response(lambda r: r.url.endswith('/duplicate')) as copied:
                page.get_by_role('menuitem', name=action).click()
            assert copied.value.status == 200 and copied.value.request.post_data_json == {}
            key = copied.value.json()['name']
            assert key == kind + '-copy-2'
            card = page.locator(f'[data-project="{key}"]')
            expect(card).to_be_focused()
            card.click()
            expect(title).to_have_text('Existing ' + kind + suffix)
            save(key, index, 'Independent ' + kind)
            page.reload()
            expect(title).to_have_text('Independent ' + kind)
            sdk(kind)
            expect(title).to_have_text('Existing ' + kind)
            page.goto(base + '/?lang=en')
            page.locator('[data-new-menu]').click()
            if backend == 'go':
                # the six kinds and the browser's own Markdown file picker; nothing that needs a Node server
                expect(page.locator('[data-new]')).to_have_count(7)
                offered = page.locator('[data-new]').evaluate_all('els => els.map(e => e.dataset.new)')
                assert sorted(offered) == sorted([*SAMPLES, 'markdown-file']), offered
            page.locator(f'[data-new="{kind}"]').click()
            dialog = page.get_by_role('dialog')
            name = 'fresh-' + kind
            dialog.locator('input.input').first.fill(name)
            if backend == 'go':
                expect(dialog.locator('[data-git], [data-options], .lookpicker')).to_have_count(0)
            dialog.locator('button[type=submit]').click()
            expect(title).to_have_text(name, timeout=15000)
            sdk(name)
            save(name, index, 'Edited ' + kind)
            sdk(name)
            expect(title).to_have_text('Edited ' + kind)
            if kind == 'dashboard':
                assert {'team.csv', 'budgets.json'} <= datasets, datasets
            if kind == 'design-system':
                cards = page.request.get(base + '/api/projects').json()
                system = next(c['preview'] for c in cards if c['name'] == name)
                assert not system.get('cover')
                glance = system['glance']
                assert [glance[k] for k in ['themes','colors','typeStyles','tokens','shadow']] == [['Light'],7,5,7,False], glance
                print('DS wire:', glance, flush=True)
                page.goto(base)
                page.locator('button[data-view=grid]').click()  # the list view draws no previews
                expect(page.locator(f'[data-project="{name}"] .sp-pane')).to_be_visible()
            print(backend, kind, 'existing + new OK', errors, flush=True)
        symlinked(page, base, work, title)
        if backend == 'go':
            versions(page, projects, sdk, save, title)
            design_systems(page, projects, sdk)
            go_parity(page, base, projects, sdk)
            local_transfers(page, projects, sdk)
            # no page renderer (td-server has none): no linked pages, in the menu or the doc's slash menu
            page.goto(base + '/?p=docs&lang=en')
            page.locator('button[aria-label="Import / Export"]').first.click()
            expect(page.locator('.menu .mi').first).to_be_visible()
            expect(page.locator('.menu .mi', has_text='A page from another project')).to_have_count(0)
            page.keyboard.press('Escape')
            print('go linked pages off without a renderer OK', flush=True)
            if os.getenv('G5_SHOTS'):
                for lang in ['en', 'zh']:
                    for theme in ['light', 'dark']:
                        page.goto(base + f'/?lang={lang}&theme={theme}')
                        page.locator('[data-project="design"]').wait_for()
                        page.locator('[data-new-menu]').click()
                        page.locator('[data-new="motion"]').wait_for()
                        page.screenshot(path=Path(os.environ['G5_SHOTS']) / f'g5-{lang}-{theme}.png', animations='disabled')
            sdk('design')
            with page.expect_response(lambda r: r.request.method == 'PUT' and '/file?path=canvas.json' in r.url) as saved:
                page.locator('input[type=file][accept*="image/png"]').first.set_input_files(ROOT / 'script/fixtures/backend-canvas/assets/pixel.png')
            assert saved.value.ok
            sdk('design')
            page.locator('[data-tab=files]').click()
            # the Files tab opens at the artboard in view (.design/side-tabs.md); ‹ Files goes back to the tree
            page.locator('.fview .fback').click()
            expect(page.locator('.fname[title^="uploads/"]').first).to_be_visible()
            lifecycle(page, base, projects)
            watch(page, projects, sdk, save)
        sdk('design')
        page.evaluate("""async () => {
          const {api} = await import('/src/api.ts');
          const bytes = await (await fetch(api.rawUrl('design', 'assets/pixel.png'))).arrayBuffer();
          const file = new File([bytes], 'copy.png', {type: 'image/png'});
          const up = await api.upload('design', file, 'uploads');
          if (!(await api.assets('design')).some(a => a.path === 'assets/pixel.png')) throw Error('inventory');
          if (!(await api.entries('design')).entries.some(a => a.path === up.path)) throw Error('entries');
          await api.keepUpload('design', 'uploads/original/copy.png', new Uint8Array(bytes));
          const entries = (await api.entries('design')).entries;
          if (entries.some(e => e.path.startsWith('.')) || !entries.some(e => e.path === 'uploads/original/copy.png')) throw Error('private entries');
          const copy = new Uint8Array(await api.entryBytes('design', up.path));
          if (!copy.length || copy.toString() !== new Uint8Array(bytes).toString()) throw Error('bytes');
        }""")
        if backend == 'node':
            index = projects / 'design/canvas.json'
            index.write_text(json.dumps({**json.loads(index.read_text()), 'title': 'External'}))
            expect(title).to_have_text('External', timeout=15000)
        else:
            assert (projects / 'design/.history/go-journal.json').is_file()
            page.goto('about:blank')
            server.terminate()
            server.wait(timeout=10)
            stack.enter_context(service(command, ROOT, f'http://127.0.0.1:{api}/api/health',
                                        DC_PROJECTS=str(projects), PORT=str(api), DC_API_TOKEN='isolated'))
            protected_board(page, base, projects)
            path = protected_slides(page, base, projects)
            assert page.request.get(base + '/api/projects/fresh-slides/raw/' + path).status == 401
            assert page.request.get(base + '/api/projects/fresh-slides/entry?path=' + path).status == 401
            # A failed read must surface in the dialog, not silently drop the picture.
            page.keyboard.press('Escape')
            with page.expect_response(lambda r: '/fresh-slides/entry?' in r.url and r.status == 401):
                page.route('**/fresh-slides/entry?*', lambda route: route.fallback(headers={
                    key: value for key, value in route.request.headers.items() if key.lower() != 'authorization'}))
                page.locator('[aria-label="Import / Export"]').click()
                page.locator('.menu').get_by_text('PowerPoint (.pptx)', exact=True).click()
            expect(page.locator('[data-testid=pptx-export] [role=alert]')).to_be_visible()
            errors.remove(next(e for e in errors if e[0] == 401 and '/fresh-slides/entry?' in e[1]))
            page.goto(base + '/test/host.html')
            # Native images cannot add Bearer headers. Supply an authenticated same-origin
            # gateway while checking the direct anonymous addresses separately below.
            def gateway(route):
                assert 'token=' not in route.request.url
                route.fallback(headers={**route.request.headers, 'Authorization': 'Bearer isolated'})
            page.route(base + '/api/projects/design/raw/**', gateway)
            page.evaluate("mountBackend('design', 'isolated')")
            expect(title).to_have_text('External')
            page.evaluate("""async () => {
              const {api, canCallApi} = await import('/src/api.ts');
              const caps = (await api.health()).backendCapabilities;
              if (caps.assets || !caps.history || ['git','removeAsset','purgeTrashed','delegate'].some(canCallApi) || !canCallApi('query')) throw Error('overgrant');
              if (!(await api.journal('design')).some(e => e.actor === 'external')) throw Error('journal lost');
              if (!(await api.entryBytes('design', 'assets/pixel.png')).byteLength) throw Error('private bytes');
              if ((await api.entries('design')).entries.some(e => e.path.startsWith('.'))) throw Error('private files');
            }""")
            for path in ['entry?path=assets/pixel.png', 'raw/assets/pixel.png']:
                assert page.request.get(base + '/api/projects/design/' + path).status == 401
            for path in ['.history/go-journal.json', '.history/go-journal.json.1']:
                result = page.request.get(base + '/api/projects/design/entry?path=' + path, headers={'Authorization': 'Bearer isolated'})
                assert result.status in (400, 403, 404)
            print('private Go + restart OK', flush=True)
        assert not errors, errors
        print(backend, 'inventory, upload, entry bytes, external update OK', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for target in sys.argv[1:] or ['node', 'go']:
            run(browser, target)
        browser.close()
