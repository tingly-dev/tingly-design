"""Run with python3 -I apps/editor/test/resources.py <editor Vite URL> after building sandbox."""
import json
import sys
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[3]
sandbox = root / 'packages/sandbox/dist'
sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's folder out
from stable import shield
shots = os.getenv('RESOURCE_SHOTS')
files = {
    'poster': {
        'canvas.json': (root / 'script/fixtures/backend-canvas/canvas.json').read_text(),
        'Main.dc.html': '<x-dc><img src="assets/pixel.png" alt="Pixel" /></x-dc>',
    },
    'system': {'design-system.json': '{}', 'tokens.json': '{}'},
    'report': {
        'dash.json': '{}',
        'datasets/live.json': json.dumps({'title': 'Live', 'source': {'kind': 'query', 'connector': 'test', 'tool': 'read', 'args': {}}}),
        'datasets/local.json': json.dumps({'title': 'Local', 'source': {'kind': 'file', 'url': 'data/example.csv'}}),
        'files/index.html': '''<p id="state"></p><script>dash.onData(() => {
          const live = dash.data('live'), local = dash.data('local');
          document.querySelector('#state').textContent = local.status + ':' + (live.message || live.status);
        });</script>''',
    },
}

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for caps, hide in [({}, False), ({'assets': True}, False), ({'assets': False, 'write': True}, False),
                       ({'assets': True, 'write': True}, True), (None, False)]:
        legacy = caps is None
        raw = legacy or caps.get('assets') is True
        page = browser.new_page(locale='en-US')
        shield(page, sys.argv[1])
        errors, calls = [], []
        page.on('pageerror', lambda e: errors.append(e))
        page.route('**/static/sandbox/runtime.js', lambda route: route.fulfill(path=sandbox / 'runtime.js'))
        page.route('**/static/sandbox/dash.js', lambda route: route.fulfill(path=sandbox / 'dash.js'))

        def service(route):
            path = route.request.url.split('/service/api/')[-1]
            calls.append(path)
            if path == 'health':
                return route.fulfill(json={'ok': True, **({} if caps is None else {'backendCapabilities': caps})})
            if path.endswith('/files'):
                return route.fulfill(json={'files': {name: {'version': '1', 'content': text}
                                                     for name, text in files[path.split('/')[1]].items()}})
            if path == 'projects/poster/raw/assets/pixel.png':
                return route.fulfill(path=root / 'script/fixtures/backend-canvas/assets/pixel.png')
            if raw and path.endswith('/raw/data/example.csv'):
                return route.fulfill(body='value\n42\n')
            if legacy:
                if path == 'render':
                    return route.fulfill(json={'chrome': False, 'ffmpeg': False})
                if path.endswith(('/assets', '/journal')):
                    return route.fulfill(json=[])
                if path.endswith('/query'):
                    return route.fulfill(json={'ok': True, 'answer': [{'value': 10}], 'ms': 1})
                if path.endswith('/runs'):
                    return route.fulfill(json={'ok': True})
            errors.append(path)
            route.abort()

        page.route('**/service/api/**', service)
        page.goto(sys.argv[1] + '/test/host.html')
        page.wait_for_function('typeof window.mount === "function"')
        def mount(name):
            page.evaluate('([p,hide]) => mount(p, {features:{agent:false,git:false,...(hide ? {export:false} : {})}})', [name, hide])
        if caps and caps.get('assets') is False:
            mount('poster')
            image = page.frame_locator('[data-board] iframe').locator('img[alt=Pixel]')
            assert image.evaluate('async i => { await i.decode(); return i.naturalWidth === 1 }')
            assert 'projects/poster/raw/assets/pixel.png' in calls
        mount('system')
        page.locator('.dsnav [data-view=assets]').click(timeout=15000)
        expect(page.locator('.dsview input[type=file]')).to_have_count(int(legacy))
        if not legacy:
            expect(page.locator('.dsview')).to_contain_text('You can’t list or upload assets here.')
            expect(page.locator('body')).not_to_contain_text('Read-only preview')
        else:
            assert 'projects/system/assets' in calls
        if shots and caps == {}:
            page.locator('.app.ds').screenshot(path=Path(shots) / '817-assets.png')
        page.locator('.dsnav [data-view=type]').click()
        expect(page.locator('.dsview input[type=file]')).to_have_count(int(legacy))
        mount('report')
        state = page.frame_locator('.dashframe').locator('#state')
        message = 'Live queries aren’t available here.'
        expect(state).to_have_text(('ok:' if raw else 'error:') + ('ok' if legacy else message), timeout=15000)
        page.locator('[data-source=live]').click()
        expect(page.get_by_role('button', name='Edit query')).to_have_count(int(legacy))
        if not legacy:
            expect(page.locator('.sview')).to_contain_text(message)
        if shots and caps == {}:
            page.locator('.sview').screenshot(path=Path(shots) / '817-query.png')
        page.locator('.sview button').first.click()
        page.locator('[data-source=local]').click()
        expect(page.locator('.sview a')).to_have_count(int(raw))
        csv = page.get_by_role('button', name='Download CSV')
        expect(csv).to_have_count(int(raw and not hide))
        if raw and not hide:
            with page.expect_download() as download:
                csv.click()
            assert '42' in download.value.path().read_text()
        if not raw:
            expect(page.locator('.sview')).to_contain_text('Data files can’t be read here.')
        # The report is debounced: legacy Node must get it, the others must still not have it once that has passed.
        for _ in range(100 if legacy else 0):
            if 'projects/report/runs' in calls:
                break
            page.wait_for_timeout(100)
        if not legacy:
            page.wait_for_timeout(1900)
        assert ('projects/report/runs' in calls) == legacy, calls
        assert not errors, errors
        print('PASS', caps, 'hide exports:', hide)
        page.close()

    # A partially upgraded server must not take down neighboring cards. No
    # optional management requests even when writes and raw reads are enabled.
    page = browser.new_page()
    shield(page, sys.argv[1])
    calls, errors = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    legacy_copy = False
    pending = []
    caps = {'projects': True, 'write': True, 'assets': True}
    def portal(route):
        path = route.request.url.split('/api/')[-1]
        calls.append(path)
        if path == 'health':
            return route.fulfill(json={'ok': True, 'duplicateProject': legacy_copy,
                                       **({} if caps is None else {'backendCapabilities': caps})})
        if path == 'trash':
            return route.fulfill(json=[])
        if path == 'projects/canvas/duplicate':
            pending.append(route)
            return
        if path == 'projects':
            return route.fulfill(json=[
                dict(name='empty', title='Empty', kind='design-system', count=0, preview={'kind':'design-system', 'glance':{}}),
                dict(name='missing', path='/outside', title='Missing', kind='design-system', count=0, preview={'kind':'design-system'}),
                dict(name='canvas', title='Canvas', kind='design', count=0, preview={'kind':'design','boards':[]}),
            ])
        return route.abort()
    page.route('**/api/**', portal)
    page.goto(sys.argv[1])
    page.locator('button[data-view=grid]').click()  # the list view, the default, draws no previews
    expect(page.locator('.specimen')).to_have_count(2)
    expect(page.locator('[data-new-menu], [data-more]')).to_have_count(0)
    page.locator('[data-tab=design]').click()
    expect(page.locator('[data-project=canvas]')).to_be_visible()
    assert calls == ['health', 'projects'] and not errors, (calls, errors)
    for grant, allowed in [({'upload':True}, []), ({'write':True, 'upload':True}, ['upload']),
                           ({'write':True, 'keepUpload':True}, ['keepUpload']),
                           ({'write':True, 'renameProject':True}, ['patchProject']),
                           ({'write':True, 'restoreTrashed':True}, ['restoreTrashed']),
                           ({'entries':True}, ['entries','entryBytes']), ({'assetList':True}, ['assets']),
                           ({'journal':True}, ['journal']), ({'write':True, 'assets':True}, [])]:
        caps = grant
        page.goto(sys.argv[1])
        page.locator('.launcher').wait_for()
        actual = page.evaluate("""async () => {
          const {canCallApi} = await import('/src/api.ts');
          return ['entries','entryBytes','assets','upload','keepUpload','removeAsset','query','git','journal',
                  'createProject','patchProject','trashProject','restoreTrashed','purgeTrashed'].filter(canCallApi);
        }""")
        assert actual == allowed, (grant, actual)
    action = page.get_by_role('menuitem', name='Duplicate project')
    more = page.locator('[data-more=canvas]')
    for grant, legacy_copy, allowed in [
        (None, False, False), (None, True, True),
        ({'write': True, 'createProject': True}, False, False),
        ({'duplicateProject': True}, True, False),
        ({'duplicateProject': False, 'write': True}, True, False),
        ({'duplicateProject': True, 'write': True}, False, True),
    ]:
        caps = None if grant is None else {'projects': True, **grant}
        page.goto(sys.argv[1] + '/?lang=en')
        page.locator('[data-project=canvas]').wait_for()
        assert page.evaluate("async () => (await import('/src/api.ts')).canCallApi('duplicateProject')") == allowed
        if grant is None:
            page.locator('[data-more=missing]').click()
            expect(action).to_have_count(0)
            page.keyboard.press('Escape')
            more.click()
            expect(action).to_have_count(int(allowed))
            expect(page.locator('[data-new-menu]')).to_be_visible()
        else:
            expect(page.locator('[data-more=missing]')).to_have_count(0)
            expect(more).to_have_count(int(allowed))
    more.click()
    with page.expect_request('**/duplicate'):
        action.click()
    more.click()
    expect(action).to_be_disabled()
    assert len(pending) == 1
    pending[0].fulfill(status=500, json={'error': 'Copy failed'})
    expect(action).to_be_enabled()
    expect(page.get_by_text('Copy failed', exact=True)).to_be_visible()
    expect(page.locator('[data-project]')).to_have_count(3)
    expect(page.locator('[data-project=canvas]')).to_contain_text('Canvas')
    assert not errors, errors
    browser.close()
    print('PASS partial Portal and operation gates')
