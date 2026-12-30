"""The motion editor's Effects tab (`.design/motion-effects-catalog.md`): the built-in recipes, the project's own
`effects/` and the person's saved ones in one searchable list; a recipe's parameters as fields; Apply putting it on the
selected elements as plain attributes, one undo; "Save to my effects" from a row's menu (only when `DC_EFFECTS_DIR` points
the server away from the real home folder). Works on a scratch piece it writes itself (`projects/zz-motion-effects`) and
removes after; English and Chinese. Run with `pnpm dev` up: python3 e2e/motion_effects.py  (or `pnpm e2e motion_effects`)."""
import asyncio, json, os, re, shutil
from playwright.async_api import async_playwright, expect
from common import checker
from common import wait_for as _wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-motion-effects'
DIR = os.path.join(REPO, 'projects', NAME)
SHOTS = os.environ.get('DC_SHOTS')
MINE = os.environ.get('DC_EFFECTS_DIR')

MOTION = {'v': 1, 'title': 'Effects', 'formats': {'wide': {'size': [1920, 1080]}}, 'fps': 30, 'order': ['intro'], 'audio': []}
INTRO = """<section id="intro" data-duration="5s" style="background:#f7f7f4;color:#16181d;font-family:Arial, sans-serif">
<h1 id="title" style="position:absolute;left:120px;top:100px;width:1200px;height:110px;margin:0;font-size:96px;line-height:110px">Three plans</h1>
<div id="c1" style="position:absolute;left:120px;top:320px;width:300px;height:300px;background:#ffffff"></div>
<div id="c2" style="position:absolute;left:480px;top:320px;width:300px;height:300px;background:#ffffff"></div>
<div id="c3" style="position:absolute;left:840px;top:320px;width:300px;height:300px;background:#ffffff"></div>
<aside>Cards.</aside>
</section>
"""
RECIPE = {'summary': 'items lift in one after another', 'roles': [{'name': 'items', 'many': True, 'note': 'the items'}],
          'params': {'each': {'type': 'ms', 'default': 100, 'min': 20, 'max': 1000, 'note': 'gap'}},
          'ops': [{'$each': 'items', 'do': {'op': 'setEntrance', 'target': '$item', 'preset': 'rise', 'duration': 500}},
                  {'op': 'stagger', 'targets': '$items', 'each': '$each', 'start': 200}, {'op': 'markRecipe', 'target': {'$first': 'items'}}]}
BOARD = """<!doctype html><html><head><title>Pulse ring</title><meta name="keywords" content="ring, pulse"></head><body><x-dc><div style="width:800px;height:400px;background:{{bg}}"></div></x-dc>
<script type="text/x-dc" data-dc-script data-props='{"c":{"editor":"color","default":"#2563eb"},"$time":{"loop":"2s","still":"500ms"},"$preview":{"width":800,"height":400}}'>
class Component extends DCLogic { renderVals(){ const t=(this.props.time??0)%2000; return {bg:'hsl('+Math.round(t/2000*360)+',70%,50%)'}; } }
</script></body></html>
"""

check, results = checker()


def setup():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(os.path.join(DIR, 'scenes'))
    os.makedirs(os.path.join(DIR, 'effects'))
    json.dump(MOTION, open(os.path.join(DIR, 'motion.json'), 'w'), indent=2)
    open(os.path.join(DIR, 'scenes/intro.html'), 'w').write(INTRO)
    open(os.path.join(DIR, 'effects/lift-in.recipe.json'), 'w').write(json.dumps(RECIPE))
    open(os.path.join(DIR, 'effects/pulse-ring.dc.html'), 'w').write(BOARD)


def scene():
    return open(os.path.join(DIR, 'scenes/intro.html')).read()


async def select(pg, ids):
    await pg.evaluate("""([ids, src]) => {
        const file = 'scenes/intro.html';
        const tags = [...src.matchAll(/<([a-z0-9]+)([^>]*)>/g)].filter((m) => !m[0].startsWith('</'));
        const sel = ids.map((id) => ({ kind: 'el', file, tid: tags.findIndex((m) => m[2].includes(`id="${id}"`)) }));
        window.__dc.setState({ selected: sel, selection: sel[sel.length - 1] });
    }""", [ids, scene()])


async def run_lang(pg, lang):
    en = lang == 'en'
    L = (lambda e, z: e if en else z)
    setup()
    await pg.goto(BASE + f'/?p={NAME}&lang={lang}&theme=light')
    await expect(pg.locator('.mtimeline')).to_be_visible(timeout=30000)
    await pg.get_by_role('tab', name=L('Effects', '效果')).click()
    await expect(pg.locator('.fxrow').first).to_be_visible(timeout=15000)
    await expect(pg.locator('.fxrow .fxname b', has_text='pulse-ring').first).to_be_visible(timeout=15000)
    names = await pg.locator('.fxrow .fxname b').all_inner_texts()
    check(f'[{lang}] the list holds built-in recipes, the project recipe and the project board', all(n in names for n in ('stagger-rise', 'scramble', 'typewriter', 'lift-in', 'pulse-ring')), names)
    await pg.locator('.fxsearch').fill('scramble')
    await pg.wait_for_timeout(300)
    names = await pg.locator('.fxrow .fxname b').all_inner_texts()
    check(f'[{lang}] search narrows it to what matches', names == ['scramble'], names)
    await pg.locator('.fxsearch').fill('')
    await pg.get_by_role('button', name=L('This project', '本项目')).click()
    names = await pg.locator('.fxrow .fxname b').all_inner_texts()
    check(f'[{lang}] the "this project" filter shows only the project\'s own', sorted(names) == ['lift-in', 'pulse-ring'], names)
    await pg.get_by_role('button', name=L('All', '全部'), exact=True).click()
    # a recipe's parameters are fields; Apply needs a selection
    await pg.locator('.fxrow', has=pg.locator('.fxname b', has_text='stagger-rise')).locator('.fxname').click()
    apply = pg.locator('.fxapply')
    await expect(apply).to_be_visible()
    check(f'[{lang}] Apply waits for a selection', await apply.is_disabled())
    check(f'[{lang}] the parameters become fields', await pg.locator('.fxfield').count() == 5, await pg.locator('.fxfield').count())
    await pg.locator('.fxfield', has_text='each').locator('input').fill('150')
    await select(pg, ['c1', 'c2', 'c3'])
    await expect(apply).to_be_enabled()
    await pg.locator('.fxrow').first.scroll_into_view_if_needed()
    await pg.locator('.fxrow.open').scroll_into_view_if_needed()
    await pg.wait_for_timeout(300)
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
    await pg.screenshot(path=OUT + f'motion-effects-{lang}.png')
    if SHOTS:
        shutil.copy(OUT + f'motion-effects-{lang}.png', os.path.join(SHOTS, f'motion-effects-{lang}.png'))
    await apply.click()
    ok = await _wait_for(lambda: 'data-stagger="150ms' in scene() or 'data-recipe="stagger-rise' in scene())
    src = scene()
    check(f'[{lang}] Apply writes the recipe as plain attributes with its note', ok and 'data-recipe="stagger-rise; each:150' in src, src[:900])
    await pg.locator('.mtimeline').click(position={'x': 24, 'y': 3})  # its own top margin, clear of the 12px rounded corner
    await pg.keyboard.press('ControlOrMeta+z')
    ok = await _wait_for(lambda: 'data-recipe' not in scene())
    check(f'[{lang}] one undo takes it all back', ok, scene()[:600])
    # the project's own recipe applies by name too
    await select(pg, ['c1', 'c2'])
    await pg.locator('.fxrow', has=pg.locator('.fxname b', has_text='lift-in')).locator('.fxname').click()
    await pg.locator('.fxapply').click()
    ok = await _wait_for(lambda: 'data-recipe="lift-in' in scene())
    check(f'[{lang}] a project recipe applies from the list', ok, scene()[:600])
    if en and MINE:
        await pg.get_by_role('button', name='This project').click()
        await pg.locator('.fxrow', has=pg.locator('.fxname b', has_text='pulse-ring')).locator('button.more').click()
        await pg.wait_for_timeout(500)
        await pg.screenshot(path=OUT + 'motion-effects-menu.png')
        await pg.get_by_text('Save to my effects', exact=True).click()
        ok = await _wait_for(lambda: os.path.exists(os.path.join(MINE, 'pulse-ring.dc.html')))
        check('"Save to my effects" copies the board to the person\'s folder', ok)
    elif en:
        print('SKIP save to my effects: DC_EFFECTS_DIR is not set, the server would write to the real home folder')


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
