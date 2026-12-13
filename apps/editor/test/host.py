"""Run against the editor Vite dev server, no Design server or Portal."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

runtime = Path(__file__).resolve().parents[3] / 'packages/sandbox/dist/runtime.js'
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    errors, requests = [], []
    page.on('pageerror', lambda e: (errors.append(e), print(e)))
    page.route('**/static/sandbox/runtime.js', lambda route: route.fulfill(path=runtime))
    saved = {}
    delayed = []
    def service(route):
        req = route.request
        path = req.url.split('/service/api/')[-1]
        requests.append((req.method, path))
        if path == 'health':
            return route.fulfill(json={'ok': True, 'backendCapabilities': caps})
        project = path.split('/')[1]
        if project == 'fail' and requests.count(('GET', path)) == 1:
            return route.fulfill(status=403, json={'error': 'denied'})
        if path.endswith('/files'):
            canvas = '{"v":3,"launch":{"view":"canvas"},"pages":[],"order":["A.dc.html"],"boards":{"A.dc.html":{"x":0,"y":0,"w":480,"h":320}}}'
            body = saved.get(project, f'<x-dc><p>{project}</p></x-dc>')
            files = {name: {'version': '1', 'content': content} for name, content in [('canvas.json', canvas), ('A.dc.html', body)]}
            if project == 'slow':
                delayed.append(lambda: route.fulfill(json={'files': files}))
                return
            return route.fulfill(json={'files': files})
        if req.method == 'PUT' and path.endswith('/file?path=A.dc.html'):
            assert req.post_data_json['baseVersion'] == '1'
            saved[project] = req.post_data_json['content']
            if project == 'writing':
                delayed.append(lambda: route.fulfill(json={'version': 'late'}))
                return
            return route.fulfill(json={'version': '2'})
        errors.append(path)
        route.abort()
    caps = {'write': True}
    page.route('**/service/api/**', service)
    url = sys.argv[1] + '/test/host.html?p=host&preview=1&presenter=1#keep'
    page.goto(url)
    page.wait_for_function('!!window.mount')
    def mount(name):
        page.evaluate('p => window.mount(p)', name)
    text = page.frame_locator('[data-board] iframe').locator('p')
    def edit(value):
        text.dblclick()
        page.keyboard.type(value)
        page.keyboard.press('Control+Enter')
    # Prime Playwright's own global pointer interceptors before measuring the editor.
    page.locator('#outside button').click()
    page.evaluate('startTracking()')
    mount('one')
    expect(text).to_have_text('one', timeout=15000)
    assert page.locator('.app').bounding_box()['y'] >= page.locator('#mount').bounding_box()['y']
    assert not page.locator('.topbar,.prompt').count()
    with page.expect_response('**/projects/one/file?path=*'):
        edit('saved')
    assert 'saved' in saved['one'] and requests == [('GET','health'), ('GET','projects/one/files'), ('PUT','projects/one/file?path=A.dc.html')], requests
    assert page.evaluate('streams.size') == 0
    mount('writing')
    expect(text).to_have_text('writing')
    with page.expect_request('**/projects/writing/file?path=*'):
        edit('old')
    mount('next')
    expect(text).to_have_text('next')
    delayed.pop()()
    with page.expect_response('**/projects/next/file?path=*'):
        edit('new')
    assert 'new' in saved['next']
    caps = {'events': True}
    with page.expect_request('**/projects/slow/files'):
        mount('slow')
    mount('two')
    expect(text).to_have_text('two')
    delayed.pop()()
    page.wait_for_timeout(200)
    expect(text).to_have_text('two')
    page.locator('.topbar > button').first.click()
    assert page.evaluate('window.navigation === null')
    edit('unsaved')
    page.wait_for_timeout(200)
    assert 'two' not in saved and page.evaluate('streams.size') == 1
    mount('fail')
    expect(page.locator('[role=alert]')).to_be_visible()
    assert not page.evaluate('streams.size')
    page.locator('[role=alert] button').click()
    expect(text).to_have_text('fail')
    mount('one')
    expect(text).to_have_text('saved')
    if len(sys.argv) > 2:
        page.screenshot(path=sys.argv[2])
    mount(None)
    expect(page.locator('.app')).to_have_count(0)
    assert not page.evaluate('streams.size')
    mount('two')
    expect(text).to_have_text('two')
    mount(None)
    expect(page.locator('.app')).to_have_count(0)
    page.wait_for_timeout(200)
    assert not page.evaluate('leaks()'), page.evaluate('leaks()')
    assert page.url == url and not page.evaluate('streams.size || window.tinglyDesign') and not errors, errors
    browser.close()
    print('React host OK')
