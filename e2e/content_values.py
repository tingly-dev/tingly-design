"""End-to-end checks for the Content tab (.design/content-i18n.md §12): on a canvas it lists every artboard's template values with their uses and problems (a value nothing reads, a hole nothing fills, including one only the runtime can see), searches, filters to the problems, edits a value with undo, declares a missing one, removes an unused one and shows a use on the canvas; in a deck and a motion piece it lists what an artboard embed sets, resets a value to the artboard's and drops a name the artboard does not declare. Run with `pnpm dev` up: python3 e2e/content_values.py"""
import os, asyncio, json, shutil
from playwright.async_api import async_playwright, expect
from common import wait_for as _wait_for, capture
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out')
SHOTS = os.environ.get('DC_SHOTS')
CHROME = os.environ.get('DC_CHROME')
CANVAS = 'e2e-content-canvas'
DECK = 'e2e-content-deck'
MOTION = 'e2e-content-motion'
CDIR = os.path.join(REPO, 'projects', CANVAS)
DDIR = os.path.join(REPO, 'projects', DECK)
MDIR = os.path.join(REPO, 'projects', MOTION)

# accent and heading are passed on; promo is declared but the script does not pass it (only the
# runtime sees it draw blank); subtitel is declared nowhere; spare is read by nothing
CARD = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Card</title></head>
<body>
<x-dc>
<div style="width:400px;height:240px;box-sizing:border-box;padding:24px;background:#ffffff;color:{{accent}}"><h2 style="margin:0">{{heading}}</h2><p style="margin:0">{{subtitel}}</p><p style="margin:0">{{promo}}</p></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"accent":{"editor":"color","default":"#2f6fed"},"heading":{"default":"Hello"},"spare":{"default":"x"},"promo":{"default":"Sale"},"$preview":{"width":400,"height":240}}'>
class Component extends DCLogic {
  renderVals() { return { accent: this.props.accent, heading: this.props.heading }; }
}
</script>
</body>
</html>
"""
ADOPT = 'e2e-content-adopted'
ADIR = os.path.join(REPO, 'projects', ADOPT)
ADOPTED_CARD = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Card</title></head>
<body>
<x-dc>
<div style="width:400px;height:240px;box-sizing:border-box;padding:24px;background:#ffffff;color:{{accent}}"><h1 data-t="card.title" style="margin:0"></h1></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"accent":{"editor":"color","key":"card.accent"},"$preview":{"width":400,"height":240}}'>
class Component extends DCLogic {
  renderVals() { return { accent: this.props.accent }; }
}
</script>
</body>
</html>
"""
ADOPTED = {'v': 1, 'source': 'en', 'locales': ['en'], 'keys': {'card.accent': {'value': '#e8590c'}, 'card.title': {'en': 'Ship <b>faster</b>'}}}
EMBED = 'uploads/c-Card/Card.dc.html'
TAG = f"""<x-embed src="{EMBED}" data-props='{{"accent":"#ff0000","ghost":1}}' style="position:absolute;left:100px;top:100px;width:400px;height:240px"></x-embed>"""


def write(dir, files):
    shutil.rmtree(dir, ignore_errors=True)
    for f, s in files.items():
        os.makedirs(os.path.dirname(os.path.join(dir, f)), exist_ok=True)
        open(os.path.join(dir, f), 'w', encoding='utf-8').write(s)


def src(dir, f): return open(os.path.join(dir, f), encoding='utf-8').read()


async def wait_for(pred, timeout=6.0):
    return await _wait_for(pred, timeout)

check, results = checker()


async def main():
    write(CDIR, {'Card.dc.html': CARD, 'canvas.json': json.dumps({'v': 3, 'title': 'Values', 'boards': {'Card.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 240, 'title': 'Card'}}, 'order': ['Card.dc.html'], 'notes': {}, 'pages': [], 'designSystems': []})})
    write(DDIR, {'deck.json': json.dumps({'v': 1, 'title': 'Deck', 'order': ['cover']}), 'slides/cover.html': f'<section id="cover" style="width:1920px;height:1080px;background:#ffffff">{TAG}</section>\n', EMBED: CARD})
    write(MDIR, {'motion.json': json.dumps({'v': 1, 'title': 'Piece', 'formats': {'wide': {'size': [1280, 720]}}, 'order': ['one']}), 'scenes/one.html': f'<section id="one" data-duration="3s" style="background:#ffffff">{TAG.replace("<x-embed ", "<x-embed data-seek ")}</section>\n', EMBED: CARD})
    errs = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))

            # ---------------------------------------------------------------- canvas
            await pg.goto(BASE + f'/?p={CANVAS}&theme=light')
            tab = pg.locator('.panel [data-tab="content"]')
            await expect(tab).to_have_count(1, timeout=15000)
            await tab.click()
            pane = pg.locator('.panel .content-pane')
            rows = pane.locator('.crow')
            await expect(rows).to_have_count(5)
            check('the Content tab lists every declared value and the undeclared hole', [await rows.nth(i).get_attribute('data-row') for i in range(5)] == [
                'prop:Card.dc.html#accent', 'prop:Card.dc.html#heading', 'prop:Card.dc.html#spare', 'prop:Card.dc.html#promo', 'prop:Card.dc.html#subtitel'])
            problems = pane.locator('.seg button').nth(1)
            try:
                await expect(problems).to_have_text('3 problems', timeout=10000)
                check('the runtime reports the value its script does not pass on', True)
            except AssertionError:
                check('the runtime reports the value its script does not pass on', False, await problems.inner_text() if await problems.count() else 'no filter')
            check('an unused value says so', await pane.locator('[data-row="prop:Card.dc.html#spare"] [data-problem="unused"]').count() == 1)
            check('a hole with no value says so', await pane.locator('[data-row="prop:Card.dc.html#subtitel"] [data-problem="missing"]').count() == 1)
            check('so does a declared value the script never passes', await pane.locator('[data-row="prop:Card.dc.html#promo"] [data-problem="missing"]').count() == 1)
            os.makedirs(OUT, exist_ok=True)
            await capture(pg, os.path.join(OUT, 'content-values-canvas-en-light.png'), SHOTS)

            await problems.click()
            check('the problems filter keeps only rows with a problem', await rows.count() == 3)
            await pane.locator('.seg button').nth(0).click()
            await pane.locator('input[type=search]').fill('head')
            check('search finds by name', await rows.count() == 1)
            await pane.locator('input[type=search]').fill('#2f6f')
            check('and by value', await rows.count() == 1 and await rows.first.get_attribute('data-row') == 'prop:Card.dc.html#accent')
            await pane.locator('input[type=search]').fill('')

            await pane.locator('input[aria-label="heading"]').fill('Hi there')
            await pane.locator('input[aria-label="heading"]').press('Enter')
            check('editing a value writes its default', await wait_for(lambda: '"heading":{"default":"Hi there"}' in src(CDIR, 'Card.dc.html')))
            await expect(pg.frame_locator('[data-board="Card.dc.html"] iframe').locator('h2')).to_have_text('Hi there')
            check('the artboard shows it', True)
            await pg.evaluate('document.activeElement && document.activeElement.blur()')
            await pg.locator('body').press('Control+z')
            check('the edit can be undone', await wait_for(lambda: '"heading":{"default":"Hello"}' in src(CDIR, 'Card.dc.html')))

            await pane.locator('[data-row="prop:Card.dc.html#subtitel"]').get_by_role('button', name='Declare it').click()
            check('a missing value is declared in the artboard', await wait_for(lambda: '"subtitel":{"default":""}' in src(CDIR, 'Card.dc.html')))
            await pane.locator('[data-row="prop:Card.dc.html#spare"]').get_by_role('button', name='Remove spare from the artboard').click()
            check('an unused value is removed', await wait_for(lambda: '"spare"' not in src(CDIR, 'Card.dc.html')))

            accent = pane.locator('[data-row="prop:Card.dc.html#accent"]')
            await accent.get_by_role('button', name='Where accent is used').click()
            refs = accent.locator('.crefs button')
            check('the uses list the hole and the script line', await refs.count() == 2 and 'Drawn in <div>' in await refs.nth(0).inner_text())
            await refs.nth(0).click()
            sel = await pg.evaluate('(() => { const s = window.__dc.getState().selection; return s && s.kind + ":" + s.file + ":" + s.tid })()')
            check('a use selects the element it is drawn in', sel == 'el:Card.dc.html:0', sel)

            # the same tab in Chinese, for the screenshots
            zh = await ctx.new_page()
            await zh.goto(BASE + f'/?p={CANVAS}&theme=light&lang=zh')
            await zh.locator('.panel [data-tab="content"]').click()
            await expect(zh.locator('.panel .content-pane .crow')).to_have_count(4, timeout=15000)
            await zh.wait_for_timeout(800)
            await capture(zh, os.path.join(OUT, 'content-values-canvas-zh-light.png'), SHOTS)
            await zh.close()

            check('a single-language canvas never gets a content.json', not os.path.exists(os.path.join(CDIR, 'content.json')))

            # ---------------------------------------------------------------- slides
            await pg.goto(BASE + f'/?p={DECK}&theme=light')
            await expect(pg.locator('.panel [data-tab="content"]')).to_have_count(1, timeout=15000)
            await pg.locator('.panel [data-tab="content"]').click()
            pane = pg.locator('.panel .content-pane')
            await expect(pane.locator('.crow')).to_have_count(5)
            check('a deck lists what its embed sets, the artboard values included', await pane.locator('[data-row="embed:slides/cover.html#0/heading"]').count() == 1)
            check('a name the artboard does not take is a problem', await pane.locator('[data-row="embed:slides/cover.html#0/ghost"] [data-problem="embed-unknown"]').count() == 1)
            await capture(pg, os.path.join(OUT, 'content-values-slides-en-light.png'), SHOTS)
            await pane.locator('[data-row="embed:slides/cover.html#0/ghost"]').get_by_role('button', name='Drop it from the embed').click()
            check('dropping it rewrites the embed', await wait_for(lambda: 'ghost' not in src(DDIR, 'slides/cover.html')))
            await pane.locator('[data-row="embed:slides/cover.html#0/accent"]').get_by_role('button', name='Set here').click()
            check('a value set here goes back to the artboard\'s', await wait_for(lambda: 'data-props' not in src(DDIR, 'slides/cover.html')))

            # ---------------------------------------------------------------- motion
            await pg.goto(BASE + f'/?p={MOTION}&theme=light')
            await expect(pg.locator('.panel [data-tab="content"]')).to_have_count(1, timeout=15000)
            await pg.locator('.panel [data-tab="content"]').click()
            await expect(pg.locator('.panel .content-pane .crow')).to_have_count(5)
            check('a motion scene\'s embed is listed the same way', await pg.locator('.panel .content-pane [data-row="embed:scenes/one.html#0/accent"]').count() == 1)
            # ---------------------------------------------------------------- an adopted canvas and deck
            write(ADIR, {'Card.dc.html': ADOPTED_CARD, 'canvas.json': json.dumps({'v': 3, 'title': 'Adopted', 'boards': {'Card.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 240, 'title': 'Card'}}, 'order': ['Card.dc.html'], 'notes': {}, 'pages': [], 'designSystems': []}), 'content.json': json.dumps(ADOPTED)})
            await pg.goto(BASE + f'/?p={ADOPT}&theme=light')
            h1 = pg.frame_locator('[data-board="Card.dc.html"] iframe').locator('h1')
            await expect(h1).to_have_text('Ship faster', timeout=15000)
            check('an adopted artboard draws its words from content.json', await h1.inner_html() == 'Ship <b>faster</b>')
            await expect(h1.locator('xpath=..')).to_have_css('color', 'rgb(232, 89, 12)')
            check('and its keyed value', True)
            await pg.locator('.panel [data-tab="content"]').click()
            pane = pg.locator('.panel .content-pane')
            await expect(pane.locator('[data-row="key:card.title"]')).to_have_count(1)
            check('the Content tab lists the keys', await pane.locator('[data-row="key:card.accent"]').count() == 1)
            await capture(pg, os.path.join(OUT, 'content-values-adopted-en-light.png'), SHOTS)
            title = pane.locator('[data-row="key:card.title"] input')
            await title.fill('Ship sooner')
            await title.press('Enter')
            check('editing a key writes content.json only', await wait_for(lambda: json.loads(src(ADIR, 'content.json'))['keys']['card.title'] == {'en': 'Ship sooner'} and 'Ship' not in src(ADIR, 'Card.dc.html')))
            await expect(h1).to_have_text('Ship sooner')
            check('the artboard shows it', True)
            await pg.evaluate('document.activeElement && document.activeElement.blur()')
            await pg.locator('body').press('Control+z')
            check('and it undoes', await wait_for(lambda: json.loads(src(ADIR, 'content.json'))['keys']['card.title'] == {'en': 'Ship <b>faster</b>'}))

            write(DDIR, {'deck.json': json.dumps({'v': 1, 'title': 'Deck', 'order': ['cover']}), 'slides/cover.html': '<section id="cover" style="width:1920px;height:1080px;background:#ffffff"><h1 data-t="cover.title" style="margin:0;font-size:96px"></h1></section>\n', 'content.json': json.dumps({'v': 1, 'source': 'en', 'locales': ['en'], 'keys': {'cover.title': {'en': 'Hello deck'}}})})
            await pg.goto(BASE + f'/?p={DECK}&theme=light')
            stage = pg.frame_locator('.sframe.f-stage iframe').locator('h1')
            try:
                await expect(stage).to_have_text('Hello deck', timeout=15000)
                check('an adopted slide draws its words from content.json', True)
            except AssertionError:
                check('an adopted slide draws its words from content.json', False)

            write(MDIR, {'motion.json': json.dumps({'v': 1, 'title': 'Piece', 'formats': {'wide': {'size': [1280, 720]}}, 'order': ['one']}), 'scenes/one.html': '<section id="one" data-duration="3s" style="background:#ffffff"><h1 data-t="one.title" style="position:absolute;left:100px;top:100px;margin:0"></h1></section>\n', 'content.json': json.dumps({'v': 1, 'source': 'en', 'locales': ['en'], 'keys': {'one.title': {'en': 'Hello motion'}}})})
            await pg.goto(BASE + f'/?p={MOTION}&theme=light')
            try:
                await expect(pg.frame_locator('.medit iframe').locator('section#one h1')).to_have_text('Hello motion', timeout=15000)
                check('an adopted motion scene draws its words from content.json', True)
            except AssertionError:
                check('an adopted motion scene draws its words from content.json', False)
            await b.close()
        bad = [n for n, ok in results if not ok]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed' + (f'; errors: {errs[:3]}' if errs else ''))
        raise SystemExit(1 if bad or errs else 0)
    finally:
        for d in (CDIR, DDIR, MDIR, ADIR): shutil.rmtree(d, ignore_errors=True)

asyncio.run(main())
