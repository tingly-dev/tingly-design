"""The scrolled long page in the motion editor (.design/scroll-long-page.md §5.2): a page map beside the stage
(every chapter a band, the shown window a frame that follows the playhead, pressing it scrolls the stage), the
beat markers saying their place in scroll pixels, the scene's Scroll row (the scene's length follows it, as one
undo step) and an element's Pin row; an ordinary piece has no map. Works on a scratch copy of the reference page
(`projects/zz-scroll-editor`) and removes it after.
Run with `pnpm dev` up: python3 e2e/scroll_editor.py  (or `pnpm e2e scroll_editor`)."""
import asyncio
import os
import re
import shutil

from playwright.async_api import async_playwright, expect

from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-scroll-editor'
DIR = os.path.join(REPO, 'projects', NAME)
SRC = os.path.join(REPO, 'projects', 'tingly-design-scroll-motion')
OUT = os.path.join(REPO, 'e2e', 'out') + '/'

check, results = checker()


def setup():
    shutil.rmtree(DIR, ignore_errors=True)
    shutil.copytree(SRC, DIR, ignore=shutil.ignore_patterns('build.mjs'))


def page_html():
    return open(os.path.join(DIR, 'scenes', 'page.html'), encoding='utf-8').read()


async def run_lang(pg, lang):
    en = lang == 'en'
    setup()
    await pg.goto(BASE + f'/?p={NAME}&lang={lang}&theme=light')
    await expect(pg.locator('.mscrollmap')).to_be_visible(timeout=30000)
    await pg.wait_for_timeout(800)
    bands = await pg.locator('.mscrollband').count()
    check(f'[{lang}] the page map has a band for every chapter', bands == 6, str(bands))
    read0 = await pg.locator('.mscrollread').inner_text()
    check(f'[{lang}] it reads the stage\'s place at the top', '0 px' in read0 and ('screen 1.0' in read0 or '第 1.0' in read0), read0)

    rail = pg.locator('.mscrollrail')
    box = await rail.bounding_box()
    await pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.5)
    await pg.wait_for_timeout(600)
    read1 = await pg.locator('.mscrollread').inner_text()
    px = int(re.match(r'([\d,]+) px', read1).group(1).replace(',', '')) if re.match(r'([\d,]+) px', read1) else 0
    check(f'[{lang}] pressing the middle of the rail scrolls the stage there (about 3,100 px)', 2800 < px < 3400, read1)
    win = await pg.locator('.mscrollwin').bounding_box()
    check(f'[{lang}] the window frame sits at that place on the rail', abs((win['y'] - box['y']) / box['height'] - px / 7200) < 0.03, str(win))
    # the stage drew the scrolled scene: the pinned title holds near the top, not at its layout place (1160 px)
    top = await pg.frame_locator('.medit iframe').locator('#feat-title').evaluate('el => el.getBoundingClientRect().top')
    check(f'[{lang}] the stage shows the scrolled layout', top < 700, str(top))

    # beat markers say their place in scroll pixels
    hint = await pg.locator('.mbeat').first.get_attribute('title')
    check(f'[{lang}] a chapter marker names its scroll position', hint is not None and ' px' in hint, str(hint))

    # the Scroll row: select the scene
    await pg.evaluate("""() => { const s = window.__dc.getState(); const sel = [{ kind: 'el', file: 'scenes/page.html', tid: 0 }]; window.__dc.setState({ selected: sel, selection: sel[0] }); }""")
    label = 'Scroll' if en else '滚动'
    field = pg.get_by_label(label, exact=True)
    await expect(field.first).to_be_visible(timeout=10000)
    await field.first.fill('7200px 900px 400')
    await field.first.press('Enter')
    await pg.wait_for_timeout(700)
    src = page_html()
    check(f'[{lang}] the Scroll row writes data-scroll', 'data-scroll="7200px 900px 400"' in src, src[:200])
    check(f'[{lang}] and the scene length that goes with it (6300 px at 400/s = 15.75 s)', 'data-duration="15.75s"' in src, src[:300])
    # an element's Pin row (a child of the scrolled section): written as data-pin, refused when it ends before it starts
    tags = [m for m in re.finditer(r'<([a-z0-9]+)([^>]*?)>', page_html()) if not m.group(0).startswith('</')]
    tid = next(k for k, m in enumerate(tags) if 'id="feat-title"' in m.group(2))
    await pg.evaluate("(tid) => { const sel = [{ kind: 'el', file: 'scenes/page.html', tid }]; window.__dc.setState({ selected: sel, selection: sel[0] }); }", tid)
    pin_label = 'Pin' if en else '钉住'
    pin = pg.get_by_label(pin_label, exact=True)
    await expect(pin.first).to_be_visible(timeout=10000)
    await pin.first.fill('6s 2s')
    await pin.first.press('Enter')
    await pg.wait_for_timeout(500)
    check(f'[{lang}] the Pin row refuses a span that ends before it starts', 'data-pin="6s 2s"' not in page_html(), '')
    await pin.first.fill('5s 12s')
    await pin.first.press('Enter')
    await pg.wait_for_timeout(600)
    check(f'[{lang}] and writes a good one as data-pin', 'data-pin="5s 12s"' in page_html(), '')
    await pg.evaluate("() => { const sel = [{ kind: 'el', file: 'scenes/page.html', tid: 0 }]; window.__dc.setState({ selected: sel, selection: sel[0] }); }")
    await expect(pg.get_by_label(label, exact=True).first).to_be_visible(timeout=10000)
    field = pg.get_by_label(label, exact=True)
    await field.first.fill('900px 900px 400')
    await field.first.press('Enter')
    await pg.wait_for_timeout(500)
    check(f'[{lang}] a layout no taller than the frame is refused and nothing is written', 'data-scroll="7200px 900px 400"' in page_html(), '')


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}), args=['--no-sandbox'])
        try:
            for lang in ('en', 'zh'):
                ctx = await browser.new_context(viewport={'width': 1600, 'height': 1000})
                pg = await ctx.new_page()
                errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)))
                await run_lang(pg, lang)
                check(f'[{lang}] no script errors', not errs, str(errs))
                await ctx.close()
            # an ordinary piece has no map
            ctx = await browser.new_context(viewport={'width': 1600, 'height': 1000})
            pg = await ctx.new_page()
            await pg.goto(BASE + '/?p=tingly-design-flat3d-motion&theme=light')
            await expect(pg.locator('.mstage')).to_be_visible(timeout=30000)
            await pg.wait_for_timeout(1500)
            check('an ordinary piece has no page map', await pg.locator('.mscrollmap').count() == 0, '')
            await ctx.close()
        finally:
            await browser.close()
            shutil.rmtree(DIR, ignore_errors=True)


if __name__ == '__main__':
    asyncio.run(main())
