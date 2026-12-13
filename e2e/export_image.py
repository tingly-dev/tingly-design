"""End-to-end checks for saving a project as a PNG image, in every kind: canvas (artboard menu),
slides (this slide, every slide), docs (this tab), dashboard, design system, motion (frame at the playhead).
Run with `pnpm dev` up: python3 e2e/export_image.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, glob, struct, asyncio, json, shutil, time
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
CHROME = os.environ.get('DC_CHROME')

check, results = checker()
def png_size(path):
    d = open(path, 'rb').read(32)
    return (struct.unpack('>I', d[16:20])[0], struct.unpack('>I', d[20:24])[0]) if d[:8] == b'\x89PNG\r\n\x1a\n' else None

async def save(pg, name, click, minw=100, minh=100, want=None):
    async with pg.expect_download(timeout=60000) as dl:
        await click()
    d = await dl.value
    path = OUT + name
    await d.save_as(path)
    size = png_size(path)
    check(f'{name}: a PNG at least {minw}x{minh} ({d.suggested_filename}, {size})', size and size[0] >= minw and size[1] >= minh)
    if want is not None:
        check(f'{name}: named after the work and the board ({want})', d.suggested_filename == want, d.suggested_filename)
    return path


async def cli(*args):
    """This checkout's source command, as an editor already runs beside it (no second server)."""
    env = {**os.environ, 'DC_LANG': 'en'}
    if not env.get('DC_CHROME') and env.get('PLAYWRIGHT_BROWSERS_PATH'):
        # a run started from a Playwright-only checkout: the command needs a Chrome of its own
        for pattern in ('chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell',
                        'chromium_headless_shell-*/chrome-linux/headless_shell',
                        'chromium-*/chrome-linux64/chrome', 'chromium-*/chrome-linux/chrome'):
            found = sorted(glob.glob(os.path.join(env['PLAYWRIGHT_BROWSERS_PATH'], pattern)))
            if found:
                env['DC_CHROME'] = found[-1]
                # the command reads the Chrome from the config file, not the environment
                if env.get('DC_CONFIG') and os.path.exists(env['DC_CONFIG']):
                    cfg = json.load(open(env['DC_CONFIG']))
                    # a container that does not allow the user namespaces Chrome's sandbox needs
                    cfg.setdefault('tools', {}).update({'chrome': found[-1], 'chromeSandbox': False})
                    env['DC_CONFIG'] = env['DC_CONFIG'] + '.chrome.json'
                    json.dump(cfg, open(env['DC_CONFIG'], 'w'))
                break
    process = await asyncio.create_subprocess_exec('pnpm', 'exec', 'tsx', 'apps/server/src/cli.ts', *args,
                                                  cwd=REPO, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    output, _ = await asyncio.wait_for(process.communicate(), timeout=180)
    return process.returncode, output.decode(errors='replace')

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIECE = os.path.join(REPO, 'projects/zz-export-image')
BOARD = os.path.join(REPO, 'projects/zz-export-board')
BOARD2 = os.path.join(REPO, 'projects/zz-export-board-two')
PNG1 = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f645400000000049454e44ae426082')

async def main():
    os.makedirs(OUT, exist_ok=True)
    shutil.rmtree(PIECE, ignore_errors=True)
    os.makedirs(PIECE + '/scenes')
    open(PIECE + '/motion.json', 'w').write(json.dumps({'v': 1, 'title': 'zz-export-image', 'formats': {'wide': {'size': [1280, 720]}}, 'fps': 30, 'order': ['title'], 'audio': [], 'faces': {}}))
    open(PIECE + '/scenes/title.html', 'w').write('<section id="title" data-duration="2s" style="background:#14161c;color:#f4f1ea;font-family:Arial,sans-serif;padding:96px"><h1 style="font-size:96px">Frame</h1><p style="font-size:36px;color:#a9a59c">Saved as an image</p></section>')
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))

        # canvas: an artboard with a PNG and an SVG from uploads/ (and one picture that is missing: the toast names it)
        shutil.rmtree(BOARD, ignore_errors=True)
        os.makedirs(BOARD + '/uploads')
        open(BOARD + '/uploads/pic.png', 'wb').write(PNG1)
        open(BOARD + '/uploads/logo.svg', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="36" fill="#e05"/></svg>')
        open(BOARD + '/canvas.json', 'w').write(json.dumps({'v': 3, 'title': 'zz', 'launch': {'view': 'canvas'}, 'pages': [], 'boards': {
            'Main.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'Main'},
            'Second.dc.html': {'x': 500, 'y': 0, 'w': 400, 'h': 300, 'title': 'Second'}}}))
        page = lambda extra: '<!doctype html><html><head><meta charset="utf-8"><script src="./support.js"></script></head><body><x-dc><div style="width:400px;height:300px;background:#fff"><img src="uploads/pic.png" width="100"><img src="uploads/logo.svg" width="100">' + extra + '</div></x-dc></body></html>'
        simple = lambda bg: '<!doctype html><html><head><meta charset="utf-8"><script src="./support.js"></script></head><body><x-dc><div style="width:400px;height:300px;background:%s"><p style="font:20px Arial">Board</p></div></x-dc></body></html>' % bg
        open(BOARD + '/Main.dc.html', 'w').write(page(''))
        open(BOARD + '/Second.dc.html', 'w').write(simple('#eef4ff'))
        await pg.goto(BASE + '/?p=zz-export-board')
        await pg.wait_for_selector('iframe', timeout=20000)
        await pg.wait_for_timeout(2000)
        await pg.get_by_label('Export Main').click()
        await save(pg, 'img-canvas.png', lambda: pg.get_by_role('menuitem', name='PNG', exact=True).click(), 400, 300, want='zz-Main.png')

        # The CLI describes one download only; a real paste and approval happen in this browser.
        code, raw = await cli('export', 'zz-export-board', '-n', '--as', 'png', '--board', 'Main.dc.html', '--scale', '2', '--png-request', '--json')
        check('request generated without an export', code == 0 and 'request' in raw and 'files' not in raw, raw)
        request = json.loads(raw)['request']
        await pg.context.grant_permissions(['clipboard-read', 'clipboard-write'])
        await pg.evaluate('code => navigator.clipboard.writeText(code)', request)
        dialog = pg.get_by_role('dialog', name='Download this artboard?')
        downloads = []
        pg.on('download', downloads.append)
        await pg.keyboard.press('Control+v')
        await expect(dialog).to_be_visible()
        await dialog.get_by_role('button', name='Cancel').click()
        await expect(dialog).not_to_be_visible()
        await pg.keyboard.press('Control+v')
        await expect(dialog).to_be_visible()
        check('cancel and paste do not authorize a download', not downloads)
        await save(pg, 'img-request.png', lambda: dialog.get_by_role('button', name='Download PNG').click(), 800, 600, want='zz-Main@2x.png')
        check('one native PNG at twice the board size', len(downloads) == 1 and png_size(OUT + 'img-request.png') == (800, 600))
        await pg.context.clear_permissions()

        # every board of the canvas: one file each, named after the canvas and the board, none overwriting another
        got = []
        pg.on('download', lambda d: got.append(d.suggested_filename))
        await pg.locator('button[aria-label="Import / Export"]').first.click()
        await pg.get_by_role('menuitem', name='PNG images').click()
        for _ in range(60):
            if len(got) >= 2: break
            await pg.wait_for_timeout(500)
        check('canvas: every board saves a file named for the canvas and the board', sorted(got) == ['zz-Main.png', 'zz-Second.png'], got)

        # two projects with the same canvas and board names, exported into one --out folder: the second is prefixed, never overwrites
        shutil.rmtree(BOARD2, ignore_errors=True)
        os.makedirs(BOARD2)
        open(BOARD2 + '/Main.dc.html', 'w').write(simple('#fee'))
        open(BOARD2 + '/canvas.json', 'w').write(json.dumps({'v': 3, 'title': 'zz', 'launch': {'view': 'canvas'}, 'pages': [], 'boards': {'Main.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'Main'}}}))
        shared = OUT + 'shared-out'
        shutil.rmtree(shared, ignore_errors=True)
        os.makedirs(shared)
        code1, out1 = await cli('export', 'zz-export-board', '-n', '--as', 'png', '--board', 'Main', '--out', shared)
        code2, out2 = await cli('export', 'zz-export-board-two', '-n', '--as', 'png', '--board', 'Main', '--out', shared)
        saved = sorted(f for f in os.listdir(shared) if f.endswith('.png'))
        check('CLI: a shared --out keeps both projects’ files', code1 == 0 and code2 == 0 and len(saved) == 2 and saved[0] == 'zz-Main.png' and saved[1] == 'zz-export-board-two-zz-Main.png', f'{code1}/{code2} {saved} {out1[-200:]} {out2[-200:]}')
        check('CLI: …both are real pictures', all(os.path.getsize(os.path.join(shared, f)) > 100 for f in saved), saved)

        open(BOARD + '/Main.dc.html', 'w').write(page('<img src="uploads/missing.png">'))
        await pg.wait_for_timeout(2000)
        await pg.get_by_label('Export Main').click()
        await pg.get_by_role('menuitem', name='PNG', exact=True).click()
        await expect(pg.get_by_text('missing.png').first).to_be_visible(timeout=10000)
        check('canvas: a missing picture is named in the error', True)

        # a board added while the page is open, panned out of view, exported at once: the export must wait for
        # the new frame to draw it, and the picture must not wait for a frame the browser never paints (#775)
        await pg.locator('[data-board="Main.dc.html"] .strip .t').click(force=True)
        await pg.keyboard.press('Shift+2')
        await pg.wait_for_timeout(800)
        await pg.keyboard.press('Control+k')
        await pg.locator('.search-input').fill('new artboard')
        await pg.locator('.srow[data-cmd="new.artboard"]').click()
        new = pg.locator('[data-board="Board.dc.html"]')
        await expect(new).to_be_attached(timeout=10000)
        box = await new.bounding_box()
        onscreen = box and box['x'] < 1440 and box['y'] < 1000 and box['x'] + box['width'] > 0 and box['y'] + box['height'] > 0
        check('new artboard: the board is outside the view it was added from', box and not onscreen, box)
        for item, size, name in (('PNG image', (1200, 760), 'img-canvas-new.png'), ('PNG image @2x', (2400, 1520), 'img-canvas-new-2x.png')):
            t0 = time.time()
            async with pg.expect_download(timeout=30000) as dl:
                await pg.locator('button[aria-label="Import / Export"]').first.click()
                await pg.get_by_role('menuitem', name=item, exact=True).click()
            d = await dl.value
            took = time.time() - t0
            path = OUT + name
            await d.save_as(path)
            actual = png_size(path)
            check(f'new artboard: {item} downloads at once and at its size ({took:.1f}s)', actual == size and took < 10, (actual, size, took))
        # leave the board before deleting it: the open page and the server's watcher write to it, and a late write
        # puts a folder back that the next suites (embed's copy of the samples) would list
        await pg.goto('about:blank')
        await pg.wait_for_timeout(1000)
        shutil.rmtree(BOARD, ignore_errors=True)
        shutil.rmtree(BOARD2, ignore_errors=True)
        shutil.rmtree(shared, ignore_errors=True)

        # docs: this tab
        await pg.goto(BASE + '/?p=tingly-design-guide-doc')
        await pg.wait_for_selector('.app', timeout=20000)
        await pg.locator('button[aria-label="Import / Export"]').click()
        await save(pg, 'img-docs.png', lambda: pg.get_by_role('menuitem', name='PNG image').click(), 700, 300, want='Tingly Design Handbook Doc-Overview.png')

        # slides: this slide, then every slide
        await pg.goto(BASE + '/?p=tingly-design-intro-slides')
        await pg.wait_for_selector('.thumb', timeout=20000)
        await pg.wait_for_timeout(1500)
        await pg.locator('button[aria-label="Import / Export"]').click()
        await save(pg, 'img-slide.png', lambda: pg.get_by_role('menuitem', name='PNG image', exact=True).click(), 1920, 1080)
        await pg.locator('button[aria-label="Import / Export"]').click()
        n = await pg.locator('.thumb:not(.skipped)').count()
        got = []
        pg.on('download', lambda d: got.append(d.suggested_filename))
        await pg.get_by_role('menuitem', name='PNG images').click()
        await pg.wait_for_timeout(15000)
        check(f'every slide: {n} files', len(got) >= n, got)

        # dashboard
        await pg.goto(BASE + '/?p=tingly-box-usage-dashboard')
        await pg.wait_for_selector('.dashframe', timeout=20000)
        await pg.wait_for_timeout(2500)
        await pg.locator('button[aria-label="Import / Export"]').click()
        await save(pg, 'img-dash.png', lambda: pg.get_by_role('menuitem', name='PNG image').click(), 600, 300)

        # design system
        await pg.goto(BASE + '/?p=tingly-design-system')
        await pg.wait_for_selector('.dsview', timeout=20000)
        await pg.wait_for_timeout(1000)
        await pg.locator('header.topbar button[aria-label="Import / Export"]').click()
        await save(pg, 'img-ds.png', lambda: pg.get_by_role('menuitem', name='PNG image').click(), 600, 300)

        # motion: frame at the playhead
        await pg.goto(BASE + '/?p=zz-export-image')
        btn = pg.locator('button[aria-label="Import / Export"]')
        await expect(btn).to_be_enabled(timeout=20000)
        await pg.wait_for_timeout(1500)
        await btn.click()
        await save(pg, 'img-motion.png', lambda: pg.get_by_role('menuitem', name='PNG image').click(), 1280, 720)

        shutil.rmtree(PIECE, ignore_errors=True)
        check('no page errors', not errs, errs)
        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)

try:
    asyncio.run(main())
finally:
    # a crash or a timeout must not leave zz-* projects behind: the next suites list the samples
    shutil.rmtree(PIECE, ignore_errors=True)
    shutil.rmtree(BOARD, ignore_errors=True)
    shutil.rmtree(BOARD2, ignore_errors=True)
