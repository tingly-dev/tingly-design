"""The music's beat grid on the motion timeline (`.design/motion-beats.md`, `.design/motion-enhancement-2026-12.md` §6):
a piece whose motion.json carries a beat grid draws beats, numbered bar lines and the sections on the ruler,
and a dragged keyframe lands on the nearest beat (Alt drags free). A piece with no grid draws none.
Works on a scratch piece it writes itself (`projects/zz-motion-grid`) and removes after; English and Chinese.
Run with `pnpm dev` up: python3 e2e/motion_grid.py  (or `pnpm e2e motion_grid`)."""
import asyncio, json, os, re, shutil
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-motion-grid'
DIR = os.path.join(REPO, 'projects', NAME)
SHOTS = os.environ.get('DC_SHOTS')

GRID = {'bpm': 120, 'beats': [i * 500 for i in range(16)], 'downbeats': [0, 2000, 4000, 6000], 'sections': [{'name': 'chorus', 'at': 4000}]}
MOTION = {'v': 1, 'title': 'Grid', 'formats': {'wide': {'size': [1920, 1080]}}, 'fps': 30, 'order': ['intro'], 'audio': [], 'grid': GRID}
INTRO = """<section id="intro" data-duration="8s" style="background:#f7f7f4;color:#16181d;font-family:Arial, sans-serif">
<h1 id="title" data-in="rise 500ms @0.1s" style="position:absolute;left:120px;top:100px;width:1200px;height:110px;margin:0;font-size:96px;line-height:110px">Grid</h1>
<div id="dot" data-keys="x: 0@0 300@2s 600@5s" style="position:absolute;left:160px;top:820px;width:80px;height:80px;background:#3b5bdb;border-radius:40px"></div>
<aside>A dot.</aside>
</section>
"""

check, results = checker()


def setup(grid=True):
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'scenes'))
    m = dict(MOTION)
    if not grid:
        m.pop('grid')
    json.dump(m, open(os.path.join(DIR, 'motion.json'), 'w'), indent=2)
    open(os.path.join(DIR, 'scenes/intro.html'), 'w').write(INTRO)


def keys():
    m = re.search(r'id="dot"[^>]*data-keys="([^"]*)"', open(os.path.join(DIR, 'scenes/intro.html')).read())
    return m.group(1) if m else ''


async def drag_key(pg, index, to_ms, alt):
    """Drag the dot's x-track diamond `index` to the scene time `to_ms` on the ruler."""
    key = pg.locator('.mkey').nth(index)
    box = await key.bounding_box()
    axis = await pg.locator('.maxis').bounding_box()
    # the axis spans the whole piece (8 s)
    x = axis['x'] + axis['width'] * (to_ms / 8000)
    y = box['y'] + box['height'] / 2
    await pg.mouse.move(box['x'] + box['width'] / 2, y)
    if alt:
        await pg.keyboard.down('Alt')
    await pg.mouse.down()
    await pg.mouse.move(x, y, steps=8)
    await pg.mouse.up()
    if alt:
        await pg.keyboard.up('Alt')


async def run_lang(pg, lang):
    en = lang == 'en'
    setup(True)
    await pg.goto(BASE + f'/?p={NAME}&lang={lang}&theme=light')
    await expect(pg.locator('.mruler').first).to_be_visible(timeout=30000)
    await expect(pg.locator('.mruler b.mgt.bar').first).to_be_visible(timeout=20000)
    bars = await pg.locator('.mruler b.mgt.bar').count()
    beats = await pg.locator('.mruler b.mgt.beat').count()
    sections = await pg.locator('.mruler b.mgt.section').all_inner_texts()
    nums = await pg.locator('.mruler b.mgt.bar span').all_inner_texts()
    check(f'[{lang}] four bar lines, twelve beats and the chorus flag are drawn', bars == 4 and beats == 12 and sections == ['chorus'], (bars, beats, sections))
    check(f'[{lang}] bar lines are numbered from 1', nums == ['1', '2', '3', '4'], nums)
    title = await pg.locator('.mruler b.mgt.bar').nth(1).get_attribute('title')
    check(f'[{lang}] a bar line says which bar it is', ('Bar 2' if en else '第 2 小节') == title, title)
    await pg.screenshot(path=OUT + f'motion-grid-ruler-{lang}.png')
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        shutil.copy(OUT + f'motion-grid-ruler-{lang}.png', os.path.join(SHOTS, f'motion-grid-ruler-{lang}.png'))
    if not en:
        return
    # the rows: open them and the dot's tracks
    await pg.locator('.mlanestoggle').click()
    await pg.locator('.mlanelabel .mchev').first.click()
    await expect(pg.locator('.mkey').first).to_be_visible(timeout=10000)
    await drag_key(pg, 1, 3050, alt=False)
    await pg.wait_for_timeout(600)
    check('a dragged key lands on the nearest beat (3 s)', '300@3s' in keys(), keys())
    await pg.screenshot(path=OUT + 'motion-grid-snap-en.png')
    await drag_key(pg, 2, 5230, alt=True)
    await pg.wait_for_timeout(600)
    check('Alt drags free: the key keeps its own time', '600@5s' not in keys() and not re.search(r'600@5(\.5)?s\b', keys()), keys())
    # without a grid nothing is drawn
    setup(False)
    await pg.goto(BASE + f'/?p={NAME}&lang={lang}&theme=light')
    await expect(pg.locator('.mruler').first).to_be_visible(timeout=30000)
    await pg.wait_for_timeout(800)
    check('a piece with no grid draws no beat marks', await pg.locator('.mruler b.mgt').count() == 0)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, headless=True) if CHROME else await p.chromium.launch(headless=True)
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        try:
            for lang in ('en', 'zh'):
                await run_lang(pg, lang)
        finally:
            await b.close()
            shutil.rmtree(DIR, ignore_errors=True)
        check('no page errors', not errors, errors[:3])


asyncio.run(main())
failed = [n for n, ok in results if not ok]
print(f'\n{len(results) - len(failed)}/{len(results)} passed')
raise SystemExit(1 if failed else 0)
