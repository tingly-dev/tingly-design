"""Project-wide search (.design/search.md): a hit in every kind, grouped and highlighted, the jump,
the keyboard, no result, the recent list, and the first-screen budget.

Run with `pnpm dev` up: python3 e2e/search.py. Creates its own projects (`zz-search-*`) on disk and
removes them afterwards; it never touches the tracked samples."""
import os, json, shutil, asyncio, time
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECTS = os.path.join(REPO, 'projects')
OURS = ['zz-search-docs', 'zz-search-slides', 'zz-search-canvas', 'zz-search-motion', 'zz-search-ds', 'zz-search-dash', 'zz-search-large-deck', 'zz-search-many-docs']

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

def write_project(name, files):
    root = os.path.join(PROJECTS, name)
    if os.path.isdir(root):
        shutil.rmtree(root)
    for path, text in files.items():
        p = os.path.join(root, path)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w', encoding='utf-8') as f:
            f.write(text)

def remove_ours():
    for name in OURS:
        shutil.rmtree(os.path.join(PROJECTS, name), ignore_errors=True)

BOARD = lambda body, title: f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{title}</title><script src="./support.js"></script></head><body><x-dc><div style="padding:24px;font-family:system-ui">{body}</div></x-dc></body></html>'
SLIDE = lambda sid, body: f'<section id="{sid}" style="width:1920px;height:1080px;padding:80px;font-family:system-ui">{body}</section>'
DOC = lambda tabs: json.dumps({'title': 'Search Doc', 'tabs': [{'id': k, 'title': v[0]} for k, v in tabs.items()], 'settings': {'headingFont': 'sans', 'bodyFont': 'sans', 'width': 'standard', 'lang': 'en'}}, indent=1) + '\n'

def make_projects():
    remove_ours()
    # docs: a phrase in a second tab, a shared word with a file name, a file the folder lists
    tabs = {
        'overview': ('Overview', '# Overview\n\nThis is the opening tab.\n'),
        'plans': ('Plans', '# Plans\n\nIntro line.\n\nAnother line.\n\nThe migration plan is approved.\n'),
        'alpha': ('Alpha notes', '# Alpha\n\nSomething else entirely.\n'),
    }
    files = {'doc.json': DOC(tabs), 'comments.json': json.dumps({'v': 1, 'threads': []}) + '\n'}
    for k, (_, text) in tabs.items():
        files[f'tabs/{k}.md'] = text
    files['uploads/brand-guide.png'] = 'not really a picture'
    write_project('zz-search-docs', files)

    deck = {'v': 4, 'title': 'Search Deck', 'order': ['s1', 's2', 's3'], 'sections': {}, 'faces': {}}
    write_project('zz-search-slides', {
        'deck.json': json.dumps(deck) + '\n',
        'slides/s1.html': SLIDE('s1', '<h1>Opening slide</h1><p>Welcome here</p>'),
        'slides/s2.html': SLIDE('s2', '<h1>Revenue</h1><p>The quarterly revenue target is high</p>'),
        'slides/s3.html': SLIDE('s3', '<h1>Closing</h1><p>Thank you</p>'),
    })

    canvas = {'v': 3, 'title': 'Search Canvas', 'boards': {'Main.dc.html': {'x': 0, 'y': 0, 'w': 900, 'h': 600, 'title': 'Home board'}}, 'order': ['Main.dc.html'], 'notes': {'n1': {'x': 1000, 'y': 40, 'text': 'Launch checklist for the team'}}, 'pages': []}
    write_project('zz-search-canvas', {'canvas.json': json.dumps(canvas) + '\n', 'Main.dc.html': BOARD('<h1>Inside the artboard</h1><p>A sentence about onboarding</p>', 'Home')})

    motion = {'v': 1, 'title': 'Search Motion', 'formats': {'wide': {'size': [1920, 1080]}}, 'fps': 30, 'order': ['cover', 'idea'], 'sections': {}}
    write_project('zz-search-motion', {
        'motion.json': json.dumps(motion) + '\n',
        'scenes/cover.html': SLIDE('cover', '<h1>Tingly Design</h1><p>AI drafts. You decide.</p>'),
        'scenes/idea.html': SLIDE('idea', '<h1>The idea</h1><p>Second scene has a unique phrase</p>'),
    })

    ds = {'v': 3, 'layout': 'files', 'title': 'Search System', 'namespace': 'Search', 'libraries': [], 'sections': {}, 'groups': [], 'assetGroups': {}, 'blobs': {}, 'docs': {'readme': 'README.md', 'sections': []}}
    tokens = {'color': {'themes': [{'id': 'light', 'name': 'Light'}], 'tokens': [{'name': 'brand', 'value': '#2563eb', 'usage': 'Primary action colour'}]}, 'type': {'families': {'sans': 'Inter, Arial'}}}
    write_project('zz-search-ds', {
        'design-system.json': json.dumps(ds) + '\n',
        'tokens.json': json.dumps(tokens) + '\n',
        'README.md': '# Search System\n',
        'components/Toolbar/preview.html': '<div style="padding:20px">Toolbar</div>',
    })

    write_project('zz-search-dash', {
        'dash.json': json.dumps({'title': 'Usage dashboard'}) + '\n',
        'files/index.html': '<!doctype html><html><head><title>Usage dashboard</title></head><body><h1>Usage dashboard</h1></body></html>',
        'datasets/visits.json': json.dumps({'title': 'Visits by day', 'description': 'Daily visits', 'source': {'kind': 'file', 'url': 'data/visits.json', 'name': 'visits.json'}}) + '\n',
        'data/visits.json': '[{"day":"Mon","visits":1}]\n',
    })

    # the scale: 50 slides, 8 paragraphs each (400 text elements)
    order = [f's{i}' for i in range(1, 51)]
    slides = {}
    for i in range(1, 51):
        slides[f'slides/s{i}.html'] = SLIDE(f's{i}', f'<h1>Slide {i} title</h1>' + ''.join(f'<p>Paragraph {j} of slide {i} with filler words</p>' for j in range(1, 8)) + (f'<p>needle{i} lives on this slide</p>' if i == 42 else ''))
    write_project('zz-search-large-deck', {'deck.json': json.dumps({'v': 4, 'title': 'Large Deck', 'order': order, 'sections': {}, 'faces': {}}) + '\n', **slides})

    # 20 tabs
    mtabs = {f't{i}': (f'Tab {i}', f'# Tab {i}\n\n' + ('Filler paragraph here.\n\n' * 20) + (f'needle{i} in this tab\n' if i == 7 else '')) for i in range(1, 21)}
    mfiles = {'doc.json': DOC(mtabs), 'comments.json': json.dumps({'v': 1, 'threads': []}) + '\n'}
    for k, (_, text) in mtabs.items():
        mfiles[f'tabs/{k}.md'] = text
    write_project('zz-search-many-docs', mfiles)

async def opened(pg, name):
    await pg.goto(BASE + f'/?p={name}&lang=en')
    await pg.locator('header.topbar').wait_for(timeout=20000)
    await pg.wait_for_timeout(500)

async def open_search(pg, query=None):
    await pg.locator('[data-search]').first.click()
    dlg = pg.locator('.ldialog.searchdlg')
    await expect(dlg).to_be_visible()
    if query is not None:
        await pg.locator('.search-input').fill(query)
        await pg.wait_for_timeout(300)
    return dlg

def rows(pg):
    return pg.locator('.searchlist .srow')

async def first_rows_visible(pg):
    await expect(pg.locator('.searchlist .srow').first).to_be_visible(timeout=8000)

async def main():
    make_projects()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
            pg = await ctx.new_page()
            shots = os.environ.get('DC_SHOTS')

            # ---------------------------------------------------------------- docs
            await opened(pg, 'zz-search-docs')
            dlg = await open_search(pg, 'migration plan')
            await first_rows_visible(pg)
            check('docs: the hit is in the Docs group', await pg.locator('.sgroup[data-group="docs"] .srow').count() > 0)
            check('docs: the tab is named and the line shown', 'Plans' in await pg.locator('.sgroup[data-group="docs"] .srow').first.inner_text())
            check('docs: the match is highlighted', await pg.locator('.sgroup[data-group="docs"] mark').count() > 0)
            if shots:
                await pg.screenshot(path=os.path.join(shots, 'search-dialog.png'))
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(600)
            tab = await pg.locator('.tabrow .tabname[aria-current="page"]').inner_text()
            check('docs: the jump opens the tab', tab == 'Plans', tab)
            selected = await pg.evaluate('() => window.getSelection()?.toString() ?? ""')
            check('docs: the match is selected in the editor', 'migration' in selected.lower(), selected)
            # a second group: the file name the same word appears in
            dlg = await open_search(pg, 'plans')
            await first_rows_visible(pg)
            check('docs: results are grouped (docs and files)', await pg.locator('.sgroup[data-group="docs"]').count() == 1 and await pg.locator('.sgroup[data-group="files"]').count() == 1)
            await pg.keyboard.press('Escape')
            await expect(dlg).to_be_hidden()

            # a file opens a preview, not an editor page
            dlg = await open_search(pg, 'brand-guide')
            await first_rows_visible(pg)
            await pg.locator('.search-input').press('Enter')
            prev = pg.locator('.ldialog.files-preview')
            await expect(prev).to_be_visible()
            check('files: a file result opens a preview', 'brand-guide.png' in await prev.inner_text())
            await prev.locator('.fp-foot .btn.primary').click()
            await expect(prev).to_be_hidden()

            # recent list on an empty query
            dlg = await open_search(pg)
            check('recent: an empty query shows the recent heading', await pg.locator('.search-head').count() == 1)
            check('recent: an empty query lists what was opened', await rows(pg).count() > 0)
            await pg.keyboard.press('Escape')
            await expect(dlg).to_be_hidden()

            # keyboard: Cmd/Ctrl+K, arrows move the selection, Esc closes and focus comes back
            await pg.keyboard.press('Control+k')
            await expect(pg.locator('.ldialog.searchdlg')).to_be_visible()
            await pg.locator('.search-input').fill('plan')
            await pg.wait_for_timeout(300)
            await first_rows_visible(pg)
            first = await pg.locator('.searchlist .srow').first.get_attribute('aria-selected')
            await pg.keyboard.press('ArrowDown')
            second = await pg.locator('.searchlist .srow').nth(1).get_attribute('aria-selected')
            check('keyboard: Ctrl+K opens and ArrowDown moves the selection', first == 'true' and second == 'true')
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.ldialog.searchdlg')).to_be_hidden()
            focused = await pg.evaluate('() => !!document.activeElement?.closest?.("[data-search]")')
            check('keyboard: Esc closes and focus returns to the bar', focused)

            # no result says so and suggests something
            dlg = await open_search(pg, 'zzzznotthere')
            empty = pg.locator('.search-empty')
            await expect(empty).to_be_visible()
            text = await empty.inner_text()
            check('no result: the message names the query and offers next steps', 'zzzznotthere' in text and 'Try fewer' in text)
            if shots:
                await pg.screenshot(path=os.path.join(shots, 'search-no-result.png'))
            await pg.keyboard.press('Escape')
            await expect(dlg).to_be_hidden()

            # ---------------------------------------------------------------- slides
            await opened(pg, 'zz-search-slides')
            dlg = await open_search(pg, 'quarterly revenue')
            await first_rows_visible(pg)
            row = pg.locator('.sgroup[data-group="slides"] .srow').first
            check('slides: the hit is in the Slides group and says its page', await row.count() > 0 and 'Slide 2' in await row.inner_text())
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(600)
            check('slides: the jump shows that slide', await pg.locator('.thumb.on[data-slide="s2"]').count() == 1)

            # ---------------------------------------------------------------- canvas
            await opened(pg, 'zz-search-canvas')
            dlg = await open_search(pg, 'launch checklist')
            await first_rows_visible(pg)
            check('canvas: a sticky note is found', await pg.locator('.sgroup[data-group="canvas"] .srow').count() > 0)
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(400)
            check('canvas: the jump selects the note', await pg.locator('[data-item="n1"] .sel').count() == 1)
            dlg = await open_search(pg, 'inside the artboard')
            await first_rows_visible(pg)
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(600)
            in_view = await pg.evaluate('''() => { const e = document.querySelector('[data-board="Main.dc.html"]'); if (!e) return false; const b = e.getBoundingClientRect(); return b.width > 10 && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight; }''')
            check('canvas: the jump brings the artboard into view', in_view)

            # ---------------------------------------------------------------- motion
            await opened(pg, 'zz-search-motion')
            dlg = await open_search(pg, 'unique phrase')
            await first_rows_visible(pg)
            check('motion: a scene’s text is found', await pg.locator('.sgroup[data-group="motion"] .srow').count() > 0)
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(700)
            check('motion: the jump seeks to that scene', 'idea' in (await pg.locator('.mscene.on').inner_text()))

            # ---------------------------------------------------------------- design system
            await opened(pg, 'zz-search-ds')
            dlg = await open_search(pg, 'primary action')
            await first_rows_visible(pg)
            check('design system: a colour token is found', await pg.locator('.sgroup[data-group="design-system"] .srow').count() > 0)
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(400)
            nav = await pg.locator('.dsnav .navi[aria-current="page"]').inner_text()
            check('design system: the jump opens the colours view', 'Colors' in nav, nav)

            # ---------------------------------------------------------------- dashboard
            await opened(pg, 'zz-search-dash')
            dlg = await open_search(pg, 'visits by day')
            await first_rows_visible(pg)
            check('dashboard: a dataset is found', await pg.locator('.sgroup[data-group="dashboard"] .srow').count() > 0)
            await pg.locator('.search-input').press('Enter')
            await expect(dlg).to_be_hidden()
            await pg.wait_for_timeout(400)
            check('dashboard: the jump opens the data sources', await pg.locator('[data-pane="sources"][aria-pressed="true"]').count() == 1)

            # ---------------------------------------------------------------- scale and the budget
            for name, query, want in [
                ('zz-search-large-deck', 'needle42', 'slides'),
                ('zz-search-many-docs', 'needle7', 'docs'),
            ]:
                await opened(pg, name)
                dlg = await open_search(pg)
                ms = float(await pg.locator('.searchlist[data-index-ms]').get_attribute('data-index-ms'))
                await pg.locator('.search-input').fill(query)
                await pg.wait_for_timeout(300)
                await first_rows_visible(pg)
                found = await pg.locator(f'.sgroup[data-group="{want}"] .srow').count()
                check(f'scale: {name} indexes under 200 ms', ms < 200, f'{ms} ms')
                check(f'scale: {name} finds its needle', found > 0)
                print(f'     {name}: index {ms:.1f} ms, {found} hit(s)')
                await pg.keyboard.press('Escape')
                await expect(dlg).to_be_hidden()

            await b.close()
    finally:
        remove_ours()

    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    if bad:
        raise SystemExit(1)

asyncio.run(main())
