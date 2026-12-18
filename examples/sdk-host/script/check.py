"""Run against a disposable preview only: this edits cover twice."""
from collections import Counter
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

origin = sys.argv[1].rstrip('/')
assert urlsplit(origin).hostname == '127.0.0.1'
output = Path(sys.argv[2]) if len(sys.argv) > 2 else None
if output:
    output.mkdir(parents=True, exist_ok=True)


def scenario(browser, mode, before, after=None):
    page = browser.new_page(color_scheme='light', locale='en-US', viewport={'width': 1440, 'height': 900})
    page.set_default_timeout(6000)
    errors = []
    seen = set()
    calls = Counter()
    health = {}
    url = origin + '/content' + ('?workspace=' + mode if mode else '')

    def request(r):
        path = urlsplit(r.url).path
        if r.url.startswith('http') and not r.url.startswith(origin + '/'):
            errors.append(('external', path))
        if path.startswith('/design/api/'):
            calls[r.method, path.removeprefix('/design/api/')] += 1

    def response(r):
        path = urlsplit(r.url).path
        seen.add(path)
        if r.status >= 400:
            errors.append((r.status, path))
        if path == '/design/api/health' and not health:
            health.update(r.json())

    page.on('request', request)
    page.on('response', response)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    nav = page.locator('#studio > nav')
    frame = page.frame_locator('iframe[title="Main"]')
    heading = frame.locator('h1')
    bar = page.locator('.topbar')
    dialog = page.locator('#studio dialog')

    def check(project, text):
        expect(page).to_have_url(f'{url}#{project}')
        expect(nav).to_be_visible()
        expect(page.locator('[data-design-editor]')).to_have_count(1)
        expect(heading).to_have_text(text)
        expect(bar).to_have_count(int(bool(mode)))
        expect(page.locator('.launcher')).to_have_count(0)

    def shot(label):
        if output:
            page.screenshot(path=output / f'studio-{backend}-{label}.png')

    if not mode:
        # Pause the real response: an editor that hasn't opened must not own keys.
        pending = []
        page.route('**/api/projects/cover/files', lambda route: pending.append(route), times=1)
    page.goto(url + '#cover')
    if not mode:
        loading = page.locator('[data-design-editor] .project-loading')
        expect(loading).to_be_visible()
        assert loading.evaluate("el => el.dispatchEvent(new KeyboardEvent('keydown', "
                                "{key: '?', bubbles: true, cancelable: true}))"), 'loading consumed ?'
        pending.pop().continue_()
    check('cover', before)
    backend = 'go' if health['basePath'] == '/td' else 'node'
    assert backend == os.environ.get('CHECK_BACKEND', backend)
    print(backend, mode or 'bare', health['version'], health.get('backendCapabilities', 'legacy'), flush=True)
    if after:
        heading.dblclick()
        page.wait_for_timeout(300)  # Sandbox hands off editing focus.
        with page.expect_response(lambda r: r.request.method == 'PUT' and '/cover/file?' in r.url) as save:
            page.keyboard.type(after)
            page.keyboard.press('Control+Enter')
        assert save.value.ok
        page.reload()
        check('cover', after)
        shot(mode or 'bare')

    actions = mode.startswith('host')
    native_agent = backend == 'node' and actions
    agent_reads = {'conversation', 'transcript', 'references', 'image-gen'}
    if native_agent:
        expect(page.locator('.composer-card')).to_be_visible()
        draft = page.locator('.composer-card textarea:visible')
        draft.fill('Unsent draft')
        for op in agent_reads:
            assert calls['GET', 'projects/cover/' + op] == calls['GET', 'projects/cover/files'], op
    else:
        expect(page.locator('.composer-card, .agent-dock')).to_have_count(0)
    if mode in ('folder', 'versions'):
        label = 'Open a folder…' if mode == 'folder' else 'Version history…'
        button = bar.locator('.pmenu button')
        expect(button).to_have_accessible_name(label)
        button.click()
        menu = page.get_by_role('menu')
        expect(menu).to_have_accessible_name(label)
        expect(menu.get_by_text(label)).to_be_visible()
        expect(menu.get_by_text('Open another project…')).to_have_count(0)
        shot(mode)
        page.keyboard.press('Escape')
        if mode == 'versions':
            # Real writable Node, no host Git callback. Inspect, never submit.
            bar.locator('.syncchip').click()
            page.locator('[data-jtab=stages]').click()
            page.locator('[data-commit]').click()
            expect(page.locator('.commit-where[data-state=new]')).to_be_visible()
            shot('commit-preview')
            page.keyboard.press('Escape')
    elif mode:
        startup = calls.copy()
        print('before toolbar', sorted(startup.items()), flush=True)
        chat = bar.locator('[data-pane=chat]')
        git = bar.locator('[data-git]')
        switch = bar.locator('.pmenu button').last
        home = bar.locator('.pmenu button').first
        if actions:
            mount = page.locator('[data-design-editor]').element_handle()
            probes = calls['GET', 'health']
            git.click()
            expect(dialog).to_contain_text('Studio · cover · Editable · #1')
            expect(dialog.locator('h2')).to_have_text('Git')
            if 'deny' in mode:
                expect(dialog).to_contain_text('Access denied')
            else:
                shot('git')
            dialog.get_by_text('Close').click()
            chat.click()
            expect(dialog).to_contain_text('Editable · #2')
            expect(dialog.locator('h2')).to_have_text('Conversation')
            dialog.get_by_text('Close').click()
            assert mount.evaluate('el => el.isConnected') and probes == calls['GET', 'health']
        else:
            expect(chat).to_have_count(0)
            expect(git).to_have_count(0)
            shot(mode)
        for query, command, title, enabled in (
            ('conversation', 'view.chat', 'Conversation', actions),
            ('git', 'project.git', 'Git', actions),
            ('folder', 'project.folder', 'Studio folder', mode != 'backend'),
            ('another project', 'project.switch', 'Choose project', True),
        ):
            bar.locator('[data-search]').focus()
            page.keyboard.press('Control+k')
            page.locator('.search-input').fill(query)
            cmd = page.locator(f'[data-cmd="{command}"]')
            if enabled:
                expect(cmd).to_be_visible()
            else:
                expect(cmd).to_have_count(0)
            if actions:
                expect(cmd).to_have_attribute('aria-selected', 'true')
                page.keyboard.press('Enter')
                expect(dialog.locator('h2')).to_have_text(title)
                dialog.get_by_text('Close').click()
                expect(dialog).to_have_count(0)
            else:
                page.keyboard.press('Escape')
        expect(switch).to_have_accessible_name('Switch project')
        switch.click()
        menu = page.get_by_role('menu')
        expect(menu).to_be_visible()
        folder = menu.get_by_text('Open a folder…')
        if mode == 'backend':
            expect(folder).to_have_count(0)
            page.keyboard.press('Escape')
        else:
            folder.click()
            expect(menu).to_be_hidden()
            expect(dialog.locator('h2')).to_have_text('Studio folder')
            dialog.get_by_text('Close').click()
        expect(page.locator('.chat-pane, .chat-composer')).to_have_count(0)
        if native_agent:
            expect(draft).to_have_value('Unsent draft')
            draft.fill('')
        expect(page.locator('[data-commit], .lcommit, [data-jump]')).to_have_count(0)
        extra = calls - startup
        print('toolbar + palette delta', sorted(extra.items()), flush=True)
        # Legacy Node refreshes file search when opening Ctrl+K, not project discovery.
        assert all(backend == 'node' and key == ('GET', 'projects/cover/entries') for key in extra), extra
        if mode == 'host':
            switch.click()
            menu.get_by_text('Open another project…').click()
            expect(menu).to_be_hidden()
            expect(dialog.locator('h2')).to_have_text('Choose project')
            dialog.locator('a[href="#poster"]').click()
    if after:
        if not mode:
            nav.locator('[href="#poster"]').click()
        check('poster', 'Poster')
        # Host navigation never owns an editor shortcut. The stage still does,
        # even without the shared top bar, and unmount removes the dialog.
        nav.locator('[href="#cover"]').press('Control+k')
        expect(page.locator('.search-input')).to_have_count(0)
        stage = page.locator('[data-design-editor] .stage').first
        stage.dispatch_event('keydown', {'key': 'k', 'ctrlKey': True})
        expect(page.locator('.search-input')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('.search-input')).to_have_count(0)
        image = frame.locator('img[alt="Sample"]')
        expect(image).to_be_visible()
        assert image.evaluate('async img => { await img.decode(); return img.naturalWidth === 1 }')
        if mode:
            home.click()
        else:
            page.locator('.stage').first.dispatch_event('keydown', {'key': '?'})
            expect(page.locator('.shortcutsdlg')).to_be_visible()
            page.evaluate("location.hash = 'content'")
        expect(page).to_have_url(url + '#content')
        expect(page.locator('[data-design-editor], iframe, .topbar, .shortcutsdlg, .search-input')).to_have_count(0)
        expect(page.locator('article')).to_be_visible()
        nav.locator('[href="#cover"]').click()
        check('cover', after)
        assert '/design/sandbox/runtime.js' in seen
        assert calls['GET', 'projects/poster/raw/assets/pixel.png']
    expect(page.locator('.chat-pane, .chat-composer')).to_have_count(0)
    print('requests', sorted((m, path, count) for (m, path), count in calls.items()), flush=True)
    for method, path in calls:
        if backend == 'go':
            assert path == 'health' or path in {f'projects/{p}/{op}' for p in ('cover', 'poster')
                for op in ('events', 'files', 'file', 'raw/assets/pixel.png')}, path
        if path.split('/')[-1] in agent_reads:
            assert native_agent and method == 'GET', path
        if mode == 'versions' and path in ('projects/cover/git', 'projects/cover/git/stages'):
            assert method == 'GET'
            continue
        assert not any(part in path.split('/') for part in ('git', 'delegate', 'agent')), path
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    print('Chromium', browser.version)
    scenario(browser, '', 'Before', 'After')
    scenario(browser, 'host', 'After', 'Saved in Studio')
    scenario(browser, 'host&deny', 'Saved in Studio')
    scenario(browser, 'disabled', 'Saved in Studio')
    if os.environ.get('CHECK_BACKEND') == 'go':
        scenario(browser, 'backend', 'Saved in Studio')
        scenario(browser, 'folder', 'Saved in Studio')
    elif os.environ.get('CHECK_BACKEND') == 'node':
        scenario(browser, 'versions', 'Saved in Studio')
    browser.close()
    print('PASS')
