"""End-to-end checks for a single kind's preview: `?kind=<kind>&preview=1`, no portal, read-only.

Run with `pnpm dev` up: python3 e2e/preview.py  (DC_CHROME=/path/to/chrome for another Chromium)

Covers: each of the six kinds opened through the preview address with only its editor on screen, one
basic operation in each (canvas select and retype, slide paging, design-system navigation, dashboard
sources, doc tabs and typing, motion scenes and play), a change shown but never written to the
project, the read-only request bar, the "Preview" chip and its "Edit" link, a project picked by
itself when none is named, a kind that does not match the project refused, a missing or unknown
kind explained, and the preview framed by a host page.

The samples are only read: the suite restores the two it types into when it is done.
"""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
from common import api_at, checker, restore_project

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
API = os.environ.get('DC_API', 'http://localhost:8787')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
CHROME = os.environ.get('DC_CHROME')

CANVAS = 'tingly-box-console-canvas'
SLIDES = 'tingly-design-intro-slides'
DS = 'tingly-design-system'
DASH = 'tingly-box-usage-dashboard'
DOCS = 'tingly-design-guide-doc'
MOTION = 'tingly-design-motion'

check, results = checker()


def preview_url(kind, project=None):
    q = f'?kind={kind}&preview=1'
    if project:
        q += f'&p={project}'
    return BASE + '/' + q


async def open_preview(pg, kind, project=None):
    await pg.goto(preview_url(kind, project))


async def is_preview(pg):
    """The one thing every preview shows: the chip in the kind's own top bar, and no portal."""
    return await pg.locator('.topbar .previewchip[data-preview]').count() == 1 and await pg.locator('.launcher').count() == 0


def files_of(name):
    return api_at(API, f'/api/projects/{name}/files')['files']


def content(name, path):
    return files_of(name).get(path, {}).get('content')


def restore():
    restore_project(f'projects/{CANVAS}', f'projects/{DOCS}')


async def main():
    os.makedirs(OUT, exist_ok=True)
    restore()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 960}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and errs.append(m.text))

        try:
            # --- canvas: select, then retype without writing --------------------------------------
            await open_preview(pg, 'design', CANVAS)
            main = pg.frame_locator('[data-board="Main.dc.html"] iframe')
            await expect(main.locator('h1')).to_contain_text('Team settings', timeout=15000)
            await expect(pg.locator('.topbar .previewchip')).to_be_visible()
            check('canvas: the preview mounts the canvas editor and shows the preview chip, no portal', await is_preview(pg))
            await main.locator('h1').click()
            await expect(pg.locator('.lr[aria-selected="true"]')).to_contain_text('Team settings')
            check('canvas: clicking selects the element and the layer tree follows', True)
            before = content(CANVAS, 'Main.dc.html')
            await main.locator('p').first.dblclick()
            await pg.keyboard.type('Typed in a preview')
            await pg.keyboard.press('Enter')
            await expect(main.locator('p').first).to_contain_text('Typed in a preview')
            await pg.wait_for_timeout(800)
            check('canvas: typing shows in the artboard', True)
            check('canvas: …and the file on disk is untouched', content(CANVAS, 'Main.dc.html') == before)
            box = pg.locator('.prompt textarea:not([aria-hidden])')
            check(
                'canvas: the request bar is read-only and says so',
                await box.get_attribute('readonly') is not None and 'Read-only preview' in (await box.get_attribute('placeholder')),
            )
            open_link = pg.locator('.topbar a[data-preview-open]')
            href = await open_link.get_attribute('href') or ''
            check('canvas: Edit opens the same project without the preview', f'p={CANVAS}' in href and 'preview=' not in href, href)
            await pg.screenshot(path=OUT + 'preview-canvas.png')

            # --- slides: page -------------------------------------------------------------------
            await open_preview(pg, 'slides', SLIDES)
            await expect(pg.locator('.thumb').first).to_be_visible(timeout=15000)
            await pg.locator('.thumb[data-slide="team"]').click()
            await expect(pg.locator('.thumb.on')).to_have_attribute('data-slide', 'team')
            check('slides: the deck shows and a click flips the page', await is_preview(pg))

            # --- design system: navigation ------------------------------------------------------
            await open_preview(pg, 'design-system', DS)
            await expect(pg.locator('.dsnav .navi').first).to_be_visible(timeout=15000)
            await pg.locator('.dsnav .navi', has_text='Colors').click()
            await expect(pg.locator('.dsnav .navi[aria-current="page"]')).to_contain_text('Colors')
            await expect(pg.locator('.dsmain .dsview')).to_be_visible()
            check('design system: the brand book shows and navigation switches the view', await is_preview(pg))

            # --- dashboard: sources -------------------------------------------------------------
            await open_preview(pg, 'dashboard', DASH)
            await expect(pg.locator('.dashmain')).to_be_visible(timeout=20000)
            # the dashboard opens on its sources; the pane's own button closes and reopens it
            await expect(pg.locator('aside.dashside')).to_be_visible()
            await pg.locator('button[data-pane="sources"]').click()
            await expect(pg.locator('aside.dashside')).to_have_count(0)
            await pg.locator('button[data-pane="sources"]').click()
            await expect(pg.locator('aside.dashside')).to_be_visible()
            check('dashboard: the page shows and the sources pane opens', await is_preview(pg))

            # --- docs: tabs and typing in memory ------------------------------------------------
            await open_preview(pg, 'docs', DOCS)
            body = pg.locator('.docbody')
            await expect(body.locator('h1')).to_have_text('Tingly Design handbook', timeout=15000)
            await pg.locator('.tabname', has_text='Architecture').click()
            await expect(pg.locator('.tabrow.on .tabname')).to_have_text('Architecture')
            await pg.locator('.tabname', has_text='Overview').click()
            await expect(pg.locator('.tabrow.on .tabname')).to_have_text('Overview')
            check('docs: the document shows and tabs switch', await is_preview(pg))
            before = content(DOCS, 'tabs/overview.md')
            await body.locator('p').first.click()
            await pg.keyboard.press('End')
            await pg.keyboard.type(' From a preview.')
            await expect(body).to_contain_text('From a preview.')
            await pg.wait_for_timeout(800)
            check('docs: typing shows in the page', True)
            check('docs: …and the tab on disk is untouched', content(DOCS, 'tabs/overview.md') == before)

            # --- motion: scenes and play --------------------------------------------------------
            await open_preview(pg, 'motion', MOTION)
            await expect(pg.locator('.mscene').first).to_be_visible(timeout=20000)
            scenes = pg.locator('.mscene')
            count = await scenes.count()
            if count > 1:
                await scenes.nth(1).click()
                await expect(scenes.nth(1)).to_have_class(re.compile(r'(^|\s)on(\s|$)'))
            await expect(pg.locator('.mplay')).to_be_enabled()
            await pg.locator('.mplay').click()
            await expect(pg.locator('button.mcatch')).to_be_visible()
            await pg.locator('button.mcatch').click()
            check('motion: a scene is picked and the piece plays', await is_preview(pg))

            # --- a project picked by itself ------------------------------------------------------
            await pg.goto(BASE + '/?kind=docs&preview=1')
            await expect(pg.locator('.docbody h1')).to_be_visible(timeout=20000)
            url = pg.url
            check('with no project named, the newest project of the kind opens and is kept in the address', 'p=' in url and 'preview=1' in url, url)

            # --- refusals and explanations ------------------------------------------------------
            await pg.goto(preview_url('slides', DOCS))
            await expect(pg.locator('[data-preview-mismatch]')).to_be_visible(timeout=15000)
            mismatch = await pg.locator('[data-preview-mismatch]').inner_text()
            check('a project of another kind is refused with what it is', 'This preview is for Slides' in mismatch and 'this project is a Doc' in mismatch and await pg.locator('.sframe').count() == 0, mismatch)
            await pg.goto(BASE + '/?kind=poster&preview=1')
            await expect(pg.locator('[data-preview-notice]')).to_be_visible()
            check('an unknown kind is explained', 'no project kind called' in await pg.locator('[data-preview-notice]').inner_text())
            await pg.goto(BASE + '/?preview=1')
            await expect(pg.locator('[data-preview-notice]')).to_be_visible()
            check('a preview with no kind says which kinds there are', '?kind=' in await pg.locator('[data-preview-notice]').inner_text())

            # --- inside a host page -------------------------------------------------------------
            await pg.set_content(
                '<style>html,body{margin:0;height:100%}iframe{border:0;width:100vw;height:100vh;display:block}</style>'
                f'<iframe title="preview" src="{preview_url("docs", DOCS)}"></iframe>'
            )
            framed = pg.frame_locator('iframe')
            await expect(framed.locator('.docbody h1')).to_have_text('Tingly Design handbook', timeout=20000)
            check('a host page frames the preview: the doc draws and its chip is inside', await framed.locator('.topbar .previewchip').count() == 1)

            check('the suite saw no page errors', not errs, '\n'.join(errs[:5]))
        finally:
            restore()
        await b.close()

    ok = sum(1 for _, r in results if r)
    print(f'\n{ok}/{len(results)} checks passed')
    if ok != len(results):
        raise SystemExit(1)


if __name__ == '__main__':
    asyncio.run(main())
