"""End-to-end checks for slide layouts and masters. Run with `pnpm dev` up: python3 e2e/slide_layouts.py"""
import os, re, asyncio, subprocess, time, json
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DECK = os.path.join(REPO, 'projects/tingly-design-intro-slides')
CHROME = os.environ.get('DC_CHROME')

def src(name): return open(os.path.join(DECK, name), encoding='utf-8').read()
def exists(name): return os.path.exists(os.path.join(DECK, name))
def deck(): return json.loads(src('deck.json'))
def section_style(s): return re.search(r'<section\b[^>]*\bstyle="([^"]*)"', s).group(1)

def restore():
    subprocess.run(['git', 'checkout', '--', 'projects/tingly-design-intro-slides'], cwd=REPO)
    subprocess.run(['git', 'clean', '-fdq', '--', 'projects/tingly-design-intro-slides'], cwd=REPO)

async def wait_for(pred, timeout=8.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if pred(): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    return False

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

STAGE = '.sframe.f-stage'

async def point(pg, css, n=0):
    fr = pg.frame_locator(f'{STAGE} iframe')
    r = await fr.locator(css).nth(n).evaluate('e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }')
    box = await pg.locator(STAGE).bounding_box()
    k = box['width'] / 1920
    return box['x'] + (r[0] + r[2] / 2) * k, box['y'] + (r[1] + r[3] / 2) * k

async def click_in(pg, css, n=0):
    x, y = await point(pg, css, n)
    await pg.mouse.click(x, y)

async def stage_ready(pg, slide_id):
    await expect(pg.locator(f'{STAGE} iframe')).to_have_count(1)
    await pg.frame_locator(f'{STAGE} iframe').locator(f'section#{slide_id}').wait_for()
    await pg.wait_for_timeout(300)

async def clear_selection(pg):
    box = await pg.locator('.sarea').bounding_box()
    await pg.mouse.click(box['x'] + 4, box['y'] + 4)

async def main():
    os.makedirs(OUT, exist_ok=True)
    restore()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1600, 'height': 1000}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and '409 (Conflict)' not in m.text and errs.append(m.text))
        await pg.goto(BASE + '/?p=tingly-design-intro-slides&s=box')
        await stage_ready(pg, 'box')

        # --- a new page starts from a layout, not a copy of its neighbour -----------
        await pg.locator('.addslide').click()
        await expect(pg.locator('.ldialog.layoutpick')).to_be_visible()
        names = await pg.locator('.ldialog.layoutpick .lp-name').all_inner_texts()
        check('the picker offers a blank page and six starter layouts', len(names) == 7 and any('Title and content' in n for n in names), str(names))
        await pg.locator('.ldialog.layoutpick .lp-item', has_text='Title and content').click()
        await expect(pg.locator('.ldialog.layoutpick .lp-preview .sframe')).to_be_visible()
        await pg.locator('.ldialog.layoutpick footer .btn.primary').click()
        ok = await wait_for(lambda: 'slide-9' in deck()['order'] and exists('slides/slide-9.html'))
        check('a new page is made from the chosen layout', ok and deck()['order'].index('slide-9') == deck()['order'].index('box') + 1)
        d = deck()
        check('a starter layout becomes a file of the deck on first use', 'title-body' in d.get('layouts', {}) and exists('layouts/title-body.html'))
        s = src('slides/slide-9.html')
        check('the new page says which layout it is built from', 'data-layout="title-body"' in s and 'data-slot="title"' in s and '>Title<' in s, s[:400])
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'slide-9' not in deck()['order'] and not exists('slides/slide-9.html'))
        check('undo takes the new page and its file back in one step', ok)

        # --- saving a page as a layout --------------------------------------------
        await pg.locator('.thumb[data-slide="box"]').click(button='right')
        await pg.get_by_role('menuitem', name=re.compile('Save as a layout')).click()
        await expect(pg.locator('.ldialog.savelayout')).to_be_visible()
        await pg.locator('.ldialog.savelayout input').fill('Box layout')
        await pg.locator('.ldialog.savelayout button[type="submit"]').click()
        ok = await wait_for(lambda: any(x.get('name') == 'Box layout' for x in deck().get('layouts', {}).values()) and exists('layouts/box-layout.html'))
        check('saving a page writes a layout file and names it in deck.json', ok)
        check('the saved page records its layout', 'data-layout="box-layout"' in src('slides/box.html'))
        ls = src('layouts/box-layout.html')
        check('the layout keeps the frame and drops that page’s words', 'data-slot="title"' in ls and 'Any agent, any model' not in ls, ls[:300])

        # --- applying a layout to an existing page ---------------------------------
        await pg.locator('.thumb[data-slide="team"]').click(button='right')
        await pg.get_by_role('menuitem', name=re.compile('Apply a layout')).click()
        await expect(pg.locator('.ldialog.layoutpick')).to_be_visible()
        await pg.locator('.ldialog.layoutpick .lp-item', has_text='Box layout').click()
        await expect(pg.locator('.ldialog.layoutpick .lp-plan')).to_be_visible()
        await pg.locator('.ldialog.layoutpick footer .btn.primary').click()
        ok = await wait_for(lambda: 'data-layout="box-layout"' in src('slides/team.html'))
        check('an existing page takes another layout', ok)
        check('applying a layout keeps the page’s words', 'One box for the whole team' in src('slides/team.html'))

        # --- changing the layout updates every page, one undo ----------------------
        await clear_selection(pg)
        await pg.locator('.panel .layoutrow .lname', has_text='Box layout').click()
        await expect(pg.locator('.layoutbar')).to_be_visible()
        await expect(pg.frame_locator(f'{STAGE} iframe').locator('section#box-layout')).to_have_count(1)
        pad = pg.locator('.panel input[aria-label="Padding"]')
        await pad.fill('90px')
        await pad.press('Enter')
        ok = await wait_for(lambda: 'padding:90px' in section_style(src('layouts/box-layout.html')))
        check('editing the layout writes its file', ok)
        ok = await wait_for(lambda: 'padding:90px' in section_style(src('slides/box.html')) and 'padding:90px' in section_style(src('slides/team.html')))
        check('every page using it follows, without touching their words', ok and 'One box for the whole team' in src('slides/team.html'))
        await pg.locator('.layoutbar .lt').click()
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'padding:90px' not in section_style(src('layouts/box-layout.html')) and 'padding:90px' not in section_style(src('slides/team.html')))
        check('one undo takes the layout and its pages back together', ok)
        await pg.locator('.layoutbar .lt').click()
        await pg.keyboard.press('Control+Shift+z')
        ok = await wait_for(lambda: 'padding:90px' in section_style(src('layouts/box-layout.html')) and 'padding:90px' in section_style(src('slides/team.html')))
        check('redo brings them back together', ok)
        await pg.locator('.layoutbar .btn.primary').click()  # Done

        # --- a page's own override survives a layout change; reset takes it back ----
        await stage_ready(pg, 'team')
        await click_in(pg, 'section#team h2[data-slot="title"]')
        size = pg.locator('.panel input[aria-label="Font size"]')
        await size.fill('42')
        await size.press('Enter')
        ok = await wait_for(lambda: 'data-ov="style"' in src('slides/team.html') and 'font-size:42px' in src('slides/team.html'))
        check('a page’s own style change is recorded as an override', ok)
        await clear_selection(pg)
        await pg.locator('.panel .layoutrow .lname', has_text='Box layout').click()
        await expect(pg.locator('.layoutbar')).to_be_visible()
        pad = pg.locator('.panel input[aria-label="Padding"]')
        await pad.fill('80px')
        await pad.press('Enter')
        ok = await wait_for(lambda: 'padding:80px' in section_style(src('layouts/box-layout.html')))
        team = src('slides/team.html')
        check('a layout change passes a page’s override by', ok and 'font-size:42px' in team and 'data-ov="style"' in team)
        await pg.locator('.layoutbar .btn.primary').click()
        await pg.locator('.thumb[data-slide="team"]').click()  # whole page selected
        await pg.get_by_role('button', name='Reset to layout').click()
        ok = await wait_for(lambda: 'data-ov' not in src('slides/team.html') and 'font-size:42px' not in src('slides/team.html'))
        check('“Reset to layout” lets the layout’s look back in', ok)

        # --- a layout with pages is not deleted silently ---------------------------
        await clear_selection(pg)
        await pg.locator('.panel .layoutrow button[aria-label="Delete layout"]').click()
        await expect(pg.locator('.confirmdlg')).to_be_visible()
        text = await pg.locator('.confirmdlg').inner_text()
        check('deleting a layout asks, and says how many pages use it', '2 slides' in text, text)
        await pg.locator('.confirmdlg .btn.danger').click()
        ok = await wait_for(lambda: not exists('layouts/box-layout.html') and 'box-layout' not in deck().get('layouts', {}))
        check('the layout file and its deck entry go', ok)
        check('the pages keep their content and stop following it', 'One box for the whole team' in src('slides/team.html') and 'data-layout="box-layout"' not in src('slides/team.html'))

        # --- the slides still pass the format check (rendering, present and export follow the same source)
        await expect(pg.locator('.issues')).to_have_count(0)
        check('the pages still pass the slide format check', len(errs) == 0, str(errs[:3]))
        await pg.screenshot(path=OUT + 'slide-layouts.png')
        await b.close()

    restore()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    if bad:
        print('failed: ' + ', '.join(bad))
        raise SystemExit(1)

try:
    asyncio.run(main())
finally:
    # a failing check must not leave the sample deck (or an untracked layouts/) behind for the next suite
    restore()
