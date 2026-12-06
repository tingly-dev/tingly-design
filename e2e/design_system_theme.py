"""End-to-end checks for one design system driving docs, slides and canvas (.design/design-system-unified.md):
install one system into all three, apply its light theme, change the source's ink, accent, body face and hosted
face, see "the source has changed", sync, and check that the token-derived values and faces follow while a colour
someone changed by hand stays; the doc's Markdown files are untouched and its page and HTML export read the same
look; Undo puts the tokens and the canvasses back; a system that leaves roles out keeps the old values and says
which; a deleted source is reported and nothing is blanked.
Run with `pnpm dev` up: python3 e2e/design_system_theme.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, asyncio, json, shutil, time, urllib.request
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out') + '/'
CHROME = os.environ.get('DC_CHROME')

SRC = 'e2e-ds-theme-src'
PARTIAL = 'e2e-ds-theme-partial-src'
CANVAS = 'e2e-ds-theme-canvas'
DECK = 'e2e-ds-theme-deck'
DOC = 'e2e-ds-theme-doc'
PARTIAL_CANVAS = 'e2e-ds-theme-partial-canvas'
NAMES = [SRC, PARTIAL, CANVAS, DECK, DOC, PARTIAL_CANVAS]

NS = 'e2etheme'
PARTIAL_NS = 'e2epartial'
GREEN = '#0f766e'
ORANGE = '#ff6b35'
MANUAL = '#2563eb'
FONT1 = 'Verdana, sans-serif'
FONT2 = 'Helvetica, sans-serif'
HOSTED1 = 'E2E Inter'
HOSTED2 = 'E2E Inter Tight'

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

def path(p, *f): return os.path.join(REPO, 'projects', p, *f)
def write(p, rel, text):
    full = path(p, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, 'w', encoding='utf-8').write(text)
def src(p, rel): return open(path(p, rel), encoding='utf-8').read()
def idx(p, rel): return json.loads(src(p, rel))
def drop(p): shutil.rmtree(path(p), ignore_errors=True)

DS_INDEX = {'v': 3, 'layout': 'files', 'title': 'E2E Theme DS', 'namespace': 'E2ETheme', 'libraries': [], 'sections': {}, 'groups': [], 'assetGroups': {}, 'blobs': {}, 'docs': {'readme': 'project/README.md', 'sections': []}}

def tokens_v1():
    return {
        'name': 'E2E Theme DS',
        'color': {
            'themes': [{'id': 'light', 'name': 'Light'}, {'id': 'dark', 'name': 'Dark'}],
            'tokens': [
                {'name': 'paper', 'value': {'light': '#f7f7f4', 'dark': '#111317'}},
                {'name': 'surface', 'value': {'light': '#ffffff', 'dark': '#1a1d23'}},
                {'name': 'line', 'value': {'light': '#e5e5e0', 'dark': '#2b2f37'}},
                {'name': 'ink', 'value': {'light': '#16181d', 'dark': '#eceef2'}},
                {'name': 'ink-muted', 'value': {'light': '#4a4f5a', 'dark': '#a3a8b3'}},
                {'name': 'accent', 'value': {'light': GREEN, 'dark': '#2dd4bf'}},
            ],
        },
        'type': {
            'families': {'sans': FONT1, 'display': 'Georgia, serif'},
            'hosted': [{'family': HOSTED1, 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}],
        },
    }

def tokens_v2():
    t = tokens_v1()
    for c in t['color']['tokens']:
        if c['name'] == 'ink': c['value']['light'] = '#101216'
        if c['name'] == 'accent': c['value']['light'] = ORANGE
    t['type']['families'] = {'sans': FONT2, 'display': 'Times New Roman, serif'}
    t['type']['hosted'] = [{'family': HOSTED2, 'href': 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;700&display=swap'}]
    return t

def board(title, manual=True):
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{title}</title></head>
<body><x-dc>
<div style="width:400px;height:200px;background:#fdf2e9;color:#3b2a1a;font-family:Arial, sans-serif;padding:24px">
<b style="color:#c0392b">Accent</b>
{'<i style="color:' + MANUAL + '">Manual</i>' if manual else ''}
</div>
</x-dc></body></html>
"""

def slide(sid, text):
    return f"""<section id="{sid}" style="background:#fdf2e9;color:#3b2a1a;font-family:Arial, sans-serif;padding:100px">
<h1 style="color:#c0392b">{text}</h1><i style="color:{MANUAL}">manual</i>
</section>"""

def canvas_index(p, title, boards):
    return {'v': 3, 'title': title, 'boards': {f: {'x': i * 500, 'y': 0, 'w': 400, 'h': 200, 'title': f.replace('.dc.html', '')} for i, f in enumerate(boards)}, 'order': list(boards), 'notes': {}, 'pages': [], 'launch': {'view': 'canvas'}, 'designSystems': []}

def setup():
    for n in NAMES: drop(n)
    os.makedirs(path(SRC), exist_ok=True)
    write(SRC, 'design-system.json', json.dumps(DS_INDEX, indent=2))
    write(SRC, 'tokens.json', json.dumps(tokens_v1(), indent=2))
    os.makedirs(path(PARTIAL), exist_ok=True)
    write(PARTIAL, 'design-system.json', json.dumps({**DS_INDEX, 'title': 'E2E Partial', 'namespace': 'E2EPartial'}, indent=2))
    write(PARTIAL, 'tokens.json', json.dumps({
        'name': 'E2E Partial',
        'color': {'themes': [{'id': 'light', 'name': 'Light'}], 'tokens': [
            {'name': 'surface', 'value': '#f7f7f4'},
            {'name': 'ink', 'value': '#16181d'},
        ]},
        'type': {'families': {'sans': FONT1}},
    }, indent=2))
    os.makedirs(path(CANVAS), exist_ok=True)
    write(CANVAS, 'main.dc.html', board('Main'))
    write(CANVAS, 'other.dc.html', board('Other'))
    write(CANVAS, 'canvas.json', json.dumps(canvas_index(CANVAS, 'E2E Canvas', ['main.dc.html', 'other.dc.html']), indent=2))
    os.makedirs(path(DECK), exist_ok=True)
    write(DECK, 'slides/one.html', slide('one', 'One'))
    write(DECK, 'slides/two.html', slide('two', 'Two'))
    write(DECK, 'deck.json', json.dumps({'v': 4, 'title': 'E2E Deck', 'size': [1920, 1080], 'order': ['one', 'two'], 'sections': {}, 'faces': {}, 'designSystems': []}, indent=2))
    os.makedirs(path(DOC), exist_ok=True)
    write(DOC, 'tabs/one.md', '# Heading\n\nA [link](https://example.com) and running text.\n')
    write(DOC, 'doc.json', json.dumps({'title': 'E2E Doc', 'tabs': [{'id': 'one', 'title': 'One'}], 'settings': {'headingFont': 'sans', 'bodyFont': 'sans', 'width': 'standard', 'lang': 'en-US'}, 'designSystems': []}, indent=2))
    os.makedirs(path(PARTIAL_CANVAS), exist_ok=True)
    write(PARTIAL_CANVAS, 'main.dc.html', board('Partial'))
    write(PARTIAL_CANVAS, 'canvas.json', json.dumps(canvas_index(PARTIAL_CANVAS, 'E2E Partial Canvas', ['main.dc.html']), indent=2))

def install(p, **body):
    req = urllib.request.Request(BASE + f'/api/projects/{p}/design-systems', data=json.dumps(body).encode(), headers={'content-type': 'application/json'}, method='POST')
    return json.load(urllib.request.urlopen(req))

async def wait_for(pred, timeout=10.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if pred(): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    return False

async def open_theme(pg, name):
    await pg.goto(BASE + f'/?p={name}')
    await pg.wait_for_timeout(1500)
    await pg.get_by_role('tab', name='Theme').click()

async def sync_in_theme(pg):
    """Open the Design systems fold of the Theme tab and press Sync; waits for the state to say changed first."""
    details = pg.locator('.themetab .th-systems').first
    if not await details.evaluate('e => e.open'):
        await details.locator('summary').first.click()
    await expect(details.locator(f'[data-ds-state="changed"]')).to_have_count(1, timeout=10000)
    await details.locator(f'[data-ds-sync="{NS}"]').click()

async def main():
    setup()
    os.makedirs(OUT, exist_ok=True)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 950}, accept_downloads=True)
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and errs.append(m.text))
            await pg.goto(BASE + '/')
            await pg.locator('.lcard[data-project]').first.wait_for()
            for name in (CANVAS, DECK, DOC, PARTIAL_CANVAS):
                install(name, **{'from': SRC if name != PARTIAL_CANVAS else PARTIAL})

            # ---- apply the light theme to all three ----------------------------------------------------
            await open_theme(pg, CANVAS)
            await pg.locator(f'[data-theme-card="{NS}/light"]').click()
            check('a canvas takes the theme’s colours and type', await wait_for(lambda: GREEN in src(CANVAS, 'main.dc.html') and '#16181d' in src(CANVAS, 'main.dc.html') and FONT1 in src(CANVAS, 'main.dc.html')))
            check('a value someone set by hand is not a token and is left alone', MANUAL in src(CANVAS, 'main.dc.html'))
            frame = pg.frame_locator('.board .frame iframe').first
            await expect(frame.locator('head link[href*="fonts.googleapis.com"]')).to_have_count(1, timeout=10000)
            check('a canvas artboard frame loads the installed system’s typeface link', True)
            await pg.screenshot(path=OUT + 'ds-theme-canvas.png')

            await open_theme(pg, DECK)
            await pg.locator(f'[data-theme-card="{NS}/light"]').click()
            check('a deck takes the theme’s colours and type', await wait_for(lambda: GREEN in src(DECK, 'slides/one.html') and FONT1 in src(DECK, 'slides/one.html')))
            check('its typeface is registered as a face', await wait_for(lambda: any(v.get('family') == HOSTED1 for v in idx(DECK, 'deck.json').get('faces', {}).values())))
            await pg.screenshot(path=OUT + 'ds-theme-deck.png')

            await pg.goto(BASE + f'/?p={DOC}')
            await pg.locator('.docbody h1').wait_for()
            await pg.locator('[data-theme-button]').click()
            await pg.locator(f'[data-theme-card="{NS}/light"]').click()
            await expect(pg.locator('.docbody a').first).to_have_css('color', 'rgb(15, 118, 110)', timeout=10000)
            check('a doc wears the theme and its page takes the brand link colour', True)
            await pg.screenshot(path=OUT + 'ds-theme-doc.png')
            tabs_before = src(DOC, 'tabs/one.md')

            # ---- the source changes: ink, accent, body face and hosted face -----------------------------
            write(SRC, 'tokens.json', json.dumps(tokens_v2(), indent=2))

            await open_theme(pg, CANVAS)
            await expect(pg.locator(f'[data-ds="{NS}"] [data-ds-state="changed"]')).to_have_count(1, timeout=10000)
            check('the canvas says its source has changed', True)
            main_before_sync = src(CANVAS, 'main.dc.html')
            await sync_in_theme(pg)
            check('Sync rewrites the old token colours and face, and keeps the hand-set colour', await wait_for(lambda: ORANGE in src(CANVAS, 'main.dc.html') and '#101216' in src(CANVAS, 'main.dc.html') and FONT2 in src(CANVAS, 'main.dc.html') and MANUAL in src(CANVAS, 'main.dc.html')), src(CANVAS, 'main.dc.html'))
            check('the copy is the new tokens', await wait_for(lambda: ORANGE in src(CANVAS, f'ds/{NS}/tokens.json')))
            await expect(pg.frame_locator('.board .frame iframe').first.locator('head link[href*="Space+Grotesk"]')).to_have_count(1, timeout=10000)
            check('the frame now loads the new hosted face', True)
            await pg.locator('.toast button').filter(has_text='Undo').click()
            check('Undo puts the tokens and the artboards back', await wait_for(lambda: src(CANVAS, 'main.dc.html') == main_before_sync and GREEN in src(CANVAS, f'ds/{NS}/tokens.json')))
            # sync again for the remaining checks
            await pg.wait_for_timeout(1200)
            await sync_in_theme(pg)
            await wait_for(lambda: ORANGE in src(CANVAS, 'main.dc.html'))

            await open_theme(pg, DECK)
            await sync_in_theme(pg)
            check('a deck sync follows the same values', await wait_for(lambda: ORANGE in src(DECK, 'slides/one.html') and FONT2 in src(DECK, 'slides/one.html') and MANUAL in src(DECK, 'slides/one.html')))
            faces = idx(DECK, 'deck.json').get('faces', {})
            check('a deck drops the old copy’s face and registers the new one', any(v.get('family') == HOSTED2 for v in faces.values()) and not any(v.get('family') == HOSTED1 for v in faces.values()), json.dumps(faces))

            await pg.goto(BASE + f'/?p={DOC}')
            await pg.locator('.docbody h1').wait_for()
            await pg.locator('[data-theme-button]').click()
            await expect(pg.locator(f'[data-ds="{NS}"] [data-ds-state="changed"]')).to_have_count(1, timeout=10000)
            check('the doc says the source changed too', True)
            await pg.locator('.doctheme .th-systems > summary').first.click()
            await pg.locator(f'[data-ds-sync="{NS}"]').click()
            check('a doc syncs without rewriting its Markdown', await wait_for(lambda: ORANGE in src(DOC, f'ds/{NS}/tokens.json')) and src(DOC, 'tabs/one.md') == tabs_before)
            await expect(pg.locator('.docbody a').first).to_have_css('color', 'rgb(255, 107, 53)', timeout=10000)
            font = await pg.evaluate("getComputedStyle(document.querySelector('.docbody p')).fontFamily")
            check('the doc page follows the new tokens at once', 'Helvetica' in font, font)
            await pg.keyboard.press('Escape')

            # ---- the exports read the same look ---------------------------------------------------------
            async def export_html():
                await pg.locator('.dashbar button[aria-label="Import / Export"]').click()
                async with pg.expect_download() as dl:
                    await pg.get_by_role('menuitem', name='HTML page').first.click()
                return open(await (await dl.value).path(), encoding='utf-8').read()
            html = await export_html()
            check('the doc HTML export carries the synced colours and face', f'a{{color:{ORANGE}}}' in html and FONT2 in html, html[:300])

            await pg.goto(BASE + f'/?p={DECK}')
            await pg.wait_for_timeout(2500)
            deck_html = await export_html()
            check('the deck HTML export carries the synced colour and face', ORANGE in deck_html and FONT2 in deck_html)

            # ---- a system that leaves roles out keeps the old values and says which ---------------------
            await open_theme(pg, PARTIAL_CANVAS)
            await pg.locator(f'[data-theme-card="{PARTIAL_NS}/light"]').click()
            check('a partial system’s page and text change', await wait_for(lambda: '#f7f7f4' in src(PARTIAL_CANVAS, 'main.dc.html') and '#16181d' in src(PARTIAL_CANVAS, 'main.dc.html')))
            check('the accent it does not define keeps the work’s own colour', '#c0392b' in src(PARTIAL_CANVAS, 'main.dc.html'))
            hint = pg.locator('[data-theme-missing]')
            await expect(hint).to_have_count(1)
            check('the Theme tab says which roles are missing', 'accent' in (await hint.get_attribute('data-theme-missing')) and 'line' in (await hint.get_attribute('data-theme-missing')))

            # ---- a deleted source keeps the copy and says so --------------------------------------------
            drop(SRC)
            await open_theme(pg, CANVAS)
            await expect(pg.locator(f'[data-ds="{NS}"] [data-ds-state="missing"]')).to_have_count(1, timeout=10000)
            check('a gone source is reported, and the copy still draws', ORANGE in src(CANVAS, 'main.dc.html'))
            await pg.locator('.themetab .th-systems > summary').first.click()
            check('Sync is not offered while the source is gone', await pg.locator(f'[data-ds-sync="{NS}"]').is_disabled())

            check('no page errors', not errs, '\n'.join(errs[:5]))
            await b.close()
        failed = [n for n, ok in results if not ok]
        print(f'\n{len(results) - len(failed)}/{len(results)} passed')
        raise SystemExit(1 if failed else 0)
    finally:
        for n in NAMES: drop(n)

asyncio.run(main())
