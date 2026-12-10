"""End-to-end checks for motion pieces: the player, formats, the cover, editing on the stage
(selecting at a time, retyping, resizing, per-format overrides, sizes), a new piece in a picked size, notes.
Run with `pnpm dev` up: python3 e2e/motion.py  (DC_CHROME=/path/to/chrome to use another Chromium)"""
import os, re, asyncio, subprocess
from playwright.async_api import async_playwright, expect
from common import checker
from common import wait_for as _wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')

SAMPLE = 'projects/tingly-design-motion'
def restore():
    for n in ('zz-motion', 'zz-motion-2'): subprocess.run(['rm', '-rf', os.path.join(REPO, 'projects', n)])
    subprocess.run(['git', 'checkout', '--', SAMPLE], cwd=REPO)
def read(rel): return open(os.path.join(REPO, SAMPLE, rel)).read()

check, results = checker()
async def stage_point(pg, sel, fx=0.5, fy=0.5):
    """Where an element inside the scaled stage frame really is on screen: Playwright's own
    box for elements deep in a transformed srcdoc iframe is off on some Chromiums, so the
    frame-internal point is mapped through the frame's transform by hand."""
    pos = await ([f for f in pg.frames if f != pg.main_frame][-1]).evaluate(
        """([sel, fx, fy]) => {
            const r = document.querySelector(sel).getBoundingClientRect();
            return {x: r.x + r.width * fx, y: r.y + r.height * fy, w: r.width};
        }""", [sel, fx, fy])
    geo = await pg.evaluate("""() => {
        const fr = document.querySelector('.medit iframe');
        const r = fr.getBoundingClientRect();
        const inner = fr.closest('.sinner');
        const s = inner ? new DOMMatrix(getComputedStyle(inner).transform).a : 1;
        return {left: r.x, top: r.y, scale: s};
    }""")
    return (geo['left'] + pos['x'] * geo['scale'], geo['top'] + pos['y'] * geo['scale'], pos['w'] * geo['scale'])

async def main():
    os.makedirs(OUT, exist_ok=True)
    restore()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 1000})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and errs.append(m.text))

        # --- a new piece, in the size picked -----------------------------------------------------------
        await pg.goto(BASE + '/')
        await pg.evaluate("localStorage.removeItem('dc.motionSizes')")
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="motion"] .mi').click()
        dlg = pg.locator('[role=dialog]')
        check('the new-motion dialog asks for a size, 16:9 the first time', await dlg.locator('.szopt[aria-checked=true]').get_attribute('data-size') == 'wide')
        check('motion uses the canvas categories and custom sizes', await dlg.locator('.szcat').count() == 11)
        await dlg.locator('.szcat[data-group=social]').click()
        await dlg.locator('.szopt[data-size=story]').click()
        await expect(dlg.locator('.szfor')).to_contain_text('抖音')
        check('a preset names the platforms that take it', True)
        await dlg.locator('input[aria-label="名称"]').fill('zz-motion')
        await pg.screenshot(path=OUT + 'motion-new-size.png')
        await dlg.locator('button[type="submit"]').click()
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion')
        await expect(pg.frame_locator('.medit iframe').locator('section#title h1')).to_have_text('zz-motion')
        check('a new motion piece starts with one titled scene',
              os.path.exists(os.path.join(REPO, 'projects/zz-motion/motion.json')) and os.path.exists(os.path.join(REPO, 'projects/zz-motion/scenes/title.html')))
        import json
        made = json.load(open(os.path.join(REPO, 'projects/zz-motion/motion.json')))
        check('and is made in the picked size', made['formats'] == {'tall': {'size': [1080, 1920]}}, str(made['formats']))
        box = await pg.locator('.medit .sframe').bounding_box()
        check('the stage stands up for a vertical piece', box and box['height'] > box['width'], str(box))

        # --- scenes made by hand: add, duplicate, move, delete ------------------------------------------
        order = lambda: json.load(open(os.path.join(REPO, 'projects/zz-motion/motion.json')))['order']
        await pg.get_by_role('button', name='+ 场景').click()
        await expect(pg.locator('.mscene')).to_have_count(2)
        await expect(pg.locator('.mscene.on .mname')).to_have_text('scene-2')
        await pg.wait_for_timeout(1500)
        check('+ Scene adds a scene after the current one and goes to it', order() == ['title', 'scene-2'], str(order()))
        sc = open(os.path.join(REPO, 'projects/zz-motion/scenes/scene-2.html')).read()
        check('the new scene is a timed page in the piece\'s look', 'data-duration="4s"' in sc and 'id="scene-2"' in sc, sc[:200])
        await pg.locator('.mscene', has_text='title').click(button='right')
        await pg.get_by_role('menuitem', name='复制场景', exact=True).click()
        await expect(pg.locator('.mscene')).to_have_count(3)
        await pg.wait_for_timeout(1500)
        check('Duplicate puts a copy right after', order() == ['title', 'title-copy', 'scene-2'], str(order()))
        await pg.locator('.mscene', has_text='scene-2').click(button='right')
        await pg.get_by_role('menuitem', name='前移').click()
        await expect(pg.locator('.mscene .mname').first).to_have_text('title')
        await pg.wait_for_timeout(1500)
        check('Move earlier swaps with the one before', order() == ['title', 'scene-2', 'title-copy'], str(order()))
        await pg.screenshot(path=OUT + 'motion-scenes.png')
        await pg.locator('.mscene', has_text='title-copy').click(button='right')
        await pg.get_by_role('menuitem', name='删除').click()
        await expect(pg.locator('.mscene')).to_have_count(2)
        await pg.wait_for_timeout(1500)
        check('Delete takes the scene out and removes its file', order() == ['title', 'scene-2'] and not os.path.exists(os.path.join(REPO, 'projects/zz-motion/scenes/title-copy.html')))
        # nothing asked: the toast's Undo brings the scene back to its place with its file
        await pg.locator('.toast-act').click()
        await expect(pg.locator('.mscene')).to_have_count(3)
        await pg.wait_for_timeout(1500)
        check('Undo in the toast brings a deleted scene back', order() == ['title', 'scene-2', 'title-copy'] and os.path.exists(os.path.join(REPO, 'projects/zz-motion/scenes/title-copy.html')), str(order()))
        await pg.locator('.mscene', has_text='title-copy').click(button='right')
        await pg.get_by_role('menuitem', name='删除').click()
        await expect(pg.locator('.mscene')).to_have_count(2)
        await pg.wait_for_timeout(1500)

        # the last size is the next default; a custom one is kept in the person's own
        await pg.goto(BASE + '/')
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="motion"] .mi').click()
        check('the next piece starts in the size used last', await dlg.locator('.szopt[aria-checked=true]').get_attribute('data-size') == 'story')
        await dlg.locator('.szcat[data-group=custom]').click()
        await dlg.locator('input[aria-label="宽（像素）"]').fill('1234')
        await dlg.locator('input[aria-label="高（像素）"]').fill('720')
        await dlg.locator('input[aria-label="名称"]').fill('zz-motion-2')
        await dlg.locator('button[type="submit"]').click()
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-2')
        made = json.load(open(os.path.join(REPO, 'projects/zz-motion-2/motion.json')))
        check('a custom size is written as its own format', made['formats'] == {'s1234x720': {'size': [1234, 720]}}, str(made['formats']))
        await pg.goto(BASE + '/')
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="motion"] .mi').click()
        check('and kept as the person\'s own size, picked by default', await dlg.locator('.szopt[aria-checked=true]').get_attribute('data-size') == 'mine')
        await dlg.locator('.szx').click()
        check('which they can remove', await dlg.locator('.szmine').count() == 0 and await dlg.locator('.szopt[aria-checked=true]').get_attribute('data-size') == 'wide')
        await pg.keyboard.press('Escape')


        # --- the sample opens on its cover --------------------------------------------------------
        await pg.goto(BASE + '/?p=tingly-design-motion')
        await expect(pg.locator('.dashtitle')).to_have_text('Tingly Design Motion')
        stage = pg.frame_locator('.medit iframe')
        await expect(stage.locator('section#poster')).to_be_visible()
        await expect(pg.locator('.mtime')).to_contain_text(re.compile(r'/ \d+\.\d'))
        check('the sample opens on its cover, 36 s long at its speed', await pg.locator('.mscene').count() == 12)
        await pg.screenshot(path=OUT + 'motion.png')

        # --- play, seek, scenes ----------------------------------------------------------------------
        await pg.locator('.mplay').click()
        await expect(pg.locator('.medit')).not_to_have_class('mlayer medit on')
        await pg.wait_for_timeout(1200)
        t = float((await pg.locator('.mtime').inner_text()).split('/')[0])
        check('play runs the clock', t > 0.5, str(t))
        await pg.locator('.mplay').click()
        await expect(pg.locator('.medit.on')).to_have_count(1)
        check('pausing puts the editable stage back', True)
        await pg.locator('.mplay').click()
        await pg.locator('.mcatch').click()
        await expect(pg.locator('.medit.on')).to_have_count(1)
        check('clicking the playing stage pauses back into editing', await pg.locator('.mplay[aria-label="播放"]').count() == 1)
        await pg.locator('.mscene', has_text='outro').click()
        await expect(pg.locator('.mscene.on .mname')).to_have_text('outro')
        await expect(stage.locator('section#outro')).to_be_visible()
        check('a scene button jumps to that scene', True)

        # click: a clip's start; double-click: its end
        await pg.locator('.mscene', has_text='kind-slides').click()
        t0 = float((await pg.locator('.mtime').inner_text()).split('/')[0])
        await pg.locator('.mscene', has_text='kind-slides').dblclick()
        t1 = float((await pg.locator('.mtime').inner_text()).split('/')[0])
        await expect(pg.locator('.mscene.on .mname')).to_have_text('kind-slides')
        check('double-clicking a clip jumps to its end, still inside that scene', t1 > t0 + 1, f'{t0} {t1}')
        await pg.locator('.mscene', has_text='kind-slides').click()
        t2 = float((await pg.locator('.mtime').inner_text()).split('/')[0])
        check('a single click goes back to its start', abs(t2 - t0) < 0.15, f'{t0} {t2}')

        # the cover sits before 0 s: its clip, and the way to have none
        check('the cover is a clip before 0 s', await pg.locator('.mcoverclip.on').count() == 0 and await pg.locator('.mcoverclip').count() == 1)
        await pg.locator('.mcoverclip').click()
        await expect(stage.locator('section#poster')).to_be_visible()
        await expect(pg.locator('.mcoverclip.on')).to_have_count(1)
        check('clicking the cover clip shows the cover on the stage', True)
        await pg.locator('.mcoverx').click(force=True)
        await pg.wait_for_timeout(600)
        check('removing the cover unsets it in motion.json', '"cover": "poster"' not in read('motion.json'))
        await expect(pg.locator('.mcoverclip.add')).to_have_count(1)
        await pg.locator('.mcoverclip.add').click()
        await expect(pg.locator('.mcoverclip.on')).to_have_count(1)
        await pg.wait_for_timeout(600)
        check('adding a cover takes the old poster scene back', '"cover": "poster"' in read('motion.json'))
        await pg.locator('.mscene', has_text='kind-slides').click()

        # a cover can be one frame of the video: set at the playhead, a pin on the ruler to drag, saved as a picture
        await pg.locator('.mcoverset').click()
        await pg.wait_for_timeout(700)
        check('"Use as cover" writes the playhead time as the cover', re.search(r'"cover": "\d+(\.\d+)?s"', read('motion.json')) is not None, read('motion.json')[-200:])
        await expect(pg.locator('.mcoverpin')).to_have_count(1)
        await expect(pg.locator('.mcoverclip.frame')).to_have_count(1)
        before = re.search(r'"cover": "([^"]+)"', read('motion.json')).group(1)
        pin = pg.locator('.mcoverpin > span')
        pb = await pin.bounding_box()
        await pg.mouse.move(pb['x'] + pb['width'] / 2, pb['y'] + pb['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(pb['x'] + 120, pb['y'] + 8, steps=6)
        await pg.mouse.up()
        await pg.wait_for_timeout(800)
        after = re.search(r'"cover": "([^"]+)"', read('motion.json')).group(1)
        check('dragging the cover pin moves the cover time', after != before, f'{before} {after}')
        async with pg.expect_download() as dl:
            await pg.get_by_role('button', name='导入 / 导出').click()
            await pg.get_by_text('封面图片').click()
        check('"Cover picture" saves a PNG named for the cover', (await dl.value).suggested_filename.endswith('-cover.png'))
        # the first-frame box: in the dialog's more options, off by default
        await pg.get_by_role('button', name='导入 / 导出').click()
        await pg.get_by_text('视频…').click()
        await pg.get_by_role('button', name='更多选项').click()
        box = pg.locator('.vcheck input')
        check('the dialog offers the cover as first frame, unchecked', await box.count() == 1 and not await box.is_checked())
        await pg.keyboard.press('Escape')
        await pg.locator('.mcoverx').click(force=True)
        await pg.wait_for_timeout(500)
        await pg.locator('.mcoverclip.add').click()
        await pg.wait_for_timeout(700)
        check('going back to a cover page takes the poster back', '"cover": "poster"' in read('motion.json'))
        await pg.locator('.mscene', has_text='kind-slides').click()

        # a scene's length: the field in the bar and the clip's right edge
        dur = pg.locator('.mdur input')
        await dur.fill('2')
        await dur.press('Enter')
        await pg.wait_for_timeout(700)
        check('the length field in the bar writes data-duration', 'data-duration="3s"' in read('scenes/kind-slides.html'), read('scenes/kind-slides.html')[:160])
        grip = pg.locator('.mgrip').nth(await pg.locator('.mscene').evaluate_all("els => els.findIndex(e => e.textContent.includes('kind-slides'))"))
        gb = await grip.bounding_box()
        gx, gy = gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2
        await pg.mouse.move(gx, gy)
        await pg.mouse.down()
        await pg.mouse.move(gx + 30, gy, steps=5)
        await pg.mouse.move(gx + 60, gy, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(700)
        check('dragging a clip edge changes its length', 'data-duration="3s"' not in read('scenes/kind-slides.html') and 'data-duration=' in read('scenes/kind-slides.html'), read('scenes/kind-slides.html')[:160])

        # --- the element timeline: one bar per animated element of the scene under the playhead ----------
        await pg.locator('.mscene', has_text='kind-slides').click()
        check('the element rows start folded', await pg.locator('.mlanebar').count() == 0)
        await pg.locator('.mlanestoggle').click()
        await expect(pg.locator('.mlanebar')).to_have_count(11)
        tl_h = await pg.evaluate("document.querySelector('.mtimeline').getBoundingClientRect().height")
        await pg.locator('.mscene').first.click()
        await pg.wait_for_timeout(400)
        check('the open rows keep one height from scene to scene', abs(tl_h - await pg.evaluate("document.querySelector('.mtimeline').getBoundingClientRect().height")) < 1)
        bb = await pg.locator('.band-resizer:not(.top)').bounding_box()
        await pg.mouse.click(bb['x'] + 200, bb['y'] + 4)
        check('a click on the edge saves nothing and paints nothing', await pg.evaluate("document.documentElement.style.getPropertyValue('--h-motionlanes') === '' && !localStorage.getItem('dc.h.motionlanes')"))
        await pg.mouse.move(bb['x'] + 200, bb['y'] + 4)
        await pg.mouse.down()
        await pg.mouse.move(bb['x'] + 200, bb['y'] + 64, steps=4)
        await pg.mouse.up()
        check('dragging the bottom edge makes the rows taller', await pg.evaluate("document.querySelector('.mtimeline').getBoundingClientRect().height") > tl_h + 40)
        await pg.locator('.band-resizer:not(.top)').dblclick()
        await pg.locator('.mscene', has_text='kind-slides').click()
        await expect(pg.locator('.mlanebar')).to_have_count(11)
        check('the scene under the playhead shows a bar per animated element', await pg.locator('.mlanelabel').count() == 11)
        bar = pg.locator('.mlanebar').nth(1)
        await bar.click()
        await pg.wait_for_timeout(400)
        check('clicking a bar selects the element and jumps to where it is settled', await pg.locator('.manim').count() == 1)
        edge = bar.locator('.mseg.in .medge.l')
        eb = await edge.bounding_box()
        before_in = re.search(r'<h2 data-in="([^"]+)"', read('scenes/kind-slides.html')).group(1)
        await pg.mouse.move(eb['x'] + 2, eb['y'] + eb['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(eb['x'] + 2 + 20, eb['y'] + eb['height'] / 2, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(700)
        after_in = re.search(r'<h2 data-in="([^"]+)"', read('scenes/kind-slides.html')).group(1)
        check('dragging the entrance edge writes a new @start', after_in != before_in and '@' in after_in, f'{before_in} -> {after_in}')
        # an automatic start: the sample always writes @time, so take one away on disk first
        idea_path = os.path.join(REPO, SAMPLE, 'scenes/idea.html')
        disk = read('scenes/idea.html')
        assert 'data-in="fade 500ms @0.6s"' in disk, 'sample idea scene is not as expected'
        open(idea_path, 'w').write(disk.replace('data-in="fade 500ms @0.6s"', 'data-in="fade 500ms"'))
        await pg.locator('.mscene', has_text='idea').click()
        for _ in range(20):
            if await pg.locator('.mseg.auto').count() > 0:
                break
            await pg.wait_for_timeout(500)
        check('the idea scene on disk holds an automatic start', '@0.6s' not in read('scenes/idea.html'), read('scenes/idea.html')[:120])
        check('a start the file left automatic is drawn dashed', await pg.locator('.mauto').count() >= 1)
        auto_bar = pg.locator('.mlanebar:has(.mseg.auto)').first
        ab = await auto_bar.bounding_box()
        before_auto = set(re.findall(r'data-in="([^"]+)"', read('scenes/idea.html')))
        no_at = {v for v in before_auto if '@' not in v}
        await pg.mouse.move(ab['x'] + ab['width'] / 2, ab['y'] + ab['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(ab['x'] + ab['width'] / 2 + 20, ab['y'] + ab['height'] / 2, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(700)
        after_auto = set(re.findall(r'data-in="([^"]+)"', read('scenes/idea.html')))
        check('dragging an automatic start writes the time down', no_at and not any(v in after_auto for v in no_at) and any('@' in v and v.split(' @')[0].split()[0] in {x.split()[0] for x in no_at} for v in after_auto), f'{sorted(before_auto)} -> {sorted(after_auto)}')

        # --- keyframes: diamonds on the timeline, the key at the playhead from the panel -----------------
        await pg.locator('.mscene', has_text='kind-slides').click()
        await pg.locator('.mlanebar').nth(1).click()
        await pg.wait_for_timeout(400)
        scrub = pg.locator('.mscrub')
        start = int(await scrub.get_attribute('value')) * 1.5
        await scrub.fill(str(round((start + 1200) / 1.5)))
        await pg.wait_for_timeout(300)
        await pg.locator('.maddtrack button', has_text='opacity').click()
        await pg.wait_for_timeout(700)
        keys_before = re.search(r'data-keys="([^"]+)"', read('scenes/kind-slides.html')).group(1)
        check('starting a track at the playhead writes data-keys', 'opacity:' in keys_before, keys_before)
        await pg.locator('.mlanelabel', has_text='Slides').locator('.mchev').first.click()
        await pg.wait_for_timeout(300)
        key = pg.locator('.mkey').first
        kb = await key.bounding_box()
        await pg.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(kb['x'] + kb['width'] / 2 + 20, kb['y'] + kb['height'] / 2, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(700)
        keys_after = re.search(r'data-keys="([^"]+)"', read('scenes/kind-slides.html')).group(1)
        check('dragging a diamond moves that key', keys_after != keys_before, f'{keys_before} -> {keys_after}')
        op = pg.locator('input[aria-label="不透明度"]')
        await op.fill('0.5')
        await op.press('Enter')
        await pg.wait_for_timeout(700)
        keys_op = re.search(r'data-keys="([^"]+)"', read('scenes/kind-slides.html')).group(1)
        check('with a track, the panel opacity edit writes the key at the playhead', '0.5@' in keys_op and keys_op != keys_after, keys_op)
        preset = pg.locator('.manim select').first
        await preset.select_option('fade')
        await pg.wait_for_timeout(700)
        check('the Animation section rewrites the same attribute', '<h2 data-in="fade' in read('scenes/kind-slides.html'), read('scenes/kind-slides.html')[:200])
        await pg.screenshot(path=OUT + 'motion-lanes.png')
        # the stage checks below assume the sample's own timing: put it back and reload
        subprocess.run(['git', 'checkout', '--', SAMPLE], cwd=REPO)
        await pg.goto(BASE + '/?p=tingly-design-motion')
        await expect(pg.locator('.mtime')).to_contain_text(re.compile(r'/ \d+\.\d'))

        # --- editing on the stage --------------------------------------------------------------------
        await pg.locator('.mscene', has_text='kind-slides').click()
        h2 = stage.locator('section#kind-slides h2')
        await expect(h2).to_be_visible()
        await expect(h2).not_to_have_attribute('data-dc-off', '')
        await expect(h2).to_have_attribute('data-dc-rest', '')
        await expect(pg.locator('.mwhere')).to_have_text('kind-slides · 0.0 s · 落定')
        check('a scene opens on its first moment, drawn landed like a page', True)
        hx, hy, _ = await stage_point(pg, 'section#kind-slides h2')
        await pg.mouse.click(hx, hy)
        await expect(pg.locator('.mfmt-where')).to_contain_text('所有尺寸')
        await expect(pg.locator('.prompt .target')).to_contain_text('Slides')
        check('a scene takes clicks like a slide', True)

        await pg.mouse.dblclick(hx, hy)
        await pg.keyboard.press('ControlOrMeta+a')
        await pg.keyboard.type('Decks')
        await pg.keyboard.press('ControlOrMeta+Enter')
        await expect(h2).to_have_text('Decks')
        await pg.wait_for_timeout(600)
        check('double-click retypes text into the scene file', '>Decks</h2>' in read('scenes/kind-slides.html'))

        # scene clips reorder by dragging, and one undo puts the order back
        order0 = json.loads(read('motion.json'))['order']
        first = pg.locator('.mscene').first
        sid = order0[0]
        if len(order0) > 1:
            last = pg.locator('.mscene').last
            srcbox, dstbox = await first.bounding_box(), await last.bounding_box()
            await pg.mouse.move(srcbox['x'] + srcbox['width'] / 2, srcbox['y'] + srcbox['height'] / 2)
            await pg.mouse.down()
            await pg.mouse.move(dstbox['x'] + dstbox['width'] / 2, dstbox['y'] + dstbox['height'] / 2, steps=8)
            await pg.mouse.up()
            ok = await _wait_for(lambda: json.loads(read('motion.json'))['order'][-1] == sid)
            diag = await pg.evaluate("""([x, y]) => { const e = document.elementFromPoint(x, y); return { tag: e?.tagName, scene: e?.closest?.('[data-scene-id]')?.getAttribute('data-scene-id') }; }""", [dstbox['x'] + dstbox['width'] / 2, dstbox['y'] + dstbox['height'] / 2])
            check('dragging a scene clip to the end reorders motion.json', ok, f"{json.loads(read('motion.json'))['order']} diag={diag}")
            await pg.keyboard.press('Control+z')
            ok = await _wait_for(lambda: json.loads(read('motion.json'))['order'] == order0)
            check('one undo puts the scene clip back', ok, str(json.loads(read('motion.json'))['order']))
            await pg.wait_for_timeout(400)

        hx, hy, _ = await stage_point(pg, 'section#kind-slides h2')
        hx, hy, _ = await stage_point(pg, 'section#kind-slides h2')
        await pg.mouse.click(hx, hy)
        await expect(pg.locator('.mlane.sel')).to_have_count(1)
        await pg.wait_for_timeout(400)
        x, y, hw = await stage_point(pg, 'section#kind-slides h2', 1.0, 0.5)
        await pg.mouse.move(x, y)
        await pg.mouse.down()
        await pg.mouse.move(x - 40, y, steps=4)
        await pg.mouse.move(x - 80, y, steps=4)
        await pg.mouse.up()
        await pg.wait_for_timeout(600)
        src = read('scenes/kind-slides.html')
        h2src = src[src.index('<h2'):src.index('</h2>')]
        check('the right handle resizes an element and writes its width', 'width:' in h2src.split('data-tall')[0], h2src[:200])

        # the tall format: style edits go to data-tall, the shared style stays
        await pg.locator('.mseg button', has_text='tall').click()
        await expect(pg.locator('.mfmt-where')).to_contain_text('仅 tall')
        size = pg.locator('input[aria-label="字号"]')
        await size.fill('90')
        await size.press('Enter')
        await pg.wait_for_timeout(600)
        src = read('scenes/kind-slides.html')
        h2src = src[src.index('<h2'):src.index('</h2>')]
        check('in the tall format a style change goes to data-tall only', 'data-tall="font-size:90px' in h2src and 'font-size:112px' in h2src, h2src[:300])
        await pg.locator('.mover .chip', has_text='font-size').click()
        await pg.wait_for_timeout(600)
        src = read('scenes/kind-slides.html')
        h2src = src[src.index('<h2'):src.index('</h2>')]
        check('"use the shared value" drops the override', 'font-size:90px' not in h2src and 'font-size:104px' not in h2src, h2src[:300])
        await pg.locator('.mseg button', has_text='wide').click()

        # at a time: off-screen elements take no clicks; a selected one is drawn landed
        await pg.locator('.mscene', has_text='kind-slides').click()
        scrub = pg.locator('.mscrub')
        # the scene opens on its start (played at 1.5×)
        start = int(await scrub.get_attribute('value')) * 1.5
        at = lambda ms: str(round((start + ms) / 1.5))
        await pg.keyboard.press('Escape')
        await scrub.fill(at(100))
        await expect(h2).to_have_attribute('data-dc-off', '')
        check('before it enters, an element takes no clicks', True)
        await scrub.fill(at(600))
        await expect(h2).not_to_have_attribute('data-dc-off', '')
        mid = float(await h2.evaluate('e => getComputedStyle(e).opacity'))
        hx, hy, _ = await stage_point(pg, 'section#kind-slides h2')
        await pg.mouse.click(hx, hy)
        await expect(h2).to_have_attribute('data-dc-rest', '')
        rest = float(await h2.evaluate('e => getComputedStyle(e).opacity'))
        check('selected mid-entrance, an element is drawn landed', mid < 0.99 and rest == 1, f'{mid} {rest}')
        await expect(pg.locator('.lr.away').first).to_be_visible()
        check('layers fade what is not on screen yet', 'S 入场' in (await pg.locator('.lr.away .rt').first.inner_text()).upper().replace('MS', 'S'))
        # the frame marks the element as soon as it is clicked; wait for the editor to have the selection too,
        # or Escape can land before it and the selection comes back after
        await expect(pg.locator('.lr[aria-selected="true"]')).to_have_count(1)
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.lr[aria-selected="true"]')).to_have_count(0)

        # sizes set by hand
        await pg.locator('.mstage').click(position={'x': 5, 'y': 5})
        await pg.locator('button', has_text='添加尺寸').click()
        await pg.locator('.maddfmt .szcat[data-group="social"]').click()
        await pg.locator('.maddfmt .szopt[data-size="square"]').click()
        await pg.locator('.maddfmt button.primary').click()
        await expect(pg.locator('.mseg button', has_text='square')).to_have_count(1)
        await pg.wait_for_timeout(500)
        check('a size added in the panel lands in motion.json', '"square"' in read('motion.json'))
        await pg.locator('input[aria-label="square 宽"]').fill('1200')
        await pg.locator('input[aria-label="square 宽"]').press('Enter')
        await pg.wait_for_timeout(500)
        check('a size is edited by hand', '1200' in read('motion.json'))
        await pg.locator('button[aria-label="删除尺寸 square"]').click()
        await expect(pg.locator('.mseg button', has_text='square')).to_have_count(0)
        await pg.wait_for_timeout(1500)
        check('a size is removed', '"square"' not in read('motion.json'))
        # one Undo in the toast brings the size back whole (its overrides and motion.json), the primary has no ×
        await pg.locator('.toast-act').click()
        await expect(pg.locator('.mseg button', has_text='square')).to_have_count(1)
        await pg.wait_for_timeout(1500)
        check('Undo in the toast brings the size back', '"square"' in read('motion.json'))
        check('the main size has no delete button', await pg.locator('button[aria-label^="删除尺寸"]').count() == len(json.loads(read('motion.json'))['formats']) - 1 and await pg.locator('button[aria-label="删除尺寸 wide"]').count() == 0)
        await pg.locator('button[aria-label="删除尺寸 square"]').click()
        await expect(pg.locator('.mseg button', has_text='square')).to_have_count(0)
        await pg.wait_for_timeout(500)

        # --- formats and speed --------------------------------------------------------------------------
        await pg.locator('.mseg button', has_text='tall').click()
        await expect(pg).to_have_url(BASE + '/?p=tingly-design-motion&f=tall')
        box = await pg.locator('.medit .sframe').bounding_box()
        check('the tall format plays standing up', box and box['height'] > box['width'], str(box))
        # the speed is the piece's own, saved in motion.json: a preset in the bar or any value in the panel
        total = lambda t: float(re.search(r'/\s*([\d.]+)', t).group(1))
        at_project = total(await pg.locator('.mtime').inner_text())
        project_speed = float(re.search(r'"speed":\s*([\d.]+)', read('motion.json')).group(1))
        await pg.locator('.mspeed select').select_option('1')
        await expect(pg.locator('.mtime')).not_to_contain_text(f'/ {at_project}')
        await pg.wait_for_timeout(1200)
        at_one = total(await pg.locator('.mtime').inner_text())
        check('a speed picked in the bar changes the length and is saved (1× leaves no key)', abs(at_one - at_project * project_speed) < 0.2 and '"speed"' not in read('motion.json'), f'{at_project} → {at_one} at {project_speed}×')
        field = pg.locator('.inp input[aria-label="速度"]')
        await field.fill('1.3')
        await field.press('Enter')
        await expect(pg.locator('.mspeed select')).to_have_value('1.3')
        await pg.wait_for_timeout(1500)
        at_free = total(await pg.locator('.mtime').inner_text())
        check('any speed typed in the panel is saved and offered in the bar', '"speed": 1.3' in read('motion.json') and abs(at_free - at_one / 1.3) < 0.2, f'{at_one} → {at_free}')
        await field.fill('9')
        await field.press('Enter')
        await pg.wait_for_timeout(500)
        check('a speed out of range changes nothing and the field goes back', '"speed": 1.3' in read('motion.json') and await field.input_value() == '1.3')
        await field.focus()
        await field.press('ArrowUp')
        await pg.wait_for_timeout(500)
        check('arrow keys step the speed by a quarter', '"speed": 1.55' in read('motion.json'))
        await pg.screenshot(path=OUT + 'motion-tall.png')

        # --- notes: on the piece and on a scene ---------------------------------------------------------
        await pg.goto(BASE + '/?p=tingly-design-motion')
        await expect(pg.locator('.mtime')).to_contain_text(re.compile(r'/ \d+\.\d'))
        await pg.locator('.mscene').nth(1).click()
        await pg.locator('[data-notes-toggle]').click()
        await pg.locator('.mnotes textarea').first.fill('For the launch page. Upbeat, no voice-over.')
        await pg.locator('.mnotes textarea').nth(1).fill('Open on the logo, hold it a beat.')
        await pg.locator('.mnotes textarea').nth(1).blur()
        await asyncio.sleep(1.2)
        check('a note on the piece is saved in motion.json', 'For the launch page' in read('motion.json'))
        sid = await pg.locator('.mnotes label span').nth(1).inner_text()
        scene_id = sid.replace('场景', '').strip()
        check('a note on a scene is the scene\'s last child, an aside', re.search(r'<aside>Open on the logo[^<]*</aside>\s*</section>', read(f'scenes/{scene_id}.html')) is not None)
        check('the scene\'s clip carries a dot', await pg.locator('.mscene.on .mnotedot').count() == 1)
        await pg.screenshot(path=OUT + 'motion-notes.png')
        await pg.locator('.mnotes textarea').nth(1).fill('')
        await pg.locator('.mnotes textarea').nth(1).blur()
        await asyncio.sleep(1.0)
        check('emptying a note removes it', '<aside' not in read(f'scenes/{scene_id}.html'))

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    restore()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed: raise SystemExit(1)

asyncio.run(main())
