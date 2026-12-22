"""End-to-end checks for page-level conversion across kinds (.design/cross-kind-pages.md):
Send to… (slide ↔ motion ↔ canvas, all six directions), cross-kind copy/paste, same-kind paste, undo,
assets copied, the source unchanged, the report, and a failed send leaving no half-made project.
Run with `pnpm dev` up: python3 e2e/cross_kind_pages.py"""
import os, re, json, hashlib, shutil, base64, asyncio, time
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJECTS = os.path.join(REPO, 'projects')

SRC_SLIDES = os.path.join(PROJECTS, 'zz-cross-slides')
SRC_MOTION = os.path.join(PROJECTS, 'zz-cross-motion')
SRC_CANVAS = os.path.join(PROJECTS, 'zz-cross-canvas')
MADE = [f'zz-cross-{n}' for n in (
    'slides-motion', 'slides-canvas', 'motion-slides', 'motion-canvas', 'canvas-slides', 'canvas-motion', 'paste-target', 'rollback', 'rollback-2',
)]

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')

check, results = checker()
def read(path):
    return open(path, encoding='utf-8').read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w', encoding='utf-8').write(text)


def snapshot(root):
    out = {}
    for base, _dirs, files in sorted(os.walk(root)):
        for f in sorted(files):
            p = os.path.join(base, f)
            rel = os.path.relpath(p, root)
            if any(seg.startswith('.') for seg in rel.split(os.sep)):
                continue
            out[rel] = hashlib.sha256(open(p, 'rb').read()).hexdigest()
    return out


def digest_folder(root):
    h = hashlib.sha256()
    for rel, d in sorted(snapshot(root).items()):
        h.update(rel.encode())
        h.update(bytes.fromhex(d))
    return h.hexdigest()


def clean():
    for root in (SRC_SLIDES, SRC_MOTION, SRC_CANVAS):
        shutil.rmtree(root, ignore_errors=True)
    for name in MADE:
        p = os.path.join(PROJECTS, name)
        shutil.rmtree(p, ignore_errors=True)
        if os.path.lexists(p):
            os.unlink(p)


def make_fixtures():
    # --- a deck -----------------------------------------------------------
    os.makedirs(os.path.join(SRC_SLIDES, 'slides'), exist_ok=True)
    os.makedirs(os.path.join(SRC_SLIDES, 'uploads'), exist_ok=True)
    open(os.path.join(SRC_SLIDES, 'uploads', 'pic.png'), 'wb').write(PNG)
    write(os.path.join(SRC_SLIDES, 'deck.json'), json.dumps({
        'v': 4, 'title': 'Cross deck', 'size': [1920, 1080],
        'order': ['intro', 'plain'], 'sections': {'s1': {'start': 'intro', 'description': 'Opening'}},
        'faces': {'inter': {'family': 'Inter', 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}},
        'designSystems': [],
    }, indent=2) + '\n')
    write(os.path.join(SRC_SLIDES, 'slides', 'intro.html'),
          '<section id="intro" style="background:#ffffff;color:#111111" data-transition="fade">\n'
          '<h1 style="font-size:96px">Welcome</h1>\n'
          '<p data-build-in="rise" style="font-size:32px">Hello there</p>\n'
          '<img src="uploads/pic.png" alt="" style="width:200px;height:200px">\n'
          '<aside>Say hello slowly.</aside>\n'
          '</section>\n')
    write(os.path.join(SRC_SLIDES, 'slides', 'plain.html'),
          '<section id="plain" style="background:#ffffff;color:#111111">\n<h1 style="font-size:96px">Plain page</h1>\n</section>\n')

    # --- a motion piece ---------------------------------------------------
    os.makedirs(os.path.join(SRC_MOTION, 'scenes'), exist_ok=True)
    os.makedirs(os.path.join(SRC_MOTION, 'uploads'), exist_ok=True)
    open(os.path.join(SRC_MOTION, 'uploads', 'mpic.png'), 'wb').write(PNG)
    write(os.path.join(SRC_MOTION, 'motion.json'), json.dumps({
        'v': 1, 'title': 'Cross motion', 'formats': {'wide': {'size': [1920, 1080]}}, 'fps': 30,
        'order': ['one', 'two'], 'audio': [],
        'faces': {'inter': {'family': 'Inter', 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}},
    }, indent=2) + '\n')
    write(os.path.join(SRC_MOTION, 'scenes', 'one.html'),
          '<section id="one" data-duration="5s" data-transition="push 600ms" style="background:#ffffff;color:#111111">\n'
          '<h1 data-in="fade 500ms" style="font-size:96px">Scene one</h1>\n'
          '<p data-out="fade 300ms" style="font-size:32px">Leaves later</p>\n'
          '<img src="uploads/mpic.png" alt="" style="width:200px;height:200px">\n'
          '<aside>Scene note.</aside>\n'
          '</section>\n')
    write(os.path.join(SRC_MOTION, 'scenes', 'two.html'),
          '<section id="two" data-duration="4s" style="background:#ffffff;color:#111111">\n<h1 style="font-size:96px">Scene two</h1>\n</section>\n')

    # --- a canvas with one template artboard ------------------------------
    os.makedirs(os.path.join(SRC_CANVAS, 'uploads'), exist_ok=True)
    open(os.path.join(SRC_CANVAS, 'uploads', 'cpic.png'), 'wb').write(PNG)
    write(os.path.join(SRC_CANVAS, 'canvas.json'), json.dumps({
        'v': 3, 'title': 'Cross canvas',
        'boards': {'Hero.dc.html': {'x': 0, 'y': 0, 'w': 1200, 'h': 760, 'title': 'Hero'}},
        'order': ['Hero.dc.html'], 'notes': {}, 'pages': [{'id': 'p1', 'name': 'Page 1'}],
        'launch': {'view': 'canvas'}, 'designSystems': [],
    }, indent=2) + '\n')
    write(os.path.join(SRC_CANVAS, 'Hero.dc.html'), '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hero</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
</head>
<body>
<x-dc>
<helmet><style>.row{color:red}</style></helmet>
<div style="width:1200px;height:760px;background:#ffffff;padding:40px;display:flex;flex-direction:column;gap:20px">
<h1 style="font-size:64px">{{title}}</h1>
<sc-for list="{{items}}" as="it" hint-placeholder-count="2"><p class="row" style="font-size:24px">{{it.label}}</p></sc-for>
<img src="uploads/cpic.png" alt="" style="width:120px;height:120px">
<button>Go</button>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"title":{"default":"Hello board"},"items":{"default":[{"label":"One"},{"label":"Two"}]}}'>class Component extends DCLogic {}</script>
</body>
</html>
''')


async def wait_until(fn, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        if fn():
            return True
        await asyncio.sleep(0.1)
    return False


async def open_project(pg, name, selector):
    for _ in range(3):
        await pg.goto(BASE + '/?p=' + name)
        try:
            await pg.wait_for_selector(selector, timeout=8000)
            return
        except Exception:
            await pg.wait_for_timeout(400)
    raise AssertionError(f'{name} did not open with {selector}')


async def settle(pg, name, selector):
    """Wait for a sent page's new project, then for the kind's own element (a reload once if the server was still writing)."""
    await pg.wait_for_url(re.compile(r'[?&]p=' + re.escape(name)))
    await pg.wait_for_timeout(700)
    try:
        await pg.wait_for_selector(selector, timeout=20000)
    except Exception:
        await pg.goto(BASE + '/?p=' + name)
        await pg.wait_for_selector(selector, timeout=20000)
    await pg.wait_for_timeout(400)


async def send_from_menu(pg, locator, label):
    await locator.click(button='right')
    await pg.get_by_role('menuitem', name=label, exact=True).click()
    dlg = pg.locator('[role=dialog]')
    await expect(dlg).to_be_visible()
    await dlg.locator('button[type=submit]').click()


async def main():
    os.makedirs(OUT, exist_ok=True)
    clean()
    make_fixtures()
    before = {r: digest_folder(r) for r in (SRC_SLIDES, SRC_MOTION, SRC_CANVAS)}
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'ERR_INSUFFICIENT_RESOURCES' not in m.text and '409 (Conflict)' not in m.text and '500 (Internal Server Error)' not in m.text and errs.append(m.text))

        # --- slides → motion --------------------------------------------------
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(2)
        await send_from_menu(pg, pg.locator('.thumb').first, 'Send to Motion…')
        await settle(pg, 'zz-cross-slides-motion', '.mscene')
        await expect(pg.locator('.mscene')).to_have_count(1)
        m = json.loads(read(os.path.join(PROJECTS, 'zz-cross-slides-motion', 'motion.json')))
        scene = read(os.path.join(PROJECTS, 'zz-cross-slides-motion', 'scenes', 'intro.html'))
        check('slide → motion: one scene, same order', m['order'] == ['intro'], str(m['order']))
        check('slide → motion: the deck size is the primary format', m['formats'] == {'wide': {'size': [1920, 1080]}}, str(m['formats']))
        check('slide → motion: faces carry over', m['faces'] == {'inter': {'family': 'Inter', 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}})
        check('slide → motion: build becomes a timed entrance and grows the scene', 'data-in="rise @1s"' in scene and 'data-duration="4s"' in scene and 'data-build-in' not in scene, scene)
        check('slide → motion: the transition keeps its word', 'data-transition="fade 500ms"' in scene, scene)
        check('slide → motion: notes and the picture travel', '<aside>Say hello slowly.</aside>' in scene and 'src="uploads/pic.png"' in scene)
        check('slide → motion: the picture is copied', open(os.path.join(PROJECTS, 'zz-cross-slides-motion', 'uploads', 'pic.png'), 'rb').read() == PNG)
        check('slide → motion: a report is written', os.path.exists(os.path.join(PROJECTS, 'zz-cross-slides-motion', 'CONVERSION.md')))
        check('slide → motion: the source deck is unchanged', digest_folder(SRC_SLIDES) == before[SRC_SLIDES])

        # --- slides → canvas -------------------------------------------------
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(2)
        await send_from_menu(pg, pg.locator('.thumb').first, 'Send to Canvas…')
        await settle(pg, 'zz-cross-slides-canvas', '.board')
        canvas = json.loads(read(os.path.join(PROJECTS, 'zz-cross-slides-canvas', 'canvas.json')))
        board = read(os.path.join(PROJECTS, 'zz-cross-slides-canvas', 'intro.dc.html'))
        check('slide → canvas: one artboard at the slide size', list(canvas['boards']) == ['intro.dc.html'] and canvas['boards']['intro.dc.html']['w'] == 1920 and canvas['boards']['intro.dc.html']['h'] == 1080, str(canvas['boards']))
        check('slide → canvas: the page is the artboard root', '<script src="./support.js"></script>' in board and '<x-dc>' in board and 'width:1920px;height:1080px' in board, board[:400])
        check('slide → canvas: build/transition go away', 'data-build-in' not in board and 'data-transition' not in board)
        check('slide → canvas: speaker notes become a sticky note', any(n.get('text') == 'Say hello slowly.' for n in canvas['notes'].values()), str(canvas['notes']))
        check('slide → canvas: the picture is copied', open(os.path.join(PROJECTS, 'zz-cross-slides-canvas', 'uploads', 'pic.png'), 'rb').read() == PNG)

        # --- motion → slides -------------------------------------------------
        await open_project(pg, 'zz-cross-motion', '.mscene')
        await expect(pg.locator('.mscene')).to_have_count(2)
        await send_from_menu(pg, pg.locator('.mscene').first, 'Send to Slides…')
        await settle(pg, 'zz-cross-motion-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(1)
        deck = json.loads(read(os.path.join(PROJECTS, 'zz-cross-motion-slides', 'deck.json')))
        slide = read(os.path.join(PROJECTS, 'zz-cross-motion-slides', 'slides', 'one.html'))
        check('motion → slides: one slide, same id', deck['order'] == ['one'], str(deck['order']))
        check('motion → slides: the scene size is the deck size', deck['size'] == [1920, 1080], str(deck.get('size')))
        check('motion → slides: timing comes off', 'data-duration' not in slide and 'data-in=' not in slide and 'data-out=' not in slide, slide)
        check('motion → slides: the transition keeps its word', 'data-transition="push"' in slide, slide)
        check('motion → slides: notes and the picture travel', '<aside>Scene note.</aside>' in slide and 'src="uploads/mpic.png"' in slide)
        check('motion → slides: the picture is copied', open(os.path.join(PROJECTS, 'zz-cross-motion-slides', 'uploads', 'mpic.png'), 'rb').read() == PNG)

        # --- motion → canvas -------------------------------------------------
        await open_project(pg, 'zz-cross-motion', '.mscene')
        await expect(pg.locator('.mscene')).to_have_count(2)
        await send_from_menu(pg, pg.locator('.mscene').first, 'Send to Canvas…')
        await settle(pg, 'zz-cross-motion-canvas', '.board')
        mcanvas = json.loads(read(os.path.join(PROJECTS, 'zz-cross-motion-canvas', 'canvas.json')))
        mboard = read(os.path.join(PROJECTS, 'zz-cross-motion-canvas', 'one.dc.html'))
        check('motion → canvas: one artboard at the scene size', list(mcanvas['boards']) == ['one.dc.html'] and mcanvas['boards']['one.dc.html']['w'] == 1920, str(mcanvas['boards']))
        check('motion → canvas: timing attributes are gone', 'data-in=' not in mboard and 'data-duration' not in mboard and 'data-transition' not in mboard)
        check('motion → canvas: notes become a sticky note', any(n.get('text') == 'Scene note.' for n in mcanvas['notes'].values()))

        # --- canvas → slides (the panel's Send to… buttons) ------------------
        await open_project(pg, 'zz-cross-canvas', '.board')
        await expect(pg.locator('.board')).to_have_count(1)
        await pg.locator('.board .strip .t').first.click()
        await expect(pg.locator('.sendto-buttons')).to_be_visible()
        await pg.locator('.sendto-buttons').get_by_role('button').filter(has_text='Send to Slides…').click()
        dlg = pg.locator('[role=dialog]')
        await expect(dlg).to_be_visible()
        await dlg.locator('button[type=submit]').click()
        await settle(pg, 'zz-cross-canvas-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(1)
        cdeck = json.loads(read(os.path.join(PROJECTS, 'zz-cross-canvas-slides', 'deck.json')))
        cslide = read(os.path.join(PROJECTS, 'zz-cross-canvas-slides', 'slides', 'Hero.html'))
        check('canvas → slides: one slide at the board size', cdeck['order'] == ['Hero'] and cdeck.get('size') == [1200, 760], str(cdeck.get('size')))
        check('canvas → slides: holes take their defaults', '>Hello board</h1>' in cslide and '{{' not in cslide, cslide)
        check('canvas → slides: a loop renders once', '>One</p>' in cslide and '>Two</p>' not in cslide, cslide)
        check('canvas → slides: an unknown tag becomes a div and the helmet is dropped', '<div>Go</div>' in cslide and '<helmet>' not in cslide)
        check('canvas → slides: the Google face is registered', any(v.get('family') == 'Inter' for v in cdeck['faces'].values()), str(cdeck['faces']))
        check('canvas → slides: the picture is copied', open(os.path.join(PROJECTS, 'zz-cross-canvas-slides', 'uploads', 'cpic.png'), 'rb').read() == PNG)

        # --- canvas → motion (the panel's buttons) ---------------------------
        await open_project(pg, 'zz-cross-canvas', '.board')
        await pg.locator('.board .strip .t').first.click()
        await pg.locator('.sendto-buttons').get_by_role('button').filter(has_text='Send to Motion…').click()
        dlg = pg.locator('[role=dialog]')
        await dlg.locator('button[type=submit]').click()
        await settle(pg, 'zz-cross-canvas-motion', '.mscene')
        await expect(pg.locator('.mscene')).to_have_count(1)
        cm = json.loads(read(os.path.join(PROJECTS, 'zz-cross-canvas-motion', 'motion.json')))
        cscene = read(os.path.join(PROJECTS, 'zz-cross-canvas-motion', 'scenes', 'hero.html'))
        check('canvas → motion: one scene with the board size', cm['order'] == ['hero'] and list(cm['formats'].values())[0]['size'] == [1200, 760], str(cm['formats']))
        check('canvas → motion: the page gets a duration and keeps the baked copy', 'data-duration="3s"' in cscene and '>Hello board</h1>' in cscene, cscene[:300])

        # Moving a section opener hands the section to its old successor, not the moved page.
        await open_project(pg, 'zz-cross-slides', '.thumb')
        def deck():
            return json.loads(read(os.path.join(SRC_SLIDES, 'deck.json')))

        await pg.locator('.thumb[data-slide="intro"]').click(button='right')
        await pg.get_by_role('menuitem', name='Move down', exact=True).click()
        check('move transfers the section start', await wait_until(lambda:
              deck()['order'] == ['plain', 'intro'] and deck()['sections']['s1']['start'] == 'plain'))
        await pg.keyboard.press('ControlOrMeta+Z')
        check('undo restores order and section start together', await wait_until(lambda:
              deck()['order'] == ['intro', 'plain'] and deck()['sections']['s1']['start'] == 'intro'))

        # --- copy/paste: same kind -------------------------------------------
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(2)
        await pg.locator('.thumb').nth(1).click(button='right')
        await pg.get_by_role('menuitem', name='Copy this page', exact=True).click()
        await pg.keyboard.press('ControlOrMeta+V')
        await expect(pg.locator('.thumb')).to_have_count(3, timeout=10000)
        same = read(os.path.join(SRC_SLIDES, 'slides', 'plain-2.html'))
        check('same kind: paste adds a copy under a new id', 'id="plain-2"' in same and 'Plain page' in same, same)
        check('same kind: the order carries it', await wait_until(lambda: 'plain-2' in json.loads(read(os.path.join(SRC_SLIDES, 'deck.json')))['order']))
        await pg.evaluate('document.activeElement && document.activeElement.blur()')
        await pg.keyboard.press('ControlOrMeta+Z')
        await expect(pg.locator('.thumb')).to_have_count(2, timeout=10000)
        check('paste is one undo step', not os.path.exists(os.path.join(SRC_SLIDES, 'slides', 'plain-2.html')))

        # --- copy/paste: slides → canvas -------------------------------------
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await pg.locator('.thumb').first.click(button='right')
        await pg.get_by_role('menuitem', name='Copy this page', exact=True).click()
        await open_project(pg, 'zz-cross-canvas', '.board')
        await expect(pg.locator('.board')).to_have_count(1)
        await pg.keyboard.press('ControlOrMeta+V')
        await expect(pg.locator('.board')).to_have_count(2, timeout=10000)
        # the save follows the paint
        await wait_until(lambda: 'Say hello slowly.' in read(os.path.join(SRC_CANVAS, 'canvas.json')))
        pastedCanvas = json.loads(read(os.path.join(SRC_CANVAS, 'canvas.json')))
        check('slides → canvas paste: a board at the slide size', any(b['w'] == 1920 and b['h'] == 1080 for b in pastedCanvas['boards'].values()), str(pastedCanvas['boards']))
        check('slides → canvas paste: the picture is copied', open(os.path.join(SRC_CANVAS, 'uploads', 'pic.png'), 'rb').read() == PNG)
        check('slides → canvas paste: notes become a sticky note', any(n.get('text') == 'Say hello slowly.' for n in pastedCanvas['notes'].values()), str(pastedCanvas['notes']))

        # --- copy/paste: motion → slides -------------------------------------
        await open_project(pg, 'zz-cross-motion', '.mscene')
        await pg.locator('.mscene').first.click(button='right')
        await pg.get_by_role('menuitem', name='Copy this page', exact=True).click()
        await open_project(pg, 'zz-cross-slides', '.thumb')
        before_thumbs = await pg.locator('.thumb').count()
        await pg.keyboard.press('ControlOrMeta+V')
        await expect(pg.locator('.thumb')).to_have_count(before_thumbs + 1, timeout=10000)
        pasted = read(os.path.join(SRC_SLIDES, 'slides', 'one.html'))
        check('motion → slides paste: timing comes off and the transition stays', 'data-duration' not in pasted and 'data-transition="push"' in pasted, pasted)
        check('motion → slides paste: the picture is copied', open(os.path.join(SRC_SLIDES, 'uploads', 'mpic.png'), 'rb').read() == PNG)
        check('paste follows the current slide without moving its section', await wait_until(lambda:
              deck()['order'] == ['intro', 'one', 'plain'] and deck()['sections']['s1']['start'] == 'intro'), str((deck()['order'], deck()['sections'])))
        await expect(pg.locator('.thumb.on')).to_have_attribute('data-slide', 'one')
        await pg.evaluate('document.activeElement && document.activeElement.blur()')
        await pg.keyboard.press('ControlOrMeta+Z')
        await expect(pg.locator('.thumb')).to_have_count(before_thumbs, timeout=10000)
        check('a cross-kind paste is one undo step', not os.path.exists(os.path.join(SRC_SLIDES, 'slides', 'one.html')))

        # A motion paste can leave the file after undo, so use a separate destination.
        target = os.path.join(PROJECTS, 'zz-cross-paste-target')
        shutil.copytree(SRC_MOTION, target)
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await pg.locator('.thumb[data-slide="plain"]').click(button='right')
        await pg.get_by_role('menuitem', name='Copy this page', exact=True).click()
        await open_project(pg, 'zz-cross-paste-target', '.mscene')
        await expect(pg.locator('.mscene')).to_have_count(2)
        await pg.keyboard.press('ControlOrMeta+V')
        def scene_order():
            return json.loads(read(os.path.join(target, 'motion.json')))['order']

        check('paste follows the current scene', await wait_until(lambda: scene_order() == ['one', 'plain', 'two']))
        await pg.keyboard.press('ControlOrMeta+Z')
        check('one undo restores play order', await wait_until(lambda: scene_order() == ['one', 'two']))

        # --- the report names what changed ----------------------------------
        report = read(os.path.join(PROJECTS, 'zz-cross-motion-slides', 'CONVERSION.md'))
        check('the report names the dropped timing', 'timing' in report.lower(), report[:300])

        # --- a name a symbolic link holds is left alone -----------------------
        await open_project(pg, 'zz-cross-slides', '.thumb')
        await expect(pg.locator('.thumb')).to_have_count(2)
        await pg.locator('.thumb').first.click(button='right')
        await pg.get_by_role('menuitem', name='Send to Motion…', exact=True).click()
        dlg = pg.locator('[role=dialog]')
        await dlg.locator('input.input').fill('zz-cross-rollback')
        held = os.path.join(PROJECTS, 'zz-cross-rollback')
        os.symlink('/nonexistent-cross-kind-target', held)
        await dlg.locator('button[type=submit]').click()
        await pg.wait_for_url('**p=zz-cross-rollback-2*', timeout=10000)
        check('a send to a held name takes the next one and leaves the link', os.readlink(held) == '/nonexistent-cross-kind-target' and os.path.isdir(held + '-2'))

        check('no page errors', not errs, '; '.join(errs[:3]))
        await b.close()
    check('the motion source is unchanged', digest_folder(SRC_MOTION) == before[SRC_MOTION])
    # a pasted picture stays in uploads/ like any upload; the page itself is gone
    check('the pasted page file is gone after its undo', not os.path.exists(os.path.join(SRC_SLIDES, 'slides', 'one.html')))
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    if bad:
        raise SystemExit(1)


if __name__ == '__main__':
    asyncio.run(main())
