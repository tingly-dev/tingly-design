"""End-to-end checks for presenting a deck. Run with `pnpm dev` up: python3 e2e/present.py"""
import os, asyncio, subprocess, re, time, json
from playwright.async_api import async_playwright, expect
from common import checker
from common import restore_project

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DECK = os.path.join(REPO, 'projects/tingly-design-intro-slides')
CHROME = os.environ.get('DC_CHROME')  # e.g. /opt/pw-browsers/chromium-1194/chrome-linux/chrome

def deck(): return json.loads(open(os.path.join(DECK, 'deck.json'), encoding='utf-8').read())
def restore():
    restore_project('projects/tingly-design-intro-slides')

def set_skipped(ids, skipped=True):
    """Write or clear the `hidden` attribute on a slide's `<section>`, the same attribute the strip's
    "Skip when presenting" / "Stop skipping" writes."""
    for i in ids:
        path = os.path.join(DECK, 'slides', i + '.html')
        text = open(path, encoding='utf-8').read()
        start = text.find('<section')
        end = text.find('>', start)
        head = text[start:end]
        if skipped and ' hidden' not in head:
            open(path, 'w', encoding='utf-8').write(text[:end] + ' hidden' + text[end:])
        elif not skipped and ' hidden' in head:
            open(path, 'w', encoding='utf-8').write(text[:start] + head.replace(' hidden', '', 1) + text[end:])

async def wait_until(pred, timeout=6.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if await pred(): return True
        except Exception:
            pass
        await asyncio.sleep(0.1)
    return False

check, results = checker()
STAGE = '.sframe.f-stage'

async def stage_ready(pg, slide_id):
    await expect(pg.locator(f'{STAGE} iframe')).to_have_count(1)
    await pg.frame_locator(f'{STAGE} iframe').locator(f'section#{slide_id}').wait_for()
    await pg.wait_for_timeout(300)

async def click_in(pg, css, n=0):
    """Click an element inside the stage slide. Playwright's own clicks ignore the CSS scale on the frame."""
    fr = pg.frame_locator(f'{STAGE} iframe')
    r = await fr.locator(css).nth(n).evaluate('e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }')
    box = await pg.locator(STAGE).bounding_box()
    k = box['width'] / 1920
    await pg.mouse.click(box['x'] + (r[0] + r[2] / 2) * k, box['y'] + (r[1] + r[3] / 2) * k)

async def count(pg):
    return (await pg.locator('.pcount').text_content()).strip()

async def main():
    os.makedirs(OUT, exist_ok=True)
    restore()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and '409 (Conflict)' not in m.text and errs.append(m.text))
        await pg.goto(BASE + '/?p=tingly-design-intro-slides&s=team')
        await stage_ready(pg, 'team')

        # --- present from the current slide -------------------------------------------
        # select something first: leaving the presentation must put the edit state back
        await click_in(pg, 'h2')
        await expect(pg.locator('.lr[aria-selected="true"]')).to_contain_text('One box for the whole team')

        t0 = time.perf_counter()
        await pg.keyboard.press('Shift+F5')
        await expect(pg.locator('.present')).to_be_visible()
        await pg.frame_locator('.pslide iframe').locator('section#team').wait_for()
        first_frame = time.perf_counter() - t0
        print(f'PERF present-first-frame {first_frame * 1000:.0f} ms')
        check('present from this slide starts on it', await count(pg) == '3 / 8', await count(pg))
        check('a fresh present shows one slide', await pg.locator('.pslide').count() == 1)
        check('it enters full screen', await wait_until(lambda: pg.evaluate('!!document.fullscreenElement')))
        check('the editor top bar is gone', await pg.locator('.topbar').count() == 0)
        check('present covers the window', await pg.evaluate(
            "() => { const r = document.querySelector('.present').getBoundingClientRect(); return r.left === 0 && r.top === 0 && Math.round(r.width) === innerWidth && Math.round(r.height) === innerHeight; }"))
        check('the first frame is visible under 1 s', first_frame < 1.0, f'{first_frame * 1000:.0f} ms')
        await pg.screenshot(path=OUT + 'p1-present.png')

        # --- paging keys --------------------------------------------------------------
        await pg.keyboard.press('ArrowRight')
        await expect(pg.locator('.pcount')).to_have_text('4 / 8')
        await pg.keyboard.press('PageDown')
        await expect(pg.locator('.pcount')).to_have_text('5 / 8')
        await pg.keyboard.press(' ')
        await expect(pg.locator('.pcount')).to_have_text('6 / 8')
        await pg.keyboard.press('PageUp')
        await expect(pg.locator('.pcount')).to_have_text('5 / 8')
        await pg.keyboard.press('ArrowLeft')
        await expect(pg.locator('.pcount')).to_have_text('4 / 8')
        check('arrows, PageUp/PageDown and Space page', True)

        # builds first: box has one build, the second move is the next slide
        await pg.keyboard.press('Home')
        await expect(pg.locator('.pcount')).to_have_text('1 / 8')
        check('Home goes to the first slide', True)
        await pg.keyboard.press('ArrowRight')  # cover -> box
        await expect(pg.locator('.pcount')).to_have_text('2 / 8')
        await pg.keyboard.press('ArrowRight')  # box's build
        await expect(pg.locator('.pcount')).to_have_text('2 / 8')
        await pg.keyboard.press('ArrowRight')  # box -> team
        await expect(pg.locator('.pcount')).to_have_text('3 / 8')
        await pg.keyboard.press('End')
        await expect(pg.locator('.pcount')).to_have_text('8 / 8')
        check('End goes to the last slide, and builds step before the next slide', True)

        # going back: a step comes off first, then the previous slide arrives finished (core's pageStep, as the exported player)
        await pg.keyboard.press('Home')
        for _ in range(3):  # cover -> box, box's build, box -> team
            await pg.keyboard.press('ArrowRight')
        await expect(pg.locator('.pcount')).to_have_text('3 / 8')
        await pg.keyboard.press('ArrowLeft')
        await expect(pg.locator('.pcount')).to_have_text('2 / 8')
        built = pg.frame_locator('.pslide.in iframe').locator('section#box [data-build-in]').first
        await pg.wait_for_timeout(600)
        shown = await built.evaluate('e => Number(getComputedStyle(e).opacity)')
        check('back to a slide with a build shows it finished', shown > 0.9, str(shown))
        await pg.keyboard.press('ArrowLeft')
        await expect(pg.locator('.pcount')).to_have_text('2 / 8')
        await pg.wait_for_timeout(600)
        hidden = await built.evaluate('e => Number(getComputedStyle(e).opacity)')
        check('back once more takes the build off, still on that slide', hidden < 0.1, str(hidden))
        await pg.keyboard.press('ArrowLeft')
        await expect(pg.locator('.pcount')).to_have_text('1 / 8')
        check('and then goes to the previous slide', True)

        # --- jump by number -----------------------------------------------------------
        await pg.keyboard.press('4')
        await expect(pg.locator('.pgoto')).to_contain_text('4')
        await pg.keyboard.press('Enter')
        await expect(pg.locator('.pcount')).to_have_text('4 / 8')
        await expect(pg.locator('.pgoto')).to_have_count(0)
        check('a typed page number jumps on Enter', True)

        # --- black screen -------------------------------------------------------------
        await pg.keyboard.press('b')
        await expect(pg.locator('.pblack')).to_be_visible()
        check('B blacks the screen', await count(pg) == '4 / 8')
        await pg.keyboard.press('ArrowRight')  # first input returns to the same slide
        await expect(pg.locator('.pblack')).to_have_count(0)
        check('the first key leaves the black screen without paging', await count(pg) == '4 / 8', await count(pg))
        await pg.keyboard.press('b')
        await expect(pg.locator('.pblack')).to_be_visible()
        page = await pg.locator('.pstage').bounding_box()
        await pg.mouse.click(page['x'] + page['width'] / 2, page['y'] + page['height'] / 2)
        await expect(pg.locator('.pblack')).to_have_count(0)
        check('a click returns from the black screen', await count(pg) == '4 / 8', await count(pg))

        # --- speaker notes ------------------------------------------------------------
        await pg.keyboard.press('Home')
        await pg.keyboard.press('ArrowRight')  # cover -> box
        await pg.keyboard.press('ArrowRight')  # box's build
        await pg.keyboard.press('ArrowRight')  # box -> team
        await expect(pg.locator('.pcount')).to_have_text('3 / 8')
        await pg.keyboard.press('n')
        await expect(pg.locator('.pnotes')).to_be_visible()
        check('N shows the speaker notes of the slide', 'Team mode is the same gateway' in (await pg.locator('.pn-b').text_content()))
        await pg.keyboard.press('s')
        await expect(pg.locator('.pnotes')).to_have_count(0)
        await pg.keyboard.press('s')
        await expect(pg.locator('.pnotes')).to_be_visible()
        await pg.keyboard.press('n')
        await expect(pg.locator('.pnotes')).to_have_count(0)
        check('S (and N again) hide the notes', True)

        # --- keys help ----------------------------------------------------------------
        await pg.keyboard.type('?')  # the ? key (Shift+/ on a US layout)
        await expect(pg.locator('.phelp')).to_be_visible()
        check('? shows the presenting keys', await pg.locator('.phelp dd').count() >= 8)
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.phelp')).to_have_count(0)
        check('Escape closes the help before it leaves the presentation', await pg.locator('.present').count() == 1)

        # --- clicking the left and right of the slide --------------------------------
        stage = await pg.locator('.pstage').bounding_box()
        await pg.mouse.click(stage['x'] + stage['width'] * 0.85, stage['y'] + stage['height'] * 0.5)
        await expect(pg.locator('.pcount')).to_have_text('4 / 8')
        await pg.mouse.click(stage['x'] + stage['width'] * 0.12, stage['y'] + stage['height'] * 0.5)
        await expect(pg.locator('.pcount')).to_have_text('3 / 8')
        check('a click on the right goes on and on the left goes back', True)

        # --- the hint appears on movement and fades ----------------------------------
        await pg.wait_for_timeout(2900)
        cls = await pg.locator('.pbar').get_attribute('class') or ''
        check('the progress hint fades after a few seconds', 'show' not in cls, cls)
        await pg.mouse.move(stage['x'] + stage['width'] * 0.5, stage['y'] + stage['height'] * 0.4)
        await pg.wait_for_timeout(150)
        cls = await pg.locator('.pbar').get_attribute('class') or ''
        check('moving the pointer brings the hint and the page count back', 'show' in cls, cls)
        check('the hint shows the current page over the total', await count(pg) == '3 / 8')

        # --- leaving returns to the page and the selection ---------------------------
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.present')).to_have_count(0)
        check('Esc leaves the presentation and the full screen', await wait_until(lambda: pg.evaluate('!document.fullscreenElement')))
        await expect(pg.locator('.thumb.on')).to_have_attribute('data-slide', 'team')
        await expect(pg.locator('.lr[aria-selected="true"]')).to_contain_text('One box for the whole team')
        check('the edit stage is back on the slide and the selection it had', True)
        await pg.screenshot(path=OUT + 'p2-editor.png')

        # --- two-screen presenter view -----------------------------------------------
        async with pg.context.expect_page() as info:
            await pg.keyboard.press('F6')
        console = await info.value
        await console.wait_for_load_state()
        errs2 = []
        console.on('pageerror', lambda e: errs2.append(str(e)))
        await expect(console.locator('.presenter')).to_be_visible(timeout=20000)
        check('the presenter view opens a second window for the speaker', True)
        # this window is the clean audience screen
        await expect(pg.locator('.present.audience')).to_be_visible()
        check('the editor window becomes the clean audience screen', True)
        # the console shows the current slide's page count and the next slide
        await expect(console.locator('.pc-count')).to_contain_text('/ 8', timeout=8000)
        on = await console.locator('.pc-count').text_content()
        check('the console shows the page count', '/ 8' in on, on)
        check('the console previews the next slide', await console.locator('.pc-next .sframe').count() == 1)
        check('the console lists the current and next slide', await console.locator('.pc-thumblabel').count() >= 2)

        # notes of the current slide (team, from the slide <aside>)
        await expect(console.locator('.pc-notesbody')).to_contain_text('Team mode is the same gateway')
        check('the console shows the speaker notes', True)

        # the timer counts, pauses and resets
        t1 = (await console.locator('.pc-clock').text_content()).strip()
        await console.wait_for_timeout(1400)
        t2 = (await console.locator('.pc-clock').text_content()).strip()
        check('the timer counts', t1 != t2, f'{t1} -> {t2}')
        await console.locator('.pc-timer button').nth(0).click()  # pause
        await console.wait_for_timeout(300)
        p1 = (await console.locator('.pc-clock').text_content()).strip()
        await console.wait_for_timeout(900)
        p2 = (await console.locator('.pc-clock').text_content()).strip()
        check('the timer pauses', p1 == p2, f'{p1} -> {p2}')
        await console.locator('.pc-timer button').nth(1).click()  # reset
        await expect(console.locator('.pc-clock')).to_have_text('00:00')

        # paging in the audience window moves the console, and back
        before = (await console.locator('.pc-count').text_content()).strip()
        t0 = time.perf_counter()
        await pg.keyboard.press('ArrowRight')
        await expect(console.locator('.pc-count')).not_to_have_text(before, timeout=3000)
        print(f'PERF present-sync-ms {(time.perf_counter() - t0) * 1000:.0f} ms')
        check('paging in the audience window moves the console', True)
        after = (await console.locator('.pc-count').text_content()).strip()
        await console.keyboard.press('ArrowLeft')
        await expect(console.locator('.pc-count')).to_have_text(before, timeout=3000)
        check('paging in the console moves the audience window', True, after)

        # closing the presenter window falls back to one screen, still presenting
        await console.close()
        await expect(pg.locator('.present.audience')).to_have_count(0, timeout=4000)
        check('closing the presenter window falls back to one screen', await pg.locator('.present').count() == 1)
        check('and says the presenter window closed', await pg.locator('.toast', has_text='讲者窗口已关闭').count() > 0)
        check('nothing went wrong in the console', not errs2, '\n'.join(errs2[:5]))
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.present')).to_have_count(0)
        check('Esc leaves the presentation after the fallback', True)

        # --- a blocked second window presents on one screen --------------------------
        ctx2 = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900})
        await ctx2.add_init_script("window.open = () => null;")
        pg2 = await ctx2.new_page()
        await pg2.goto(BASE + '/?p=tingly-design-intro-slides&s=team')
        await stage_ready(pg2, 'team')
        await pg2.keyboard.press('F6')
        await expect(pg2.locator('.present')).to_be_visible()
        check('a blocked second window presents on one screen', await pg2.locator('.present.audience').count() == 0)
        check('and says the second window was blocked', await pg2.locator('.toast', has_text='第二个窗口').count() > 0)
        await pg2.keyboard.press('Escape')
        await expect(pg2.locator('.present')).to_have_count(0)
        await ctx2.close()

        # --- reduced motion: no transition and no slide left behind ------------------
        await pg.emulate_media(reduced_motion='reduce')
        await pg.keyboard.press('F5')
        await expect(pg.locator('.present')).to_be_visible()
        await pg.wait_for_timeout(350)
        await pg.keyboard.press('ArrowRight')
        await pg.wait_for_timeout(120)
        check('reduced motion keeps one slide (no outgoing frame)', await pg.locator('.pslide.out').count() == 0)
        check('reduced motion still pages', await count(pg) == '2 / 8', await count(pg))
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.present')).to_have_count(0)
        await pg.emulate_media(reduced_motion='no-preference')

        # --- empty and one-slide decks ------------------------------------------------
        ids = deck()['order']
        async def skipped_is(n):
            return await pg.locator('.thumb.skipped').count() == n
        set_skipped(ids)
        check('all slides marked skipped', await wait_until(lambda: skipped_is(len(ids))))
        await pg.keyboard.press('F5')
        await pg.wait_for_timeout(300)
        check('a deck with nothing to present enters nothing', await pg.locator('.present').count() == 0)
        check('and says there is nothing to present', await pg.locator('.toast', has_text='没有可以放映的幻灯片').count() > 0)

        # one slide left to present: un-skip it from the all-skipped state just confirmed. (Restoring the deck
        # and hiding the others again was two writes racing the file watch, and the strip could keep the old
        # skip state when the second landed before the editor saw the first.)
        set_skipped(['team'], skipped=False)
        check('one slide left to present', await wait_until(lambda: skipped_is(len(ids) - 1), timeout=10))
        await pg.keyboard.press('F5')
        await expect(pg.locator('.present')).to_be_visible()
        await expect(pg.locator('.pcount')).to_have_text('1 / 1')
        await pg.keyboard.press('ArrowRight')  # past the end: leaves cleanly
        await expect(pg.locator('.present')).to_have_count(0)
        check('a one-slide deck presents and leaves without an error', True)

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    restore()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed: raise SystemExit(1)

asyncio.run(main())
