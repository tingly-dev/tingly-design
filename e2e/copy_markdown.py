"""End-to-end checks for Copy as Markdown (.design/copy-markdown.md): a doc copies its open tab and the whole
doc, a deck its open slide and the whole deck, a canvas its selected artboard and every artboard (and saves the
same text as a .md file), a design system its README as written; a dashboard and a motion piece do not offer
it. The palette has the same commands, a read-only preview copies too, an adopted work (content.json) copies the
words it shows rather than its keys, a page without the async clipboard (plain HTTP) copies through the
fallback, and each copy says so in a toast, in English and Chinese.
Run with `pnpm dev` up: python3 e2e/copy_markdown.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, re, asyncio, json, shutil
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out') + '/'
CHROME = os.environ.get('DC_CHROME')
SHOTS = os.environ.get('DC_SHOTS')

DECK, BOARD = 'e2e-copy-md-deck', 'e2e-copy-md-canvas'
DDIR, BDIR = os.path.join(REPO, 'projects', DECK), os.path.join(REPO, 'projects', BOARD)
CARD = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Card</title></head><body>
<x-dc><div style="width:400px;height:240px;background:#ffffff"><h1 data-t="card.title" style="margin:0"></h1><p>{{tagline}}</p><img src="uploads/logo.png" alt="Logo"></div></x-dc>
<script type="text/x-dc" data-dc-script data-props='{"tagline":{"default":"Made here"},"$preview":{"width":400,"height":240}}'></script>
</body></html>
"""

check, results = checker()


def write(dir, files):
    shutil.rmtree(dir, ignore_errors=True)
    for f, s in files.items():
        os.makedirs(os.path.dirname(os.path.join(dir, f)), exist_ok=True)
        open(os.path.join(dir, f), 'w', encoding='utf-8').write(s)


async def open_menu(pg):
    await pg.locator('button[aria-label="Import / Export"], button[aria-label="导入 / 导出"]').first.click()
    return pg.get_by_role('menu')


async def copy(pg, item, toast='Copied as Markdown'):
    """Runs a menu item and returns what landed on the clipboard (read through the page's own clipboard)."""
    await pg.evaluate('navigator.clipboard && navigator.clipboard.writeText("")')
    menu = await open_menu(pg)
    await menu.get_by_role('menuitem', name=re.compile('^' + re.escape(item))).click()
    await expect(pg.locator('.toast', has_text=toast).last).to_be_visible(timeout=10000)
    return await pg.evaluate('(window.__clip || navigator.clipboard).readText()')


async def items(pg):
    menu = await open_menu(pg)
    await expect(menu).to_be_visible()
    names = [re.sub(r'\s+', ' ', (await i.inner_text()).split('\n')[0]) for i in await menu.get_by_role('menuitem').all()]
    await pg.keyboard.press('Escape')
    return names


async def main():
    write(DDIR, {'deck.json': json.dumps({'v': 1, 'title': 'Adopted deck', 'order': ['cover', 'two']}),
                 'slides/cover.html': '<section id="cover" style="width:1920px;height:1080px;background:#ffffff"><h1 data-t="cover.title" style="margin:0"></h1></section>\n',
                 'slides/two.html': '<section id="two" style="width:1920px;height:1080px;background:#ffffff"><h2>Second</h2><ul><li>One</li><li>Two</li></ul><aside>Say hi.</aside></section>\n',
                 'content.json': json.dumps({'v': 1, 'source': 'en', 'locales': ['en'], 'keys': {'cover.title': {'en': 'Hello <b>deck</b>'}}})})
    write(BDIR, {'Card.dc.html': CARD,
                 'canvas.json': json.dumps({'v': 3, 'title': 'Adopted canvas', 'boards': {'Card.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 240, 'title': 'Card'}}, 'order': ['Card.dc.html'], 'notes': {}, 'pages': [], 'designSystems': []}),
                 'content.json': json.dumps({'v': 1, 'source': 'en', 'locales': ['en'], 'keys': {'card.title': {'en': 'Ship <b>faster</b>'}}})})
    errs = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1600, 'height': 900}, accept_downloads=True, permissions=['clipboard-read', 'clipboard-write'])
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))

            # ---------------------------------------------------------------- docs
            await pg.goto(f'{BASE}/?p=tingly-design-guide-doc&theme=light')
            await pg.wait_for_timeout(3000)
            names = await items(pg)
            check('docs: the menu offers this tab and the whole doc', 'Copy as Markdown (this tab)' in names and 'Copy all as Markdown' in names, names)
            if SHOTS:
                os.makedirs(SHOTS, exist_ok=True)
                await open_menu(pg)
                await pg.wait_for_timeout(600)  # the menu's fade-in
                await pg.screenshot(path=f'{SHOTS}/copy-md-docs-en-light.png')
                await pg.keyboard.press('Escape')
            tab = await copy(pg, 'Copy as Markdown (this tab)')
            check('docs: this tab lands on the clipboard, headed by its title', tab.startswith('# ') and len(tab) > 200, tab[:120])
            whole = await copy(pg, 'Copy all as Markdown')
            check('docs: the whole doc is headed by its title with each tab a section', whole.startswith('# Tingly Design Handbook Doc\n') and whole.count('\n## ') >= 3 and len(whole) > len(tab), whole[:160])

            # the palette runs the same item under the same name
            await pg.evaluate('navigator.clipboard.writeText("")')
            await pg.locator('[data-search]').first.click()
            await expect(pg.locator('.ldialog.searchdlg')).to_be_visible()
            await pg.locator('.search-input').fill('copy all as markdown')
            row = pg.locator('.sgroup-cmd .srow[data-cmd="copy.markdownAll"]')
            await expect(row).to_be_visible(timeout=8000)
            try:
                await expect(row).to_have_attribute('aria-selected', 'true', timeout=3000)
                first = True
            except AssertionError:
                first = False
            title = re.sub(r'\s+', ' ', await row.locator('.stitle').inner_text()).replace('ACTION', '').strip()
            picked = await pg.locator('.srow[aria-selected="true"]').get_attribute('data-cmd')
            check('palette: the command has the menu item\'s name and comes first', title == 'Copy all as Markdown' and first, (title, picked))
            await pg.locator('.search-input').press('Enter')
            await expect(pg.locator('.ldialog.searchdlg')).to_be_hidden()
            # the command runs once the dialog has handed focus back; the earlier copies' toasts may still show
            got = ''
            for _ in range(50):
                got = await pg.evaluate('navigator.clipboard.readText()')
                if got: break
                await pg.wait_for_timeout(100)
            check('palette: "Copy all as Markdown" copies the same text', got == whole, (len(got), len(whole), got[:80]))

            # ---------------------------------------------------------------- slides (the sample deck, then an adopted one)
            await pg.goto(f'{BASE}/?p=tingly-design-intro-slides&theme=light')
            await pg.wait_for_timeout(3000)
            names = await items(pg)
            check('slides: the menu offers this slide and the whole deck', 'Copy as Markdown (this slide)' in names and 'Copy all as Markdown' in names, names)
            deck = await copy(pg, 'Copy all as Markdown')
            check('slides: the whole deck is headed by its title with each slide a section', deck.startswith('# ') and deck.count('\n## ') >= 3, deck[:160])

            await pg.goto(f'{BASE}/?p={DECK}&theme=light&s=two')
            await pg.wait_for_timeout(2500)
            one = await copy(pg, 'Copy as Markdown (this slide)')
            check('slides: the open slide alone, with its notes', one == '# Second\n\n- One\n- Two\n\n> **Notes:** Say hi.\n', one)
            deck = await copy(pg, 'Copy all as Markdown')
            check('slides: an adopted deck copies the words content.json gives, not its keys', 'Hello **deck**' in deck and 'cover.title' not in deck, deck)

            # ---------------------------------------------------------------- canvas (adopted: content.json and a template hole)
            await pg.goto(f'{BASE}/?p={BOARD}&theme=light')
            await expect(pg.frame_locator('[data-board="Card.dc.html"] iframe').locator('h1')).to_have_text('Ship faster', timeout=15000)
            names = await items(pg)
            check('canvas: the menu offers the artboard, every artboard and a Markdown file', all(n in names for n in ('Copy as Markdown (this artboard)', 'Copy all as Markdown', 'Markdown')), names)
            board = await copy(pg, 'Copy as Markdown (this artboard)')
            check('canvas: the artboard copies under its name, words from content.json, holes from their defaults, pictures by path',
                  board == '# Card\n\n## Ship **faster**\n\nMade here\n\n![Logo](uploads/logo.png)\n', board)
            every = await copy(pg, 'Copy all as Markdown')
            check('canvas: every artboard under the canvas title', every.startswith('# Adopted canvas\n\n## Card\n'), every)
            menu = await open_menu(pg)
            async with pg.expect_download() as dl:
                await menu.get_by_role('menuitem', name=re.compile('^Markdown$')).click()
            d = await dl.value
            path = OUT + 'copy-md-' + d.suggested_filename
            await d.save_as(path)
            check('canvas: the Markdown file holds the same text', d.suggested_filename.endswith('.md') and open(path, encoding='utf-8').read() == every, d.suggested_filename)

            # ---------------------------------------------------------------- design system: the README as written
            await pg.goto(f'{BASE}/?p=tingly-design-system&theme=light')
            await pg.wait_for_timeout(3000)
            readme = await copy(pg, 'Copy README as Markdown')
            check('design system: the README file as written', readme == open(os.path.join(REPO, 'projects', 'tingly-design-system', 'README.md'), encoding='utf-8').read(), readme[:120])

            # ---------------------------------------------------------------- dashboard and motion: no item
            for project, kind in (('tingly-box-usage-dashboard', 'dashboard'), ('tingly-design-motion', 'motion')):
                await pg.goto(f'{BASE}/?p={project}&theme=light')
                await pg.wait_for_timeout(3000)
                names = await items(pg)
                check(f'{kind}: no Copy as Markdown item (its text is not a document)', not any('Markdown' in n for n in names), names)

            # ---------------------------------------------------------------- a read-only preview copies the same way
            await pg.goto(f'{BASE}/?kind=docs&preview=1&p=tingly-design-guide-doc&theme=light')
            await pg.wait_for_timeout(3000)
            prev = await copy(pg, 'Copy all as Markdown')
            check('preview: a read-only doc copies the whole doc too', prev == whole, prev[:120])
            await ctx.close()

            # ---------------------------------------------------------------- no async clipboard (plain HTTP): the fallback, in Chinese
            ctx = await b.new_context(locale='zh-CN', viewport={'width': 1600, 'height': 900}, permissions=['clipboard-read', 'clipboard-write'])
            # keep the real clipboard to read it back, then take it away from the page as an insecure origin would
            await ctx.add_init_script("window.__clip = navigator.clipboard; Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined, configurable: true });")
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'{BASE}/?p={DECK}&theme=light&s=two&lang=zh')
            await pg.wait_for_timeout(2500)
            check('fallback: the page has no async clipboard', await pg.evaluate('navigator.clipboard === undefined'))
            await pg.evaluate('window.__clip.writeText("")')
            menu = await open_menu(pg)
            await menu.get_by_role('menuitem', name=re.compile('^复制为 Markdown（当前幻灯片）')).click()
            await expect(pg.locator('.toast', has_text='已复制为 Markdown').last).to_be_visible(timeout=10000)
            if SHOTS:
                await pg.screenshot(path=f'{SHOTS}/copy-md-toast-zh-light.png')
            got = await pg.evaluate('window.__clip.readText()')
            check('fallback: the hidden-textarea copy still puts the slide on the clipboard, said in Chinese', got.startswith('# Second\n'), got)
            await b.close()
        bad = [n for n, ok in results if not ok]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed' + (f'; errors: {errs[:3]}' if errs else ''))
        raise SystemExit(1 if bad or errs else 0)
    finally:
        for d in (DDIR, BDIR): shutil.rmtree(d, ignore_errors=True)

asyncio.run(main())
