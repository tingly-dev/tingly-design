"""End-to-end checks for moving elements between artboards, on the canvas and in the layers tree (`.design/element-move.md`). Run with `pnpm dev`: python3 e2e/element_move.py"""
import os, json, shutil, time, asyncio, subprocess
from playwright.async_api import async_playwright, expect
from common import wait_for as _wait_for
from common import read_project
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJ = 'tingly-box-console-canvas'
PERF = 'zz-element-move-perf'
PAGES = 'zz-element-move-pages'
check, results = checker()
def read(path):
    return read_project(path)


def entry(path):
    return json.loads(read(path))


def reset():
    subprocess.run(['git', 'checkout', '--', 'projects'], cwd=REPO)
    subprocess.run(['git', 'clean', '-fdq', '--', 'projects'], cwd=REPO)


async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout)


async def open_project(pg, name):
    await pg.goto(BASE + '/?p=' + name)
    await pg.wait_for_timeout(2200)


async def point_in(pg, board, css=None, fx=0, fy=0, w=1200, h=760):
    """A screen point for an element (its centre) or a board-local point inside a board's iframe."""
    frame = pg.frame_locator(f'[data-board="{board}"] iframe')
    box = await pg.locator(f'[data-board="{board}"] iframe').bounding_box()
    if css:
        r = await frame.locator(css).first.evaluate('e => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }')
        k = box['width'] / w
        return box['x'] + (r[0] + r[2] / 2) * k, box['y'] + (r[1] + r[3] / 2) * k
    k = box['width'] / w
    return box['x'] + fx * k, box['y'] + fy * k


async def element_page_rect(pg, board, css, board_x, w=1200):
    """Where an element is on the canvas page: board x + its rect inside the frame (unzoomed px)."""
    frame = pg.frame_locator(f'[data-board="{board}"] iframe')
    r = await frame.locator(css).first.evaluate('e => { const b = e.getBoundingClientRect(); return [b.x, b.y]; }')
    return board_x + r[0], r[1]


async def inserted_note_rect(pg, board, words, timeout=5.0):
    """The innermost element holding these words in a frame: where a converted canvas note landed (board-local px)."""
    frame = pg.frame_locator(f'[data-board="{board}"] iframe')
    end = time.time() + timeout
    while time.time() < end:
        r = await frame.locator('body').evaluate(
            '''(body, w) => {
              const hits = [...document.querySelectorAll('*')].filter((e) => (e.textContent || '').includes(w));
              if (!hits.length) return null;
              hits.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length);
              const b = hits[0].getBoundingClientRect();
              return [b.x, b.y, b.width, b.height];
            }''',
            words,
        )
        if r:
            return r
        await pg.wait_for_timeout(100)
    return [0, 0, 0, 0]


async def start_drag(pg, start, end, steps=12, alt=False, shift=False):
    if alt:
        await pg.keyboard.down('Alt')
    if shift:
        await pg.keyboard.down('Shift')
    await pg.mouse.move(*start)
    await pg.mouse.down()
    await pg.mouse.move(*end, steps=steps)


async def end_drag(pg, alt=False, shift=False):
    await pg.mouse.up()
    if shift:
        await pg.keyboard.up('Shift')
    if alt:
        await pg.keyboard.up('Alt')


async def row(pg, text, prefix=None):
    q = '.layers .lr'
    if prefix:
        q += f'[data-key^="{prefix}"]'
    return pg.locator(q).filter(has_text=text).first


async def drag_row(pg, source, target, at=0.5):
    sb = await source.bounding_box()
    tb = await target.bounding_box()
    await pg.mouse.move(sb['x'] + 60, sb['y'] + sb['height'] / 2)
    await pg.mouse.down()
    await pg.mouse.move(tb['x'] + 60, tb['y'] + tb['height'] * at, steps=8)
    await pg.wait_for_timeout(120)


def write_pages_fixture():
    """Two pages with one artboard each and a third, empty page: the request target must follow them."""
    d = os.path.join(REPO, 'projects', PAGES)
    os.makedirs(d, exist_ok=True)
    board = '''<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>{title}</title><script src="./support.js"></script></head>
<body>
<x-dc>
<div style="width:400px;height:300px;box-sizing:border-box;padding:24px;background:#ffffff">
  <h1 style="margin:0;font-size:24px">{title}</h1>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":400,"height":300}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
'''
    for one in ('One', 'Two'):
        open(os.path.join(d, one + '.dc.html'), 'w', encoding='utf-8').write(board.replace('{title}', one))
    canvas = {
        'v': 3, 'title': PAGES,
        'boards': {'One.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'One', 'page': 'p1'},
                   'Two.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'Two', 'page': 'p2'}},
        'order': ['One.dc.html', 'Two.dc.html'], 'notes': {},
        'pages': [{'id': 'p1', 'name': 'Page 1'}, {'id': 'p2', 'name': 'Page 2'}, {'id': 'p3', 'name': 'Page 3'}],
        'launch': {'view': 'canvas', 'page': 'p1'}, 'designSystems': [],
    }
    open(os.path.join(d, 'canvas.json'), 'w', encoding='utf-8').write(json.dumps(canvas))


async def select_page(pg, name):
    if name not in await pg.locator('.bar.left .tb.text').inner_text():
        await pg.locator('.bar.left .tb.text').click()
        await pg.locator('.menu .mi', has_text=name).click()


async def main():
    reset()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))

        # ---------------------------------------------------------------- canvas drag
        await open_project(pg, PROJ)
        await pg.frame_locator('[data-board="Usage.dc.html"] iframe').locator('h1').click()
        await expect(pg.locator('.layers .lr[aria-selected="true"]')).to_have_count(1)
        orig_x, orig_y = await element_page_rect(pg, 'Usage.dc.html', 'h1', 0)
        start = await point_in(pg, 'Usage.dc.html', 'h1')
        end = await point_in(pg, 'Main.dc.html', fx=400, fy=300)

        await start_drag(pg, start, end)
        await pg.wait_for_timeout(200)
        check('canvas: the target artboard lights up while an element is dragged out', await pg.locator('.board-drop[data-drop-board="Main.dc.html"]').count() == 1)
        check('canvas: the drop says which artboard it is', 'Move to Team settings' in (await pg.locator('.board-drop .drop-label').inner_text()))
        check('canvas: a shadow follows the element', await pg.locator('.drag-shadow').count() == 1)
        shadow = await pg.locator('.drag-shadow').evaluate('e => [parseFloat(e.style.left), parseFloat(e.style.top)]')
        await end_drag(pg)

        ok = await wait_for(lambda: 'Usage dashboard</h1>' not in read(f'{PROJ}/Usage.dc.html') and 'Usage dashboard</h1>' in read(f'{PROJ}/Main.dc.html'))
        check('canvas: the element leaves the source file and lands in the target file', ok)
        ok = await wait_for(lambda: 'position:absolute' in read(f'{PROJ}/Main.dc.html') and 'Usage dashboard' in read(f'{PROJ}/Main.dc.html'))
        check('canvas: the moved element is absolutely placed in the target', ok)
        main_frame = pg.frame_locator('[data-board="Main.dc.html"] iframe')
        moved = main_frame.locator('h1', has_text='Usage dashboard')
        await expect(moved).to_have_count(1)
        new_x, new_y = await element_page_rect(pg, 'Main.dc.html', 'h1:has-text("Usage dashboard")', 1280)
        check('canvas: the element stays where it was dropped (≤1px from the shadow)', abs(new_x - shadow[0]) <= 1 and abs(new_y - shadow[1]) <= 1, f'shadow {shadow} -> {new_x},{new_y}')
        check('canvas: it lands inside the target artboard, not at its corner', new_x > 1280 and new_x - 1280 > 5 and new_y > 5, f'{new_x},{new_y}')
        check('canvas: the page coordinates are converted, not copied', abs(new_x - orig_x) > 5, f'{orig_x} -> {new_x}')
        sel_key = await pg.locator('.layers .lr[aria-selected="true"]').first.get_attribute('data-key')
        check('canvas: the moved element stays selected, in the target artboard', (sel_key or '').startswith('Main.dc.html#'), sel_key)

        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html') and '<h1 style="margin:0;font-size:26px;font-weight:700">Team settings</h1>' in read(f'{PROJ}/Main.dc.html').replace('position:absolute;', ''))
        check('canvas: one undo puts both files back', ok and 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html'))
        await wait_for(lambda: read(f'{PROJ}/Main.dc.html').count('Usage dashboard') == 0)
        await pg.wait_for_timeout(700)

        # ---------------------------------------------------------------- Alt copies, Shift constrains
        await pg.frame_locator('[data-board="Usage.dc.html"] iframe').locator('h1').click()
        start = await point_in(pg, 'Usage.dc.html', 'h1')
        end = await point_in(pg, 'Main.dc.html', fx=400, fy=300)
        await start_drag(pg, start, end, alt=True)
        await pg.wait_for_timeout(200)
        check('canvas: Alt says Copy', 'Copy to Team settings' in (await pg.locator('.board-drop .drop-label').inner_text()))
        await end_drag(pg, alt=True)
        ok = await wait_for(lambda: 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html') and read(f'{PROJ}/Main.dc.html').count('Usage dashboard') >= 1)
        check('canvas: Alt drag copies and leaves the source in place', ok)
        await pg.keyboard.press('Control+z')
        await wait_for(lambda: 'Usage dashboard' not in read(f'{PROJ}/Main.dc.html'))
        await pg.wait_for_timeout(700)

        # Shift: the shadow keeps the element's y (the drag is diagonal)
        await pg.frame_locator('[data-board="Usage.dc.html"] iframe').locator('h1').click()
        start = await point_in(pg, 'Usage.dc.html', 'h1')
        end = await point_in(pg, 'Main.dc.html', fx=400, fy=560)
        await start_drag(pg, start, end, shift=True)
        await pg.wait_for_timeout(200)
        top = await pg.locator('.drag-shadow').evaluate('e => parseFloat(e.style.top)')
        check('canvas: Shift keeps the drag on one axis', abs(top - orig_y) <= 1, f'{top} vs {orig_y}')
        await end_drag(pg, shift=True)
        ok = await wait_for(lambda: 'Usage dashboard</h1>' not in read(f'{PROJ}/Usage.dc.html') and 'position:absolute' in read(f'{PROJ}/Main.dc.html'))
        check('canvas: a Shift drag lands on the artboard under the pointer', ok)
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: read(f'{PROJ}/Main.dc.html').count('Usage dashboard') == 0 and 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html'))
        check('canvas: undoing a Shift drop restores both files', ok)
        await pg.wait_for_timeout(700)

        # ---------------------------------------------------------------- canvas notes and shapes into an artboard
        # A canvas-level item (canvas.json) has to become artboard markup: not a page-position edit
        reset()
        await open_project(pg, PROJ)
        note = pg.locator('.item[data-item="s1"]')
        nb = await note.bounding_box()
        ub = await pg.locator('[data-board="Usage.dc.html"]').bounding_box()
        start = (nb['x'] + nb['width'] / 2, nb['y'] + nb['height'] / 2)
        end = (ub['x'] + ub['width'] * 0.5, ub['y'] + ub['height'] * 0.4)
        await start_drag(pg, start, end)
        await pg.wait_for_timeout(200)
        check('canvas note: the target artboard lights up', await pg.locator('.board-drop[data-drop-board="Usage.dc.html"]').count() == 1)
        label = (await pg.locator('.board-drop .drop-label').inner_text()) if await pg.locator('.board-drop .drop-label').count() else ''
        check('canvas note: the drop says which artboard it is', 'Move to Usage dashboard' in label, label)
        check('canvas note: a shadow follows the note', await pg.locator('.drag-shadow').count() == 1)
        shadow = await pg.locator('.drag-shadow').evaluate('e => [parseFloat(e.style.left), parseFloat(e.style.top)]') if await pg.locator('.drag-shadow').count() else [0, 0]
        await end_drag(pg)
        ok = await wait_for(lambda: 'Review notes' in read(f'{PROJ}/Usage.dc.html') and 's1' not in entry(f'{PROJ}/canvas.json')['notes'])
        check('canvas note: the note becomes part of the artboard and leaves canvas.json', ok and 'position:absolute' in read(f'{PROJ}/Usage.dc.html'))
        placed = await inserted_note_rect(pg, 'Usage.dc.html', 'Review notes') if 'Review notes' in read(f'{PROJ}/Usage.dc.html') else [0, 0]
        check('canvas note: it keeps its page position in the target (≤3px)', 'Review notes' in read(f'{PROJ}/Usage.dc.html') and abs(placed[0] - shadow[0]) <= 3 and abs(placed[1] - shadow[1]) <= 3, f'shadow {shadow} -> {placed}')
        check('canvas note: its look comes along', 'background:#d8e4fc' in read(f'{PROJ}/Usage.dc.html').replace(' ', ''), 'no sticky fill')
        sel_key = await pg.locator('.layers .lr[aria-selected="true"]').first.get_attribute('data-key')
        check('canvas note: the moved note stays selected, in the target artboard', (sel_key or '').startswith('Usage.dc.html#'), sel_key)
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 's1' in entry(f'{PROJ}/canvas.json')['notes'] and 'Review notes' not in read(f'{PROJ}/Usage.dc.html'))
        check('canvas note: one undo restores the note and removes the artboard markup', ok)

        # Alt copies the note into the artboard and leaves the canvas item in place
        reset()
        await open_project(pg, PROJ)
        note = pg.locator('.item[data-item="s1"]')
        nb = await note.bounding_box()
        ub = await pg.locator('[data-board="Main.dc.html"]').bounding_box()
        start = (nb['x'] + nb['width'] / 2, nb['y'] + nb['height'] / 2)
        end = (ub['x'] + ub['width'] * 0.5, ub['y'] + ub['height'] * 0.4)
        await start_drag(pg, start, end, alt=True)
        await pg.wait_for_timeout(200)
        label = (await pg.locator('.board-drop .drop-label').inner_text()) if await pg.locator('.board-drop .drop-label').count() else ''
        check('canvas note: Alt says Copy', 'Copy to Team settings' in label, label)
        await end_drag(pg, alt=True)
        ok = await wait_for(lambda: 'Review notes' in read(f'{PROJ}/Main.dc.html') and 's1' in entry(f'{PROJ}/canvas.json')['notes'])
        check('canvas note: Alt drag copies into the artboard and keeps the canvas note', ok)
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'Review notes' not in read(f'{PROJ}/Main.dc.html') and 's1' in entry(f'{PROJ}/canvas.json')['notes'])
        check('canvas note: one undo takes the copy back', ok)

        # ---------------------------------------------------------------- in-artboard drag follows the pointer
        # An unselected element can be pressed and dragged at once; the lifted element keeps up with the pointer
        reset()
        await open_project(pg, PROJ)
        frame = pg.frame_locator('[data-board="Usage.dc.html"] iframe')
        header = frame.locator('main > div').first
        hb = await header.bounding_box()
        local0 = await header.evaluate('e => { const b = e.getBoundingClientRect(); return b.y }')
        start = (hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2)
        await start_drag(pg, start, (start[0], start[1] + 15), steps=6)
        await pg.wait_for_timeout(120)
        mid = await header.evaluate('e => { const b = e.getBoundingClientRect(); return [b.y, e.style.transform, e.style.opacity] }')
        zoom = await pg.locator('.canvas').evaluate('e => { const m = getComputedStyle(e.querySelector(".layer")).transform.match(/matrix\\(([^)]+)\\)/); return m ? parseFloat(m[1].split(",")[0]) : 1 }')
        check('drag: an unselected element is picked up by one press-drag', abs(mid[0] - local0 - 15 / zoom) <= 4, f'moved {mid[0] - local0:.1f}px, expected {15 / zoom:.1f}px')
        check('drag: the lifted element follows the pointer (not just an insertion line)', mid[1] != '' and float(mid[2]) < 0.8, f'{mid}')
        await end_drag(pg)
        await pg.wait_for_timeout(300)

        # ---------------------------------------------------------------- a locked artboard refuses
        mainrow = pg.locator('.layers .lr[data-key="Main.dc.html"]')
        await mainrow.hover()
        await mainrow.locator('.sw[aria-label="Lock"]').click()
        ok = await wait_for(lambda: entry(f'{PROJ}/canvas.json')['boards']['Main.dc.html'].get('locked') is True)
        check('canvas: locking the target artboard', ok)
        before = read(f'{PROJ}/Main.dc.html')
        await pg.frame_locator('[data-board="Usage.dc.html"] iframe').locator('h1').click()
        start = await point_in(pg, 'Usage.dc.html', 'h1')
        end = await point_in(pg, 'Main.dc.html', fx=400, fy=300)
        await start_drag(pg, start, end)
        await pg.wait_for_timeout(200)
        check('canvas: a locked artboard shows it is locked, not a drop target', await pg.locator('.board-drop.locked[data-drop-board="Main.dc.html"]').count() == 1)
        await end_drag(pg)
        await pg.wait_for_timeout(500)
        check('canvas: dropping on a locked artboard changes nothing', read(f'{PROJ}/Main.dc.html') == before and 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html'))
        await mainrow.hover()
        await mainrow.locator('.sw[aria-label="Unlock"]').click()
        await pg.wait_for_timeout(300)

        # ---------------------------------------------------------------- the layers tree
        reset()
        await open_project(pg, PROJ)
        # Main starts collapsed; open it, then the column that holds its parts
        await pg.locator('.layers .lr[data-key="Main.dc.html"] .tw').click()
        await pg.wait_for_timeout(500)
        check('tree: an artboard row opens into its elements', await pg.locator('.layers .lr[data-key^="Main.dc.html#"]').count() >= 2)
        main_col = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Team settings').last
        await main_col.locator('.tw').click()
        await pg.wait_for_timeout(400)
        check('tree: a container row opens into its children', await pg.locator('.layers .lr[data-key^="Main.dc.html#"]').count() > 5)

        p_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        usage_row = pg.locator('.layers .lr[data-key="Usage.dc.html"]')
        await drag_row(pg, p_row, usage_row)
        check('tree: dragging over an artboard row marks it as the container', await pg.locator('.layers .lr[data-key="Usage.dc.html"].drop-into').count() == 1)
        await pg.mouse.up()
        ok = await wait_for(lambda: 'Model rules, sharing keys' not in read(f'{PROJ}/Main.dc.html') and 'Model rules, sharing keys' in read(f'{PROJ}/Usage.dc.html'))
        check('tree: a row moved across artboards leaves and arrives in the files', ok)
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'Model rules, sharing keys' in read(f'{PROJ}/Main.dc.html') and 'Model rules, sharing keys' not in read(f'{PROJ}/Usage.dc.html'))
        check('tree: cross-artboard move is one undo step', ok)

        # insert line and same-file move: the heading lands after the paragraph of the same parent
        await pg.wait_for_timeout(400)
        p_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        section_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Active keys').last
        await p_row.scroll_into_view_if_needed()
        await pg.wait_for_timeout(150)
        await drag_row(pg, p_row, section_row, at=0.9)
        psb, tsb = await p_row.bounding_box(), await section_row.bounding_box()
        check('tree: an insert line shows where a sibling goes', await pg.locator('.layers .lr.drop-after').count() == 1)
        await pg.mouse.up()
        ok = await wait_for(lambda: read(f'{PROJ}/Main.dc.html').index('Model rules, sharing keys') > read(f'{PROJ}/Main.dc.html').index('</section>'))
        check('tree: dropping after a sibling moves it there in the file', ok)
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: read(f'{PROJ}/Main.dc.html').index('Model rules, sharing keys') < read(f'{PROJ}/Main.dc.html').index('</section>'))
        check('tree: that move is one undo step', ok)

        # auto-expand a collapsed artboard after hovering it
        await pg.wait_for_timeout(400)
        usage_row = pg.locator('.layers .lr[data-key="Usage.dc.html"]')
        p_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        await drag_row(pg, p_row, usage_row, at=0.4)
        await pg.wait_for_timeout(900)
        check('tree: a collapsed artboard opens while a row is held over it', await usage_row.get_attribute('aria-expanded') == 'true')
        await pg.mouse.move(10, 10)
        await pg.mouse.up()

        # multi-select: tick two rows and drag them together
        reset()
        await open_project(pg, PROJ)
        await pg.locator('.layers .lr[data-key="Main.dc.html"] .tw').click()
        await pg.wait_for_timeout(300)
        main_col = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Team settings').last
        await main_col.locator('.tw').click()
        await pg.wait_for_timeout(400)
        first = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        second = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Active keys').last
        await first.click()
        await second.click(modifiers=['Control'])
        check('tree: ⌘/Ctrl-click ticks rows across the tree', await pg.locator('.marks').count() == 1 and '2' in (await pg.locator('.marks').inner_text()))
        usage_row = pg.locator('.layers .lr[data-key="Usage.dc.html"]')
        await drag_row(pg, first, usage_row)
        await pg.mouse.up()
        ok = await wait_for(lambda: 'Model rules, sharing keys' not in read(f'{PROJ}/Main.dc.html') and 'Active keys' not in read(f'{PROJ}/Main.dc.html'))
        check('tree: the whole ticked set moves across artboards', ok and 'Model rules, sharing keys' in read(f'{PROJ}/Usage.dc.html') and 'Active keys' in read(f'{PROJ}/Usage.dc.html'))
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'Model rules, sharing keys' in read(f'{PROJ}/Main.dc.html') and 'Active keys' in read(f'{PROJ}/Main.dc.html'))
        check('tree: the group move is one undo step', ok)

        # a locked element cannot be dragged
        await pg.wait_for_timeout(400)
        p_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        await p_row.hover()
        await p_row.locator('.sw[aria-label="Lock"]').click()
        await wait_for(lambda: 'data-lock' in read(f'{PROJ}/Main.dc.html'))
        before = read(f'{PROJ}/Main.dc.html')
        p_row = pg.locator('.layers .lr[data-key^="Main.dc.html#"]').filter(has_text='Model rules').last
        usage_row = pg.locator('.layers .lr[data-key="Usage.dc.html"]')
        await drag_row(pg, p_row, usage_row)
        await pg.mouse.up()
        await pg.wait_for_timeout(400)
        check('tree: a locked row refuses to move and says why', read(f'{PROJ}/Main.dc.html') == before and 'Locked layers stay put' in (await pg.locator('.toasts').inner_text()))

        # ---------------------------------------------------------------- without a mouse: M opens the list
        reset()
        await open_project(pg, PROJ)
        await pg.frame_locator('[data-board="Usage.dc.html"] iframe').locator('h1').click()
        await pg.wait_for_timeout(500)
        await pg.keyboard.press('m')
        await expect(pg.locator('.menu')).to_have_count(1)
        check('menu: M lists the other artboards', 'Team settings' in (await pg.locator('.menu').inner_text()))
        await pg.locator('.menu .mi', has_text='Team settings').click()
        ok = await wait_for(lambda: 'Usage dashboard</h1>' not in read(f'{PROJ}/Usage.dc.html') and 'Usage dashboard</h1>' in read(f'{PROJ}/Main.dc.html'))
        check('menu: choosing an artboard moves the selected element there', ok)
        await pg.keyboard.press('Control+z')
        await wait_for(lambda: 'Usage dashboard</h1>' in read(f'{PROJ}/Usage.dc.html'))

        # ---------------------------------------------------------------- an artboard root cannot move (issue #734)
        reset()
        await open_project(pg, PROJ)
        # a point in the Flow artboard's own empty area: inside the root, not on one of its boxes
        root = await point_in(pg, 'Flow.dc.html', fx=900, fy=450, w=1040)
        await pg.mouse.click(*root)
        await pg.wait_for_timeout(400)
        check('menu: clicking an artboard’s blank area selects its root element', await pg.locator('.layers .lr[aria-selected="true"]').count() == 0)
        flow_before, main_before, canvas_before = read(f'{PROJ}/Flow.dc.html'), read(f'{PROJ}/Main.dc.html'), read(f'{PROJ}/canvas.json')
        await pg.keyboard.press('m')
        await pg.wait_for_timeout(400)
        check('menu: M offers nothing for an artboard root', await pg.locator('.menu').count() == 0)
        check('menu: and says why, instead of moving the root', 'root element cannot move' in (await pg.locator('.toasts').inner_text()))
        check('menu: the artboard and its target are untouched', read(f'{PROJ}/Flow.dc.html') == flow_before and read(f'{PROJ}/Main.dc.html') == main_before and read(f'{PROJ}/canvas.json') == canvas_before)

        # ---------------------------------------------------------------- the request target follows the page (issue #733)
        write_pages_fixture()
        await open_project(pg, PAGES)
        target = pg.locator('.prompt .target')
        one = pg.frame_locator('[data-board="One.dc.html"] iframe')
        await expect(one.locator('h1')).to_be_visible()
        await expect(target).to_contain_text('Whole artboard One')
        check('prompt: with nothing selected the target is this page’s first artboard', 'Whole artboard One' in (await target.inner_text()))
        await one.locator('h1').click()
        await expect(target).to_contain_text('<h1>')
        await one.locator('body').press('Escape')
        await expect(target).to_contain_text('Whole artboard One')
        check('prompt: deselecting on the page falls back to this page’s artboard', 'Whole artboard One' in (await target.inner_text()))

        await select_page(pg, 'Page 2')
        await pg.locator('[data-board="Two.dc.html"]').wait_for()
        await expect(target).to_contain_text('Whole artboard Two')
        check('prompt: another page targets its own artboard, not the first board of the canvas', 'Whole artboard Two' in (await target.inner_text()) and 'One' not in (await target.inner_text()))
        two = pg.frame_locator('[data-board="Two.dc.html"] iframe')
        await two.locator('body').press('Escape')
        await pg.wait_for_timeout(200)
        check('prompt: an empty selection on page 2 still targets page 2’s artboard', 'Whole artboard Two' in (await target.inner_text()))

        await select_page(pg, 'Page 3')
        await expect(pg.locator('.stage')).to_be_visible()
        await expect(target).to_contain_text('No artboards')
        check('prompt: a page with no artboard says so instead of naming another page’s board', 'No artboards' in (await target.inner_text()) and 'One' not in (await target.inner_text()))
        check('prompt: and a request cannot be sent from that empty page', 'bar-disabled' in (await pg.locator('.prompt').get_attribute('class')))
        shutil.rmtree(os.path.join(REPO, 'projects', PAGES), ignore_errors=True)

        check('no page errors', not errs, '; '.join(errs[:3]))
        shutil.rmtree(os.path.join(REPO, 'projects', PERF), ignore_errors=True)

        # ---------------------------------------------------------------- performance
        await perf(pg)

        await b.close()
    ok = sum(1 for _, r in results if r)
    print(f'\n{ok}/{len(results)} checks passed')
    if ok != len(results):
        raise SystemExit(1)
    reset()


def make_perf_project(n_a=50, n_b=500):
    d = os.path.join(REPO, 'projects', PERF)
    os.makedirs(d, exist_ok=True)

    def board(items, h):
        wid = 800
        rows = ''.join(f'<div style="height:24px;font-size:13px">Item {i} of this artboard</div>' for i in range(items))
        return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Perf</title><script src="./support.js"></script></head>
<body><x-dc><helmet><style>body{{margin:0;font-family:system-ui}}</style></helmet>
<div style="width:{wid}px;height:{h}px;box-sizing:border-box;padding:10px;overflow:hidden">{rows}</div>
</x-dc><script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{wid},"height":{h}}}}}'>class Component extends DCLogic {{ renderVals() {{ return {{}}; }} }}</script></body></html>'''

    open(os.path.join(d, 'A.dc.html'), 'w', encoding='utf-8').write(board(n_a, 700))
    open(os.path.join(d, 'B.dc.html'), 'w', encoding='utf-8').write(board(n_b, 700))
    canvas = {
        'v': 3, 'title': 'Element move perf', 'notes': {}, 'pages': [], 'launch': {'view': 'canvas'}, 'designSystems': [],
        'boards': {'A.dc.html': {'x': 0, 'y': 0, 'w': 800, 'h': 700}, 'B.dc.html': {'x': 900, 'y': 0, 'w': 800, 'h': 700}},
        'order': ['A.dc.html', 'B.dc.html'],
    }
    open(os.path.join(d, 'canvas.json'), 'w', encoding='utf-8').write(json.dumps(canvas, indent=2))


async def perf(pg):
    make_perf_project()
    await open_project(pg, PERF)
    # 500 rows: expand the big board and measure how long the tree takes to draw
    t = time.time()
    await pg.locator('.layers .lr[data-key="B.dc.html"] .tw').click()
    await expect(pg.locator('.layers .lr[data-key^="B.dc.html#"]')).to_have_count(500, timeout=8000)
    t500 = (time.time() - t) * 1000
    print(f'PERF tree 500 rows drawn in {t500:.0f} ms', flush=True)
    check('perf: a 500-row tree draws', t500 < 5000, f'{t500:.0f} ms')
    # a hover over a row while dragging: how long until the insert line shows
    a_row = await row(pg, 'Item 0 of this artboard', 'B.dc.html#')
    b_row = await row(pg, 'Item 1 of this artboard', 'B.dc.html#')
    await a_row.scroll_into_view_if_needed()
    sb = await a_row.bounding_box()
    tb = await b_row.bounding_box()
    await pg.mouse.move(sb['x'] + 60, sb['y'] + sb['height'] / 2)
    await pg.mouse.down()
    t = time.time()
    await pg.mouse.move(tb['x'] + 60, tb['y'] + tb['height'] / 2, steps=4)
    await expect(pg.locator('.layers .lr.drop-before, .layers .lr.drop-after')).to_have_count(1, timeout=4000)
    thover = (time.time() - t) * 1000
    print(f'PERF drop line in a 500-row tree after {thover:.0f} ms', flush=True)
    check('perf: a drop target in a 500-row tree shows promptly', thover < 2000, f'{thover:.0f} ms')
    await pg.mouse.move(10, 10)
    await pg.mouse.up()

    # 50 rows moved at once across artboards (the big board folded, so both rows fit)
    await pg.locator('.layers .lr[data-key="B.dc.html"] .tw').click()
    await pg.locator('.layers .lr[data-key="A.dc.html"] .tw').click()
    await pg.wait_for_timeout(500)
    first = await row(pg, 'Item 0 of this artboard', 'A.dc.html#')
    last = await row(pg, 'Item 49 of this artboard', 'A.dc.html#')
    await first.click()
    await last.click(modifiers=['Shift'])
    check('perf: 50 rows are ticked together', '50' in (await pg.locator('.marks').inner_text()))
    b_board = pg.locator('.layers .lr[data-key="B.dc.html"]')
    t = time.time()
    await drag_row(pg, last, b_board)
    await pg.mouse.up()
    ok = await wait_for(lambda: read(f'{PERF}/A.dc.html').count('of this artboard') == 0 and read(f'{PERF}/B.dc.html').count('of this artboard') == 550, timeout=20)
    tmove = (time.time() - t) * 1000
    print(f'PERF 50 elements moved across artboards in {tmove:.0f} ms', flush=True)
    check('perf: 50 elements move in one drag', ok and tmove < 15000, f'{tmove:.0f} ms')
    await pg.keyboard.press('Control+z')
    ok = await wait_for(lambda: read(f'{PERF}/A.dc.html').count('Item') == 50 and read(f'{PERF}/B.dc.html').count('Item') == 500, timeout=20)
    check('perf: that 50-element move undoes in one step', ok)
    shutil.rmtree(os.path.join(REPO, 'projects', PERF), ignore_errors=True)


if __name__ == '__main__':
    asyncio.run(main())
