"""Run against a fresh, disposable preview only: this changes cover's heading."""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

origin = sys.argv[1].rstrip('/')
assert urlsplit(origin).hostname == '127.0.0.1'
errors = []
seen = set()


def response(r):
    path = urlsplit(r.url).path
    seen.add(path)
    if r.status >= 400:
        errors.append((r.status, path))


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    page.on('response', response)
    page.on('pageerror', lambda e: errors.append(e.name))
    page.on('console', lambda m: errors.append('console error') if m.type == 'error' else None)
    nav = page.locator('#studio > nav')
    frame = page.frame_locator('iframe[title="Main"]')
    heading = frame.locator('h1')

    def check(project, text):
        expect(page).to_have_url(f'{origin}/content#{project}')
        expect(nav).to_be_visible()
        expect(heading).to_have_text(text)
        expect(page.locator('.launcher,.topbar,.agent-dock,.request-bar')).to_have_count(0)

    page.goto(origin + '/content#cover')
    check('cover', 'Before')
    heading.dblclick()
    page.wait_for_timeout(300)  # Allow the sandbox to hand editing focus to the host.
    with page.expect_response(lambda r: r.request.method == 'PUT' and '/cover/file?' in r.url) as save:
        page.keyboard.type('After')
        page.keyboard.press('Control+Enter')
    assert save.value.ok
    page.reload()
    check('cover', 'After')
    nav.locator('[href="#poster"]').click()
    check('poster', 'Poster')
    image = frame.locator('img[alt="Sample"]')
    expect(image).to_be_visible()
    assert image.evaluate('async img => { await img.decode(); return img.naturalWidth === 1 }')
    nav.locator('[href="#content"]').click()
    expect(page.locator('[data-design-editor], iframe')).to_have_count(0)
    expect(page.locator('article')).to_be_visible()
    nav.locator('[href="#cover"]').click()
    check('cover', 'After')
    assert '/design/sandbox/runtime.js' in seen
    assert '/design/api/projects/poster/raw/assets/pixel.png' in seen
    assert not errors, errors
    print('PASS', browser.version, sorted(seen))
    browser.close()
