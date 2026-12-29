"""End-to-end checks for the one Import / Export menu: every kind has it in its bar (and no scattered import
or export buttons beside it), it lists what the kind takes and what it can save, a PDF is made in one click
from a deck and a doc (a real PDF with a page per slide), a machine with no Chrome falls back to the print
window, and the status chip is on the bars that have one. Needs the dev server's machine to have Chrome.
Run with `pnpm dev` up: python3 e2e/export_menu.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, re, asyncio, zipfile
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
CHROME = os.environ.get('DC_CHROME')

check, results = checker()
def markdown_of(path):
    # a doc with local pictures saves as a .zip holding the .md and the pictures (.design/docs-markdown.md)
    if path.endswith('.zip'):
        with zipfile.ZipFile(path) as z:
            return z.read(next(n for n in z.namelist() if n.endswith('.md'))).decode('utf-8')
    return open(path, encoding='utf-8').read()

def pages(path):
    return len(re.findall(rb'/Type\s*/Page[^s]', open(path, 'rb').read()))

async def hint(pg, name):
    """The detail a menu entry shows on hover: the info tooltip the menu shell draws (an `.mh` line before the
    MUI menu). Empty when no tooltip shows."""
    await pg.get_by_role('menuitem', name=name).hover()
    tip = pg.get_by_role('tooltip')
    try:
        await expect(tip).to_be_visible(timeout=3000)
        return (await tip.inner_text()).strip()
    except AssertionError:
        return ''

# kind → (project, the exports it offers, by the name a person reads)
KINDS = {
    'canvas': ('tingly-box-console-canvas', ['PDF', 'PNG image', 'PNG image @2x', 'Copy as PNG', 'PNG images', 'Source file']),
    'slides': ('tingly-design-intro-slides', ['PDF', 'PNG image', 'Copy as PNG', 'PNG images', 'HTML page', 'HTML with speaker notes', 'Markdown', 'Speaker notes']),
    'design system': ('tingly-design-system', ['PNG image', 'Copy as PNG']),
    'dashboard': ('tingly-box-usage-dashboard', ['PDF', 'PNG image', 'Copy as PNG']),
    'docs': ('tingly-design-guide-doc', ['PDF', 'Markdown', 'Markdown (this tab)', 'HTML page', 'PNG image', 'Copy as PNG']),
    'motion': ('tingly-design-motion', ['Video…', 'GIF…', 'PNG image', 'Copy as PNG']),
}

async def main():
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1600, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))

        for kind, (project, wants) in KINDS.items():
            await pg.goto(f'{BASE}/?p={project}')
            await pg.wait_for_timeout(3500)
            if kind == 'canvas':
                await pg.mouse.click(400, 300)  # an artboard element, so the selected-artboard items show
            btns = pg.locator('button[aria-label="Import / Export"]')
            check(f'{kind}: one Import / Export button', await btns.count() == 1, await btns.count())
            await btns.first.click()
            menu = pg.get_by_role('menu', name='Import / Export')
            await expect(menu).to_be_visible()
            names = [re.sub(r'\s+', ' ', (await i.inner_text()).split('\n')[0]) for i in await menu.get_by_role('menuitem').all()]
            check(f'{kind}: the menu lists import and export', any(n.startswith('Import ') for n in names) and all(w in names for w in wants), names)
            check(f'{kind}: …under Import and Export headings', await menu.locator('.head', has_text='Import').count() == 1 and await menu.locator('.head', has_text='Export').count() == 1)
            await pg.screenshot(path=OUT + f'menu-{kind.replace(" ", "-")}.png')
            await pg.keyboard.press('Escape')
            if kind in ('canvas', 'slides', 'design system'):
                chip = pg.locator('.syncchip')
                check(f'{kind}: a status chip with the change history behind it', await chip.count() == 1 and await chip.get_attribute('data-state') == 'ok')

        # --- one-click PDF ---------------------------------------------------------------------------
        for project, label, want in (('tingly-design-intro-slides', 'slides', 8), ('tingly-design-guide-doc', 'docs', 2), ('tingly-box-console-canvas', 'canvas', 5), ('tingly-box-usage-dashboard', 'dashboard', 1)):
            await pg.goto(f'{BASE}/?p={project}')
            await pg.wait_for_timeout(3500)
            await pg.locator('button[aria-label="Import / Export"]').first.click()
            async with pg.expect_download(timeout=60000) as dl:
                await pg.get_by_role('menuitem', name=re.compile('^PDF')).click()
            d = await dl.value
            path = OUT + d.suggested_filename
            await d.save_as(path)
            head = open(path, 'rb').read(5)
            check(f'{label}: PDF saves straight away', head == b'%PDF-' and d.suggested_filename.endswith('.pdf'), d.suggested_filename)
            check(f'{label}: …with {"a page per slide" if label == "slides" else "a page per artboard" if label == "canvas" else "its content"}', pages(path) >= want, pages(path))
            if label == 'canvas':
                # a page per artboard, each as large as its artboard rather than one paper size
                boxes = {tuple(float(x) for x in m.split()[2:]) for m in (b.decode() for b in re.findall(rb'/MediaBox\s*\[([^\]]+)\]', open(path, 'rb').read()))}
                check('canvas: …each page the size of its artboard', len(boxes) >= 3 and (595.0, 842.0) not in boxes, sorted(boxes))

        # --- the dashboard's PDF: the page as drawn now, in the theme showing, cut into pages as wide as it is ----
        await pg.goto(f'{BASE}/?p=tingly-box-usage-dashboard')
        await pg.wait_for_timeout(3500)
        await pg.locator('button[data-theme-button]').click()
        await pg.get_by_role('menuitemcheckbox', name='Dark').click()
        await pg.wait_for_timeout(800)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_request('**/api/pdf') as req:
            async with pg.expect_download(timeout=60000) as dl:
                await pg.get_by_role('menuitem', name=re.compile('^PDF')).click()
        body = (await req.value).post_data or ''
        d = await dl.value
        path = OUT + d.suggested_filename
        await d.save_as(path)
        check('dashboard: the page sent to the server is the one drawn, in the dark theme showing', 'data-theme=\\"dark\\"' in body and 'dash-root' in body, body[:200])
        check('dashboard: …with its charts as drawn markup and no script', '<svg' in body and '<script' not in body.lower(), ('<svg' in body, '<script' in body.lower()))
        check('dashboard: …laid out in pages as wide as the page, nothing it loads from the network', '@page{size:' in body and "default-src 'none'" in body)
        boxes = [tuple(round(float(x)) for x in m.decode().split()[2:]) for m in re.findall(rb'/MediaBox\s*\[([^\]]+)\]', open(path, 'rb').read())]
        check('dashboard: the PDF has pages of one size, taller than wide like a sheet', len(set(boxes)) == 1 and boxes[0][1] > boxes[0][0], boxes)
        check('dashboard: …more than one page for a page this long', pages(path) >= 2, pages(path))

        # --- Markdown: the deck as a document ---------------------------------------------------------
        await pg.goto(f'{BASE}/?p=tingly-design-intro-slides')
        await pg.wait_for_timeout(3500)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_download(timeout=30000) as dl:
            await pg.get_by_role('menuitem', name=re.compile('^Markdown')).click()
        d = await dl.value
        path = OUT + d.suggested_filename
        await d.save_as(path)
        md = open(path, encoding='utf-8').read()
        check('slides: Markdown saves as a .md file', d.suggested_filename.endswith('.md'), d.suggested_filename)
        check('slides: …headed by the deck title, with the slide titles below it', md.startswith('# ') and md.count('\n### ') >= 3, md[:200])
        check('slides: …with a table written as a table and the notes as quotes', '| --- |' in md and '\n> **' in md)
        check('slides: …and no slide markup', '<section' not in md and 'style=' not in md)

        # --- Markdown: the doc as one document ------------------------------------------------------
        await pg.goto(f'{BASE}/?p=tingly-design-guide-doc')
        await pg.wait_for_timeout(3500)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_download(timeout=30000) as dl:
            await pg.get_by_role('menuitem', name=re.compile('^Markdown$')).click()
        d = await dl.value
        path = OUT + d.suggested_filename
        await d.save_as(path)
        md = markdown_of(path)
        check('docs: the whole doc saves as Markdown (a .zip when it has pictures)', d.suggested_filename.endswith(('.md', '.zip')), d.suggested_filename)
        check('docs: …headed by the doc title, with each tab a section under it', md.startswith('# Tingly Design Handbook Doc\n') and md.count('\n## ') >= 3 and '\n---\n' not in md, md[:200])
        outside = re.sub(r'```.*?```', '', md, flags=re.S)
        check('docs: …and no tab keeps a second top-level heading', len(re.findall(r'^# ', outside, flags=re.M)) == 1)

        # --- Word: the whole doc as a .docx ----------------------------------------------------------
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_download(timeout=30000) as dl:
            await pg.get_by_role('menuitem', name=re.compile('^Word document')).click()
        d = await dl.value
        path = OUT + d.suggested_filename
        await d.save_as(path)
        check('docs: the whole doc saves as a .docx', d.suggested_filename.endswith('.docx'), d.suggested_filename)
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            body = z.read('word/document.xml').decode('utf-8')
        check('docs: …a Word package with the doc title as a heading and its tables', 'word/document.xml' in names and '<w:pStyle w:val="Heading1"/>' in body and body.count('<w:tbl>') >= 3, str(names))
        check('docs: …and the architecture picture drawn to a PNG inside it', any(n.startswith('word/media/') and n.endswith('.png') for n in names), str(names))

        # --- copy as Markdown: the tab on the clipboard ----------------------------------------------
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        await pg.get_by_role('menuitem', name=re.compile(r'^Copy as Markdown \(this tab\)')).click()
        await pg.wait_for_timeout(500)
        clip = await pg.evaluate('navigator.clipboard.readText()')
        check('docs: Copy as Markdown puts the open tab on the clipboard, headed by its title', clip.startswith('# ') and len(clip) > 200, clip[:120])

        # --- web fonts travel inside the page, so a server with no network still prints them --------------
        face = "@font-face{font-family:'Source Serif 4';src:url(data:font/woff2;base64,AAEAAA==) format('woff2')}"
        await pg.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(body=face, content_type='text/css', headers={'access-control-allow-origin': '*'}))
        await pg.goto(f'{BASE}/?p=tingly-design-guide-doc')
        await pg.wait_for_timeout(3500)
        await pg.locator('[data-theme-button]').click()
        await pg.locator('[data-testid=doc-theme] [data-font-body=serif]').click()
        await pg.wait_for_timeout(1500)
        await pg.locator('[data-theme-button]').click()
        await pg.mouse.move(800, 600)
        await pg.wait_for_timeout(500)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_request('**/api/pdf') as req:
            await pg.get_by_role('menuitem', name=re.compile('^PDF')).click()
        body = (await req.value).post_data or ''
        check('docs: the serif face is inlined into the page sent to the server', '@font-face' in body and 'Source Serif 4' in body, ('googleapis' in body, 'serif' in body.lower(), len(body)))
        check('docs: …and the hosted stylesheet link is gone', 'fonts.googleapis.com/css2' not in body)
        await pg.unroute('https://fonts.googleapis.com/**')

        # --- no Chrome on the server: the print window ------------------------------------------------
        await pg.route('**/api/render', lambda r: r.fulfill(json={'chrome': False, 'ffmpeg': False}))
        await pg.goto(f'{BASE}/?p=tingly-design-intro-slides')
        await pg.wait_for_timeout(3500)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        detail = await hint(pg, re.compile('^PDF'))
        check('without Chrome the PDF item says it opens the print dialog', 'print dialog' in detail, detail)
        async with ctx.expect_page() as popup:
            await pg.get_by_role('menuitem', name=re.compile('^PDF')).click()
        w = await popup.value
        await w.wait_for_load_state()
        check('…and opens the deck laid out for printing', await w.locator('.dc-slide-host').count() == 8)

        await pg.goto(f'{BASE}/?p=tingly-box-usage-dashboard')
        await pg.wait_for_timeout(3500)
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        detail = await hint(pg, re.compile('^PDF'))
        check('without Chrome the dashboard PDF item says so too', 'print dialog' in detail, detail)
        async with ctx.expect_page() as popup:
            await pg.get_by_role('menuitem', name=re.compile('^PDF')).click()
        w = await popup.value
        await w.wait_for_load_state()
        check('…and opens the page as drawn, with its charts, for printing', await w.locator('#dash-root svg').count() >= 2 and await w.locator('script').count() == 1, await w.locator('script').count())

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed: raise SystemExit(1)

asyncio.run(main())
