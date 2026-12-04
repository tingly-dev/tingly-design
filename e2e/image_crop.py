"""End-to-end checks for cropping an image item on a canvas: enter from the context menu and by
double-click, drag a handle, apply (one undo step, normalized crop in canvas.json), the item and
Save as PNG drawing the same cropped pixels, Escape and undo, ratio presets and Reset crop, a
locked picture offering no crop, and a 4000×3000 picture entering and leaving crop quickly.
Run with `pnpm dev` up: python3 e2e/image_crop.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, asyncio, json, shutil, struct, zlib, time, hashlib
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT = 'zz-image-crop'
DIR = os.path.join(REPO, 'projects', PROJECT)
SHOTS = os.environ.get('DC_SHOTS')  # a folder to keep the crop UI and result screenshots in

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

# ---------------------------------------------------------------- PNG in and out

def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

def write_png(path, w, h, pixel):
    """An 8-bit RGB PNG with filter 0 rows; `pixel(x, y)` gives (r, g, b)."""
    rows = bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            rows.extend(pixel(x, y))
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(bytes(rows), 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(data)
    return data

def write_solid_png(path, w, h, rgb):
    """A large one-colour RGB PNG, built row by row so a 4000×3000 file costs little."""
    row = bytes(rgb) * w
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress((b'\x00' + row) * h, 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(data)

def read_png(path):
    """Width, height, bytes-per-pixel and unfiltered pixels of a non-interlaced 8-bit RGB/RGBA PNG."""
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n', 'not a PNG'
    pos, idat = 8, b''
    w = h = ct = bd = inter = 0
    while pos < len(data):
        ln = struct.unpack('>I', data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if typ == b'IHDR':
            w, h, bd, ct, _comp, _filt, inter = struct.unpack('>IIBBBBB', body)
        elif typ == b'IDAT':
            idat += body
        elif typ == b'IEND':
            break
    assert bd == 8 and inter == 0 and ct in (2, 6), f'unsupported PNG {bd=} {ct=} {inter=}'
    bpp = 3 if ct == 2 else 4
    raw = zlib.decompress(idat)
    stride = w * bpp
    out = bytearray()
    prev = bytearray(stride)
    p = 0
    for _ in range(h):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                if f == 1:
                    line[i] = (line[i] + a) & 255
                elif f == 2:
                    line[i] = (line[i] + b) & 255
                elif f == 3:
                    line[i] = (line[i] + ((a + b) >> 1)) & 255
                elif f == 4:
                    pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                    pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                    line[i] = (line[i] + pr) & 255
        out += line
        prev = line
    return w, h, bpp, out

def near(px, want, tol=18):
    return all(abs(px[i] - want[i]) <= tol for i in range(3))

def sample(img, fx, fy):
    w, h, bpp, data = img
    x, y = min(w - 1, int(w * fx)), min(h - 1, int(h * fy))
    i = (y * w + x) * bpp
    return tuple(data[i:i + 3])

RED, GREEN, BLUE, YELLOW = (220, 20, 30), (20, 170, 60), (20, 50, 200), (230, 210, 20)
def quad(x, y, w, h):
    return lambda px, py: RED if px < w // 2 and py < h // 2 else GREEN if px >= w // 2 and py < h // 2 else BLUE if px < w // 2 else YELLOW

# ---------------------------------------------------------------- project

def canvas(locked=False):
    note = {'kind': 'image', 'x': 40, 'y': 40, 'w': 400, 'h': 300, 'src': 'uploads/quad.png', 'alt': 'Quad'}
    if locked:
        note['locked'] = True
    return {
        'v': 3, 'title': 'Image crop', 'boards': {}, 'order': [], 'pages': [], 'launch': {'view': 'canvas'},
        'notes': {
            'img1': note,
            'img2': {'kind': 'image', 'x': 600, 'y': 40, 'w': 400, 'h': 300, 'src': 'uploads/big.png', 'alt': 'Big'},
        },
    }

def write_canvas(data):
    with open(os.path.join(DIR, 'canvas.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)

def read_canvas():
    return json.load(open(os.path.join(DIR, 'canvas.json'), encoding='utf-8'))

def fresh(locked=False):
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'uploads'))
    write_png(os.path.join(DIR, 'uploads/quad.png'), 400, 300, quad(0, 0, 400, 300))
    # large and smooth: 4000×3000 is what the entry costs are measured on
    write_solid_png(os.path.join(DIR, 'uploads/big.png'), 4000, 3000, (90, 120, 180))
    write_canvas(canvas(locked))

async def wait_for(pred, timeout=8.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            r = pred()
            if asyncio.iscoroutine(r):
                r = await r
            if r:
                return True
        except Exception:
            pass
        await asyncio.sleep(0.1)
    return False

async def drag(pg, frm, to, steps=10):
    await pg.mouse.move(frm[0], frm[1])
    await pg.mouse.down()
    await pg.mouse.move(to[0], to[1], steps=steps)
    await pg.mouse.up()

async def main():
    fresh()
    before = hashlib.sha256(open(os.path.join(DIR, 'uploads/quad.png'), 'rb').read()).hexdigest()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        await pg.goto(f'{BASE}/?p={PROJECT}')
        item = pg.locator('[data-item="img1"]')
        await expect(item.locator('img')).to_be_visible()
        await pg.wait_for_timeout(800)

        # --- enter from the context menu ------------------------------------------------
        await item.click(button='right')
        crop = pg.locator('.menu .mi', has_text='Crop')
        await expect(crop).to_be_visible()
        await crop.click()
        await expect(pg.locator('.cropsurf')).to_be_visible()
        await expect(pg.locator('.cropbar')).to_be_visible()
        check('right-click offers Crop and opens the crop window', True)

        # --- shrink the window, drag the picture, and let a click outside apply ---------
        box = await pg.locator('.cropsurf').bounding_box()
        handle = await pg.locator('[data-handle="se"]').bounding_box()
        await drag(pg, (handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2), (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2))
        box = await pg.locator('.cropsurf').bounding_box()
        cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
        await drag(pg, (cx, cy), (cx - 40, cy - 30))
        await pg.mouse.click(900, 700)  # outside the crop window: applies
        ok = await wait_for(lambda: read_canvas()['notes']['img1'].get('crop'))
        c = (read_canvas()['notes']['img1'].get('crop') or {})
        check('dragging the picture pans the framing and a click outside applies', ok and c.get('x', 0) > 0.05 and c.get('y', 0) > 0.05, json.dumps(read_canvas()['notes']['img1']))
        await pg.keyboard.press('Control+z')
        await wait_for(lambda: 'crop' not in read_canvas()['notes']['img1'])

        # --- drag the bottom-right handle to the middle: the top-left quarter ------------
        await item.dblclick()
        await expect(pg.locator('.cropsurf')).to_be_visible()
        box = await pg.locator('.cropsurf').bounding_box()
        handle = await pg.locator('[data-handle="se"]').bounding_box()
        await drag(pg, (handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2), (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2))
        await pg.wait_for_timeout(200)
        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            await pg.screenshot(path=os.path.join(SHOTS, 'crop-ui-en-light.png'))
        await pg.locator('.cropbar .btn', has_text='Apply').click()
        await expect(pg.locator('.cropsurf')).to_have_count(0)

        ok = await wait_for(lambda: read_canvas()['notes']['img1'].get('crop'))
        note = read_canvas()['notes']['img1']
        c = note.get('crop') or {}
        check('Apply writes one normalized crop rectangle', ok and abs(c.get('x', 1)) < 0.02 and abs(c.get('y', 1)) < 0.02 and abs(c.get('w', 0) - 0.5) < 0.03 and abs(c.get('h', 0) - 0.5) < 0.03, c)
        check('the frame follows the crop (half the picture)', abs(note['w'] - 200) <= 4 and abs(note['h'] - 150) <= 4, (note.get('w'), note.get('h')))
        after = hashlib.sha256(open(os.path.join(DIR, 'uploads/quad.png'), 'rb').read()).hexdigest()
        check('the original picture file is untouched', before == after)

        # --- what the canvas draws and what Save as PNG hands out -----------------------
        await pg.mouse.click(900, 700)  # empty canvas: deselect
        await pg.wait_for_timeout(200)
        shot = os.path.join(DIR, 'shot.png')
        await item.screenshot(path=shot)
        img = read_png(shot)
        cs = sample(img, 0.5, 0.5)
        check('the canvas draws the cropped quarter (red)', near(cs, RED), cs)

        await item.click(button='right')
        async with pg.expect_download(timeout=30000) as dl:
            await pg.locator('.menu .mi', has_text='Save as PNG').click()
        d = await dl.value
        out = os.path.join(DIR, 'saved.png')
        await d.save_as(out)
        ex = read_png(out)
        check('Save as PNG is the frame at 2×', abs(ex[0] - note['w'] * 2) <= 4 and abs(ex[1] - note['h'] * 2) <= 4, (ex[0], ex[1], note['w'], note['h']))
        check('Save as PNG shows the same cropped quarter', near(sample(ex, 0.5, 0.5), RED) and near(sample(ex, 0.15, 0.15), RED) and near(sample(ex, 0.85, 0.85), RED), sample(ex, 0.5, 0.5))
        if SHOTS:
            await pg.screenshot(path=os.path.join(SHOTS, 'crop-result-en-light.png'))

        # --- Escape cancels without writing, double-click re-enters --------------------
        await item.dblclick()
        await expect(pg.locator('.cropsurf')).to_be_visible()
        ibox = await item.bounding_box()
        cbox = await pg.locator('.cropsurf').bounding_box()
        check('re-entering continues from the stored crop', abs(cbox['width'] - ibox['width']) < 3 and abs(cbox['height'] - ibox['height']) < 3, (cbox, ibox))
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.cropsurf')).to_have_count(0)
        check('double-click enters crop and Escape leaves it without writing', read_canvas()['notes']['img1'].get('crop') == c)

        # --- undo takes the crop back --------------------------------------------------
        await pg.keyboard.press('Control+z')
        ok = await wait_for(lambda: 'crop' not in read_canvas()['notes']['img1'])
        note = read_canvas()['notes']['img1']
        check('undo removes the crop and puts the frame back', ok and note['w'] == 400 and note['h'] == 300, note)

        # --- a ratio preset -------------------------------------------------------------
        await item.dblclick()
        await pg.locator('.cropbar select').select_option('square')
        await pg.locator('.cropbar .btn', has_text='Apply').click()
        note = read_canvas()['notes']['img1']
        c = note.get('crop') or {}
        ratio = (c.get('w', 0) * 400) / (c.get('h', 1) * 300)
        check('1:1 crops the picture square', abs(ratio - 1) < 0.03 and abs(note['w'] / note['h'] - 1) < 0.05, (c, note['w'], note['h']))

        # --- Reset crop back to the whole picture --------------------------------------
        await item.click(button='right')
        await pg.locator('.menu .mi', has_text='Reset crop').click()
        ok = await wait_for(lambda: 'crop' not in read_canvas()['notes']['img1'])
        check('Reset crop returns to the original framing', ok)

        # --- a large picture enters and leaves crop quickly ----------------------------
        big = pg.locator('[data-item="img2"]')
        await expect(big.locator('img')).to_be_visible()
        t0 = time.time()
        await big.click(button='right')
        await pg.locator('.menu .mi', has_text='Crop').click()
        await expect(pg.locator('.cropsurf')).to_be_visible(timeout=5000)
        dt = time.time() - t0
        check('a 4000×3000 picture enters crop quickly', dt < 5.0, f'{dt:.2f}s')
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.cropsurf')).to_have_count(0)

        # --- a locked picture offers no crop -------------------------------------------
        write_canvas(canvas(locked=True))
        await pg.wait_for_timeout(1200)
        await pg.reload()
        item = pg.locator('[data-item="img1"]')
        await expect(item.locator('img')).to_be_visible()
        await item.click(button='right')
        check('a locked picture offers Crop disabled', await pg.locator('.menu .mi', has_text='Crop').is_disabled())
        await pg.keyboard.press('Escape')

        await b.close()
    shutil.rmtree(DIR, ignore_errors=True)
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)

asyncio.run(main())
