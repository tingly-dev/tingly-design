"""Prototype links: an element jumps to another slide / artboard / URL when presented.

Run: `pnpm e2e prototype`, or `pnpm dev` up + `python3 e2e/prototype.py`.
Checks the author UI (Properties' "Link to"), the edit-mode chain mark, present-mode
jumping, blank-click paging, Backspace / Back, broken and refused targets, the
keyboard path, the single-file HTML export, the canvas, and click latency with 50
hotspots. The samples are edited in place and `git checkout`ed back.
"""
import os, re, time, asyncio, subprocess
from statistics import median
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLIDES = os.path.join(REPO, 'projects/tingly-design-intro-slides')
BOX = os.path.join(SLIDES, 'slides/box.html')
CANVAS = os.path.join(REPO, 'projects/tingly-box-console-canvas')
MAIN = os.path.join(CANVAS, 'Main.dc.html')
CHROME = os.environ.get('DC_CHROME')
DECK_W = 1920

def src(path=BOX):
    return open(path, encoding='utf-8').read()

def write(path, text):
    open(path, 'w', encoding='utf-8').write(text)

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

def restore():
    for d in ('projects/tingly-design-intro-slides', 'projects/tingly-box-console-canvas'):
        subprocess.run(['git', 'checkout', '--', d], cwd=REPO)
        subprocess.run(['git', 'clean', '-fdq', '--', d], cwd=REPO)

async def wait_async(pred, timeout=6.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if await pred():
                return True
        except Exception:
            pass
        await asyncio.sleep(0.08)
    return False

async def wait_true(pred, timeout=6.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if pred():
                return True
        except Exception:
            pass
        await asyncio.sleep(0.08)
    return False

async def page_no(pg):
    return (await pg.locator('.pbar span').inner_text()).strip()

async def wait_page(pg, want, timeout=6.0):
    return await wait_async(lambda: _is_page(pg, want), timeout)

async def _is_page(pg, want):
    return (await page_no(pg)) == want

async def coords(pg, frame_sel, locator_sel, nth=None):
    """Screen point of an element inside a scaled stage / present frame."""
    fr = pg.frame_locator(frame_sel)
    loc = fr.locator(locator_sel)
    if nth is not None:
        loc = loc.nth(nth)
    r = await loc.evaluate('e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }')
    box = await pg.locator(frame_sel.replace(' iframe', '')).bounding_box()
    k = box['width'] / DECK_W
    return box['x'] + (r[0] + r[2] / 2) * k, box['y'] + (r[1] + r[3] / 2) * k

async def click_in(pg, frame_sel, locator_sel, nth=None):
    x, y = await coords(pg, frame_sel, locator_sel, nth)
    await pg.mouse.click(x, y)
    return x, y

async def main():
    os.makedirs(OUT, exist_ok=True)
    restore()
    ok = True
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))

        # ------------------------------------------------------------ slides: author UI
        await pg.goto(BASE + '/?p=tingly-design-intro-slides&s=box')
        stage = '.sframe.f-stage iframe'
        await pg.frame_locator(stage).locator('section#box').wait_for()
        await pg.wait_for_timeout(400)
        await click_in(pg, stage, 'h2')
        await expect(pg.locator('.prompt .target')).to_contain_text('<h2>')
        link_sel = pg.locator('.panel select[aria-label="Link to"]')
        await link_sel.wait_for()
        check('the Properties panel has a Link to picker', True)
        await link_sel.select_option('design')
        check('choosing a slide writes data-goto into the slide file', await wait_true(lambda: 'data-goto="design"' in src()))
        await pg.wait_for_timeout(300)
        badge = await pg.frame_locator(stage).locator('[data-dc-link-badge]').count()
        check('a chain mark is drawn on the linked element while editing', badge >= 1, f'badges={badge}')
        await pg.locator('.panel h3', has_text='Link to').scroll_into_view_if_needed()
        await pg.wait_for_timeout(250)
        await pg.screenshot(path=OUT + 'prototype-panel-en-light.png')

        # ------------------------------------------------------------ slides: presenting
        await pg.keyboard.press('Shift+F5')
        await expect(pg.locator('.present')).to_be_visible()
        check('present starts on the current slide', await wait_page(pg, '2 / 8'))
        present = '.pslide.in .sframe.f-present iframe'
        await pg.frame_locator(present).locator('section#box').wait_for()
        await pg.wait_for_timeout(300)
        tab = await pg.frame_locator(present).locator('h2[data-dc-link]').evaluate('e => e.getAttribute("tabindex")')
        check('presenting, the hotspot is focusable (Tab reaches it)', tab == '0', f'tabindex={tab}')
        await pg.frame_locator(present).locator('h2').focus()
        await pg.wait_for_timeout(250)
        await pg.screenshot(path=OUT + 'prototype-present-hotspot-en-light.png')
        await click_in(pg, present, 'h2')
        check('clicking the hotspot jumps to its slide', await wait_page(pg, '5 / 8'), await page_no(pg))
        check('a Back button appears after a jump', await pg.locator('.pbar button[aria-label="Back"]').count() == 1)
        await pg.locator('.pbar button[aria-label="Back"]').click()
        check('Back returns to the slide the jump came from', await wait_page(pg, '2 / 8'), await page_no(pg))

        # keyboard: focus the hotspot, Enter jumps; Back returns again
        await pg.wait_for_timeout(300)
        await pg.frame_locator(present).locator('h2').focus()
        await pg.keyboard.press('Enter')
        check('Enter on a focused hotspot jumps', await wait_page(pg, '5 / 8'), await page_no(pg))
        await pg.locator('.pbar button[aria-label="Back"]').click()
        await wait_page(pg, '2 / 8')
        await pg.wait_for_timeout(700)

        # click blank: still pages; then Backspace walks back
        await click_in(pg, present, 'h2')
        await wait_page(pg, '5 / 8')
        await pg.wait_for_timeout(700)
        await click_in(pg, present, 'section#design h2')
        check('a click away from the hotspot still turns the page', await wait_page(pg, '6 / 8'), await page_no(pg))
        await pg.keyboard.press('Backspace')
        check('Backspace goes to the previous slide', await wait_page(pg, '5 / 8'), await page_no(pg))
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.present')).to_have_count(0)

        # ------------------------------------------------------------ external URL
        await click_in(pg, stage, 'h2')
        await link_sel.select_option('__url')
        url_field = pg.locator('.panel input[aria-label="Link URL"]')
        await url_field.fill('javascript:alert(1)')
        await url_field.press('Enter')
        await pg.wait_for_timeout(300)
        check('a javascript: URL is refused (nothing written)', 'javascript:' not in src())
        check('the refusal is shown', await pg.locator('.toast').count() >= 1)
        await url_field.fill('https://example.com')
        await url_field.press('Enter')
        check('a safe external URL is written', await wait_true(lambda: 'data-goto="https://example.com"' in src()))
        await pg.goto(BASE + '/?p=tingly-design-intro-slides&s=box')
        await pg.frame_locator(stage).locator('section#box').wait_for()
        await pg.wait_for_timeout(400)
        await pg.keyboard.press('Shift+F5')
        await expect(pg.locator('.present')).to_be_visible()
        await pg.frame_locator(present).locator('section#box').wait_for()
        await pg.wait_for_timeout(300)
        async with pg.expect_popup() as pop:
            await click_in(pg, present, 'h2')
        popup = await pop.value
        got = await wait_async(lambda: _url_has(popup, 'example.com'), 4.0)
        check('an external link opens a new tab', got, popup.url)
        check('presenting does not leave the deck for an external link', (await page_no(pg)) == '2 / 8', await page_no(pg))
        await popup.close()
        await pg.keyboard.press('Escape')

        # ------------------------------------------------------------ broken target
        write(BOX, re.sub(r'data-goto="[^"]*"', 'data-goto="gone"', src()))
        await pg.reload()
        await pg.frame_locator(stage).locator('section#box').wait_for()
        await pg.wait_for_timeout(400)
        await click_in(pg, stage, 'h2')
        await expect(pg.locator('.panel .notice')).to_contain_text('no longer exists', timeout=8000)
        check('a deleted target is shown as broken', True)
        await link_sel.select_option('team')
        check('a broken link can be replaced', await wait_true(lambda: 'data-goto="team"' in src()))

        # ------------------------------------------------------------ single-file HTML export
        await click_in(pg, stage, 'h2')
        await link_sel.select_option('design')
        await wait_true(lambda: 'data-goto="design"' in src())
        await pg.wait_for_timeout(400)
        async with pg.expect_download() as dl:
            await pg.locator('button[aria-label="Import / Export"]').click()
            await pg.locator('.menu .mi', has_text='HTML page').first.click()
        d = await dl.value
        hpath = OUT + d.suggested_filename
        await d.save_as(hpath)
        html = src(hpath)
        check('the HTML export keeps the link and the slide id', 'data-goto="design"' in html and 'data-slide="design"' in html)

        # ------------------------------------------------------------ 50 hotspots: click latency
        grid = ('<div style="position:absolute;left:120px;top:600px;width:1680px;display:flex;flex-wrap:wrap;gap:6px">'
                + ''.join(f'<div data-goto="design" style="width:150px;height:40px;background:#eef2f7;border-radius:6px">{i}</div>' for i in range(50))
                + '</div>')
        write(BOX, src().replace('</section>', grid + '</section>'))
        await pg.reload()
        await pg.frame_locator(stage).locator('section#box').wait_for()
        await pg.wait_for_timeout(600)
        await click_in(pg, stage, 'h2')
        await pg.keyboard.press('Shift+F5')
        await expect(pg.locator('.present')).to_be_visible()
        await pg.frame_locator(present).locator('section#box').wait_for()
        await pg.wait_for_timeout(400)
        await pg.evaluate("""() => {
          window.__protoT = 0; window.__protoStart = 0;
          const span = document.querySelector('.pbar span');
          new MutationObserver(() => { if (!window.__protoT && window.__protoStart) window.__protoT = performance.now() - window.__protoStart; })
            .observe(span, { childList: true, characterData: true, subtree: true });
        }""")
        times = []
        hx, hy = await coords(pg, present, 'div[data-goto]', 25)
        for _ in range(5):
            await pg.evaluate("() => { window.__protoT = 0; window.__protoStart = performance.now(); }")
            await pg.mouse.click(hx, hy)
            await wait_page(pg, '5 / 8')
            await pg.wait_for_timeout(80)
            dt = await pg.evaluate("() => window.__protoT")
            if dt:
                times.append(dt)
            await pg.keyboard.press('Backspace')
            await wait_page(pg, '2 / 8')
        await pg.keyboard.press('Escape')
        med = median(times) if times else -1
        check('click latency with 50 hotspots is under 50 ms', 0 < med < 50, f'median {med:.1f}ms of {times}')
        print(f'prototype click latency (50 hotspots): median {med:.1f} ms, all {["%.1f" % t for t in times]}')

        # ------------------------------------------------------------ canvas
        restore()
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.wait_for_timeout(2500)
        mainfr = '[data-board="Main.dc.html"] iframe'
        await pg.frame_locator(mainfr).locator('h1').wait_for()
        if await pg.locator('.panel').count() == 0:
            await pg.locator('[data-pane="inspector"]').click()
            await pg.locator('.panel').wait_for()
        await pg.frame_locator(mainfr).locator('h1').click()
        link2 = pg.locator('.panel select[aria-label="Link to"]')
        await link2.wait_for()
        await link2.select_option('Flow.dc.html')
        check('the canvas picks another artboard and writes data-goto', await wait_true(lambda: 'data-goto="Flow.dc.html"' in src(MAIN)))
        await pg.wait_for_timeout(300)
        cbadge = await pg.frame_locator(mainfr).locator('[data-dc-link-badge]').count()
        check('the canvas draws the chain mark while editing', cbadge >= 1, f'badges={cbadge}')
        await pg.locator('[data-board="Main.dc.html"] .strip button[aria-label^="Open"]').click()
        focus = pg.frame_locator('.focus iframe')
        await expect(focus.locator('text=Team settings')).to_be_visible()
        await focus.locator('h1').click()
        check('in play, clicking the hotspot focuses the linked artboard', await wait_async(lambda: focus.locator('text=How a request is routed').is_visible(), 6.0))
        await pg.keyboard.press('Escape')

        check('no page errors', not errs, '; '.join(errs[:3]))
        await b.close()
    restore()
    failed = [n for n, good in results if not good]
    if failed:
        ok = False
        print('failed:', failed)
    if not ok:
        raise SystemExit(1)

async def _url_has(popup, needle):
    return needle in popup.url

asyncio.run(main())
