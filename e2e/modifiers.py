"""The shared move / resize modifiers (`.design/input-modifiers.md`, issue #727).

One scratch canvas artboard with two absolute boxes and a text block:
- Shift drag keeps the move on the dominant axis;
- Alt drag leaves the original and lands a copy (one Undo takes the copy back);
- Shift on a resize handle keeps the box's aspect ratio;
- Alt on a resize handle grows from the centre (both keys combine);
- the arrow keys nudge 1 px, Shift 10 px;
- Alt+↑ / Alt+↓ step the element one place among its siblings;
- double-click text and the same keys edit the text instead of moving the element.

Run with `pnpm dev` up: python3 e2e/modifiers.py (or pnpm e2e modifiers).
Uses only the zz- project it makes and removes it afterwards.
"""
import asyncio
import json
import os
import re
import shutil

from playwright.async_api import async_playwright
from common import checker, read_text, wait_for as _wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-modifiers'
DIR = os.path.join(REPO, 'projects', NAME)
MAIN = os.path.join(DIR, 'Main.dc.html')
IFRAME = '[data-board="Main.dc.html"] iframe'

BOARD = '''<!doctype html>
<html><head><meta charset="utf-8"><title>Modifiers</title></head>
<body><x-dc>
<div id="root" style="position:relative;width:800px;height:600px;background:#ffffff;font-family:system-ui;color:#0f172a">
  <div class="box" data-k="a" style="position:absolute;left:100px;top:100px;width:100px;height:80px;background:#ef4444"></div>
  <div class="box" data-k="b" style="position:absolute;left:300px;top:100px;width:100px;height:80px;background:#22c55e"></div>
  <p id="txt" style="position:absolute;left:100px;top:300px;margin:0;font-size:18px">Hello modifiers</p>
</div>
</x-dc></body></html>
'''

CANVAS = {
    'v': 3,
    'title': 'Modifiers fixture',
    'boards': {'Main.dc.html': {'x': 0, 'y': 0, 'w': 800, 'h': 600}},
    'order': ['Main.dc.html'],
    'notes': {},
    'pages': [],
    'launch': {'view': 'canvas'},
    'designSystems': [],
}


def src():
    return read_text(MAIN)


def style_of(k, text=None):
    m = re.search(r'data-k="%s"[^>]*?style="([^"]*)"' % re.escape(k), text or src())
    return m.group(1) if m else ''


def prop(k, name, text=None):
    m = re.search(r'(?:^|;)\s*%s:\s*(-?[\d.]+)px' % re.escape(name), style_of(k, text))
    return float(m.group(1)) if m else None


def count_boxes(text=None):
    return (text or src()).count('class="box"')


def order_of(k, text=None):
    """Where the element's markup sits in the source, to see a sibling reorder."""
    body = text or src()
    return body.find('data-k="%s"' % k)


async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout, swallow=False)


check, results = checker()


async def main():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(DIR)
    open(MAIN, 'w', encoding='utf-8').write(BOARD)
    open(os.path.join(DIR, 'canvas.json'), 'w', encoding='utf-8').write(json.dumps(CANVAS))
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and '409 (Conflict)' not in m.text and errs.append(m.text))
            await pg.goto(BASE + f'/?p={NAME}')
            await pg.wait_for_timeout(2500)
            # 100% zoom: page px and artboard px are the same, so a click lands exactly where the element is
            await pg.keyboard.press('Control+0')
            await pg.wait_for_timeout(500)
            frame = pg.frame_locator(IFRAME)

            async def rect_of(sel):
                r = await frame.locator(sel).first.evaluate(
                    'e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerWidth, innerHeight]; }'
                )
                box = await pg.locator(IFRAME).first.bounding_box()
                k = box['width'] / r[4]
                return box['x'] + r[0] * k, box['y'] + r[1] * k, r[2] * k, r[3] * k, k

            async def click(sel):
                x, y, w, h, _ = await rect_of(sel)
                await pg.mouse.move(x + w / 2, y + h / 2)
                await pg.mouse.down()
                await pg.wait_for_timeout(60)
                await pg.mouse.up()
                await pg.wait_for_timeout(300)

            async def drag(from_xy, to_xy, mods=()):
                for m in mods:
                    await pg.keyboard.down(m)
                    await asyncio.sleep(0.06)
                await pg.mouse.move(*from_xy)
                await pg.mouse.down()
                await pg.wait_for_timeout(60)
                await pg.mouse.move(*to_xy, steps=10)
                await pg.wait_for_timeout(60)
                await pg.mouse.up()
                for m in reversed(mods):
                    await asyncio.sleep(0.06)
                    await pg.keyboard.up(m)
                await pg.wait_for_timeout(400)

            async def undo():
                await pg.evaluate("document.activeElement && document.activeElement.blur()")
                await pg.keyboard.press('Control+z')
                await pg.wait_for_timeout(400)

            # --- Shift drag locks the dominant axis ------------------------------------------------
            await click('[data-k="a"]')
            x, y, w, h, _ = await rect_of('[data-k="a"]')
            await drag((x + w / 2, y + h / 2), (x + w / 2 + 60, y + h / 2 + 40), ['Shift'])
            ok = await wait_for(lambda: prop('a', 'left') == 160 and prop('a', 'top') == 100)
            check('Shift drag keeps the element on the axis the pointer moved further', ok, style_of('a'))
            await undo()
            check('Undo puts the Shift drag back', await wait_for(lambda: prop('a', 'left') == 100 and prop('a', 'top') == 100))

            # --- Alt drag copies, the original stays ------------------------------------------------
            before = count_boxes()
            x, y, w, h, _ = await rect_of('[data-k="a"]')
            await drag((x + w / 2, y + h / 2), (x + w / 2 + 40, y + h / 2 + 30), ['Alt'])
            ok = await wait_for(lambda: count_boxes() == before + 1 and prop('a', 'left') == 100 and prop('a', 'top') == 100)
            check('Alt drag leaves the original and lands a copy', ok, f'{before} -> {count_boxes()}, a at {style_of("a")}')
            await undo()
            check('one Undo takes the Alt copy back', await wait_for(lambda: count_boxes() == before))

            # --- Shift resize keeps the aspect ratio -----------------------------------------------
            await click('[data-k="a"]')
            x, y, w, h, _ = await rect_of('[data-k="a"]')
            await drag((x + w, y + h), (x + w + 40, y + h), ['Shift'])
            ok = await wait_for(lambda: prop('a', 'width') == 140 and prop('a', 'height') == 112)
            check('Shift resize keeps the 100x80 ratio (140x112)', ok, style_of('a'))
            await undo()

            # --- Alt resize grows from the centre ---------------------------------------------------
            await click('[data-k="a"]')
            x, y, w, h, _ = await rect_of('[data-k="a"]')
            await drag((x + w, y + h), (x + w + 20, y + h + 20), ['Alt'])
            ok = await wait_for(
                lambda: prop('a', 'width') == 140
                and prop('a', 'height') == 120
                and prop('a', 'left') == 80
                and prop('a', 'top') == 80
            )
            check('Alt resize grows both sides around the centre (80,80 140x120)', ok, style_of('a'))
            await undo()
            # the two combine: keep the ratio and the centre together
            await click('[data-k="a"]')
            x, y, w, h, _ = await rect_of('[data-k="a"]')
            await drag((x + w, y + h), (x + w + 40, y + h), ['Shift', 'Alt'])
            ok = await wait_for(
                lambda: prop('a', 'width') == 180
                and prop('a', 'height') == 144
                and prop('a', 'left') == 60
                and prop('a', 'top') == 68
            )
            check('Shift+Alt resize keeps the ratio around the centre, both sides growing (60,68 180x144)', ok, style_of('a'))
            await undo()

            # --- arrow nudge: 1 px, Shift 10 px ----------------------------------------------------
            await click('[data-k="a"]')
            left0, top0 = prop('a', 'left'), prop('a', 'top')
            await frame.locator('body').press('ArrowRight')
            ok = await wait_for(lambda: prop('a', 'left') == left0 + 1)
            check('ArrowRight nudges 1 px', ok, f'{left0} -> {prop("a", "left")}')
            await frame.locator('body').press('Shift+ArrowDown')
            ok = await wait_for(lambda: prop('a', 'top') == top0 + 10)
            check('Shift+ArrowDown nudges 10 px', ok, f'{top0} -> {prop("a", "top")}')
            await undo()
            await undo()

            # --- Alt+up / Alt+down step among the siblings -----------------------------------------
            await click('[data-k="a"]')
            a_before, b_before = order_of('a'), order_of('b')
            await frame.locator('body').press('Alt+ArrowDown')
            ok = await wait_for(lambda: order_of('a') > order_of('b'))
            check('Alt+ArrowDown moves the element one place later', ok, f'a {a_before} b {b_before} -> a {order_of("a")} b {order_of("b")}')
            await undo()
            check('Undo restores the source order', await wait_for(lambda: order_of('a') < order_of('b')))

            # --- text editing is not intercepted ---------------------------------------------------
            def txt_style():
                m = re.search(r'id="txt" style="([^"]*)"', src())
                return m.group(1) if m else ''

            before_txt = txt_style()
            await frame.locator('#txt').dblclick()
            await pg.wait_for_timeout(300)
            await pg.keyboard.press('ArrowRight')
            await pg.keyboard.press('Shift+ArrowDown')
            await pg.keyboard.press('Alt+ArrowUp')
            await pg.wait_for_timeout(300)
            check('keys while retyping text leave the element where it was', txt_style() == before_txt, f'{before_txt} -> {txt_style()}')
            await pg.keyboard.press('Escape')
            await pg.wait_for_timeout(200)

            check('no page errors', not errs, errs)
            await b.close()
        bad = [n for n, o in results if not o]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed')
        raise SystemExit(1 if bad else 0)
    finally:
        shutil.rmtree(DIR, ignore_errors=True)


asyncio.run(main())
