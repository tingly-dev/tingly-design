"""End-to-end checks for menus: an edge menu stays inside the visible window, re-clamps when the window or
the menu's own size changes, and keeps the keyboard contract. Run with `pnpm dev` up: python3 e2e/menus.py

The menu is drawn once by MUI from the pointer, so the cases below are the ones MUI alone does not cover:
a window that shrinks under an open menu, a window narrower than the menu, and an entry that grows after
it was measured. The menu must stay inside the window with an 8 px margin in every one of them.

It also checks the one highlight contract every menu shares: a menu opens with no row painted even
though the first entry takes focus, the arrows or Tab light exactly one row, hover lights exactly one
and never together with the keyboard's, a disabled row never lights, and the arrows a menu consumes do
not reach the canvas underneath. Set DC_SHOTS to a folder to keep light screenshots.
"""
import os, asyncio
from playwright.async_api import async_playwright
from common import restore_project
from common import read_project as read
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')  # a Chromium to use instead of Playwright's own
SHOTS = os.environ.get('DC_SHOTS')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'

check, results = checker()

# a menu entry is painted as selected when its own background is no longer transparent. A picked row
# (`.Mui-selected`, the language in force or the theme in force) carries its state background at rest
# and is not a highlight; it counts only when the keyboard or the pointer is on it. MUI marks a
# disabled entry with `aria-disabled` / `Mui-disabled` (it is a div, so `disabled` is not set)
DISABLED_JS = "e.disabled || e.getAttribute('aria-disabled') === 'true' || e.classList.contains('Mui-disabled')"
LIT = """() => [...document.querySelectorAll('.menu .mi')]
  .map((e, i) => {
    if (getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)') return -1;
    if (e.classList.contains('Mui-selected') && !e.matches(':focus') && !e.matches(':hover')) return -1;
    return i;
  })
  .filter((i) => i >= 0)"""
FOCUS = "() => [...document.querySelectorAll('.menu .mi')].indexOf(document.activeElement)"
ENABLED = f"""() => [...document.querySelectorAll('.menu .mi')]
  .map((e, i) => ({DISABLED_JS} ? -1 : i)).filter((i) => i >= 0)"""
DISABLED = f"""() => [...document.querySelectorAll('.menu .mi')]
  .map((e, i) => ({DISABLED_JS} ? i : -1)).filter((i) => i >= 0)"""


async def open_at(pg, x, y):
    """Open the canvas context menu at a screen point: a canvas note's own contextmenu carries the pointer."""
    await pg.evaluate(
        """([x, y]) => {
            const el = document.querySelector('[data-item]') || document.body;
            el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        }""",
        [x, y],
    )
    await pg.locator('[role=menu]').wait_for(timeout=5000)
    await pg.wait_for_timeout(300)


async def paper_box(pg):
    """The menu's visible surface (the MUI paper the list is drawn into), against the window."""
    return await pg.evaluate(
        """() => {
            const menu = document.querySelector('[role=menu]');
            if (!menu) return null;
            const paper = menu.closest('.MuiPaper-root');
            const r = paper.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight };
        }"""
    )


def inside(b, margin=8):
    return (
        b is not None
        and b['left'] >= margin - 2
        and b['top'] >= margin - 2
        and b['right'] <= b['w'] - margin + 2
        and b['bottom'] <= b['h'] - margin + 2
    )


async def assert_contract(pg, name):
    """Check the highlight contract on the menu that is already open."""
    await pg.locator('[role=menu]').wait_for(timeout=5000)
    await pg.wait_for_timeout(250)
    lit = await pg.evaluate(LIT)
    focus = await pg.evaluate(FOCUS)
    enabled = await pg.evaluate(ENABLED)
    check(f'{name}: opens with no highlighted row', lit == [], lit)
    check(f'{name}: the first item still takes focus', focus >= 0, focus)
    outline = await pg.evaluate("() => getComputedStyle(document.activeElement).outlineStyle")
    check(f'{name}: no focus ring is drawn on the row that took focus', outline == 'none', outline)

    await pg.keyboard.press('ArrowDown')
    await pg.wait_for_timeout(150)
    lit = await pg.evaluate(LIT)
    focused = await pg.evaluate(FOCUS)
    check(f'{name}: the first arrow lights exactly the focused row', lit == [focused] and focused in enabled, (lit, focused))

    await pg.keyboard.press('ArrowDown')
    await pg.wait_for_timeout(150)
    second = await pg.evaluate(FOCUS)
    lit = await pg.evaluate(LIT)
    check(f'{name}: the next arrow moves the one lit row to the next enabled item', lit == [second] and second != focused and second in enabled, (lit, focused, second))

    await pg.keyboard.press('ArrowUp')
    await pg.wait_for_timeout(150)
    check(f'{name}: the up arrow goes back to the first row', await pg.evaluate(FOCUS) == focused, (focused, await pg.evaluate(FOCUS)))

    items = pg.locator('.menu .mi')
    other = next((i for i in enabled if i != focused), None)
    if other is not None:
        await items.nth(other).hover()
        await pg.wait_for_timeout(200)
        lit = await pg.evaluate(LIT)
        check(f'{name}: hovering a row lights it and only it', lit == [other], (lit, other))
        check(f'{name}: hovering leaves the keyboard row unlit', await pg.evaluate(FOCUS) == focused, (focused, await pg.evaluate(FOCUS)))
        await pg.keyboard.press('ArrowDown')
        await pg.wait_for_timeout(150)
        lit = await pg.evaluate(LIT)
        check(f'{name}: a key takes the light back from the pointer', lit == [focused] and other not in lit, (lit, focused))

    disabled = await pg.evaluate(DISABLED)
    if disabled:
        # a disabled MUI entry has `pointer-events: none`, so aim at its box instead of hovering the locator
        box = await items.nth(disabled[0]).bounding_box()
        if box:
            await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
            await pg.wait_for_timeout(200)
        check(f'{name}: a disabled row never lights', await pg.evaluate(LIT) == [], disabled[0])

    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(200)
    check(f'{name}: Escape still closes it', await pg.locator('[role=menu]').count() == 0)


async def one(pg, name, open_it):
    """Open a menu where a person opens it and check the highlight contract on it."""
    await open_it()
    await assert_contract(pg, name)


async def canvas_context(pg, tag, shots=False):
    """The reported case: a right-click inside the sandboxed artboard."""
    main = pg.frame_locator('[data-board="Main.dc.html"] iframe')
    await main.locator('h1').click()
    await main.locator('h1').click(button='right')
    await pg.locator('[role=menu]').wait_for(timeout=5000)
    await pg.wait_for_timeout(250)
    if shots:
        await pg.screenshot(path=f'{OUT}menu-open-{tag}.png')
        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            await pg.screenshot(path=f'{SHOTS}/menu-open-{tag}.png')
    before = read('tingly-box-console-canvas/Main.dc.html')
    await assert_contract(pg, f'{tag}: canvas context menu')
    await pg.wait_for_timeout(700)
    check(f'{tag}: arrows in the menu do not nudge the selected element', read('tingly-box-console-canvas/Main.dc.html') == before)

    # the same menu again for the pictures: open, then hover, then arrow
    await main.locator('h1').click(button='right')
    await pg.locator('[role=menu]').wait_for(timeout=5000)
    await pg.wait_for_timeout(250)
    items = pg.locator('.menu .mi')
    enabled = await pg.evaluate(ENABLED)
    if enabled:
        await items.nth(enabled[min(2, len(enabled) - 1)]).hover()
        await pg.wait_for_timeout(200)
    if shots:
        await pg.screenshot(path=f'{OUT}menu-hover-{tag}.png')
        if SHOTS:
            await pg.screenshot(path=f'{SHOTS}/menu-hover-{tag}.png')
    await pg.mouse.move(10, 300)
    await pg.keyboard.press('ArrowDown')
    await pg.wait_for_timeout(200)
    if shots:
        await pg.screenshot(path=f'{OUT}menu-arrow-{tag}.png')
        if SHOTS:
            await pg.screenshot(path=f'{SHOTS}/menu-arrow-{tag}.png')
    check(f'{tag}: the arrow lights one row after the pointer left', len(await pg.evaluate(LIT)) == 1, await pg.evaluate(LIT))
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(200)


async def main():
    restore_project('projects')
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 900, 'height': 760})
        pg = await ctx.new_page()
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.locator('header.topbar').wait_for(timeout=30000)
        await pg.wait_for_timeout(1800)

        # --- a menu opened near an edge is fully inside the window -------------------------------------
        await open_at(pg, 500, 300)
        first = await paper_box(pg)
        check('menus: an open menu is inside the window', inside(first), str(first))
        check('menus: a left-hanging menu grows to the right of the pointer and stays there', first and abs(first['left'] - 500) <= 8, str(first))

        # --- the window shrinks under the open menu: it moves with it, it does not hang past the edge --
        await pg.set_viewport_size({'width': 600, 'height': 420})
        await pg.wait_for_timeout(500)
        shrunk = await paper_box(pg)
        check('menus: the menu is still open after the window shrank', shrunk is not None, str(shrunk))
        check('menus: a window that shrinks under an open menu keeps it inside', inside(shrunk), str(shrunk))
        check('menus: the menu came back from the old right edge', shrunk and shrunk['right'] <= 592, str(shrunk))

        # --- a window narrower than the menu: it shrinks to the window instead of being cut -------------
        await pg.keyboard.press('Escape')
        await pg.set_viewport_size({'width': 200, 'height': 320})
        await pg.wait_for_timeout(500)
        await open_at(pg, 167, 60)
        narrow = await paper_box(pg)
        check('menus: a window narrower than the menu still shows all of it', inside(narrow), str(narrow))
        check('menus: the narrow menu is capped to the window, not pushed off its left side', narrow and narrow['left'] >= 7.5 and narrow['right'] <= 193, str(narrow))
        await pg.keyboard.press('Escape')

        # --- an entry grows after the menu was measured (a font settled, an item appeared): re-clamp -----
        await pg.set_viewport_size({'width': 900, 'height': 760})
        await pg.wait_for_timeout(500)
        await open_at(pg, 700, 300)
        grown = await pg.evaluate(
            """() => {
                document.querySelectorAll('.menu .mi span').forEach((s, i) => {
                    if (s.textContent && s.textContent.length > 0) s.textContent = 'A much longer menu entry name ' + i;
                });
                return true;
            }"""
        )
        await pg.wait_for_timeout(400)
        after_growth = await paper_box(pg)
        check('menus: an entry that grows after the menu was measured keeps it inside the window', grown and inside(after_growth), str(after_growth))
        await pg.keyboard.press('Escape')

        # --- focus starts on the first entry that can take it, a disabled one is skipped ---------------
        await pg.set_viewport_size({'width': 900, 'height': 760})
        await pg.wait_for_timeout(500)
        await pg.evaluate("() => window.__dc.setState({ selection: { kind: 'board', file: 'Main.dc.html' }, menu: { x: 400, y: 300 } })")
        await pg.locator('[role=menu]').wait_for(timeout=5000)
        await pg.wait_for_timeout(300)
        focused = await pg.evaluate(
            """() => { const a = document.activeElement; return { text: a?.textContent, disabled: a?.getAttribute('aria-disabled') }; }"""
        )
        cut_disabled = await pg.locator('[role=menuitem][aria-disabled="true"]', has_text='Cut').count()
        check('menus: a disabled entry is not focusable', cut_disabled == 1 and focused['disabled'] is None, str(focused))
        check('menus: focus starts on the first entry that can take it', 'Copy' in (focused['text'] or ''), str(focused))

        # --- Escape, an outside click and a scroll outside the menu each close it ----------------------
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(250)
        check('menus: Escape closes it', await pg.locator('[role=menu]').count() == 0)
        await open_at(pg, 400, 300)
        await pg.mouse.click(20, 20)
        await pg.wait_for_timeout(250)
        check('menus: an outside click closes it', await pg.locator('[role=menu]').count() == 0)
        await open_at(pg, 400, 300)
        await pg.evaluate(
            """() => {
                const target = document.querySelector('.layers') || document.querySelector('.panel') || document.documentElement;
                target.dispatchEvent(new Event('scroll', { bubbles: true }));
            }"""
        )
        await pg.wait_for_timeout(300)
        check('menus: a scroll outside it closes it', await pg.locator('[role=menu]').count() == 0)
        await open_at(pg, 400, 300)
        await pg.locator('[role=menu]').hover()
        await pg.mouse.wheel(0, 120)
        await pg.wait_for_timeout(300)
        check('menus: scrolling a long menu itself keeps it open', await pg.locator('[role=menu]').count() == 1)
        await pg.keyboard.press('Escape')

        # --- a menu hung from its right edge (a list row's ⋯) keeps that edge, and re-clamps too --------
        await pg.locator('[data-tab="files"]').click()
        # the tab opens on the artboard in view: back to the tree for the list's rows
        await pg.locator('.filestab .fback').click()
        pane = pg.locator('.filespane')
        row = pane.locator('.frow').first
        await row.wait_for()
        await row.hover()
        await row.locator('.more').click()
        await pg.locator('[role=menu]').wait_for(timeout=5000)
        await pg.wait_for_timeout(300)
        right = await paper_box(pg)
        check('menus: a right-hanging menu opens on its anchor and is inside the window', inside(right) and right['right'] >= right['w'] - 120, str(right))
        await pg.set_viewport_size({'width': 620, 'height': 480})
        await pg.wait_for_timeout(500)
        right2 = await paper_box(pg)
        check('menus: a right-hanging menu re-clamps when the window shrinks', inside(right2), str(right2))
        await pg.keyboard.press('Escape')

        # --- the highlight contract on every surface that draws the same Menu --------------------------
        await pg.set_viewport_size({'width': 1440, 'height': 900})
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.locator('header.topbar').wait_for(timeout=30000)
        await pg.wait_for_timeout(1500)
        await canvas_context(pg, 'en-light', shots=True)
        await one(pg, 'en-light: Import / Export', lambda: pg.locator('button[aria-label="Import / Export"]').first.click())
        await one(pg, 'en-light: Switch project', lambda: pg.locator('button[aria-label="Switch project"]').click())
        await one(pg, 'en-light: More', lambda: pg.locator('header.topbar button[aria-label="More"]').click())
        await pg.locator('[data-tab="files"]').click()
        await pg.locator('.filestab .fback').click()
        await pg.locator('.filespane .frow').first.wait_for()
        await one(pg, 'en-light: files row ⋯', lambda: pg.locator('.filespane .frow .more').first.click())

        await pg.goto(BASE + '/?p=tingly-design-guide-doc')
        await pg.locator('header.topbar').wait_for(timeout=30000)
        await pg.wait_for_timeout(1200)
        await one(pg, 'en-light: docs tab ⋯', lambda: pg.locator('.tabrow .more').first.click())

        # Chinese dark: the styles are the theme's, the behaviour is not
        await ctx.close()
        zh = await b.new_context(locale='zh-CN', color_scheme='dark', viewport={'width': 1440, 'height': 900})
        pg = await zh.new_page()
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.locator('header.topbar').wait_for(timeout=30000)
        await pg.wait_for_timeout(1500)
        await canvas_context(pg, 'zh-dark')
        await zh.close()

        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)


asyncio.run(main())
