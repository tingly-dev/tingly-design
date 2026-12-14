"""SDK_CREATE_SERVER=<td-server executable> node scripts/check-sdk.mjs (after bundle)."""
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def check(page, url, projects):
    errors, calls = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: calls.append((r.method, r.url, r.post_data_json if r.url.endswith('/api/projects') else None)))
    page.route(url + '/', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><html lang="fr"><link rel="stylesheet" href="/create.css"><button id="host" class="btn" style="font-size:25px">Host</button><div id="slot"></div><script type="module" src="/create.js"></script>'))
    for ext, mime in [('js', 'text/javascript'), ('css', 'text/css')]:
        page.route(url + '/create.' + ext, lambda r, *, typ=mime: r.fulfill(path='dist/' + r.request.url.split('/')[-1], content_type=typ))
    page.goto(url + '/')
    page.wait_for_function('typeof window.show === "function"')
    page.set_default_timeout(5000)
    dialog = page.locator('[data-design-portals] [role=dialog]')
    button = dialog.locator('[type=submit]')
    title = dialog.locator('input').first
    host = page.locator('#host')
    def done(name):
        expect(page.locator('body')).to_have_attribute('data-done', name)
        expect(page.locator('[data-design-portals], [data-design-editor]')).to_have_count(0)
        expect(host).to_be_focused()
    host.focus()
    for i, kind in enumerate(['design', 'slides', 'motion', 'docs', 'design-system', 'dashboard']):
        name = str(uuid4())
        language = 'zh' if i % 2 else 'en'
        page.evaluate('p => show(p)', dict(initialKind=kind, projectName=name, language=language))
        expect(dialog.locator('[data-kind][aria-checked=true]')).to_have_attribute('data-kind', kind)
        expect(dialog).to_have_attribute('aria-label', 'New project' if language == 'en' else '\u65b0\u5efa\u9879\u76ee')
        expect(dialog.locator('.loc,.tpl,[data-git],.looks')).to_have_count(0)
        expect(dialog.locator('.nopts')).to_have_count(int(kind == 'dashboard'))
        expect(host).to_have_css('font-size', '25px')
        assert page.evaluate('document.documentElement.lang === "fr" && !document.body.style.overflow && !document.querySelector("#host").hasAttribute("aria-hidden")')
        assert dialog.evaluate('e => getComputedStyle(e).getPropertyValue("--canvas").trim().length > 0')
        title.fill('Team demo')
        if i < 3:
            if os.getenv('SDK_CREATE_SHOTS') and i < 2:
                page.wait_for_timeout(300)
                page.screenshot(path=Path(os.environ['SDK_CREATE_SHOTS']) / f'create-{language}.png')
            dialog.locator('[data-group=custom]').click()
            w, h = dialog.locator('.szcustom input').all()
            for bad in ['0', '7681', '1.5', '-2', '10000']:
                w.fill(bad)
                expect(button).to_be_disabled()
            w.fill('1')
            h.fill('7680')
        else:
            expect(dialog.locator('.sizes')).to_have_count(0)
        button.click()
        done(name)
        assert (projects / name).is_dir()
        assert calls[-1] == ('POST', url + '/design/api/projects', dict(name=name, title='Team demo', kind=kind, **({'size': [1, 7680]} if i < 3 else {})))
    assert not [r for r in calls if r[0] == 'GET' and '/api/' in r[1] and not r[1].endswith('/health')]
    # An optional upload fails after a real create: retry only the import.
    dashboard = str(uuid4())
    page.evaluate('p => show(p)', dict(initialKind='dashboard', projectName=dashboard))
    file = dialog.locator('input[type=file]')
    file.set_input_files(dict(name='table.csv', mimeType='text/csv', buffer=b'name,count\na,3\n'))
    expect(dialog.locator('.nopt-file .hint')).to_be_visible()
    page.route('**/assets?*', lambda r: r.fulfill(status=500, json={'error': 'upload-error'}), times=1)
    button.click()
    expect(dialog.locator('[role=alert]')).to_contain_text('upload-error')
    expect(dialog.get_by_text('Retry', exact=True)).to_be_visible()
    assert (projects / dashboard).is_dir()
    dialog.get_by_text('Retry', exact=True).click()
    done(dashboard)
    assert (projects / dashboard / 'datasets/table.json').is_file()
    assert (projects / dashboard / 'data/table.csv').is_file()
    assert sum(method == 'POST' and body and body['name'] == dashboard or False for method, _, body in calls) == 1
    page.route(url + '/design/api/health', lambda r: r.fulfill(json={'backendCapabilities': {'createProject': True, 'write': True}}), times=1)
    page.evaluate('show({initialKind:"dashboard"})')
    title.wait_for()
    expect(dialog.locator('.nopts')).to_have_count(0)
    page.keyboard.press('Escape')
    done('cancel')
    page.evaluate('show({})')
    dialog.locator('[data-kind=docs]').click()
    title.fill('Team demo')
    leaf = dialog.locator('.folder input')
    leaf.fill('../no')
    expect(button).to_be_disabled()
    leaf.fill(name)
    expect(button).to_be_disabled()
    leaf.fill('another')
    route = url + '/design/api/projects'
    page.route(route, lambda r: r.fulfill(status=409, json={'error': 'retry-me'}), times=1)
    button.click()
    expect(dialog.locator('[role=alert]')).to_contain_text('retry-me')
    expect(title).to_have_value('Team demo')
    page.route(route, lambda r: r.fulfill(json={'ok': True, 'name': 'actual-name'}), times=1)
    button.click()
    done('actual-name')
    page.evaluate('show({})')
    title.wait_for()
    page.keyboard.press('Escape')
    done('cancel')
    page.route(url + '/design/api/health', lambda r: r.fulfill(json={'backendCapabilities': {'createProject': True}}))
    page.evaluate('show({})')
    expect(dialog.locator('[role=alert]')).to_be_visible()
    expect(button).to_have_count(0)
    page.keyboard.press('Escape')
    done('cancel')
    assert not errors, errors
    print('Packaged dialog: six Go creations, validation, isolation, retry and cancellation passed')


with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        addr = '127.0.0.1:' + str(sock.getsockname()[1])
    server = subprocess.Popen([sys.argv[1], '-addr', addr], env=dict(os.environ, DC_PROJECTS=directory, DC_BASE_PATH='/design', DC_API_TOKEN=''))
    try:
        browser = pw.chromium.launch()
        check(browser.new_page(), 'http://' + addr, Path(directory))
        browser.close()
    finally:
        server.terminate()
        server.wait()
