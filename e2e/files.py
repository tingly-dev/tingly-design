"""End-to-end checks for the Files tab: the folder listed live, a file's source opened in the tab and located at the selection (canvas, slides, motion), the dashboard's editable view, copy path, put on canvas. Run with `pnpm dev` up: python3 e2e/files.py"""
import os, base64, inspect, asyncio, subprocess, time
from playwright.async_api import async_playwright, expect
from common import wait_for as _wait_for
from common import restore_project
from common import checker
from common import read_project as read

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def restore():
    restore_project('projects')
def write(path, text):
    p = os.path.join(REPO, 'projects', path)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)

async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout)

check, results = checker()
# a 1x1 png, enough for the pane's thumbnail and a note
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')

async def main():
    restore()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        pg = await ctx.new_page()

        # --- one Files tab: with nothing selected it opens on the artboard in view -------------
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.wait_for_timeout(2500)
        tabs = await pg.locator('.panel [role="tab"]').all_inner_texts()
        check('canvas: Files replaces Code in the inspector', 'Files' in tabs and 'Code' not in tabs, str(tabs))
        await pg.locator('[data-tab="files"]').click()
        view = pg.locator('.filestab .fview')
        await expect(view).to_be_visible()
        opened = await view.get_attribute('data-path') or ''
        check('canvas: nothing selected opens the source of an artboard in view', opened.endswith('.dc.html'), opened)
        check('canvas: …read only, with the jQuery box under it', await view.locator('pre.fsource').count() == 1 and await pg.locator('.filestab .jqbox').count() == 1)

        # --- back to the tree --------------------------------------------------------------
        await view.locator('.fback').click()
        pane = pg.locator('.filestab .filespane')
        await expect(pane).to_be_visible()
        await expect(pane.locator('.frow', has_text='canvas.json')).to_be_visible()
        check('canvas: the pane lists the project folder', await pane.locator('.frow', has_text='Main.dc.html').count() >= 1)
        text = await pane.inner_text()
        check('canvas: dot files are never listed', 'journal' not in text and '.claude' not in text and '.transcript' not in text)

        # --- a file a tool just wrote shows up live ---------------------------------------
        async def pane_has(s): return s in await pane.inner_text()
        async def row_there(): return await row.count() >= 1
        write('tingly-box-console-canvas/notes.txt', 'hello from the terminal\n')
        ok = await wait_for(lambda: pane_has('notes.txt'))
        check('canvas: a file written beside the editor shows up live', ok)

        # --- a file opens in the tab, read only --------------------------------------------
        await pane.locator('.frow', has_text='notes.txt').locator('.fname').click()
        await expect(view).to_have_attribute('data-path', 'notes.txt')
        try:
            await expect(view.locator('pre.fsource')).to_contain_text('hello from the terminal', timeout=8000)
            ok = True
        except AssertionError:
            ok = False
        check('canvas: a text file opens in the tab, read only', ok and await view.locator('textarea').count() == 0)

        # --- a selected element: its file, its source marked ---------------------------------
        main = pg.frame_locator('[data-board="Main.dc.html"] iframe')
        await main.locator('h1').first.click()
        await expect(view).to_have_attribute('data-path', 'Main.dc.html')
        await expect(view.locator('mark.fmark')).to_contain_text('<h1')
        check('canvas: selecting an element opens its file at the element', True)
        # clearing the selection is a new target (the artboard in view); back to the tree from there
        await pg.keyboard.press('Escape')
        await expect(view.locator('mark.fmark')).to_have_count(0)
        await view.locator('.fback').click()
        await expect(pane).to_be_visible()

        # --- an image in uploads/: thumbnail, menu, put on canvas ---------------------------
        r = await ctx.request.post(f'{BASE}/api/projects/tingly-box-console-canvas/assets?name=poster.png&dir=uploads', data=PNG)
        check('canvas: upload for the pane worked', r.ok, str(r.status))
        up = (await r.json())['path']
        row = pane.locator('.frow', has_text='poster-')
        ok = await wait_for(lambda: row_there())
        check('canvas: an upload appears in the list', ok and await row.locator('.fthumb').count() == 1)
        await row.locator('.more').click()
        menu = pg.locator('[role=menu]')
        await expect(menu).to_be_visible()
        check('canvas: an image row offers put on canvas', await menu.get_by_text('Put on canvas').count() == 1)
        async with pg.expect_download() as dl:
            await menu.get_by_text('Download').click()
        check('canvas: download hands the person the file', (await dl.value).suggested_filename.endswith('.png'))
        await row.locator('.more').click()
        await pg.locator('[role=menu]').get_by_text('Copy path').click()
        path = await pg.evaluate('navigator.clipboard.readText()')
        check('canvas: copy path copies the folder-relative path', path == up, path)
        await row.locator('.more').click()
        await pg.locator('[role=menu]').get_by_text('Put on canvas').click()
        ok = await wait_for(lambda: up in read('tingly-box-console-canvas/canvas.json') and '"kind": "image"' in read('tingly-box-console-canvas/canvas.json'))
        check('canvas: put on canvas adds the picture as a note by its folder path', ok)

        # --- the read-only entry route ------------------------------------------------------
        r = await ctx.request.get(f'{BASE}/api/projects/tingly-box-console-canvas/entry?path=notes.txt')
        ok = r.ok and 'hello from the terminal' in (await r.text())
        check('server: /entry serves a listed file', ok, str(r.status))
        r = await ctx.request.get(f'{BASE}/api/projects/tingly-box-console-canvas/entry?path=.claude-session.json')
        check('server: /entry refuses internal files', r.status == 400, str(r.status))
        r = await ctx.request.get(f'{BASE}/api/projects/tingly-box-console-canvas/entries')
        listed = [e['path'] for e in (await r.json())['entries']] if r.ok else []
        check('server: /entries lists files with size and mtime and no dot files', r.ok and 'notes.txt' in listed and not any(p.startswith('.') for p in listed) and all('size' in e and 'mtime' in e for e in (await r.json())['entries']), str(listed))

        # --- slides and motion: the page / scene on stage ------------------------------------
        await pg.goto(BASE + '/?p=tingly-design-intro-slides')
        await pg.wait_for_timeout(2500)
        await pg.locator('.thumb[data-slide="powerups"]').click()
        await pg.locator('[data-tab="files"]').click()
        await expect(view).to_have_attribute('data-path', 'slides/powerups.html')
        check('slides: the Files tab opens the slide on stage', await view.locator('pre.fsource').inner_text() != '')
        await pg.locator('.thumb[data-slide="cover"]').click()
        await expect(view).to_have_attribute('data-path', 'slides/cover.html')
        check('slides: …and follows the stage', True)

        await pg.goto(BASE + '/?p=tingly-design-motion')
        await pg.wait_for_timeout(3000)
        await pg.locator('[data-tab="files"]').click()
        await expect(view).to_be_visible()
        opened = await view.get_attribute('data-path') or ''
        check('motion: the Files tab opens the scene on stage', opened.startswith('scenes/') and opened.endswith('.html'), opened)
        tabs = await pg.locator('.panel [role="tab"]').all_inner_texts()
        check('motion: no Code tab', 'Code' not in tabs, str(tabs))

        # --- the dashboard: the same tab, editable -------------------------------------------
        await pg.goto(BASE + '/?p=tingly-box-usage-dashboard')
        await pg.wait_for_timeout(2500)
        await pg.locator('button[data-pane=files]').click()
        await expect(view).to_have_attribute('data-path', 'files/index.html')
        check('dashboard: the Files pane opens the page, editable', await view.locator('textarea.fsource').count() == 1)
        check('dashboard: no Code pane button', await pg.locator('button[data-pane=code]').count() == 0)
        await view.locator('.fback').click()
        await expect(pg.locator('.filestab .filespane .frow', has_text='dash.json')).to_be_visible()
        check('dashboard: back shows the tree', True)

        restore()
        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)

asyncio.run(main())
