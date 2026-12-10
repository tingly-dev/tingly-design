"""Multi-select and batch editing on a canvas (`.design/multi-select.md`, issue #548).

A scratch artboard of six absolutely positioned boxes (one locked) exercises the whole set:
Shift/⌘ click adds and toggles, a marquee selects what it touches (locked excluded), ⌘A takes every
unlocked element, Escape clears; the inspector shows "N selected", a value that differs says Mixed,
and one field change rewrites every element as a single undo step; align and distribute land on the
pixel; the arrow keys nudge 1 px (Shift 10); a group drag moves the whole selection (one Undo); Alt
drag copies it. A 200-element artboard measures Select all and a batch fill.

Run with `pnpm dev` up: python3 e2e/multi_select.py (or pnpm e2e multi_select).
Uses only the zz- project it makes and removes it afterwards.
"""
import asyncio, json, os, re, shutil, time
from playwright.async_api import async_playwright
from common import wait_for as _wait_for
from common import read_text
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
NAME = 'zz-multi-select'
DIR = os.path.join(REPO, 'projects', NAME)
MAIN = os.path.join(DIR, 'Main.dc.html')
PERF = os.path.join(DIR, 'Perf.dc.html')
IFRAME = '[data-board="Main.dc.html"] iframe'

BOXES = [
    ('a', 40, 300, '#ef4444'),
    ('b', 160, 360, '#22c55e'),
    ('c', 280, 300, '#3b82f6'),
    ('d', 40, 380, '#f59e0b'),
    ('e', 160, 440, '#a855f7'),
]


def board_html():
    boxes = ''.join(
        f'<div class="box" data-k="{k}" style="position:absolute;left:{x}px;top:{y}px;width:80px;height:50px;background:{c}"></div>'
        for k, x, y, c in BOXES
    )
    boxes += '<div class="box" data-k="locked" data-lock style="position:absolute;left:280px;top:380px;width:80px;height:50px;background:#94a3b8"></div>'
    return f'''<!doctype html>
<html><head><meta charset="utf-8"><title>Multi</title></head>
<body><x-dc>
<div id="root" style="position:relative;width:800px;height:600px;background:#ffffff;font-family:system-ui">
{boxes}
</div>
</x-dc></body></html>
'''


def perf_html():
    cells = ''.join(
        f'<div class="cell" style="position:absolute;left:{(i % 20) * 50}px;top:{(i // 20) * 40}px;width:40px;height:30px;background:#e2e8f0"></div>'
        for i in range(200)
    )
    return f'''<!doctype html>
<html><head><meta charset="utf-8"><title>Perf</title></head>
<body><x-dc>
<div id="root" style="position:relative;width:1000px;height:420px;background:#ffffff">
{cells}
</div>
</x-dc></body></html>
'''


CANVAS = {
    'v': 3,
    'title': 'Multi select fixture',
    'boards': {
        'Main.dc.html': {'x': 0, 'y': 0, 'w': 800, 'h': 600},
        'Perf.dc.html': {'x': 920, 'y': 0, 'w': 1000, 'h': 420},
    },
    'order': ['Main.dc.html', 'Perf.dc.html'],
    'notes': {},
    'pages': [],
    'launch': {'view': 'canvas'},
    'designSystems': [],
}


def src(path=MAIN):
    return read_text(path)


def style_of(k, text=None):
    m = re.search(r'data-k="%s"[^>]*?style="([^"]*)"' % re.escape(k), text or src())
    return m.group(1) if m else ''


def prop(k, name, text=None):
    m = re.search(r'(?:^|;)\s*%s:\s*(-?[\d.]+)px' % re.escape(name), style_of(k, text))
    return float(m.group(1)) if m else None


def count_src(needle, text=None):
    return (text or src()).count(needle)


async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout)


check, results = checker()
async def selected_count(pg):
    return await pg.locator('.layers .lr[aria-selected="true"]').count()



async def wait_count(pg, n, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        if await selected_count(pg) == n:
            return True
        await asyncio.sleep(0.15)
    return False


async def wait_count_at_least(pg, n, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        if await selected_count(pg) >= n:
            return True
        await asyncio.sleep(0.15)
    return False


async def empty_stage_point(pg):
    """A point on the stage that is not over an artboard or a floating bar: where a scratch item can be drawn."""
    boxes = await pg.evaluate("""() => [...document.querySelectorAll('[data-board], [data-item], .bar, .prompt, .panel, .strip')]
        .map(e => { const r = e.getBoundingClientRect(); return [r.left - 20, r.top - 20, r.right + 20, r.bottom + 20]; })""")
    stage = await pg.locator('.stage').bounding_box()
    for y in range(int(stage['y'] + stage['height']) - 40, int(stage['y']) + 100, -20):
        for x in range(int(stage['x']) + 40, int(stage['x'] + stage['width']) - 40, 20):
            if not any(a <= x <= c and b <= y <= d for a, b, c, d in boxes):
                return x, y
    raise RuntimeError('no empty stage point')



async def point(pg, frame, css):
    """An element's centre in page px, with the scale between the artboard's px and page px."""
    r = await frame.locator(css).first.evaluate(
        'e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerWidth]; }'
    )
    box = await pg.locator(IFRAME).first.bounding_box()
    k = box['width'] / r[4]
    return box['x'] + (r[0] + r[2] / 2) * k, box['y'] + (r[1] + r[3] / 2) * k, k


async def click(pg, frame, css, mods=()):
    x, y, _ = await point(pg, frame, css)
    for m in mods:
        await pg.keyboard.down(m)
        await asyncio.sleep(0.1)
    await pg.mouse.move(x, y)
    await pg.mouse.down()
    await asyncio.sleep(0.05)
    await pg.mouse.up()
    for m in mods:
        await asyncio.sleep(0.05)
        await pg.keyboard.up(m)
    await pg.wait_for_timeout(150)


async def main():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(DIR)
    open(MAIN, 'w', encoding='utf-8').write(board_html())
    open(PERF, 'w', encoding='utf-8').write(perf_html())
    open(os.path.join(DIR, 'canvas.json'), 'w', encoding='utf-8').write(json.dumps(CANVAS))
    os.makedirs(OUT, exist_ok=True)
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
            # 100% zoom: the artboard is not scaled, so clicks land exactly where the elements are
            await pg.keyboard.press('Control+0')
            await pg.wait_for_timeout(500)
            frame = pg.frame_locator(IFRAME)

            # --- Shift / ⌘ click, batch fill, one undo, Mixed --------------------------------
            await click(pg, frame, '[data-k="a"]')
            check('a click selects one element and the tree follows', await wait_count(pg, 1))
            await click(pg, frame, '[data-k="b"]', ['Shift'])
            await click(pg, frame, '[data-k="c"]', ['Shift'])
            check('Shift-click adds to the selection', await wait_count(pg, 3))
            check('the panel says how many are selected', '3 selected' in (await pg.locator('.panel').inner_text()))
            await click(pg, frame, '[data-k="c"]', ['Control'])
            check('⌘/Ctrl-click drops one', await wait_count(pg, 2))
            await click(pg, frame, '[data-k="c"]', ['Shift'])
            check('Shift-click adds it back', await wait_count(pg, 3))

            await pg.locator('.panel input[aria-label="Fill color"]').fill('#00aa00')
            await pg.locator('.panel input[aria-label="Fill color"]').press('Enter')
            ok = await wait_for(lambda: all('#00aa00' in style_of(k) for k in ('a', 'b', 'c')))
            check('one change to the fill rewrites all three selected boxes', ok, {k: style_of(k) for k in ('a', 'b', 'c')})
            await pg.locator('.panel').screenshot(path=OUT + 'multi-select-panel.png')
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            ok = await wait_for(lambda: '#ef4444' in style_of('a') and '#22c55e' in style_of('b') and '#3b82f6' in style_of('c'))
            check('one Undo puts all three back together', ok, {k: style_of(k) for k in ('a', 'b', 'c')})

            await click(pg, frame, '[data-k="a"]')
            await pg.locator('.panel input[aria-label="Fill color"]').fill('#123456')
            await pg.locator('.panel input[aria-label="Fill color"]').press('Enter')
            await wait_for(lambda: '#123456' in style_of('a'))
            await click(pg, frame, '[data-k="b"]', ['Shift'])
            await click(pg, frame, '[data-k="c"]', ['Shift'])
            await pg.wait_for_timeout(300)
            check('a value that differs shows Mixed', await pg.locator('.panel').get_by_text('Mixed', exact=True).count() >= 1)
            await pg.screenshot(path=OUT + 'multi-select-state.png')

            # --- marquee and ⌘A take every unlocked element, locked left out ----------------
            await frame.locator('body').press('Escape')
            await pg.wait_for_timeout(200)
            r = await frame.locator('#root').evaluate('e => { const b = e.getBoundingClientRect(); return [b.left, b.top, innerWidth]; }')
            box = await pg.locator(IFRAME).first.bounding_box()
            k = box['width'] / r[2]
            x0, y0 = box['x'] + (r[0] + 20) * k, box['y'] + (r[1] + 20) * k
            x1, y1 = box['x'] + (r[0] + 380) * k, box['y'] + (r[1] + 520) * k
            await pg.mouse.move(x0, y0)
            await pg.mouse.down()
            await pg.mouse.move(x1, y1, steps=10)
            await pg.mouse.up()
            check('a marquee selects what it touches, leaving the locked box out', await wait_count(pg, 5), await selected_count(pg))

            await frame.locator('body').press('Escape')
            await pg.wait_for_timeout(200)
            await pg.locator('.layers .lr[data-key="Main.dc.html"]').click()
            check('the Main artboard is selected', await wait_count(pg, 1))
            await frame.locator('body').press('Control+a')
            check('⌘A selects every unlocked element of the artboard', await wait_count(pg, 5), await selected_count(pg))
            await pg.locator('.panel input[aria-label="Fill color"]').fill('#ff00ff')
            await pg.locator('.panel input[aria-label="Fill color"]').press('Enter')
            ok = await wait_for(lambda: all('#ff00ff' in style_of(k) for k in ('a', 'b', 'c', 'd', 'e')))
            check('the batch fill reaches every selected box', ok)
            check('the locked box keeps its fill', '#94a3b8' in style_of('locked'), style_of('locked'))

            # --- align and distribute ---------------------------------------------------------
            await click(pg, frame, '[data-k="a"]')
            await click(pg, frame, '[data-k="b"]', ['Shift'])
            await click(pg, frame, '[data-k="c"]', ['Shift'])
            await pg.locator('.panel button[aria-label="Align top"]').click()
            ok = await wait_for(lambda: prop('a', 'top') == 300 and prop('b', 'top') == 300 and prop('c', 'top') == 300)
            check('Align top puts every selected box on the same top', ok, {k: prop(k, 'top') for k in ('a', 'b', 'c')})
            await click(pg, frame, '[data-k="c"]')
            check('a plain click collapses the selection to one', await wait_count(pg, 1))
            await pg.locator('.panel input[aria-label="X"]').fill('400')
            await pg.locator('.panel input[aria-label="X"]').press('Enter')
            await wait_for(lambda: prop('c', 'left') == 400)
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await click(pg, frame, '[data-k="a"]')
            await click(pg, frame, '[data-k="b"]', ['Shift'])
            await click(pg, frame, '[data-k="c"]', ['Shift'])
            await pg.locator('.panel button[aria-label="Distribute horizontally"]').click()
            ok = await wait_for(lambda: prop('b', 'left') == 220)
            check('Distribute spaces the middle box evenly', ok, {k: prop(k, 'left') for k in ('a', 'b', 'c')})

            # --- arrow nudge -------------------------------------------------------------------
            await click(pg, frame, '[data-k="a"]')
            l0, t0 = prop('a', 'left'), prop('a', 'top')
            await frame.locator('body').press('ArrowRight')
            ok = await wait_for(lambda: prop('a', 'left') == l0 + 1)
            check('ArrowRight nudges 1 px', ok, f"{l0} -> {prop('a', 'left')}")
            await frame.locator('body').press('Shift+ArrowDown')
            ok = await wait_for(lambda: prop('a', 'top') == t0 + 10)
            check('Shift+ArrowDown nudges 10 px', ok, f"{t0} -> {prop('a', 'top')}")

            # --- group drag and one Undo -------------------------------------------------------
            await click(pg, frame, '[data-k="a"]')
            await click(pg, frame, '[data-k="b"]', ['Shift'])
            la, lb = prop('a', 'left'), prop('b', 'left')
            x, y, k = await point(pg, frame, '[data-k="a"]')
            await pg.mouse.move(x, y)
            await pg.mouse.down()
            await pg.mouse.move(x + 40 * k, y, steps=8)
            await pg.mouse.up()
            ok = await wait_for(lambda: prop('a', 'left') == la + 40 and prop('b', 'left') == lb + 40)
            check('dragging one selected box moves the whole group', ok, {k: prop(k, 'left') for k in ('a', 'b')})
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            ok = await wait_for(lambda: prop('a', 'left') == la and prop('b', 'left') == lb)
            check('one Undo puts the whole group back', ok, {k: prop(k, 'left') for k in ('a', 'b')})

            # --- Alt drag copies the selection -------------------------------------------------
            await click(pg, frame, '[data-k="d"]')
            before = count_src('class="box"')
            x, y, k = await point(pg, frame, '[data-k="d"]')
            await pg.keyboard.down('Alt')
            await asyncio.sleep(0.05)
            await pg.mouse.move(x, y)
            await pg.mouse.down()
            await pg.mouse.move(x + 30 * k, y + 20 * k, steps=8)
            await pg.mouse.up()
            await pg.keyboard.up('Alt')
            ok = await wait_for(lambda: count_src('class="box"') == before + 1)
            check('Alt drag copies the element', ok, f"{before} -> {count_src('class=\"box\"')}")

            # --- Escape clears -----------------------------------------------------------------
            await frame.locator('body').press('Escape')
            await pg.wait_for_timeout(200)
            check('Escape clears the selection', 'Nothing selected' in (await pg.locator('.panel').inner_text()))

            # --- undoing a creation clears the selection too (issue #737) ----------------------
            def notes():
                return json.load(open(os.path.join(DIR, 'canvas.json'), encoding='utf-8')).get('notes', {})
            before = len(notes())
            await frame.locator('body').press('r')
            x, y = await empty_stage_point(pg)
            await pg.mouse.move(x, y)
            await pg.mouse.down()
            await pg.mouse.move(x + 60, y + 40, steps=6)
            await pg.mouse.up()
            ok = await wait_for(lambda: len(notes()) == before + 1)
            check('drawing a scratch item selects it', ok and await wait_count(pg, 1), len(notes()))
            await pg.evaluate("document.activeElement && document.activeElement.blur()")
            await pg.keyboard.press('Control+z')
            ok = await wait_for(lambda: len(notes()) == before)
            check('undoing its creation clears the selection, so the store and the inspector agree', ok and await wait_count(pg, 0) and 'Nothing selected' in (await pg.locator('.panel').inner_text()))

            # --- 200 elements: Select all and one batch change --------------------------------
            await pg.locator('.layers .lr[data-key="Perf.dc.html"]').click()
            check('the Perf artboard is selected', await wait_count(pg, 1))
            await pg.wait_for_timeout(400)
            t0 = time.perf_counter()
            await pg.keyboard.press('Control+a')
            # the tree opens the artboard and draws its 200 rows in an effect after the selection changes
            # (LayerTree.tsx), so read the count once they are there instead of in the keypress' own tick
            reached = await wait_count_at_least(pg, 200, 15.0)
            selected = await selected_count(pg)
            await pg.locator('.panel input[aria-label="Fill color"]').fill('#c0392b')
            await pg.locator('.panel input[aria-label="Fill color"]').press('Enter')
            ok = await wait_for(lambda: count_src('#c0392b', open(PERF, encoding='utf-8').read()) >= 200, 15)
            elapsed = (time.perf_counter() - t0) * 1000
            check('Select all reaches 200 elements', reached and selected >= 200, selected)
            check(f'200-element batch fill lands as one change ({elapsed:.0f} ms)', ok)
            print(f'PERF 200 elements: select all + batch fill = {elapsed:.0f} ms')
            await pg.screenshot(path=OUT + 'multi-select-canvas.png')

            check('no page errors', not errs, errs)
            await b.close()
        bad = [n for n, o in results if not o]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed')
        raise SystemExit(1 if bad else 0)
    finally:
        shutil.rmtree(DIR, ignore_errors=True)


asyncio.run(main())
