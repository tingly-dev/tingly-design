"""End-to-end checks for the motion editor's layer-04 controls (`.design/motion-stack.md` §6): the
curve / spring editor, trying presets on the stage before picking one, staggering a multi-selection,
zooming the timeline to a scene, the magic-move marker on a transition, the motion path drawn on
the stage and a scene's beats on the timeline (layer 08), and that clicking elements on the stage only moves the selection:
the scene is not drawn again and its running animations are the same ones (no flash). Works on a scratch piece it writes itself (`projects/zz-motion-editor`) and removes after.
Run with `pnpm dev` up: python3 e2e/motion_editor.py  (or `pnpm e2e motion_editor`)."""
import json, os, re, shutil, asyncio
from playwright.async_api import async_playwright, expect
from common import checker
from common import wait_for as _wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-motion-editor'
DIR = os.path.join(REPO, 'projects', NAME)
SHOTS = os.environ.get('DC_SHOTS')  # a folder: keep the review screenshots there too

MOTION = {'v': 1, 'title': 'Motion editor', 'formats': {'wide': {'size': [1920, 1080]}}, 'fps': 30, 'order': ['intro', 'pick'], 'audio': []}
INTRO = """<section id="intro" data-duration="3s" data-transition="magic 600ms snappy" data-beats="cards 0.4s" style="background:#f7f7f4;color:#16181d;font-family:Arial, sans-serif">
<h1 id="title" data-match="title" data-in="rise 500ms @0.1s" style="position:absolute;left:120px;top:100px;width:1200px;height:110px;margin:0;font-size:96px;line-height:110px;font-weight:900">Three plans</h1>
<div id="row" style="position:absolute;left:120px;top:320px;width:1680px;height:400px">
<div id="c1" data-in="rise @0.4s" style="position:absolute;left:0px;top:0px;width:520px;height:400px;background:#ffffff;border-radius:24px"></div>
<div id="c2" data-in="rise @0.9s" style="position:absolute;left:580px;top:0px;width:520px;height:400px;background:#ffffff;border-radius:24px"></div>
<div id="c3" data-in="rise @1.6s" style="position:absolute;left:1160px;top:0px;width:520px;height:400px;background:#ffffff;border-radius:24px"></div>
</div>
<div id="dot" data-keys="x: 0@0 600@1s 600@2s; y: 0@0 0@1s 200@2s" style="position:absolute;left:160px;top:820px;width:80px;height:80px;background:#3b5bdb;border-radius:40px"></div>
<aside>Three cards and a dot that travels.</aside>
</section>
"""
PICK = """<section id="pick" data-duration="2.5s" style="background:#16181d;color:#f7f7f4;font-family:Arial, sans-serif">
<h1 data-match="title" style="position:absolute;left:360px;top:480px;width:1200px;height:120px;margin:0;font-size:100px;line-height:120px;font-weight:900;text-align:center">Chosen</h1>
<aside>The title is carried across by the magic move.</aside>
</section>
"""


def setup():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'scenes'))
    json.dump(MOTION, open(os.path.join(DIR, 'motion.json'), 'w'), indent=2)
    open(os.path.join(DIR, 'scenes/intro.html'), 'w').write(INTRO)
    open(os.path.join(DIR, 'scenes/pick.html'), 'w').write(PICK)


def read(rel):
    return open(os.path.join(DIR, rel)).read()


def tag(src, id_):
    m = re.search(r'<[a-z0-9]+ id="%s"[^>]*>' % id_, src)
    return m.group(0) if m else ''


check, results = checker()


async def shot(pg, name):
    await pg.screenshot(path=OUT + name)
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        shutil.copy(OUT + name, os.path.join(SHOTS, name))


async def select(pg, ids):
    """Select elements of the intro scene by id, as the layer tree or the stage would."""
    await pg.evaluate("""([ids, src]) => {
        const file = 'scenes/intro.html';
        // tids are element indexes in the parsed file: find each by its id in source order
        const tags = [...src.matchAll(/<([a-z0-9]+)([^>]*)>/g)].filter((m) => !m[0].startsWith('</'));
        const sel = ids.map((id) => ({ kind: 'el', file, tid: tags.findIndex((m) => m[2].includes(`id="${id}"`)) }));
        window.__dc.setState({ selected: sel, selection: sel[sel.length - 1] });
    }""", [ids, read('scenes/intro.html')])


async def stage_point(pg, sel, fx=0.5, fy=0.5):
    pos = await pg.frame_locator('.medit iframe').locator(sel).evaluate(
        "(el, [fx, fy]) => { const r = el.getBoundingClientRect(); return {x: r.x + r.width * fx, y: r.y + r.height * fy}; }", [fx, fy])
    geo = await pg.evaluate("""() => {
        const fr = document.querySelector('.medit iframe');
        const r = fr.getBoundingClientRect();
        const s = new DOMMatrix(getComputedStyle(fr.closest('.sinner')).transform).a;
        return {left: r.x, top: r.y, scale: s};
    }""")
    return geo['left'] + pos['x'] * geo['scale'], geo['top'] + pos['y'] * geo['scale']


async def run_lang(pg, lang):
    en = lang == 'en'
    L = (lambda e, z: e if en else z)
    setup()
    await pg.goto(BASE + f'/?p={NAME}&lang={lang}&theme=light')
    stage = pg.frame_locator('.medit iframe')
    await expect(stage.locator('#title')).to_be_visible(timeout=20000)
    await pg.wait_for_timeout(800)

    # --- a click on the stage only moves the selection ------------------------------------------------
    # the runtime reports its error state once per full draw: count those, and keep the scene's animations
    await pg.evaluate("""() => { window.__draws = 0; const fr = document.querySelector('.medit iframe');
        addEventListener('message', (e) => { if (e.source === fr.contentWindow && e.data && e.data.dc === 'error') window.__draws++; }); }""")
    await stage.locator('body').evaluate('() => { window.__kept = document.getAnimations(); }')
    for sel in ('#c1', '#c2', '#title', '#c3'):
        x, y = await stage_point(pg, sel)
        await pg.mouse.click(x, y)
        await pg.wait_for_timeout(250)
    picked = await pg.evaluate("() => window.__dc.getState().selection")
    check(f'[{lang}] clicking on the stage selects the element', bool(picked) and picked.get('kind') == 'el', str(picked))
    draws = await pg.evaluate('() => window.__draws')
    check(f'[{lang}] four clicks on the stage draw the scene again 0 times', draws == 0, str(draws))
    kept = await stage.locator('body').evaluate('() => { const now = document.getAnimations(); return window.__kept.length > 0 && window.__kept.every((a) => now.includes(a)); }')
    check(f'[{lang}] the scene keeps its running animations through the clicks', kept)
    await pg.keyboard.press('Escape')

    # --- the curve / spring editor ------------------------------------------------------------------
    await select(pg, ['title'])
    ease = pg.locator('.manim .mease-btn').first
    await expect(ease).to_be_visible()
    await ease.click()
    curve = pg.locator('.manim .mcurve')
    await expect(curve).to_be_visible()
    check(f'[{lang}] the easing opens as its curve with chips', await curve.locator('.mcurve-line').count() == 1 and await curve.locator('.chip').count() == 7)
    await curve.locator('.chip', has_text='bouncy').click()
    ok = await _wait_for(lambda: 'bouncy' in tag(read('scenes/intro.html'), 'title'))
    check(f'[{lang}] a curve chip writes its token', ok, tag(read('scenes/intro.html'), 'title'))
    handle = curve.locator('.mcurve-handle')
    await expect(handle).to_be_visible()
    box = await handle.bounding_box()
    await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    await pg.mouse.down()
    await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] - 30, steps=5)
    await pg.mouse.up()
    ok = await _wait_for(lambda: re.search(r'spring\(0\.\d+\)', tag(read('scenes/intro.html'), 'title')) is not None)
    check(f'[{lang}] dragging the bounce handle up writes spring(b)', ok, tag(read('scenes/intro.html'), 'title'))
    bounce = float(re.search(r'spring\((0\.\d+)\)', tag(read('scenes/intro.html'), 'title')).group(1)) if ok else 0
    check(f'[{lang}] and the bounce rose above bouncy’s 0.35', bounce > 0.4, str(bounce))
    await shot(pg, f'motion-editor-curve-{lang}.png')

    # --- presets tried on the stage, written on click ---------------------------------------------
    before = read('scenes/intro.html')
    await pg.locator('.manim .mpreset-btn').first.click()
    grid = pg.locator('.mpreset-grid').first
    await expect(grid).to_be_visible()
    await grid.locator('.chip', has_text=re.compile(r'^pop$')).hover()
    title = stage.locator('#title')
    await expect(title).to_have_attribute('data-in', re.compile(r'^pop '))
    check(f'[{lang}] hovering a preset replays the element with it on the stage', True)
    await pg.wait_for_timeout(300)
    await shot(pg, f'motion-editor-preset-{lang}.png')
    check(f'[{lang}] hovering writes nothing', read('scenes/intro.html') == before)
    await pg.mouse.move(5, 5)
    await expect(title).to_have_attribute('data-in', re.compile(r'^rise '))
    check(f'[{lang}] leaving the grid puts the element back', True)
    await grid.locator('.chip', has_text=re.compile(r'^slam$')).click()
    ok = await _wait_for(lambda: 'data-in="slam' in tag(read('scenes/intro.html'), 'title'))
    check(f'[{lang}] clicking a preset writes it', ok, tag(read('scenes/intro.html'), 'title'))

    # --- stagger from a multi-selection --------------------------------------------------------------
    await select(pg, ['c3', 'c1', 'c2'])
    sec = pg.locator('.mstagger')
    await expect(sec).to_be_visible()
    gap = sec.locator('input').first
    await gap.fill('150')
    await gap.press('Enter')
    await sec.locator('button.btn').click()
    ok = await _wait_for(lambda: 'data-stagger="150ms @400ms"' in tag(read('scenes/intro.html'), 'row'))
    src = read('scenes/intro.html')
    check(f'[{lang}] stagger writes data-stagger on the common parent, keeping the first start', ok, tag(src, 'row'))
    check(f'[{lang}] and drops the children’s own starts', all('data-in="rise"' in tag(src, c) for c in ('c1', 'c2', 'c3')), ' '.join(tag(src, c) for c in ('c1', 'c2', 'c3')))
    await shot(pg, f'motion-editor-stagger-{lang}.png')
    await pg.keyboard.press('Escape')
    await pg.locator('.mtimeline').click(position={'x': 24, 'y': 3})  # its own top margin, clear of the 12px rounded corner
    await pg.keyboard.press('ControlOrMeta+z')
    ok = await _wait_for(lambda: 'data-stagger' not in read('scenes/intro.html') and 'rise @0.9s' in read('scenes/intro.html'))
    check(f'[{lang}] one undo takes the whole stagger back', ok, tag(read('scenes/intro.html'), 'row'))

    # --- the motion path on the stage ---------------------------------------------------------------
    await select(pg, ['dot'])
    path = stage.locator('[data-dc-path] polyline')
    await expect(path.first).to_be_attached()
    keys = stage.locator('[data-dc-path] [data-dc-pathkey]')
    check(f'[{lang}] the selected element’s x / y tracks draw as a path with a dot per key', await keys.count() == 3, str(await keys.count()))
    await shot(pg, f'motion-editor-path-{lang}.png')
    kx, ky = await stage_point(pg, '[data-dc-pathkey="2"]')
    await pg.mouse.move(kx, ky)
    await pg.mouse.down()
    await pg.mouse.move(kx, ky - 20, steps=4)
    await pg.mouse.move(kx, ky - 40, steps=4)
    await pg.mouse.up()
    ok = await _wait_for(lambda: re.search(r'y: 0@0s? 0@1s (1[0-9]{2})@2s', tag(read('scenes/intro.html'), 'dot')) is not None)
    check(f'[{lang}] dragging a key dot writes that key', ok, tag(read('scenes/intro.html'), 'dot'))

    # --- timeline zoom ------------------------------------------------------------------------------
    await pg.locator('.mscene', has_text='intro').click()
    axis = await pg.locator('.maxis').bounding_box()
    w0 = (await pg.locator('.mscene', has_text='intro').bounding_box())['width']
    await pg.locator('.mzoom').click()
    await expect(pg.locator('.maxis.zoomed')).to_have_count(1)
    w1 = (await pg.locator('.mscene', has_text='intro').bounding_box())['width']
    check(f'[{lang}] zoom spreads the scene across the whole axis', w1 > w0 * 1.5 and abs(w1 - axis['width']) < 8, f'{w0} -> {w1} of {axis["width"]}')
    labels = await pg.locator('.mruler i.major span').all_inner_texts()
    check(f'[{lang}] the zoomed ruler labels finer steps', any('.' in x for x in labels), str(labels))
    await shot(pg, f'motion-editor-zoom-{lang}.png')
    await pg.locator('.mzoom').click()
    await expect(pg.locator('.maxis.zoomed')).to_have_count(0)

    # --- the magic-move marker ----------------------------------------------------------------------
    marker = pg.locator('.mtrans.magic')
    await expect(marker).to_have_count(1)
    check(f'[{lang}] a magic transition shows how many elements it carries', (await marker.inner_text()).strip() == '1', await marker.inner_text())
    await marker.click()
    menu = pg.locator('.menu, [role=menu]').last
    await expect(menu).to_contain_text('title')
    await expect(menu).to_contain_text('h1 → h1')
    await pg.wait_for_timeout(400)
    await shot(pg, f'motion-editor-magic-{lang}.png')
    await menu.get_by_role('menuitem', name=re.compile('title')).click()
    ok = await _wait_for(lambda: pg.evaluate("() => { const s = window.__dc.getState().selection; return s && s.kind === 'el' && s.file === 'scenes/pick.html'; }"))
    check(f'[{lang}] a pair selects its element in the arriving scene', ok)
    await expect(pg.locator('.mscene.on')).to_contain_text('pick')

    # the scene panel keeps the transition's easing when its length changes
    await pg.evaluate("() => window.__dc.setState({ selection: { kind: 'board', file: 'scenes/intro.html' }, selected: [{ kind: 'board', file: 'scenes/intro.html' }] })")
    trlen = pg.locator('input[aria-label="%s"]' % L('Transition duration', '转场时长'))
    if await trlen.count():
        await trlen.fill('900ms')
        await trlen.press('Enter')
        ok = await _wait_for(lambda: 'data-transition="magic 900ms snappy"' in read('scenes/intro.html'))
        check(f'[{lang}] changing the transition length keeps its easing', ok, read('scenes/intro.html')[:160])
    else:
        check(f'[{lang}] the scene panel has a transition length field', False, 'not found')

    # --- a scene's beats on the timeline (motion-stack.md §11.5) -----------------------------------
    beats = pg.locator('.mbeat')
    check(f'[{lang}] the scene panel shows its beats as a value', await pg.locator('input[aria-label="%s"]' % L('Beats', '节拍')).count() == 1)
    check(f'[{lang}] a scene’s beat stands on the timeline with its name', await beats.count() == 1 and (await beats.first.inner_text()).strip() == 'cards', str(await beats.count()))
    await beats.first.focus()
    await beats.first.press('ArrowRight')
    ok = await _wait_for(lambda: 'data-beats="cards 500ms"' in read('scenes/intro.html'))
    check(f'[{lang}] the arrow key moves the beat and writes data-beats', ok, tag(read('scenes/intro.html'), 'intro'))
    await shot(pg, f'motion-editor-beats-{lang}.png')

    # --- a scene selected on the stage moves to either end, as the timeline's menu does (#1080) ------
    order = lambda: json.load(open(os.path.join(DIR, 'motion.json')))['order']
    board = "() => window.__dc.setState({ selection: { kind: 'board', file: 'scenes/intro.html' }, selected: [{ kind: 'board', file: 'scenes/intro.html' }], menu: null })"
    await pg.evaluate(board)
    await pg.evaluate('() => document.activeElement && document.activeElement.blur()')
    await pg.keyboard.press(']')
    ok = await _wait_for(lambda: order() == ['pick', 'intro'])
    check(f'[{lang}] ] moves the selected scene to the end', ok, str(order()))
    await pg.keyboard.press('[')
    ok = await _wait_for(lambda: order() == ['intro', 'pick'])
    check(f'[{lang}] [ moves the selected scene to the start', ok, str(order()))
    await pg.evaluate(board)
    await pg.evaluate("() => window.__dc.setState({ menu: { x: 500, y: 400 } })")
    await pg.get_by_role('menuitem', name=L('Move to back', '移到最后')).click()
    ok = await _wait_for(lambda: order() == ['pick', 'intro'])
    check(f'[{lang}] the context menu\'s Move to back moves the scene to the end', ok, str(order()))
    await pg.keyboard.press('ControlOrMeta+z')
    ok = await _wait_for(lambda: order() == ['intro', 'pick'])
    check(f'[{lang}] one undo puts the scene back', ok, str(order()))


async def main():
    os.makedirs(OUT, exist_ok=True)
    errs = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            for lang in ('en', 'zh'):
                ctx = await b.new_context(locale='zh-CN' if lang == 'zh' else 'en-US', viewport={'width': 1440, 'height': 1000})
                pg = await ctx.new_page()
                pg.on('pageerror', lambda e: errs.append(str(e)))
                await run_lang(pg, lang)
                await ctx.close()
            await b.close()
    finally:
        shutil.rmtree(DIR, ignore_errors=True)
    check('no page errors', not errs, '; '.join(errs[:3]))
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    raise SystemExit(1 if failed else 0)


asyncio.run(main())
