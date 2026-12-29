"""End-to-end checks for a canvas's template values: the right panel's Content tab (there is no Tweaks tab, and Properties does not repeat them) lists every artboard's data-props values grouped by artboard, or only the selected artboard's with a link to the rest; edits write back to that artboard's default and undo, the group name selects the artboard, the groups fold, a name shared by artboards is listed once and set for all in one undo step, and a canvas with no values says how to declare one. Run with `pnpm dev` up: python3 e2e/template_values.py"""
import os, re, asyncio, json, shutil, time
from playwright.async_api import async_playwright, expect
from common import wait_for as _wait_for, capture
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
OUT = os.path.join(REPO, 'e2e', 'out')
SHOTS = os.environ.get('DC_SHOTS')  # a Chromium to use instead of Playwright's own
NAME = 'e2e-template-values'
DIR = os.path.join(REPO, 'projects', NAME)
MAIN = os.path.join(DIR, 'Main.dc.html')


def board(title, props, heading):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<div style="width:400px;height:200px;box-sizing:border-box;padding:24px;background:#ffffff"><h2 style="margin:0;color:{{{{accent}}}}">{{{{heading}}}}</h2></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{props}'>
class Component extends DCLogic {{
  renderVals() {{ return {{ accent: this.props.accent ?? '#2f6fed', heading: this.props.heading ?? '{heading}' }}; }}
}}
</script>
</body>
</html>
"""

COVER = board('Cover', '{"heading":{"default":"Spring launch"},"accent":{"editor":"color","default":"#e8590c"},"dark":{"default":false}}', 'Spring launch')
POSTER = board('Poster', '{"heading":{"default":"Open studio"}}', 'Open studio')
PLAIN = '<!doctype html><html><head><meta charset="utf-8"><title>Plain</title></head><body><x-dc><div style="width:200px;height:100px;background:#fff">Plain</div></x-dc></body></html>'
FILES = {'Cover.dc.html': COVER, 'Poster.dc.html': POSTER, 'Plain.dc.html': PLAIN}
BOARDS = {f: {'x': i * 500, 'y': 0, 'w': 400, 'h': 200} for i, f in enumerate(FILES)}
CANVAS = {'v': 3, 'title': 'Values', 'boards': BOARDS, 'order': list(FILES), 'notes': {}, 'pages': [], 'launch': {'view': 'canvas'}, 'designSystems': []}

def src(f): return open(os.path.join(DIR, f), encoding='utf-8').read()

async def wait_for(pred, timeout=6.0):
    return await _wait_for(pred, timeout)

check, results = checker()
async def main():
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(DIR)
    for f, s in FILES.items(): open(os.path.join(DIR, f), 'w', encoding='utf-8').write(s)
    open(os.path.join(DIR, 'canvas.json'), 'w', encoding='utf-8').write(json.dumps(CANVAS))
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(BASE + f'/?p={NAME}&theme=light')
            await pg.wait_for_timeout(2500)
            content = pg.locator('.panel [data-tab="content"]')
            await expect(content).to_have_count(1, timeout=15000)
            check('the canvas has no Tweaks tab: its values are in Content', await pg.locator('.panel [data-tab="tweaks"]').count() == 0)
            check('nothing selected, Properties no longer repeats the template values', await pg.locator('.panel .tvals').count() == 0 and await pg.get_by_label('Canvas name', exact=True).count() == 1)
            # The tab indicator alone used to change; check the body after real clicks too.
            canvas_name = pg.get_by_label('Canvas name', exact=True)
            sec = pg.locator('.panel .content-pane')
            for tab in ('files', 'content', 'props'):
                button = pg.locator(f'.panel [data-tab="{tab}"]')
                await button.click()
                await expect(button).to_have_attribute('aria-selected', 'true')
                if tab == 'files':
                    # nothing selected: the Files tab opens on the source of the artboard in view
                    await expect(pg.locator('.panel .filestab .fview')).to_have_attribute('data-path', re.compile(r'\.dc\.html$'))
                await expect(sec).to_have_count(1 if tab == 'content' else 0)
                await expect(canvas_name).to_have_count(1 if tab == 'props' else 0)
            check('without selection each inspector tab shows its own content', True)
            await content.click()
            groups = sec.locator('.cgroup')
            check('nothing selected, Content lists every artboard that declares values, none for the plain one', await groups.count() == 2 and await sec.locator('[role=group][aria-label="Plain"]').count() == 0, await groups.count())
            check('groups follow the canvas order', await groups.nth(0).get_attribute('aria-label') == 'Cover' and await groups.nth(1).get_attribute('aria-label') == 'Poster')
            check('the count is in the header', '3 values' in (await groups.nth(0).locator('.tvhead').inner_text()))
            os.makedirs(OUT, exist_ok=True)
            await capture(pg, os.path.join(OUT, 'template-values-all-en-light.png'), SHOTS)
            zh = await ctx.new_page()
            await zh.goto(BASE + f'/?p={NAME}&theme=light&lang=zh')
            await zh.locator('.panel [data-tab="content"]').click()
            await expect(zh.locator('.panel .content-pane .cgroup')).to_have_count(2, timeout=15000)
            check('the tab is 内容 in Chinese, with no 微调 beside it', await zh.locator('.panel [data-tab="content"]').inner_text() == '内容' and await zh.get_by_role('tab', name='微调').count() == 0)
            await zh.wait_for_timeout(600)
            await capture(zh, os.path.join(OUT, 'template-values-all-zh-light.png'), SHOTS)
            await zh.close()

            cover = sec.locator('[role=group][aria-label="Cover"]')
            await cover.locator('input[aria-label="heading"]').fill('Autumn sale')
            await cover.locator('input[aria-label="heading"]').press('Enter')
            check('editing a value writes that artboard\'s default', await wait_for(lambda: '"heading":{"default":"Autumn sale"}' in src('Cover.dc.html')))
            check('the other artboard keeps its own value', '"default":"Open studio"' in src('Poster.dc.html'))
            await expect(pg.frame_locator('[data-board="Cover.dc.html"] iframe').locator('h2')).to_have_text('Autumn sale')
            check('the artboard on the canvas shows it', True)
            await cover.locator('input[type=checkbox]').check()
            check('a boolean default is a switch', await wait_for(lambda: '"dark":{"default":true}' in src('Cover.dc.html')))

            await pg.evaluate('document.activeElement && document.activeElement.blur()')
            await pg.locator('body').press('Control+z')
            check('the edit can be undone', await wait_for(lambda: '"dark":{"default":false}' in src('Cover.dc.html')))

            await cover.get_by_role('button', name='Fold Cover').click()
            check('a group folds', await cover.locator('input').count() == 0)
            await cover.get_by_role('button', name='Unfold Cover').click()
            check('and unfolds', await cover.locator('input[aria-label="heading"]').count() == 1)

            await cover.get_by_role('button', name='Cover', exact=True).first.click()
            await pg.wait_for_timeout(500)
            sel = await pg.evaluate('(() => { const s = window.__dc.getState().selection; return s && s.kind + ":" + s.file })()')
            check('the group name selects the artboard and Content stays open', sel == 'board:Cover.dc.html' and await content.get_attribute('aria-selected') == 'true', sel)
            await capture(pg, os.path.join(OUT, 'template-values-artboard-en-light.png'), SHOTS)
            check('with an artboard selected Content shows only its values', await groups.count() == 1 and await groups.nth(0).get_attribute('aria-label') == 'Cover' and await sec.locator('input[aria-label="heading"]').count() == 1)

            # the rest are one click away, and a shared name is set once for all
            link = sec.locator('.tvall')
            check('it points at the other artboards\' values', await link.count() == 1 and 'See the values of all artboards' in await link.inner_text())
            await link.click()
            await expect(groups).to_have_count(2)
            check('the link shows every artboard\'s values, the selection kept', await pg.evaluate('window.__dc.getState().selection?.file') == 'Cover.dc.html')
            await sec.locator('.tvonly').click()
            await expect(groups).to_have_count(1)
            check('and back to the selected artboard', True)
            await pg.keyboard.press('Escape')
            await expect(groups).to_have_count(2)
            check('clearing the selection shows every value again', True)

            view = sec.get_by_role('group', name='Group values by')
            await view.get_by_role('button', name='By name').click()
            heading = sec.locator('[role=group][aria-label="heading"]')
            check('by name lists a name once with every artboard that has it', await heading.count() == 1 and await heading.locator('input[aria-label^="heading"]').count() == 3)
            check('a shared name whose values differ says so', await heading.locator('.tvall-row .hint').count() == 1)
            await capture(pg, os.path.join(OUT, 'template-values-by-name-en-light.png'), SHOTS)
            await heading.locator('.tvall-row input').fill('Everywhere')
            await heading.locator('.tvall-row input').press('Enter')
            check('Set all writes every artboard', await wait_for(lambda: '"heading":{"default":"Everywhere"}' in src('Cover.dc.html') and '"default":"Everywhere"' in src('Poster.dc.html')))
            await pg.evaluate('document.activeElement && document.activeElement.blur()')
            await pg.locator('body').press('Control+z')
            check('and is one undo step', await wait_for(lambda: 'Everywhere' not in src('Cover.dc.html') and 'Everywhere' not in src('Poster.dc.html')))
            await view.get_by_role('button', name='By artboard').click()

            # past a dozen values the groups start folded, and a search opens the matching ones
            many = ','.join(f'"v{i}":{{"default":"x"}}' for i in range(30))
            open(os.path.join(DIR, 'Poster.dc.html'), 'w', encoding='utf-8').write(board('Poster', '{' + many + ',"heading":{"default":"Open studio"}}', 'Open studio'))
            try:
                await expect(sec.locator('[role=group][aria-label="Poster"] .tvhead')).to_contain_text('31 values', timeout=8000)
                check('the list follows the file', True)
            except AssertionError:
                check('the list follows the file', False)
            check('and a group the person has not opened starts folded', await sec.locator('[role=group][aria-label="Poster"] input').count() == 0)
            check('while one they unfolded stays open', await sec.locator('[role=group][aria-label="Cover"] input[aria-label="heading"]').count() == 1)
            await sec.locator('input[type=search]').fill('v1')
            check('searching by name opens the matching groups', await sec.locator('input[aria-label="v10"]').count() == 1 and await sec.locator('input[aria-label="v2"]').count() == 0)
            await sec.locator('input[type=search]').fill('')

            # a canvas that declares nothing says how to
            for f in ('Cover.dc.html', 'Poster.dc.html'): open(os.path.join(DIR, f), 'w', encoding='utf-8').write(PLAIN)
            try:
                await expect(sec.locator('.hint').filter(has_text='data-props')).to_have_count(1, timeout=8000)
                check('with no values declared Content says how to declare one', True)
            except AssertionError:
                check('with no values declared Content says how to declare one', False)
            await b.close()
        bad = [n for n, ok in results if not ok]
        print(f'\n{len(results) - len(bad)}/{len(results)} passed' + (f'; errors: {errs[:3]}' if errs else ''))
        raise SystemExit(1 if bad or errs else 0)
    finally:
        shutil.rmtree(DIR, ignore_errors=True)

asyncio.run(main())
