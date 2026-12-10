"""End-to-end checks for menus: an edge menu stays inside the visible window, re-clamps when the window or
the menu's own size changes, and keeps the keyboard contract. Run with `pnpm dev` up: python3 e2e/menus.py

The menu is drawn once by MUI from the pointer, so the cases below are the ones MUI alone does not cover:
a window that shrinks under an open menu, a window narrower than the menu, and an entry that grows after
it was measured. The menu must stay inside the window with an 8 px margin in every one of them.
"""
import os, asyncio
from playwright.async_api import async_playwright
from common import restore_project
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')  # a Chromium to use instead of Playwright's own

check, results = checker()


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


async def main():
    restore_project('projects')
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 900, 'height': 760})
        pg = await ctx.new_page()
        await pg.goto(BASE + '/?p=tingly-box-console-canvas')
        await pg.locator('header.topbar').wait_for(timeout=20000)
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

        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)


asyncio.run(main())
