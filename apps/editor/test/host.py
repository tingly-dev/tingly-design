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
        if path == 'render' and caps.get('export'):
            return route.fulfill(json={'chrome':False,'ffmpeg':False})
        if caps.get('agent') and path.endswith(('/conversation','/transcript','/image-gen','/references')):
            return route.fulfill(json=[] if path.endswith('/transcript') else {'references': []})
        if path.endswith('/journal') and caps.get('history'):
            return route.fulfill(json=[])
        if path.endswith('/git/stages') and caps.get('git'):
            return route.fulfill(json={'repo': True, 'stages': [{'id':'abc', 'message':'Saved stage', 'at':1}]})
        if not path.startswith('projects/'):
            errors.append(path)
            return route.abort()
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
    page.locator('.pmenu button').first.click()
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
    def start(options='{}'):
        page.evaluate(f"mount('two', {options})")
        expect(text).to_have_text('two')

    def stop():
        mount(None)
        expect(page.locator('.app')).to_have_count(0)
        requests.clear()

    search = page.locator('[data-search]')
    query = page.locator('.search-input')
    caps = {'write': True, 'assets': True}
    requests.clear()
    start('{onNavigate: undefined}')
    assert not page.locator('.pmenu, [data-tab=files], [data-git], [data-pane=chat], .syncchip').count()
    search.press('?')
    expect(page.locator('.shortcutsdlg')).to_be_visible()
    expect(page.locator('.shortcutsdlg')).not_to_contain_text('⇧⌘H')
    page.keyboard.press('Escape')
    search.press('Control+Shift+h')
    assert not page.locator('.versionsdlg').count()
    search.press('Control+k')
    query.fill('two')
    expect(page.locator('.srow').first).to_be_visible()
    query.fill('switch')
    assert not page.locator('.searchfoot [role=alert], [data-cmd="project.switch"]').count()
    page.evaluate("""() => {
      window.calls = [];
      const track = key => ctx => { calls.push([key,ctx]) };
      window.callbacks = {onNavigate:track('home'), onOpenProject:track('project'),
        onOpenFolder:track('folder'), onOpenGit:track('git'), onOpenChat:track('chat')};
      mount('two', callbacks);
    }""")
    expect(page.locator('[data-cmd="project.switch"]')).to_be_visible()
    query.press('Enter')
    page.wait_for_function('calls.length === 1')
    page.locator('.pmenu button').first.click()
    page.locator('.pmenu [aria-haspopup]').click()
    expect(page.locator('.menu .mi')).to_have_count(2)
    if len(sys.argv) > 3:
        page.locator('.menu').evaluate('(el) => Promise.all(el.getAnimations({subtree:true}).map(a => a.finished))')
        page.screenshot(path=sys.argv[3], animations='disabled')
    page.locator('.menu .mi').last.click()
    page.locator('[data-git]').click()
    page.locator('[data-pane=chat]').click()
    for key in ('folder', 'git', 'chat'):
        search.press('Control+k')
        query.fill(key)
        query.press('Enter')
    page.wait_for_function('calls.length === 8')
    calls = page.evaluate('calls')
    assert [k for k, _ in calls] == ['project','home','folder','git','chat','folder','git','chat'], calls
    assert all(c == (None if k == 'home' else {'project':'two', 'readOnly':False}) for k,c in calls)
    page.evaluate("mount('two', {...callbacks, onOpenGit:async () => {throw Error('denied git')}, onOpenChat:() => {throw Error('denied chat')}})")
    for key, selector in [('git','[data-git]'), ('chat','[data-pane=chat]')]:
        page.locator(selector).click()
        expect(page.locator('.toast').filter(has_text='denied '+key)).to_be_visible()
    assert not page.locator('.chat-pane, .journal-pop').count()
    assert requests == [('GET','health'), ('GET','projects/two/files')], requests
    stop()
    for caps in ({'git':True}, {'git':True,'history':True}, {'git':True,'write':True}, {'history':True}):
        start()
        git, history, write = (bool(caps.get(k)) for k in ('git','history','write'))
        page.locator('.syncchip' if history else '[data-git]').click()
        if history and git:
            page.locator('[data-jtab=stages]').click()
        if git:
            expect(page.locator('.sline')).to_contain_text('Saved stage')
        assert bool(page.locator('[data-commit]').count()) == write
        assert bool(page.locator('[data-jump]').count()) == write
        assert bool(page.locator('[data-stages], [data-jtab=stages]').count()) == git
        assert (('GET','projects/two/journal') in requests) == history
        stop()
    # A host chat action doesn't take over or move an existing backend composer.
    caps = {'agent': True, 'git': True, 'write': True}
    start('callbacks')
    expect(page.locator('.composer-card').first).to_be_visible()
    before = requests.copy()
    page.locator('[data-pane=chat]').click()
    search.press('Control+k')
    query.fill('chat')
    query.press('Enter')
    page.wait_for_function('calls.length === 10')
    assert not page.locator('.chat-pane').count() and requests == before, requests
    expect(page.locator('.composer-card').first).to_be_visible()
    stop()
    # Host-only actions, even on a full backend with a remembered open conversation.
    caps = {'agent': True, 'git': True, 'export': True}
    page.evaluate("localStorage.setItem('dc.chat','1')")
    start('{...callbacks,features:{builtinAgent:false,builtinGit:false,export:false}}')
    assert not page.locator('.chat-pane,.composer-card,[data-pane=review],[aria-label="Export A"],[aria-label="Export"]').count()
    page.locator('[data-pane=chat]').click()
    page.locator('[data-git]').click()
    assert page.evaluate('calls.slice(-2)') == [[key, {'project':'two','readOnly':True}] for key in ('chat','git')]
    search.press('Control+k')
    for term, selector in [('export','[data-cmd^="export."]'), ('settings','[data-cmd="app.settings"]')]:
        query.fill(term)
        assert not page.locator(selector).count()
    query.fill('chat')
    expect(page.locator('[data-cmd="view.chat"]')).to_be_visible()
    page.evaluate("mount('two', {features:{builtinAgent:false,builtinGit:false,export:false}})")
    expect(page.locator('[data-cmd="view.chat"],[data-pane=chat],[data-git]')).to_have_count(0)
    assert requests == [('GET','health'), ('GET','projects/two/files')], requests
    stop()
    start('{...callbacks,features:{git:false,agent:false}}')
    expect(page.locator('[aria-label="Export"]').first).to_be_visible()
    assert not page.locator('[data-git], [data-pane=chat], .composer-card, .chat-pane').count()
    assert requests == [('GET','health'), ('GET','projects/two/files'), ('GET','render')], requests
    stop()
    caps = {}
    start('{features:{export:true}}')
    page.locator('[aria-label="Export"]').click()
    expect(page.locator('.menu')).to_contain_text('PNG image')
    expect(page.locator('.menu')).not_to_contain_text('.zip')
    expect(page.locator('.menu')).not_to_contain_text('Import')
    page.keyboard.press('Escape')
    search.press('Control+k')
    query.fill('export')
    expect(page.locator('[data-cmd="export.png"]')).to_be_visible()
    assert not page.locator('[data-cmd="export.project"]').count()
    with page.expect_download() as download:
        page.locator('[data-cmd="export.png"]').click()
    assert download.value.suggested_filename.endswith('.png')
    assert requests == [('GET','health'), ('GET','projects/two/files')], requests
    stop()
    assert not errors, errors
    browser.close()
    print('React host OK')
