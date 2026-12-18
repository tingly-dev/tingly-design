"""Run on the preview-only host built by SDK_CARDS_OUT=... node scripts/check-sdk.mjs."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

host = Path(sys.argv[1])
fixtures = {
    'design': 'tingly-box-console-canvas', 'slides': 'tingly-design-intro-slides',
    'motion': 'tingly-design-motion', 'docs': 'tingly-design-guide-doc',
    'dashboard': 'tingly-box-usage-dashboard', 'design-system': 'tingly-design-system',
}
html = """<!doctype html><style>
body{margin:0;padding:20px;background:#eceef2;color:#324065;font:14px/1.5 system-ui}
main{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
article{aspect-ratio:16/9;min-width:0;overflow:hidden;background:white;border-radius:10px}
iframe{max-width:100%}.page, .lp-doc, .lp-mini, .lpreview{display:none}
</style><main></main><script type=module src=/cards.js></script>"""
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 1170, 'height': 480})
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def handle(route):
        url = route.request.url
        requests.append(url)
        if url == 'https://host.test/?token=private':
            route.fulfill(body=html, content_type='text/html')
        elif url.startswith('https://host.test/') and url.endswith('.js') and (host / url.split('/')[-1]).is_file():
            route.fulfill(path=host / url.split('/')[-1], content_type='application/javascript')
        else:
            route.abort()

    page.route('**/*', handle)
    page.goto('https://host.test/?token=private')
    before = page.evaluate('document.head.innerHTML')
    page.evaluate('render([{kind:"slides", name:"old", preview:{kind:"slides"}}])')
    page.get_by_text('empty').wait_for()
    assert not any('preview-' in url for url in requests)
    cards = []
    for kind, name in fixtures.items():
        root = Path('projects') / name
        files = {str(f.relative_to(root)): f.read_text() for pattern in
                 ('*.json', '*.dc.html', 'slides/*.html', 'scenes/*.html', 'datasets/*.json', 'tabs/*.md')
                 for f in root.glob(pattern) if not f.name.startswith('.')}
        data = page.evaluate('([k,f]) => projectPreviewFromFiles(k,f)', [kind, files])
        assert data and data['kind'] == kind, kind
        cards.append(dict(kind=kind, name=name, preview=data))
    page.evaluate('render', cards)
    page.wait_for_function('document.querySelectorAll("iframe").length === 3')
    assert 'Team settings' in page.locator('iframe').first.get_attribute('srcdoc')
    assert 'empty' not in page.locator('main').inner_text()
    assert page.locator('article').count() == 6
    assert page.evaluate('getComputedStyle(document.body).color') == 'rgb(50, 64, 101)'
    assert page.evaluate('document.head.innerHTML') == before
    assert page.evaluate('document.elementFromPoint(80,80).tagName') == 'ARTICLE'
    if len(sys.argv) > 2:
        page.locator('main').screenshot(path=sys.argv[2])
    page.set_viewport_size({'width': 720, 'height': 600})
    page.wait_for_function('document.querySelector("iframe").getBoundingClientRect().width < 220')
    source = """<section onclick="alert(1)">Safe<script>parent.postMessage(1,'*')</script>
    <img src="https://invalid.test/missing?token=private"><iframe src="/embed"></iframe>
    <meta http-equiv=refresh content="0;url=/bad"><style>@import '/x';</style>
    <a href="/bad" style="background:url(/secret)">Link</a></section>"""
    page.evaluate('() => { window.messages=[]; window.onmessage=e=>window.messages.push(e.data) }')
    page.evaluate('s=>render([{name:"new",kind:"slides",preview:{kind:"slides",cover:{source:s}}}])', source)
    page.wait_for_function('document.querySelector("iframe")?.srcdoc.includes("Safe")')
    frame = page.locator('iframe')
    assert frame.get_attribute('sandbox') == '' and frame.get_attribute('referrerpolicy') == 'no-referrer'
    assert all(x not in frame.get_attribute('srcdoc') for x in ['private', '<script', 'onclick', '/bad', '/secret', '/embed'])
    page.frame_locator('iframe').get_by_text('Safe').wait_for()
    assert page.evaluate('window.messages') == [], page.evaluate('window.messages')
    assert not errors and all(url.startswith('https://host.test/') and url.endswith('.js') for url in requests[1:]), (requests, errors)
    print('six sample projects, host styles, resize, clicks, inert frame, requests:', requests[1:])
    browser.close()
