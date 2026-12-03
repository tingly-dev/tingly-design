"""The command palette in the project search dialog (.design/command-palette.md): commands and
content in one list, each command executing, its disabled reason, keyboard selection, focus after
running, a visible failure, project switching and the first-screen budget.

Run with `pnpm dev` up: python3 e2e/palette.py. Creates its own projects (`zz-palette-*`) on disk
and removes them afterwards; it never touches the tracked samples."""
import os, json, shutil, asyncio
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECTS = os.path.join(REPO, 'projects')
OURS = ['zz-palette-docs', 'zz-palette-other', 'zz-palette-slides', 'zz-palette-canvas', 'zz-palette-large-deck']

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
DOC = lambda title, tabs: json.dumps({'title': title, 'tabs': [{'id': k, 'title': v[0]} for k, v in tabs.items()], 'settings': {'headingFont': 'sans', 'bodyFont': 'sans', 'width': 'standard', 'lang': 'en'}}, indent=1) + '\n'

def doc_project(title, tabs):
    files = {'doc.json': DOC(title, tabs), 'comments.json': json.dumps({'v': 1, 'threads': []}) + '\n'}
    for k, (_, text) in tabs.items():
        files[f'tabs/{k}.md'] = text
    return files

def make_projects():
    remove_ours()
    write_project('zz-palette-docs', doc_project('Palette Docs', {
        'overview': ('Overview', '# Overview\n\nThis is the opening tab.\n'),
        'plans': ('Plans', '# Plans\n\nThe migration plan is approved, and a new page follows it.\n'),
    }))
    write_project('zz-palette-other', doc_project('Palette Other', {
        'home': ('Home', '# Home\n\nA second project to switch to.\n'),
    }))

    deck = {'v': 4, 'title': 'Palette Deck', 'order': ['s1', 's2'], 'sections': {}, 'faces': {}}
    write_project('zz-palette-slides', {
        'deck.json': json.dumps(deck) + '\n',
        'slides/s1.html': SLIDE('s1', '<h1>Opening slide</h1><p>Welcome here</p>'),
        'slides/s2.html': SLIDE('s2', '<h1>Revenue</h1><p>The quarterly revenue target is high</p>'),
    })

    canvas = {'v': 3, 'title': 'Palette Canvas', 'boards': {'Main.dc.html': {'x': 0, 'y': 0, 'w': 900, 'h': 600, 'title': 'Home board'}}, 'order': ['Main.dc.html'], 'notes': {}, 'pages': []}
    write_project('zz-palette-canvas', {'canvas.json': json.dumps(canvas) + '\n', 'Main.dc.html': BOARD('<h1>Inside the artboard</h1>', 'Home')})

    # the scale: 40 slides, 8 paragraphs each
    order = [f's{i}' for i in range(1, 41)]
    slides = {}
    for i in range(1, 41):
        slides[f'slides/s{i}.html'] = SLIDE(f's{i}', f'<h1>Slide {i} title</h1>' + ''.join(f'<p>Paragraph {j} of slide {i} with filler words</p>' for j in range(1, 8)) + (f'<p>paletteneedle lives on this slide</p>' if i == 27 else ''))
    write_project('zz-palette-large-deck', {'deck.json': json.dumps({'v': 4, 'title': 'Large Deck', 'order': order, 'sections': {}, 'faces': {}}) + '\n', **slides})

async def opened(pg, name, lang='en'):
    await pg.goto(BASE + f'/?p={name}&lang={lang}')
    await pg.locator('header.topbar').wait_for(timeout=20000)
    await pg.wait_for_timeout(500)

async def open_search(pg, query=None):
    await pg.locator('[data-search]').first.click()
    dlg = pg.locator('.ldialog.searchdlg')
    await expect(dlg).to_be_visible()
    if query is not None:
        await pg.locator('.search-input').fill(query)
        await pg.wait_for_timeout(120)
    return dlg

async def run_command(pg, query, cmd_id):
    """Type a query whose first row is the command, then press Enter: the keyboard path a person uses."""
    await open_search(pg, query)
    row = pg.locator(f'.sgroup-cmd .srow[data-cmd="{cmd_id}"]')
    await expect(row).to_be_visible(timeout=8000)
    check(f'command: "{query}" finds {cmd_id} first', await row.get_attribute('aria-selected') == 'true')
    await pg.locator('.search-input').press('Enter')
    await expect(pg.locator('.ldialog.searchdlg')).to_be_hidden()
    # the action runs after the dialog unmounts (its focus restore first); let it land
    await pg.wait_for_timeout(250)

async def main():
    make_projects()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
            pg = await ctx.new_page()
            shots = os.environ.get('DC_SHOTS')

            # ---------------------------------------------------------------- mixed commands and content
            await opened(pg, 'zz-palette-docs')
            dlg = await open_search(pg)
            check('empty query: no actions are listed, so Enter cannot fire one', await pg.locator('.sgroup-cmd').count() == 0 and await pg.locator('.search-head').count() == 1)
            await pg.locator('.search-input').fill('page')
            await pg.wait_for_timeout(150)
            cmd = pg.locator('.sgroup-cmd .srow')
            content = pg.locator('.sgroup[data-group="docs"] .srow')
            await expect(cmd.first).to_be_visible(timeout=8000)
            check('mixed: a query matches both commands and content', await cmd.count() > 0 and await content.count() > 0)
            first_cmd_before_content = await pg.evaluate('''() => { const a = document.querySelector('.sgroup-cmd'); const b = document.querySelector('.sgroup[data-group="docs"]'); return !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }''')
            check('mixed: commands come first', first_cmd_before_content)
            check('mixed: a command is marked as an action', (await cmd.first.locator('.scmd').inner_text()).strip().lower() == 'action')
            if shots:
                await pg.screenshot(path=os.path.join(shots, 'palette-mixed.png'))
            await pg.keyboard.press('Escape')
            await expect(dlg).to_be_hidden()

            # ---------------------------------------------------------------- disabled with a reason
            await open_search(pg, 'present')
            disabled = pg.locator('.sgroup-cmd .srow[data-cmd="present.start"]')
            await expect(disabled).to_be_visible(timeout=8000)
            check('disabled: presenting is disabled in a doc', await disabled.get_attribute('aria-disabled') == 'true')
            reason = await disabled.locator('.ssub').inner_text()
            check('disabled: the reason names the kind', 'Not available in a Doc' in reason, reason)
            await pg.locator('.search-input').press('Enter')
            await pg.wait_for_timeout(300)
            check('disabled: Enter keeps the dialog open and says why', await pg.locator('.ldialog.searchdlg').is_visible() and 'Not available in a Doc' in await pg.locator('.toast').last.inner_text())
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.ldialog.searchdlg')).to_be_hidden()

            # ---------------------------------------------------------------- create a slide
            await opened(pg, 'zz-palette-slides')
            before = await pg.locator('.thumb').count()
            await run_command(pg, 'new slide', 'new.slide')
            await pg.wait_for_timeout(500)
            after = await pg.locator('.thumb').count()
            check('exec: New slide adds a slide and selects it', after == before + 1 and await pg.locator('.thumb.on').count() == 1)

            # ---------------------------------------------------------------- the conversation column
            await run_command(pg, 'conversation', 'view.chat')
            check('exec: Show conversation opens the column', await pg.locator('[data-pane="chat"][aria-pressed="true"]').count() == 1 and await pg.locator('.chat-pane').is_visible())
            await pg.wait_for_timeout(300)
            focused = await pg.evaluate('() => document.activeElement?.tagName ?? ""')
            check('exec: focus leaves the closed dialog', focused in ('IFRAME', 'BODY'), focused)
            await run_command(pg, 'conversation', 'view.chat')
            check('exec: Hide conversation closes it', await pg.locator('[data-pane="chat"][aria-pressed="false"]').count() == 1)

            # ---------------------------------------------------------------- the right pane
            await opened(pg, 'zz-palette-canvas')
            await run_command(pg, 'properties panel', 'view.pane')
            check('exec: Hide properties panel closes the inspector', await pg.locator('[data-pane="inspector"][aria-pressed="false"]').count() == 1)
            await run_command(pg, 'properties panel', 'view.pane')
            check('exec: Show properties panel opens it again', await pg.locator('[data-pane="inspector"][aria-pressed="true"]').count() == 1)

            # ---------------------------------------------------------------- present
            await opened(pg, 'zz-palette-slides')
            await run_command(pg, 'start presenting', 'present.start')
            await expect(pg.locator('.present')).to_be_visible(timeout=8000)
            check('exec: Start presenting shows the deck full-screen', True)
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.present')).to_be_hidden()
            await pg.wait_for_timeout(400)

            # ---------------------------------------------------------------- settings and shortcuts
            await opened(pg, 'zz-palette-docs')
            await run_command(pg, 'ai settings', 'app.settings')
            await expect(pg.locator('.ldialog.aiset')).to_be_visible(timeout=8000)
            check('exec: Open AI settings opens the dialog', True)
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.ldialog.aiset')).to_be_hidden()
            await run_command(pg, 'keyboard shortcuts', 'app.shortcuts')
            await expect(pg.locator('.ldialog.shortcutsdlg')).to_be_visible(timeout=8000)
            check('exec: Keyboard shortcuts opens the key list', True)
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.ldialog.shortcutsdlg')).to_be_hidden()

            # ---------------------------------------------------------------- export project
            await opened(pg, 'zz-palette-docs')
            async with pg.expect_download() as dl:
                await run_command(pg, 'export project', 'export.project')
            file = await dl.value
            check('exec: Export project saves a .zip', file.suggested_filename.endswith('.zip'), file.suggested_filename)
            # a failure is visible: the archive endpoint is made to fail
            await pg.route('**/api/projects/*/archive*', lambda route: asyncio.ensure_future(route.abort()))
            await run_command(pg, 'export project', 'export.project')
            await pg.wait_for_timeout(500)
            check('exec: a failed export shows an error toast', await pg.locator('.toast.error').count() > 0)
            await pg.unroute('**/api/projects/*/archive*')

            # ---------------------------------------------------------------- switch project
            await opened(pg, 'zz-palette-docs')
            await open_search(pg, 'palette other')
            other = pg.locator('.sgroup-cmd .srow[data-cmd="project:zz-palette-other"]')
            await expect(other).to_be_visible(timeout=8000)
            await pg.locator('.search-input').press('Enter')
            await pg.wait_for_url('**?p=zz-palette-other**', timeout=15000)
            await pg.locator('header.topbar').wait_for(timeout=20000)
            await pg.wait_for_timeout(400)
            check('exec: Open another project switches to it', 'Palette Other' in await pg.locator('header.topbar').inner_text())

            # ---------------------------------------------------------------- keyboard across the merged list
            await opened(pg, 'zz-palette-docs')
            await open_search(pg, 'new')
            first = await pg.locator('.searchlist .srow').first.get_attribute('aria-selected')
            await pg.keyboard.press('ArrowDown')
            second = await pg.locator('.searchlist .srow').nth(1).get_attribute('aria-selected')
            check('keyboard: ArrowDown moves across commands and content', first == 'true' and second == 'true')
            await pg.keyboard.press('Escape')
            await expect(pg.locator('.ldialog.searchdlg')).to_be_hidden()

            # ---------------------------------------------------------------- the Chinese pair
            await opened(pg, 'zz-palette-docs', 'zh')
            await open_search(pg, '新建')
            zh = pg.locator('.sgroup-cmd .srow[data-cmd="new.tab"]')
            await expect(zh).to_be_visible(timeout=8000)
            check('i18n: the Chinese name finds the command', '新建' in await zh.inner_text())

            # ---------------------------------------------------------------- scale and the budget
            await opened(pg, 'zz-palette-large-deck')
            dlg = await open_search(pg)
            cold = float(await pg.locator('.searchlist[data-search-ms]').get_attribute('data-search-ms'))
            index_ms = float(await pg.locator('.searchlist[data-index-ms]').get_attribute('data-index-ms'))
            await pg.locator('.search-input').fill('paletteneedle')
            await pg.wait_for_timeout(150)
            await expect(pg.locator('.sgroup[data-group="slides"] .srow').first).to_be_visible(timeout=8000)
            warm = float(await pg.locator('.searchlist[data-search-ms]').get_attribute('data-search-ms'))
            found = await pg.locator('.sgroup[data-group="slides"] .srow').count()
            check(f'scale: the first screen (index {index_ms:.1f} ms + filter) is under 100 ms', cold < 100, f'{cold} ms')
            check('scale: a typed query is under 100 ms', warm < 100, f'{warm} ms')
            check('scale: the needle is found', found > 0)
            print(f'     large deck: index {index_ms:.1f} ms, first screen {cold:.1f} ms, query {warm:.1f} ms')

            await b.close()
    finally:
        remove_ours()

    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    if bad:
        raise SystemExit(1)

asyncio.run(main())
