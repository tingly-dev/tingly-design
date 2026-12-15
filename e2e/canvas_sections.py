"""End-to-end checks for a canvas's sections, link cards and picture slots (.design/canvas-sections.md,
.design/picture-slots.md): a section is drawn behind the artboards with its name, dragging the name
moves it with the artboards and items it holds (one undo step) and leaves what is outside alone, ⇧S
draws a new one, a link card shows the project it opens with Open, and an image item dragged onto an
artboard's picture slot fills the slot instead of landing beside it.
Run with `pnpm dev` up: python3 e2e/canvas_sections.py  (DC_SHOTS=<folder> keeps light / dark, en / zh pictures)"""
import os, asyncio, json, shutil, struct, zlib
from playwright.async_api import async_playwright, expect
from common import wait_for as _wait_for
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT = 'zz-canvas-sections'
TARGET = 'zz-canvas-sections-deck'
DIR = os.path.join(REPO, 'projects', PROJECT)
TDIR = os.path.join(REPO, 'projects', TARGET)
SHOTS = os.environ.get('DC_SHOTS')

check, results = checker()


def png(path, w, h, rgb):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    row = bytes(rgb) * w
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress((b'\x00' + row) * h)) + chunk(b'IEND', b''))


def board(title, inner):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>body{{margin:0;font-family:system-ui,sans-serif;color:#1f2430}}</style>
</helmet>
<div style="width:480px;height:360px;box-sizing:border-box;padding:32px;display:flex;flex-direction:column;gap:16px;background:#ffffff">
<h2 style="margin:0;font-size:24px">{title}</h2>
{inner}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":480,"height":360}}}}'>
class Component extends DCLogic {{
  renderVals() {{
    return {{}};
  }}
}}
</script>
</body>
</html>
'''


def fresh():
    for d in (DIR, TDIR):
        shutil.rmtree(d, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'uploads'))
    png(os.path.join(DIR, 'uploads', 'photo.png'), 160, 120, (40, 120, 200))
    with open(os.path.join(DIR, 'Main.dc.html'), 'w', encoding='utf-8') as f:
        f.write(board('Cart', '<div data-picture-slot style="width:100%;height:180px;background:#e9e6df;display:grid;place-items:center;color:#5f5e59">Product photo</div>'))
    with open(os.path.join(DIR, 'Pay.dc.html'), 'w', encoding='utf-8') as f:
        f.write(board('Payment', '<p style="margin:0">Card details</p>'))
    with open(os.path.join(DIR, 'Away.dc.html'), 'w', encoding='utf-8') as f:
        f.write(board('Elsewhere', '<p style="margin:0">Not in the section</p>'))
    canvas = {
        'v': 3, 'title': 'Sections', 'pages': [], 'launch': {'view': 'canvas'}, 'designSystems': [],
        'boards': {
            'Main.dc.html': {'x': 0, 'y': 0, 'w': 480, 'h': 360, 'title': 'Cart'},
            'Pay.dc.html': {'x': 560, 'y': 0, 'w': 480, 'h': 360, 'title': 'Payment'},
            'Away.dc.html': {'x': 1400, 'y': 0, 'w': 480, 'h': 360, 'title': 'Elsewhere'},
        },
        'order': ['Main.dc.html', 'Pay.dc.html', 'Away.dc.html'],
        'notes': {
            'checkout': {'kind': 'section', 'x': -80, 'y': -80, 'w': 1200, 'h': 520, 'name': 'Checkout'},
            'sticky': {'x': 600, 'y': 380, 'w': 200, 'text': 'Inside'},
            'deck': {'kind': 'link', 'x': 0, 'y': 560, 'href': f'?p={TARGET}', 'linkKind': 'slides'},
            'pic': {'kind': 'image', 'x': 1400, 'y': 520, 'w': 160, 'h': 120, 'src': 'uploads/photo.png', 'alt': 'Photo'},
        },
    }
    with open(os.path.join(DIR, 'canvas.json'), 'w', encoding='utf-8') as f:
        json.dump(canvas, f, indent=2)
    # the project the link card opens: a one-slide deck
    os.makedirs(os.path.join(TDIR, 'slides'))
    with open(os.path.join(TDIR, 'deck.json'), 'w', encoding='utf-8') as f:
        json.dump({'v': 4, 'title': 'Checkout walkthrough', 'order': ['a']}, f)
    with open(os.path.join(TDIR, 'slides', 'a.html'), 'w', encoding='utf-8') as f:
        f.write('<section id="a" style="width:1920px;height:1080px;background:#fff"><h1 style="margin:0">Walkthrough</h1></section>\n')


def read_canvas():
    return json.load(open(os.path.join(DIR, 'canvas.json'), encoding='utf-8'))


def read_main():
    return open(os.path.join(DIR, 'Main.dc.html'), encoding='utf-8').read()


async def wait_for(pred, timeout=8.0):
    return await _wait_for(pred, timeout)


async def drag(pg, frm, to, steps=12):
    await pg.mouse.move(frm[0], frm[1])
    await pg.mouse.down()
    await pg.mouse.move(to[0], to[1], steps=steps)
    await pg.mouse.up()


async def open_canvas(b, locale='en-US', scheme='light'):
    ctx = await b.new_context(locale=locale, color_scheme=scheme, viewport={'width': 1440, 'height': 900})
    pg = await ctx.new_page()
    await pg.goto(f'{BASE}/?p={PROJECT}')
    await expect(pg.locator('[data-item="checkout"] .section-name')).to_be_visible()
    await pg.keyboard.press('Shift+1')  # fit everything
    await pg.wait_for_timeout(900)
    return ctx, pg


async def main():
    fresh()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else {}))
        ctx, pg = await open_canvas(b)

        # --- drawn behind the artboards, with its name -----------------------------------
        order = await pg.evaluate("""() => {
            const all = [...document.querySelectorAll('.layer > *')];
            return [all.findIndex((e) => e.dataset.item === 'checkout'), all.findIndex((e) => e.dataset.board === 'Main.dc.html')];
        }""")
        name = await pg.locator('[data-item="checkout"] .section-name').inner_text()
        check('a section is drawn behind the artboards, its name above it', order[0] >= 0 and order[0] < order[1] and name.strip() == 'Checkout', f'{order} {name!r}')

        # --- the link card ----------------------------------------------------------------
        card = pg.locator('[data-item="deck"]')
        await expect(card.locator('.ttl')).to_have_text('Checkout walkthrough')
        check('a link card shows the title of the project it opens, with Open', await card.locator('button', has_text='Open').count() == 1)

        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            await pg.locator('[data-item="checkout"] .section-name .t').click()
            await pg.wait_for_timeout(300)
            await pg.screenshot(path=os.path.join(SHOTS, 'canvas-sections-en-light.png'))
            await pg.keyboard.press('Escape')

        # --- dragging the name moves what it holds ---------------------------------------
        t = await pg.locator('[data-item="checkout"] .section-name .t').bounding_box()
        sx, sy = t['x'] + 20, t['y'] + t['height'] / 2
        zoom = await pg.evaluate("() => Number(getComputedStyle(document.querySelector('[data-item=\"checkout\"]')).getPropertyValue('--z')) || 1")
        await drag(pg, (sx, sy), (sx + 100, sy + 60))
        moved = await wait_for(lambda: read_canvas()['notes']['checkout']['x'] != -80)
        c = read_canvas()
        dx = c['notes']['checkout']['x'] + 80
        dy = c['notes']['checkout']['y'] + 80
        check('dragging a section by its name moves it with the artboards and notes inside',
              moved and dx > 0 and c['boards']['Main.dc.html']['x'] == dx and c['boards']['Pay.dc.html']['y'] == dy and c['notes']['sticky']['x'] == 600 + dx and c['notes']['deck']['x'] == 0,
              json.dumps(c['notes']['checkout']) + f' zoom={zoom}')
        check('what lies outside the section stays put', c['boards']['Away.dc.html']['x'] == 1400 and c['notes']['pic']['x'] == 1400)
        await pg.keyboard.press('Control+z')
        back = await wait_for(lambda: read_canvas()['notes']['checkout']['x'] == -80 and read_canvas()['boards']['Main.dc.html']['x'] == 0)
        check('one undo puts the section and everything it moved back', back)

        # --- ⇧S draws a section -----------------------------------------------------------
        await pg.keyboard.press('Escape')
        await pg.keyboard.press('Shift+S')
        await drag(pg, (480, 580), (760, 720))
        added = await wait_for(lambda: any(n.get('kind') == 'section' and n.get('name') == 'Section 2' for n in read_canvas()['notes'].values()))
        check('⇧S draws a new section, named after the ones already there', added, json.dumps(read_canvas()['notes']))

        # --- an image item dropped on a picture slot fills it ------------------------------
        pic = await pg.locator('[data-item="pic"]').bounding_box()
        frame = await pg.locator('[data-board="Main.dc.html"] .frame').bounding_box()
        slot = (frame['x'] + frame['width'] / 2, frame['y'] + frame['height'] * 0.62)
        await drag(pg, (pic['x'] + pic['width'] / 2, pic['y'] + pic['height'] / 2), slot, steps=20)
        filled = await wait_for(lambda: 'src="uploads/photo.png"' in read_main())
        src = read_main()
        check('an image item dragged onto a picture slot fills it, and leaves the canvas',
              filled and 'data-picture-slot' in src and 'Product photo' not in src and 'object-fit:cover' in src and 'pic' not in read_canvas()['notes'], src[src.find('<div data-picture-slot'):src.find('<div data-picture-slot') + 260])
        await pg.keyboard.press('Control+z')
        undone = await wait_for(lambda: 'Product photo' in read_main() and 'pic' in read_canvas()['notes'])
        check('one undo takes the picture out of the slot and puts the item back', undone)
        await ctx.close()

        if SHOTS:
            fresh()
            for locale, scheme, tag in (('en-US', 'dark', 'en-dark'), ('zh-CN', 'light', 'zh-light'), ('zh-CN', 'dark', 'zh-dark')):
                ctx, pg = await open_canvas(b, locale, scheme)
                await pg.locator('[data-item="checkout"] .section-name .t').click()
                await pg.wait_for_timeout(400)
                await pg.screenshot(path=os.path.join(SHOTS, f'canvas-sections-{tag}.png'))
                await ctx.close()
        await b.close()

    shutil.rmtree(DIR, ignore_errors=True)
    shutil.rmtree(TDIR, ignore_errors=True)
    failed = [n for n, ok in results if not ok]
    print(f'{len(results) - len(failed)}/{len(results)} passed')
    raise SystemExit(1 if failed else 0)


if __name__ == '__main__':
    asyncio.run(main())
