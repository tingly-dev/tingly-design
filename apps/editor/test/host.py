"""Run against the editor Vite dev server, no Design server or Portal."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's folder out
from stable import shield

runtime = Path(__file__).resolve().parents[3] / 'packages/sandbox/dist/runtime.js'
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    shield(page, sys.argv[1])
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
        if path == 'projects/two/archive?journal=0&systems=0' and caps.get('archive'):
            return route.fulfill(body=b'zip', content_type='application/zip')
        if path == 'archive?file=a%20b.zip' and caps.get('importArchive') and caps.get('write'):
            assert req.method == 'POST' and req.post_data_buffer == b'raw' and req.headers['content-type'] == 'application/zip'
            return route.fulfill(json={'name':'actual-2','systems':[], 'notes':[
                {'key':'archiveJournalSkipped'}, {'key':'archiveSystemsSkipped'}, {'key':'archiveFilesSkipped','params':{'count':7}}]})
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
    page.wait_for_function('typeof window.mount === "function"')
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
    # No agent or write capability. A simulated host can read a target, not execute it.
    page.evaluate("""() => {
      window.contextRef = {current:null};
      window.inspectProject = p => mount(p, {contextRef, features:{agent:false}});
      inspectProject('inspect-a');
    }""")
    expect(text).to_have_text('inspect-a')
    assert page.evaluate('!!contextRef.current'), 'missing read-only context reader'
    text.click()
    page.wait_for_function('contextRef.current.read()?.pointed?.tag === "p"')
    snap = page.evaluate('contextRef.current.read()')
    assert snap['project'] == 'inspect-a' and snap['readOnly'] and snap['file'] == 'A.dc.html'
    assert snap['version'] == '1' and 'inspect-a' in snap['pointed']['snippet']
    page.evaluate("""() => {
      window.received = [];
      window.mockRun = lease => {
        const controller = new AbortController(), target = lease.read();
        return {stop: () => controller.abort(), finish: () => {
          if (!lease.signal.aborted && !controller.signal.aborted) received.push(target.project);
        }};
      };
      window.lateFile = emitFile;
      window.oldLease = contextRef.current;
      window.firstRun = mockRun(oldLease);
      inspectProject('inspect-b');
    }""")
    expect(text).to_have_text('inspect-b')
    assert page.evaluate('oldLease.signal.aborted && oldLease.read() === null')
    assert page.evaluate('contextRef.current.read().pointed') is None
    assert page.evaluate("""() => {
      const cancelled = mockRun(contextRef.current), live = mockRun(contextRef.current);
      cancelled.stop(); firstRun.finish(); cancelled.finish(); live.finish(); return received;
    }""") == ['inspect-b']
    page.evaluate("lateFile('<x-dc><p>stale</p></x-dc>')")
    assert page.evaluate('contextRef.current.read().version') == '1'
    page.evaluate("emitFile('<x-dc><p>external</p></x-dc>')")
    expect(text).to_have_text('external')
    assert page.evaluate('contextRef.current.read().version') == '2'
    assert [(method,path) for method,path in requests if 'inspect-' in path] == [
        ('GET','projects/inspect-a/files'), ('GET','projects/inspect-b/files')]
    page.evaluate('mount(null)')
    expect(page.locator('.app')).to_have_count(0)
    assert page.evaluate('contextRef.current === null')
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
    assert not page.locator('.pmenu, [data-git], [data-pane=chat], .syncchip').count()
    # the one Files tab (tree, then the file's source) is part of every canvas's right column, hosted or not
    expect(page.locator('[data-tab=files]')).to_have_count(1)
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
    def show_inspector():
        if not page.locator('.panel').count():
            page.locator('[data-pane=inspector]').click()
        expect(page.locator('.panel [data-tab=props]')).to_be_visible()
    # a host that keeps the chat gets no built-in Agent tab in the right column
    show_inspector()
    assert not page.locator('[data-tab=chat]').count()
    stop()
    # The built-in agent: the conversation is the right column's Agent tab, beside the inspector's own tabs.
    caps = {'agent': True, 'write': True}
    start()
    show_inspector()
    expect(page.locator('.panel [data-tab=chat]')).to_have_count(1)
    page.locator('.panel [data-tab=chat]').click()
    expect(page.locator('.panel.chat-pane .chat-composer')).to_be_visible()
    assert page.locator('.panel.chat-pane [aria-selected=true]').get_attribute('data-tab') == 'chat'
    page.locator('.chat-composer textarea:not([aria-hidden])').fill('half a request')
    page.locator('.panel [data-tab=props]').click()
    expect(page.locator('.chat-pane')).to_have_count(0)
    expect(page.locator('.prompt:not(.chat-composer) textarea:not([aria-hidden])')).to_have_value('half a request')
    page.locator('[data-pane=chat]').click()
    expect(page.locator('.chat-composer textarea:not([aria-hidden])')).to_have_value('half a request')
    stop()
    # Host-only actions, even on a full backend with a remembered open conversation.
    caps = {'agent': True, 'git': True, 'export': True}
    page.evaluate("localStorage.setItem('dc.chat','1')")
    start('{...callbacks,features:{builtinAgent:false,builtinGit:false,export:false}}')
    assert not page.locator('.chat-pane,.composer-card,[data-pane=review],[aria-label="Export A"],[aria-label="Export"]').count()
    show_inspector()
    assert not page.locator('[data-tab=chat]').count()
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
    show_inspector()
    assert not page.locator('[data-tab=chat]').count()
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
    caps = {'archive': True, 'archiveFull': False, 'importArchive': True, 'write': False, 'export': False}
    start('{features:{export:true}}')
    page.locator('[aria-label="Export"]').click()
    menu = page.locator('.menu')
    expect(menu).to_contain_text('Project files only (.zip)')
    expect(menu).not_to_contain_text('Whole project')
    expect(menu).not_to_contain_text('Claude Design package')
    with page.expect_download() as download:
        menu.get_by_text('Project files only (.zip)').click()
    assert download.value.suggested_filename == 'two-files.zip'
    search.press('Control+k')
    query.fill('export')
    with page.expect_download() as download:
        page.locator('[data-cmd="export.project"]').click()
    assert download.value.suggested_filename == 'two-files.zip'
    assert page.evaluate("""async () => {
        const {api,canCallApi} = await import('/src/api.ts');
        const blocked = await Promise.allSettled([api.archive('two',true),api.importArchive(new File([], 'x.zip'))]);
        return !canCallApi('importArchive') && blocked.every(r => r.status === 'rejected');
    }""")
    assert requests == [('GET','health'), ('GET','projects/two/files')] + [('GET','projects/two/archive?journal=0&systems=0')]*2, requests
    stop()
    # A host page renderer (Go Options.Pages) opts in to the script API for one mount only.
    caps = {}
    start('{features:{topBar:true}}')
    assert not page.evaluate('window.tinglyDesign'), 'script API installed without opt-in'
    stop()
    start('{features:{topBar:true,headless:true}}')
    page.wait_for_function('!!window.tinglyDesign')
    items = page.evaluate('tinglyDesign.exports()')
    assert any(i['id'] == 'png' and not i['disabled'] for i in items), items
    got = page.evaluate('''async () => {
        const r = await tinglyDesign.run('png');
        return {errors: r.errors, files: r.files.map(f => [f.name, f.type, atob(f.data).startsWith('\\x89PNG')])};
    }''')
    assert not got['errors'] and len(got['files']) == 1 and got['files'][0][0].endswith('.png') and got['files'][0][2], got
    assert not page.locator('.toast').count()
    stop()
    assert not page.evaluate('window.tinglyDesign'), 'script API outlived its mount'
    caps = {'write': True, 'importArchive': True}
    start()
    for lang in ['en', 'zh']:
        name, success, history, systems, files = page.evaluate('lang => importZip(lang)', lang)
        assert name == 'actual-2' and name in success
        assert '7' in files and all('archive' not in text for text in [history, systems, files])
        if lang == 'en':
            assert 'change log' in history and 'design system' in systems and 'skipped' in files
            english = [history, systems, files]
        else:
            assert all(a != b for a, b in zip(english, [history, systems, files]))
    stop()
    # The host's theme lands on the editor's root and portals, never on the host's <html>; a named token wins.
    look = '''() => { const r = document.querySelector('[data-design-editor]'), p = document.querySelector('[data-design-portals]');
        return { scheme: r.dataset.scheme ?? null, panel: getComputedStyle(r).getPropertyValue('--panel').trim(), accent: r.style.getPropertyValue('--accent'),
          portal: p?.dataset.scheme ?? null, html: document.documentElement.dataset.scheme ?? null, htmlStyle: document.documentElement.style.cssText }; }'''
    start("{theme:'dark',tokens:{accent:'#e11d48'}}")
    dark = page.evaluate(look)
    assert dark['scheme'] == 'dark' and dark['portal'] == 'dark' and dark['panel'] not in ('#ffffff', '') and dark['accent'] == '#e11d48', dark
    assert dark['html'] is None and '--panel' not in dark['htmlStyle'], dark
    page.evaluate("mount('two', {theme:'light'})")
    expect(page.locator('[data-design-editor]')).to_have_attribute('data-scheme', 'light')
    stop()
    start()
    assert page.evaluate(look)['scheme'] is None
    stop()
    assert not errors, errors
    browser.close()
    print('React host OK')
