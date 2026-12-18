"""Content scaling, like Figma's Scale tool (.design/content-scale.md).

A canvas artboard with a card (text, picture, radius, border, shadow, nested box), an absolutely
positioned sibling and a second artboard whose card is authored at double size:
- K and a corner drag scales the card and its contents by 2x, one undoable change;
- the scaled card renders like the hand-doubled reference (a pixel comparison);
- the inspector's percentage scales by 200% and 50%, and clamps 1000% to 400% with a toast;
- an edge handle scales one axis (600x200) and leaves type alone;
- text stays a text node and is still retyped in place after scaling;
- a whole artboard scales its frame and page together, and one Undo takes both back;
- a size typed in the panel's size rows rescales the page, and one Undo takes the page back with the
  frame (and Redo puts both back);
- an invalid or out-of-range width typed there goes back to the applied width once it is committed
  (clamped where a number is taken);
- a locked artboard's percentage field is disabled.

Run with `pnpm dev` up: python3 e2e/canvas_scale.py (or pnpm e2e canvas_scale).
Needs the unique DC_E2E_OFFSET of the runner; uses only the zz- project it makes.
"""
import os
import asyncio
import base64
import json
import re
import shutil
import time

from playwright.async_api import async_playwright, expect
from PIL import Image, ImageChops, ImageStat
from common import wait_for as _wait_for
from common import read_project
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
NAME = 'zz-canvas-scale'
DIR = os.path.join(REPO, 'projects', NAME)
MAIN = os.path.join(DIR, 'Main.dc.html')
IFRAME = '[data-board="Main.dc.html"] iframe'

BOARD = '''<!doctype html>
<html><head><meta charset="utf-8"><title>Scale fixture</title></head>
<body>
<x-dc>
<div id="root" style="position:relative;width:800px;height:600px;background:#ffffff;font-family:system-ui;color:#1e293b">
  <div id="card" style="position:absolute;left:80px;top:60px;width:400px;height:200px;box-sizing:border-box;padding:24px;border:2px solid #1e293b;border-radius:16px;box-shadow:0 8px 24px rgba(15,23,42,0.2);background:#f8fafc">
    <p id="copy" style="margin:0;font-size:20px;line-height:30px;letter-spacing:1px">Hello scale</p>
    <img id="pic" src="uploads/pic.png" width="80" height="40" style="border-radius:8px;margin-top:12px" alt="">
    <div id="inner" style="margin-top:16px;padding:8px;display:flex;gap:8px"><span id="tag" style="font-size:12px">Tag</span></div>
  </div>
  <p id="other" style="position:absolute;left:520px;top:500px;font-size:14px">Other text stays</p>
</div>
</x-dc>
</body></html>
'''

CANVAS = {
    'v': 3,
    'title': 'Scale fixture',
    'boards': {
        'Main.dc.html': {'x': 0, 'y': 0, 'w': 800, 'h': 600},
        'Ref.dc.html': {'x': 900, 'y': 0, 'w': 1000, 'h': 520, 'locked': True},
    },
    'order': ['Main.dc.html', 'Ref.dc.html'],
    'notes': {},
    'pages': [],
    'launch': {'view': 'canvas'},
    'designSystems': [],
}

# The card above, authored at double size by hand: scaling the card 2x should draw exactly this.
REF = '''<!doctype html>
<html><head><meta charset="utf-8"><title>Scale reference</title></head>
<body>
<x-dc>
<div id="root" style="position:relative;width:1000px;height:520px;background:#ffffff;font-family:system-ui;color:#1e293b">
  <div id="card" style="position:absolute;left:80px;top:60px;width:800px;height:400px;box-sizing:border-box;padding:48px;border:4px solid #1e293b;border-radius:32px;box-shadow:0 16px 48px rgba(15,23,42,0.2);background:#f8fafc">
    <p id="copy" style="margin:0;font-size:40px;line-height:60px;letter-spacing:2px">Hello scale</p>
    <img id="pic" src="uploads/pic.png" width="160" height="80" style="border-radius:16px;margin-top:24px" alt="">
    <div id="inner" style="margin-top:32px;padding:16px;display:flex;gap:16px"><span id="tag" style="font-size:24px">Tag</span></div>
  </div>
</div>
</x-dc>
</body></html>
'''

# a 2x1 transparent PNG, enough for the picture element to load
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNk+M9Qz8DAwAAADgAB9G6l4QAAAABJRU5ErkJggg==')


def read(path):
    return read_project(path)


def src():
    return open(MAIN, encoding='utf-8').read()


def board():
    return json.loads(read(NAME + '/canvas.json'))['boards']['Main.dc.html']


def card_wh():
    m = re.search(r'id="card" style="[^"]*?width:([\d.]+)px;height:([\d.]+)px', src())
    return (float(m.group(1)), float(m.group(2))) if m else None


async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout, swallow=False)


check, results = checker()
async def main():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'uploads'))
    open(MAIN, 'w', encoding='utf-8').write(BOARD)
    open(os.path.join(DIR, 'Ref.dc.html'), 'w', encoding='utf-8').write(REF)
    open(os.path.join(DIR, 'uploads', 'pic.png'), 'wb').write(PNG)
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
            await pg.keyboard.press('Shift+1')
            await pg.wait_for_timeout(500)
            main_frame = pg.frame_locator(IFRAME)

            async def inner_rect(sel):
                return await main_frame.locator(sel).evaluate(
                    "e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerWidth]; }"
                )

            async def wait_for_frame(sel, w, h, timeout=8.0):
                """Wait until the board itself draws the element at `w`×`h`, not only the saved file.

                A write reaches the file and the board on separate paths: after an Undo the file can
                already show the new size while the board still draws the old one for a frame or two.
                A measurement or a scale that follows reads what the board draws, so the baseline has
                to come from that same settled state rather than from the file alone.
                """
                end = time.time() + timeout
                while time.time() < end:
                    try:
                        r = await inner_rect(sel)
                    except Exception:
                        r = None
                    if r and abs(r[2] - w) < 0.5 and abs(r[3] - h) < 0.5:
                        return True
                    await asyncio.sleep(0.05)
                return False

            async def page_pt(x, y, inner_w):
                box = await pg.locator(IFRAME).bounding_box()
                k = box['width'] / inner_w
                return box['x'] + x * k, box['y'] + y * k

            async def select_card():
                # through the layer tree: Main board → its root → the card, which works whatever the
                # canvas is scrolled to and is not swallowed by the click that ended a scale drag
                row = pg.locator('.layers .lr[data-key="Main.dc.html"]')
                await row.scroll_into_view_if_needed()
                await row.click()
                await pg.wait_for_timeout(200)
                await pg.keyboard.press('Enter')
                await pg.wait_for_timeout(200)
                await pg.keyboard.press('Enter')
                await pg.wait_for_timeout(250)

            async def scale_tool():
                btn = pg.locator('.bar.left button[aria-label="Scale content"]')
                if await btn.get_attribute('aria-pressed') != 'true':
                    await btn.click()
                await pg.wait_for_timeout(150)

            async def drag(from_x, from_y, to_x, to_y, inner_w):
                sx, sy = await page_pt(from_x, from_y, inner_w)
                tx, ty = await page_pt(to_x, to_y, inner_w)
                await pg.mouse.move(sx, sy)
                await pg.mouse.down()
                await pg.mouse.move(tx, ty, steps=8)
                await pg.mouse.up()
                await pg.wait_for_timeout(400)

            await pg.screenshot(path=OUT + 'canvas-scale-before.png')

            # 1) K and a corner drag scale the card and everything inside it, 2x
            await select_card()
            await scale_tool()
            r = await inner_rect('#card')
            await drag(r[0] + r[2] - 1, r[1] + r[3] - 1, r[0] + r[2] - 1 + r[2], r[1] + r[3] - 1 + r[3], r[4])
            ok = await wait_for(lambda: 'width:800px;height:400px;box-sizing:border-box;padding:48px;border:4px solid #1e293b;border-radius:32px' in src())
            check('a corner drag scales the card and its padding, border and radius by 2x', ok, src()[:400])
            check('type and line height follow', 'font-size:40px;line-height:60px;letter-spacing:2px' in src())
            check('the picture box and the nested box follow', 'width="160" height="80"' in src() and 'padding:16px;display:flex;gap:16px' in src())
            check('the selected element keeps its own offset', 'left:80px;top:60px;width:800px' in src())
            check('a sibling is untouched', 'font-size:14px">Other text stays' in src())

            # the same card drawn at double size by hand should render pixel for pixel alike
            await pg.keyboard.press('Escape')  # leave the Scale tool
            await pg.keyboard.press('Escape')  # deselect, so no outline or handles are drawn
            await pg.mouse.move(10, 10)
            await pg.wait_for_timeout(300)
            await pg.screenshot(path=OUT + 'canvas-scale-after.png')
            await main_frame.locator('#card').screenshot(path=OUT + 'canvas-scale-card-2x.png')
            ref_frame = pg.frame_locator('[data-board="Ref.dc.html"] iframe')
            await ref_frame.locator('#card').screenshot(path=OUT + 'canvas-scale-card-ref.png')
            a = Image.open(OUT + 'canvas-scale-card-2x.png').convert('RGB')
            r2 = Image.open(OUT + 'canvas-scale-card-ref.png').convert('RGB')
            diff = ImageChops.difference(a, r2)
            total = a.size[0] * a.size[1]
            off = sum(1 for px in diff.getdata() if max(px) > 8)
            ratio = off / total if total else 1
            mae = sum(ImageStat.Stat(diff).mean) / 3
            print(f'pixel diff: {ratio:.3%} of {a.size[0]}x{a.size[1]} pixels differ by more than 8/255 (mean {mae:.2f}/255)')
            # the two cards sit at different subpixel positions on the canvas, so glyph edges and the
            # stretched picture antialias a little differently; the layout, type size, colours and box
            # are the same when the scale is right
            check('a 2x scale renders like the same design authored at double size', a.size == r2.size and ratio <= 0.06 and mae <= 5, f'{a.size} vs {r2.size}, diff {ratio:.3%}, mean {mae:.2f}')

            # 2) one Undo takes the whole scale back
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            check('one Undo restores the whole scale', await wait_for(lambda: 'width:400px;height:200px' in src() and 'font-size:20px' in src()))
            check('the undo reached the nested box too', 'padding:8px;display:flex;gap:8px' in src())

            # the inspector edits the selected card again (the frame's own click may be swallowed by the drag)
            await select_card()

            # 3) the inspector's percentage: 200%, then 50%
            inp = pg.locator('.panel input[aria-label="Scale content"]')
            await inp.fill('200')
            await inp.press('Enter')
            check('typing 200% scales the selection', await wait_for(lambda: 'width:800px;height:400px' in src() and 'font-size:40px' in src()), src()[src().find('id="card"'):][:260])
            await inp.fill('50')
            await inp.press('Enter')
            check('typing 50% scales it back', await wait_for(lambda: 'width:400px;height:200px' in src() and 'font-size:20px' in src()), src()[src().find('id="card"'):][:260])

            # 4) 25%..400%: 1000% is clamped to 400% and says so
            await inp.fill('1000')
            await inp.press('Enter')
            check('an out-of-range percentage is clamped to 400%', await wait_for(lambda: 'width:1600px;height:800px' in src()), src()[src().find('id="card"'):][:260])
            check('the clamp is explained', await pg.locator('.toast', has_text='between 25% and 400%').count() > 0)
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            await wait_for(lambda: 'width:400px;height:200px' in src())
            await wait_for_frame('#card', 400, 200)

            # 5) an edge scales one axis only; type keeps its size
            await scale_tool()
            r = await inner_rect('#card')
            await drag(r[0] + r[2], r[1] + r[3] / 2, r[0] + r[2] + r[2] / 2, r[1] + r[3] / 2, r[4])
            ok = await wait_for(lambda: 'width:600px;height:200px' in src())
            check('an edge handle scales width only', ok, src()[src().find('id="card"'):][:300])
            check('non-uniform scaling keeps type and height', 'font-size:20px' in src() and 'height:200px' in src())
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            await wait_for(lambda: 'width:400px;height:200px' in src())
            await wait_for_frame('#card', 400, 200)

            # 6) after scaling, text is still text and can be retyped in place
            r = await inner_rect('#card')
            await drag(r[0] + r[2] - 1, r[1] + r[3] - 1, r[0] + r[2] - 1 + r[2], r[1] + r[3] - 1 + r[3], r[4])
            await wait_for(lambda: 'width:800px' in src())
            rr = await inner_rect('#copy')
            cx, cy = await page_pt(rr[0] + rr[2] / 2, rr[1] + rr[3] / 2, rr[4])
            await pg.mouse.dblclick(cx, cy)
            await pg.keyboard.type('Still editable')
            await pg.keyboard.press('ControlOrMeta+Enter')
            check('scaled text is still a text node, retyped in place', await wait_for(lambda: 'Still editable' in src() and '<p id="copy"' in src()))
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')  # the retype
            await wait_for(lambda: 'Hello scale' in src())
            await pg.keyboard.press('Control+z')  # the scale
            await wait_for(lambda: 'width:400px;height:200px' in src())
            # the artboard scale acts on the board and the baseline below comes from the same card,
            # so both have to show the undone size before the size is read
            await wait_for_frame('#card', 400, 200)

            # 7) a whole artboard scales its frame and page together, one Undo for both
            before_wh = card_wh()
            await pg.locator('.layers .lr[data-key="Main.dc.html"]').click()
            bp = pg.locator('.panel input[aria-label="Scale content"]')
            await bp.fill('200')
            await bp.press('Enter')
            check('the artboard frame follows', await wait_for(lambda: board()['w'] == 1600 and board()['h'] == 1200))
            check('the page content follows the artboard', await wait_for(lambda: 'width:1600px;height:1200px' in src() and card_wh() == (before_wh[0] * 2, before_wh[1] * 2)), src()[src().find('id="root"'):][:520])
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            check('one Undo takes the frame and the page back together', await wait_for(lambda: board()['w'] == 800 and board()['h'] == 600 and 'width:800px;height:600px' in src()))

            # 8) a size typed in the panel's size rows rescales the page, and Undo / Redo move both
            #    the content and the frame together: one change, one undo step
            await pg.locator('.layers .lr[data-key="Main.dc.html"]').click()
            await pg.wait_for_timeout(300)
            scale_chk = pg.locator('.panel label.check', has_text='Scale the page with the size').locator('input[type=checkbox]')
            check('the size rows offer to scale the page', await scale_chk.count() == 1)
            if not await scale_chk.is_checked():
                await scale_chk.check()
            w_inp = pg.locator('.panel input[aria-label="Width"]').first
            await w_inp.fill('400')
            await w_inp.press('Enter')
            check(
                'typing a smaller size rescales the page with the frame',
                await wait_for(lambda: board()['w'] == 400 and 'width:400px;height:600px' in src() and 'font-size:10px' in src()),
                src()[src().find('id="root"'):][:520],
            )
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            check(
                'one Undo takes the rescaled page back with the size',
                await wait_for(lambda: board()['w'] == 800 and 'width:800px;height:600px' in src() and 'font-size:20px' in src() and 'width:400px;height:200px;box-sizing' in src()),
                src()[src().find('id="root"'):][:520],
            )
            await pg.keyboard.press('Control+Shift+z')
            check(
                'Redo puts the rescaled page and size back together',
                await wait_for(lambda: board()['w'] == 400 and 'width:400px;height:600px' in src() and 'font-size:10px' in src()),
                src()[src().find('id="root"'):][:520],
            )
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            check('the page and the size are back before the locked check', await wait_for(lambda: board()['w'] == 800 and 'font-size:20px' in src()))

            # 9) an input the board never took snaps back to the applied size; a clamped one shows the clamp.
            #    The range is the shared size model's (1 to 7680 px, `.design/page-size.md`), the New dialog's too.
            if await scale_chk.is_checked():
                await scale_chk.uncheck()
            w_inp = pg.locator('.panel input[aria-label="Width"]').first
            await w_inp.fill('abc')
            await w_inp.press('Enter')
            await expect(w_inp).to_have_value('800')
            check('a non-numeric width is refused and the field goes back to the applied width', board()['w'] == 800)
            await w_inp.fill('-5')
            await w_inp.press('Enter')
            check('an out-of-range width is still clamped, to the shared minimum', await wait_for(lambda: board()['w'] == 1), str(board()))
            await expect(w_inp).to_have_value('1')
            check('and the field shows the clamped width', True)
            await pg.keyboard.press('Control+z')
            check('one Undo takes the clamp back', await wait_for(lambda: board()['w'] == 800))
            # a small width the New dialog accepts is taken here too (it used to become 40)
            await w_inp.fill('20')
            await w_inp.press('Enter')
            check('a 20 px width is kept as typed', await wait_for(lambda: board()['w'] == 20), str(board()))
            await pg.keyboard.press('Control+z')
            check('and Undo takes it back', await wait_for(lambda: board()['w'] == 800))
            # past the top of the range the width stops at 7680 and is saved there, and a reload reads it back
            await w_inp.fill('9000')
            await w_inp.press('Enter')
            check('a width past the range stops at 7680', await wait_for(lambda: board()['w'] == 7680), str(board()))
            await pg.wait_for_timeout(500)
            await pg.reload()
            await pg.locator('.layers .lr[data-key="Main.dc.html"]').click()
            w_inp = pg.locator('.panel input[aria-label="Width"]').first
            await expect(w_inp).to_have_value('7680')
            check('after a reload the panel shows the saved 7680 px width', board()['w'] == 7680 and board()['h'] == 600, str(board()))
            await w_inp.fill('800')
            await w_inp.press('Enter')
            check('typing the old width puts it back', await wait_for(lambda: board()['w'] == 800), str(board()))

            # 10) a locked artboard cannot be scaled from the panel
            await pg.locator('.layers .lr[data-key="Ref.dc.html"]').click()
            locked_inp = pg.locator('.panel input[aria-label="Scale content"]')
            await locked_inp.wait_for(state='visible')
            check('a locked layer has its scale field disabled', await locked_inp.is_disabled())

            check('no page errors', not errs, errs)
            await b.close()
        bad = [n for n, o in results if not o]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed')
        raise SystemExit(1 if bad else 0)
    finally:
        shutil.rmtree(DIR, ignore_errors=True)


asyncio.run(main())
