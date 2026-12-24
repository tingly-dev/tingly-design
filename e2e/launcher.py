"""End-to-end checks for the launcher (the project picker). Run with `pnpm dev` up: python3 e2e/launcher.py"""
import os, asyncio, subprocess, json
from playwright.async_api import async_playwright, expect, TimeoutError as PlaywrightTimeout
from common import checker, board_groups

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
SAMPLES = {'tingly-box-console-canvas': 'design', 'tingly-design-intro-slides': 'slides', 'tingly-design-system': 'design-system', 'tingly-box-usage-dashboard': 'dashboard', 'tingly-design-guide-doc': 'docs', 'tingly-design-motion': 'motion'}
MADE = ['zz-launch', 'zz-launch-deck', 'zz-grp-a', 'zz-grp-b', 'zz-phone', 'zz-sales', 'zz-cli-wechat', 'zz-cli-wxh', 'zz-cli-bad', 'zz-look', 'zz-cli-look', 'zz-cli-badlook', 'zz-builtin-canvas', 'zz-builtin-slides']

def cleanup():
    for n in MADE: subprocess.run(['rm', '-rf', os.path.join(REPO, 'projects', n)])
    gf = os.path.join(REPO, 'projects', '.groups.json')
    if os.path.exists(gf):
        kept = {k: v for k, v in json.load(open(gf, encoding='utf-8')).items() if k not in MADE}
        if kept: json.dump(kept, open(gf, 'w', encoding='utf-8'))
        else: os.remove(gf)

check, results = checker()
async def main():
    os.makedirs(OUT, exist_ok=True)
    cleanup()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and errs.append(m.text))
        editor = []
        def watch_editor(request):
            if '/src/store/' in request.url or '/src/Console.tsx' in request.url:
                editor.append(request.url)
        pg.on('request', watch_editor)
        await pg.goto(BASE + '/')
        await pg.locator('.lrow[data-project]').first.wait_for()

        pg.remove_listener('request', watch_editor)
        check('the launcher opens as a list, with no preview drawn until one is asked for',
              await pg.locator('[data-view="list"][aria-pressed=true]').count() == 1 and await pg.locator('.lmain iframe').count() == 0)
        await pg.locator('.lrow[data-project="tingly-design-intro-slides"]').hover()
        peek = pg.frame_locator('.lpeek[data-peek="tingly-design-intro-slides"] .lframe iframe')
        await expect(peek.locator('section#cover h1')).to_contain_text('Meet Tingly')
        check('pointing at a row draws its preview beside it', True)
        await pg.mouse.move(2, 2)
        await expect(pg.locator('.lpeek')).to_have_count(0)
        check('…and moving away takes it off again', True)
        await pg.locator('.lrow[data-project="tingly-design-intro-slides"]').focus()
        await pg.keyboard.press('ArrowDown')
        await expect(pg.locator('.lpeek')).to_have_count(1)
        check('keyboard focus on a row shows its preview too', True)
        await pg.locator('[data-view="grid"]').click()
        await pg.locator('.lcard[data-project]').first.wait_for()
        check('the portal loads neither the editor store nor Console', not editor, str(editor))

        # --- every kind and every project ----------------------------------------------------
        tabs = await pg.locator('.ltabs [role=tab]').evaluate_all('ts => ts.map(t => t.dataset.tab)')
        check('a tab for all and for each of the six kinds', tabs == ['all', 'design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'], str(tabs))
        listed = await pg.locator('.lcard[data-project]').evaluate_all('cs => Object.fromEntries(cs.map(c => [c.dataset.project, c.dataset.kind]))')
        check('every sample project is listed with its kind', all(listed.get(n) == k for n, k in SAMPLES.items()), json.dumps(listed))
        await pg.locator('.lnewbtn').click()
        news = await pg.locator('.menu [data-new]').evaluate_all('cs => cs.map(c => c.dataset.new)')
        check('the New project menu lists each kind, HTML/SVG, PowerPoint, Markdown, table, project package, folder and a Markdown file', news == ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion', 'import', 'pptx', 'markdown', 'table', 'archive', 'folder', 'markdown-file'], str(news))
        check('the strip of new-project tiles is gone', await pg.locator('.lstrip').count() == 0)
        await pg.keyboard.press('Escape')
        bar = await pg.locator('.lbar .lsearch').count() == 1 and await pg.locator('.lbar [data-view]').count() == 2 and await pg.locator('.lbar .lsort').count() == 1
        check('search, view toggle and sort sit on the project list\'s own title row', bar)
        await expect(pg.locator('.lcard[data-project="tingly-design-intro-slides"] .lmeta')).to_contain_text('8 页')
        await expect(pg.locator('.lcard[data-project="tingly-box-console-canvas"] .lmeta')).to_contain_text('5 个画板')
        check('cards say how big each project is', True)

        # --- previews -----------------------------------------------------------------------
        # the grid is one narrow column of cards now; a tall window keeps every card near enough to draw
        await pg.set_viewport_size({'width': 1440, 'height': 2600})
        cover = pg.frame_locator('.lcard[data-project="tingly-design-intro-slides"] .lframe iframe')
        await expect(cover.locator('section#cover h1')).to_contain_text('Meet Tingly')
        check('the deck card renders its cover slide', True)
        board = pg.frame_locator('.lcard[data-project="tingly-box-console-canvas"] .lframe iframe')
        await expect(board.locator('h1').first).to_have_text('Team settings')
        check('the canvas card renders the board it opens on', True)
        check('the canvas card maps its boards', await pg.locator('.lcard[data-project="tingly-box-console-canvas"] .lp-mini rect').count() == 5)
        check('the design system card shows its swatches and its faces, under its cover',
              await pg.locator('.lcard[data-project="tingly-design-system"] .sw span').count() >= 6 and 'Instrument Serif' in await pg.locator('.lcard[data-project="tingly-design-system"] .lp-ds').inner_text())
        await expect(pg.locator('.lcard[data-project="tingly-design-system"] .lp-cover iframe')).to_have_count(1)
        await expect(pg.locator('.lcard[data-project="tingly-box-usage-dashboard"] .lp-dash li').first).to_have_text('September provider budgets')
        await expect(pg.locator('.lcard[data-project="tingly-design-guide-doc"] .lp-doc li').nth(2)).to_have_attribute('style', 'padding-left: 10px;')
        check('dashboard and doc cards show datasets and the tab outline', True)
        poster = pg.frame_locator('.lcard[data-project="tingly-design-motion"] .mframe iframe')
        await expect(poster.locator('section#poster')).to_be_visible()
        check('the motion card stands on its cover with its length and sizes',
              '1920×1080' in await pg.locator('.lcard[data-project="tingly-design-motion"] .lp-mmeta').inner_text())
        await pg.screenshot(path=OUT + 'launcher.png', full_page=True)
        await pg.set_viewport_size({'width': 1440, 'height': 900})

        # --- filter, search, keyboard -------------------------------------------------------
        await pg.locator('.ltabs [data-tab="slides"]').click()
        shown = await pg.locator('.lcard[data-project]').evaluate_all('cs => cs.map(c => c.dataset.project)')
        check('a kind tab shows only that kind, with a tile to make one', shown == ['tingly-design-intro-slides'] and await pg.locator('.lgrid [data-new="slides"]').count() == 1, str(shown))
        await pg.locator('.ltabs [data-tab="all"]').click()
        await pg.keyboard.press('/')
        await expect(pg.locator('input[aria-label="搜索项目"]')).to_be_focused()
        await pg.keyboard.type('handbook')
        shown = await pg.locator('.lcard[data-project]').evaluate_all('cs => cs.map(c => c.dataset.project)')
        check('/ focuses search; search matches titles', shown == ['tingly-design-guide-doc'], str(shown))
        await pg.keyboard.press('Escape')
        await pg.locator('input[aria-label="搜索项目"]').fill('nothing-like-this')
        await expect(pg.locator('.lhint')).to_contain_text('没有找到')
        check('a search with no match says so', True)
        await pg.locator('input[aria-label="搜索项目"]').fill('tingly-box-usage-dashboard')
        await pg.keyboard.press('Enter')
        await pg.wait_for_url('**/?p=tingly-box-usage-dashboard')
        await expect(pg.locator('.dashtitle')).to_have_text('Tingly Box Usage Dashboard')
        check('Enter opens the first match', True)

        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project]').first.wait_for()
        check('the last project opened is marked', await pg.locator('.lcard[data-project="tingly-box-usage-dashboard"] .recent').count() == 1)
        first = pg.locator('.lall .lcard[data-project]').first
        check('…and sorts first', await first.get_attribute('data-project') == 'tingly-box-usage-dashboard')
        await first.focus()
        await pg.keyboard.press('ArrowRight')
        nxt = await pg.evaluate('document.activeElement.dataset.project')
        check('arrow keys move between cards', nxt and nxt != 'tingly-box-usage-dashboard', str(nxt))
        await pg.locator('.lsort').select_option('name')
        names = await pg.locator('.lall .lcard[data-project] .ltitle .name').all_inner_texts()
        check('sorting by name', names == sorted(names, key=str.lower) or names == sorted(names), str(names))
        check('the sort choice is kept in the address and across a reload', 'sort=name' in pg.url)
        await pg.reload()
        await pg.locator('.lcard[data-project]').first.wait_for()
        check('…and a reload keeps it', await pg.locator('.lsort').input_value() == 'name')
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project]').first.wait_for()
        check('…and so does a fresh visit (remembered in this browser)', await pg.locator('.lsort').input_value() == 'name')
        await pg.locator('.lsort').select_option('kind')
        check('sorting by kind is offered', await pg.locator('.lsort option').count() == 4)
        await pg.screenshot(path=OUT + 'launcher-sort-kind.png')
        await pg.locator('.lsort').select_option('recent')
        await pg.locator('.ltabs [data-tab="docs"]').click()
        await pg.screenshot(path=OUT + 'launcher-filter-docs.png')
        check('a kind tab and a search are written to the address', 'tab=docs' in pg.url)
        await pg.locator('input[aria-label="搜索项目"]').fill('guide')
        await pg.wait_for_function("location.search.includes('q=guide')", timeout=3000)
        check('…with the search words', 'q=guide' in pg.url, pg.url)
        await pg.screenshot(path=OUT + 'launcher-search.png')
        await pg.goto(pg.url)
        await pg.locator('.lcard[data-project]').first.wait_for()
        check('a linked address opens the same filtered view', await pg.locator('.ltabs [data-tab="docs"]').get_attribute('aria-selected') == 'true' and await pg.locator('input[aria-label="搜索项目"]').input_value() == 'guide')
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project]').first.wait_for()

        # --- groups, list view, rename ------------------------------------------------------------
        for n in ('zz-grp-a', 'zz-grp-b'):
            await pg.request.post(BASE + '/api/projects', data={'name': n, 'title': 'ZZ ' + n, 'kind': 'docs'})
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project="zz-grp-a"]').wait_for()
        check('with no groups the list is one flat grid', await pg.locator('.lsection h3').count() == 0)
        check('a project has a ⋯ next to its card, not inside it', await pg.locator('[data-more="zz-grp-a"]').count() == 1 and await pg.locator('.lcard[data-project="zz-grp-a"] [data-more]').count() == 0)
        await pg.locator('.lcell:has([data-project="zz-grp-a"])').hover()
        await pg.locator('[data-more="zz-grp-a"]').click()
        await pg.get_by_role('menuitem', name='移到分组').click()
        await pg.keyboard.type('ZZ Team')
        await pg.get_by_role('menuitem', name='新建分组“ZZ Team”').click()
        await expect(pg.locator('.lsection[data-group="ZZ Team"] .lcard[data-project="zz-grp-a"]')).to_have_count(1)
        check('typing a new group name files the project there and the grid falls into sections', True)
        await expect(pg.locator('.toast-act')).to_have_text('撤销')
        await pg.locator('.toast-act').click()
        await expect(pg.locator('.lsection h3')).to_have_count(0)
        check('the toast undoes the move, and an empty group disappears', True)
        await pg.locator('.lcell:has([data-project="zz-grp-a"])').hover()
        await pg.locator('[data-more="zz-grp-a"]').click()
        await pg.get_by_role('menuitem', name='移到分组').click()
        await pg.keyboard.type('ZZ Team')
        await pg.keyboard.press('Enter')
        await pg.locator('.lcell:has([data-project="zz-grp-b"])').hover()
        await pg.locator('[data-more="zz-grp-b"]').click()
        await pg.get_by_role('menuitem', name='移到分组').click()
        await pg.get_by_role('menuitemcheckbox', name='ZZ Team').click()
        await expect(pg.locator('.lsection[data-group="ZZ Team"] .lcard[data-project]')).to_have_count(2)
        check('Enter files under the typed name, and an existing group is one click', True)
        groups = json.load(open(os.path.join(REPO, 'projects/.groups.json'), encoding='utf-8'))
        check('the grouping is kept in projects/.groups.json, outside any project', groups.get('zz-grp-a') == 'ZZ Team' and not os.path.exists(os.path.join(REPO, 'projects/zz-grp-a/.groups.json')))
        await pg.locator('.lsection[data-group="ZZ Team"] .lghead').click()
        await expect(pg.locator('.lsection[data-group="ZZ Team"] .lcard')).to_have_count(0)
        await pg.reload()
        await pg.locator('.lsection[data-group="ZZ Team"]').wait_for()
        check('a folded group stays folded after a reload', await pg.locator('.lsection[data-group="ZZ Team"] .lcard').count() == 0)
        await pg.locator('.lsection[data-group="ZZ Team"] .lghead').click()

        await pg.locator('[data-view="list"]').click()
        check('the list view has a row per project, with no live preview', await pg.locator('.lrow[data-project]').count() >= 10 and await pg.locator('.lrow iframe').count() == 0)
        await pg.reload()
        await pg.locator('.lrow[data-project]').first.wait_for()
        check('the chosen view is remembered', await pg.locator('[data-view="list"][aria-pressed=true]').count() == 1)
        await pg.locator('input[aria-label="搜索项目"]').fill('ZZ Team')
        shown = await pg.locator('.lrow[data-project]').evaluate_all('cs => cs.map(c => c.dataset.project).sort()')
        check('search matches a group name and flattens the sections, showing the group column', shown == ['zz-grp-a', 'zz-grp-b'] and await pg.locator('.lsection h3').count() == 0 and await pg.locator('.lrow .c-group').first.is_visible())
        await pg.locator('input[aria-label="搜索项目"]').fill('')

        await pg.locator('.lcell:has([data-project="zz-grp-a"])').hover()
        await pg.locator('[data-more="zz-grp-a"]').click()
        await pg.get_by_role('menuitem', name='重命名').click()
        box = pg.locator('.menu-input')
        await box.fill('ZZ Renamed')
        await box.press('Enter')
        await expect(pg.locator('.lrow[data-project="zz-grp-a"] .name')).to_have_text('ZZ Renamed')
        # the list shows the new name at once; the file follows the request, so wait for it
        for _ in range(50):
            doc = json.load(open(os.path.join(REPO, 'projects/zz-grp-a/doc.json'), encoding='utf-8'))
            if doc['title'] == 'ZZ Renamed': break
            await asyncio.sleep(0.2)
        check('rename changes the title in the project\'s own file and keeps the folder', doc['title'] == 'ZZ Renamed' and os.path.isdir(os.path.join(REPO, 'projects/zz-grp-a')))
        await pg.reload()
        await expect(pg.locator('.lrow[data-project="zz-grp-a"] .name')).to_have_text('ZZ Renamed')
        check('and the new title is what the launcher lists next time', True)
        await pg.locator('[data-view="grid"]').click()
        await pg.locator('.lcard[data-project]').first.wait_for()

        # --- new project dialog ---------------------------------------------------------------
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="design"] .mi').click()
        dlg = pg.locator('[role=dialog]')
        check('the dialog offers all six kinds', await dlg.locator('.kinds [role=radio]').count() == 6)
        await expect(dlg.locator('input[aria-label="标题"]')).to_be_focused()
        check('the dialog shows only the chosen kind\'s blurb', await dlg.locator('.kblurb').count() == 1)
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Launch')
        check('the name field follows the title', await dlg.locator('input[aria-label="名称"]').input_value() == 'zz-launch')
        where = await dlg.locator('input[aria-label="位置"]').input_value()
        check('and the location is a full path, the projects folder by default', where.startswith(('~/', '/')) and where.endswith('/projects'), where)
        check('there is no projects/ prefix in front of the name, and a Browse… button beside the location', await dlg.locator('.loc .folder .pre').count() == 0 and await dlg.locator('.loc [data-browse]').count() == 1)
        await expect(dlg.locator('.where-hint')).to_contain_text('/projects/zz-launch')
        check('and where it will be created is written out', True)
        await dlg.locator('input[aria-label="标题"]').fill('产品介绍')
        check('a title with no letters still gets a folder (the type\'s name)', await dlg.locator('input[aria-label="名称"]').input_value() == 'design' and await dlg.locator('button[type=submit]').is_enabled())
        await dlg.locator('input[aria-label="标题"]').fill('Tingly box console canvas')
        check('a title whose folder is taken gets the next free one', await dlg.locator('input[aria-label="名称"]').input_value() == 'tingly-box-console-canvas-2')
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Launch')
        await dlg.locator('input[aria-label="名称"]').fill('tingly-box-console-canvas')
        await expect(dlg.locator('.problem')).to_contain_text('已经存在')
        check('a taken folder is refused before creating', await dlg.locator('button[type=submit]').is_disabled())
        await dlg.locator('input[aria-label="名称"]').fill('')
        await dlg.locator('input[aria-label="位置"]').fill('not a path')
        await expect(dlg.locator('.problem')).to_contain_text('请写完整路径')
        check('a location that is not a full path is refused, saying what to write', await dlg.locator('button[type=submit]').is_disabled())
        await pg.keyboard.press('Escape')
        await expect(dlg).to_have_count(0)
        check('Escape closes the dialog', True)

        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="slides"] .mi').click()
        check('a kind tile opens the dialog on that kind', await dlg.locator('.kinds [role=radio][aria-checked=true]').get_attribute('data-kind') == 'slides')
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Launch deck')
        await dlg.locator('[role=radio][data-kind="design"]').click()
        await expect(dlg.locator('button[type=submit]')).to_have_text('创建画布')
        await dlg.locator('[role=radio][data-kind="slides"]').click()
        await dlg.locator('.szcat[data-group="social"]').click()
        await dlg.locator('.szopt[data-size="story"]').click()
        await dlg.locator('button[type=submit]').click()
        await pg.wait_for_url('**/?p=zz-launch-deck')
        deck = json.load(open(os.path.join(REPO, 'projects/zz-launch-deck/deck.json'), encoding='utf-8'))
        check('creating keeps the title and opens the new project', deck['title'] == 'ZZ Launch deck')
        check('a new deck stores the chosen size', deck.get('size') == [1080, 1920], str(deck))
        await pg.reload()
        stage = pg.frame_locator('.sframe.f-stage iframe').locator('section')
        await expect(stage).to_be_visible()
        dims = await stage.evaluate('e => [e.offsetWidth, e.offsetHeight]')
        check('the deck stage keeps its portrait size after reload', dims == [1080, 1920], str(dims))
        await pg.locator('.topbar [aria-label="导入 / 导出"]').click()
        async with pg.expect_download() as dl:
            await pg.get_by_role('menuitem', name='HTML 网页').click()
        html = open(await (await dl.value).path(), encoding='utf-8').read()
        check('portrait HTML export sizes the page and its player', 'width:1080px;height:1920px' in html and 'var W=1080,H=1920,' in html and 'innerWidth/W,innerHeight/H' in html)
        await pg.locator('.topbar [aria-label="导入 / 导出"]').click()
        async with pg.expect_download() as dl:
            await pg.get_by_role('menuitem', name='PNG 图片', exact=True).click()
        import struct
        png = open(await (await dl.value).path(), 'rb').read()
        check('portrait PNG export keeps the chosen pixel dimensions', struct.unpack('>II', png[16:24]) == (1080, 1920))
        await pg.goto(BASE + '/')
        preview = pg.frame_locator('.lcard[data-project="zz-launch-deck"] .lframe iframe').locator('section')
        await expect(preview).to_be_visible()
        dims = await preview.evaluate('e => [e.offsetWidth, e.offsetHeight]')
        check('the deck card uses its chosen size too', dims == [1080, 1920], str(dims))
        await expect(pg.locator('.lcard[data-project="zz-launch-deck"] .ltitle .name')).to_have_text('ZZ Launch deck')
        check('the new project is listed', True)

        # --- optional first choices in the dialog ---------------------------------------------------
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="design"] .mi').click()
        opts, gits = {}, {}
        for k in ('design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'):
            await dlg.locator(f'[role=radio][data-kind="{k}"]').click()
            opts[k] = await dlg.locator('.nopts .nopt:not([data-git])').count()
            gits[k] = await dlg.locator('.nopts [data-git]').count()
        check('a kind\'s own options show for canvas, slides and dashboard only; the rest has nothing of its own to ask', opts == {'design': 1, 'slides': 1, 'design-system': 0, 'dashboard': 1, 'docs': 0, 'motion': 0}, str(opts))
        # every project keeps its own repository (.design/project-git.md), so a repository from the start is offered for every kind, even in a projects folder kept in git
        check('every kind offers a git repository of its own from the start, unticked', gits == {k: 1 for k in opts} and not await dlg.locator('.nopts [data-git] input').is_checked(), str(gits))
        for k in ('design', 'slides', 'motion'):
            await dlg.locator(f'[role=radio][data-kind="{k}"]').click()
            cats = await dlg.locator('.szcat').evaluate_all('els => els.map(e => e.dataset.group)')
            check(f'{k}: the same grouped size menu', cats == board_groups(), str(cats))
        await dlg.locator('[role=radio][data-kind="design"]').click()
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Phone')
        await dlg.locator('.nopts select').first.select_option('tingly-design-system')
        # the sizes are a picker of named, concrete sizes with where each is used under it
        cats = await dlg.locator('.szcat').evaluate_all('els => els.map(e => e.dataset.group)')
        check('the categories are listed on the left, Custom last', cats == board_groups(), str(cats))
        names = []
        for g in cats[:-1]:
            await dlg.locator(f'.szcat[data-group="{g}"]').click()
            names += await dlg.locator('.sizes .szopt').evaluate_all('els => els.map(e => e.dataset.size)')
        check('each category shows only its own sizes', len(names) >= 50 and {'wechat', 'wxchannelh', 'wxchannelv', 'wxsub', 'dycover', 'tall', 'story', 'og', 'a4', 'mobile', 'mpu', 'thumbnail'} <= set(names), str(names))
        await dlg.locator('.szcat[data-group="wechat"]').click()
        check('the sizes show their width and height', '900×383' in await dlg.locator('.sizes [data-size="wechat"]').inner_text())
        await dlg.locator('.sizes [data-size="wechat"]').click()
        check('picking a size says where it is used', '公众号' in await dlg.locator('.sizes .szfor').inner_text(), await dlg.locator('.sizes .szfor').inner_text())
        await dlg.locator('.szcat[data-group="custom"]').click()
        await dlg.locator('.szcustom input').first.fill('0')
        check('a size out of range cannot be created', await dlg.locator('button[type=submit]').is_disabled())
        await dlg.locator('.szcustom input').first.fill('1234')
        await dlg.locator('.szcat[data-group="ratio"]').click()
        await dlg.locator('.sizes [data-size="ultrawide"]').click()
        check('a valid custom size can return to a preset category', await dlg.locator('.szopt[data-size="ultrawide"]').get_attribute('aria-checked') == 'true')
        await dlg.locator('.szcat[data-group="screen"]').click()
        await dlg.locator('.sizes [data-size="mobile"]').click()
        await dlg.locator('button[type=submit]').click()
        await pg.wait_for_url('**/?p=zz-phone')
        canvas = json.load(open(os.path.join(REPO, 'projects/zz-phone/canvas.json'), encoding='utf-8'))
        check('a canvas starts at the board size picked, with the design system installed', list(canvas['boards'].values())[0]['w'] == 390 and any(r.get('namespace') == 'tingly' for r in canvas.get('designSystems', [])), json.dumps(canvas)[:200])
        # the command line takes the same sizes, by name or as WxH
        def cli(*args):
            return subprocess.run(['pnpm', '-s', 'tingly-design', *args], cwd=REPO, capture_output=True, text=True)
        r = cli('new', 'canvas', 'zz-cli-wechat', '--global', '--size', 'wechat')
        made = os.path.join(REPO, 'projects/zz-cli-wechat/canvas.json')
        sized = os.path.exists(made) and list(json.load(open(made, encoding='utf-8'))['boards'].values())[0]
        check('new --size wechat makes a canvas with that cover size', bool(sized) and (sized['w'], sized['h']) == (900, 383), r.stdout + r.stderr)
        r = cli('new', 'canvas', 'zz-cli-wxh', '--global', '--size', '1080x1440')
        made = os.path.join(REPO, 'projects/zz-cli-wxh/canvas.json')
        sized = os.path.exists(made) and list(json.load(open(made, encoding='utf-8'))['boards'].values())[0]
        check('new --size 1080x1440 works too', bool(sized) and (sized['w'], sized['h']) == (1080, 1440), r.stdout + r.stderr)
        r = cli('new', 'canvas', 'zz-cli-bad', '--global', '--size', 'nonsense')
        check('an unknown size is refused and names the choices', r.returncode != 0 and 'wechat' in (r.stdout + r.stderr) and not os.path.exists(os.path.join(REPO, 'projects/zz-cli-bad')), r.stdout + r.stderr)
        # a design system can start from a look, grouped by feel; the command line takes the same ids
        await pg.goto(BASE + '/')
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="design-system"] .mi').click()
        groups = await dlg.locator('[data-looks] .szcat').evaluate_all('els => els.map(e => e.dataset.group)')
        check('the looks are grouped, Blank first', groups == ['blank', 'clean', 'editorial', 'bold', 'tech', 'palette', 'platform'], str(groups))
        await dlg.locator('[data-looks] .szcat[data-group="palette"]').click()
        shown = await dlg.locator('[data-looks] [data-look]').evaluate_all('els => els.map(e => e.dataset.look)')
        check('a group lists only its own looks', 'nord' in shown and 'dracula' in shown and 'swiss-grid' not in shown, str(shown))
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Look')
        await dlg.locator('[data-looks] .szcat[data-group="bold"]').click()
        await expect(dlg.locator('[data-look="bauhaus"]')).to_contain_text('Bauhaus')
        await dlg.locator('[data-look="bauhaus"]').click()
        await dlg.locator('button[type=submit]').click()
        await pg.wait_for_url('**/?p=zz-look')
        tk = json.load(open(os.path.join(REPO, 'projects/zz-look/tokens.json'), encoding='utf-8'))
        readme = open(os.path.join(REPO, 'projects/zz-look/README.md'), encoding='utf-8').read()
        check('a design system starts from the look picked, with its credit in the README', any(c['name'] == 'accent' for c in tk['color']['tokens']) and '`bauhaus`' in readme and 'MIT' in readme, readme[:200])
        # the look comes with its components: a cover in the look, and Title, Kicker, Card, Pill and Divider grouped by role
        await expect(pg.frame_locator('.cover iframe').locator('.lk-card')).to_have_count(3)
        await pg.goto(BASE + '/?p=zz-look&v=components')
        await expect(pg.locator('article.comp')).to_have_count(5)
        comps = await pg.locator('article.comp').evaluate_all('els => els.map(e => e.dataset.comp)')
        check('a look writes its components, in order', comps == ['Title', 'Kicker', 'Card', 'Pill', 'Divider'], str(comps))
        card = pg.locator('article.comp[data-comp="Card"] iframe.dspreview').content_frame.locator('.lk-card')
        await expect(card).to_have_count(4)
        bw = await card.first.evaluate('e => getComputedStyle(e).borderTopWidth')
        check("a look's card is drawn with the theme's own rule (bauhaus: a 2px border)", bw == '2px', bw)
        # its launcher card draws that cover with the same rules, not a sample from tokens alone
        await pg.goto(BASE + '/')
        lc = pg.locator('.lcard[data-project="zz-look"] .lp-cover iframe').content_frame.locator('.lk-card')
        await expect(lc).to_have_count(3)
        bw = await lc.first.evaluate('e => getComputedStyle(e).borderTopWidth')
        check("a look's launcher card shows its cover, with the theme's rules (a 2px border)", bw == '2px' and await pg.locator('.lcard[data-project="zz-look"] .specimen').count() == 0, bw)
        r = cli('new', 'design-system', 'zz-cli-look', '--global', '--look', 'swiss-grid')
        made = os.path.join(REPO, 'projects/zz-cli-look/tokens.json')
        check('new design-system --look makes a system from that look', r.returncode == 0 and os.path.exists(made) and bool(open(made, encoding='utf-8').read().strip()), r.stdout + r.stderr)
        r = cli('new', 'design-system', 'zz-cli-badlook', '--global', '--look', 'nonsense')
        import urllib.request, urllib.error
        def post(body):
            req = urllib.request.Request(BASE + '/api/projects', data=json.dumps(body).encode(), headers={'content-type': 'application/json'}, method='POST')
            try: return urllib.request.urlopen(req).status
            except urllib.error.HTTPError as e: return e.code
        st = post({'name': 'zz-cli-badlook', 'kind': 'design-system', 'look': 'nope'})
        check('the API refuses an unknown look without leaving a folder', st == 400 and not os.path.exists(os.path.join(REPO, 'projects/zz-cli-badlook')), str(st))
        st = post({'name': 'zz-cli-badlook', 'kind': 'slides', 'look': 'nord'})
        check('the API refuses a look for any kind but a design system', st == 400 and not os.path.exists(os.path.join(REPO, 'projects/zz-cli-badlook')), str(st))
        check('an unknown look is refused and names the choices', r.returncode != 0 and 'nord' in (r.stdout + r.stderr) and not os.path.exists(os.path.join(REPO, 'projects/zz-cli-badlook')), r.stdout + r.stderr)
        # Built-ins need no pre-created system and stay folded until the person asks for them.
        before = {p['name'] for p in await (await pg.request.get(BASE + '/api/projects')).json()}
        for kind, name, index in [('design', 'zz-builtin-canvas', 'canvas.json'), ('slides', 'zz-builtin-slides', 'deck.json')]:
            await pg.goto(BASE + '/')
            await pg.locator('.lnewbtn').click()
            await pg.locator(f'.menu [data-new="{kind}"] .mi').click()
            await dlg.locator('input[aria-label="标题"]').fill(name)
            builtins = dlg.locator('.dsbuiltins')
            check(f'{kind}: built-ins start collapsed', not await builtins.evaluate('(e) => e.open') and await builtins.locator('[data-look]').count() == 0)
            await builtins.locator('summary').click()
            await builtins.locator('[data-group="palette"]').click()
            shown = await builtins.locator('[data-look]').evaluate_all('els => els.map(e => e.dataset.look)')
            check(f'{kind}: built-ins show only one group', len(shown) == 8 and 'nord' in shown and 'swiss-grid' not in shown)
            await expect(builtins.locator('[data-look="nord"]')).to_contain_text('Nord')
            await builtins.locator('[data-look="nord"]').click()
            check(f'{kind}: selection closes the group and keeps its English name', not await builtins.evaluate('(e) => e.open') and await dlg.locator('.dspick select').input_value() == 'builtin:nord')
            # The existing project systems remain selectable, and choosing None clears a built-in.
            await dlg.locator('.dspick select').select_option('tingly-design-system')
            await dlg.locator('.dspick select').select_option('')
            await builtins.locator('summary').click()
            await builtins.locator('[data-group="palette"]').click()
            await builtins.locator('[data-look="nord"]').click()
            await dlg.locator('button[type=submit]').click()
            await pg.wait_for_url(f'**/?p={name}')
            target = os.path.join(REPO, 'projects', name)
            data = json.load(open(os.path.join(target, index), encoding='utf-8'))
            records = data.get('designSystems', [])
            tokens = json.load(open(os.path.join(target, 'ds/look-nord/tokens.json'), encoding='utf-8'))
            check(f'{kind}: the built-in is installed directly', len(records) == 1 and records[0]['title'] == 'Nord' and records[0]['artifact'] == 'builtin:nord' and any(c['name'] == 'surface' and c['value'] == '#2e3440' for c in tokens['color']['tokens']))
            if kind == 'slides':
                check('a built-in deck gets its hosted fonts', bool(data.get('faces')))
                cover = open(os.path.join(target, 'slides/cover.html'), encoding='utf-8').read()
                check('the untouched starter cover takes the look\'s paint', '#2e3440' in cover and '#fbfbf8' not in cover)
            # Reinstalling is idempotent, and invalid requests leave the copy untouched.
            response = await pg.request.post(BASE + f'/api/projects/{name}/design-systems', data={'look': 'nord'})
            data = json.load(open(os.path.join(target, index), encoding='utf-8'))
            check(f'{kind}: reinstall replaces its record', response.status == 200 and len(data['designSystems']) == 1)
            for body in [{'look': 'nope'}, {'look': 'nord', 'from': 'tingly-design-system'}]:
                response = await pg.request.post(BASE + f'/api/projects/{name}/design-systems', data=body)
                check(f'{kind}: invalid built-in source is refused', response.status == 400)
            response = await pg.request.delete(BASE + f'/api/projects/{name}/design-systems?namespace=look-nord')
            data = json.load(open(os.path.join(target, index), encoding='utf-8'))
            check(f'{kind}: built-in removal clears its record and tokens', response.status == 200 and not data['designSystems'] and not os.path.exists(os.path.join(target, 'ds/look-nord/tokens.json')))
        after = {p['name'] for p in await (await pg.request.get(BASE + '/api/projects')).json()}
        check('using built-ins creates only the requested projects', after - before == {'zz-builtin-canvas', 'zz-builtin-slides'})

        csv = os.path.join(REPO, 'projects/.zz-sales.csv')
        open(csv, 'w').write('month,revenue\n2026-01,120\n2026-02,150\n')
        await pg.goto(BASE + '/')
        await pg.locator('.lnewbtn').click()
        await pg.locator('.menu [data-new="dashboard"] .mi').click()
        await dlg.locator('input[aria-label="标题"]').fill('ZZ Sales')
        await dlg.locator('.nopts input[type=file]').set_input_files(csv)
        await expect(dlg.locator('.nopts .nopt:not([data-git]) .hint')).to_contain_text('2 行')
        await dlg.locator('button[type=submit]').click()
        await pg.wait_for_url('**/?p=zz-sales')
        ds = os.path.join(REPO, 'projects/zz-sales/datasets/zz-sales.json')
        check('a dashboard starts with the table as a dataset, its file kept under data/', os.path.exists(ds) and os.path.exists(os.path.join(REPO, 'projects/zz-sales/data/zz-sales.csv')))
        os.remove(csv)

        # --- the logo, the feedback entries, leaving a project -------------------------------------
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project]').first.wait_for()
        mark = pg.locator('.lhead .brand a.mark')
        check('the logo links to the repository, in a new tab', await mark.get_attribute('href') == 'https://github.com/tingly-dev/tingly-design' and await mark.get_attribute('target') == '_blank')
        foot = await pg.locator('.lfoot a').evaluate_all('as => as.map(a => a.href)')
        check('the page foot offers the issue chooser and the repository', foot == ['https://github.com/tingly-dev/tingly-design/issues/new/choose', 'https://github.com/tingly-dev/tingly-design'], str(foot))
        for name in SAMPLES:
            await pg.goto(f'{BASE}/?p={name}')
            await pg.locator('.pmenu').wait_for()
            check(f'{name}: the editor has a one-click way home', await pg.locator('.pmenu a.tb').get_attribute('href') in ('/', BASE + '/'))
            bar = pg.locator('header.topbar')
            check(f'{name}: one top bar, with the save state, Import / Export and one more-menu', await bar.count() == 1 and await bar.locator('.syncchip').count() == 1
                  and await bar.locator('button[aria-label="导入 / 导出"]').count() == 1 and await bar.locator('button[data-more]').count() == 1)
            await bar.locator('button[data-more]').click()
            check(f'{name}: the more-menu has report, star, language and look', await pg.locator('.menu a[data-link=report]').get_attribute('href') == 'https://github.com/tingly-dev/tingly-design/issues/new/choose'
                  and await pg.locator('.menu a[data-link=star]').get_attribute('href') == 'https://github.com/tingly-dev/tingly-design' and await pg.locator('.menu [data-lang]').count() == 2 and await pg.locator('.menu .head').count() == 2)
            await pg.keyboard.press('Escape')
        await pg.goto(f'{BASE}/?p=tingly-box-console-canvas')
        await pg.locator('.pmenu button.tb').click()
        # the always-there items (All projects, New, New sub-project, Other work to consult, the AI settings) are drawn at
        # once and already outnumber any count; the other projects load after, under their own heading, so wait for that
        await expect(pg.locator('.menu .head', has_text='打开其他项目')).to_have_count(1)
        await expect(pg.locator('.menu .head', has_text='读取中…')).to_have_count(0)
        items = await pg.locator('.menu .mi').all_inner_texts()
        check('the project menu lists other projects, new and the AI settings', len(items) >= 5 and not any('tingly-box-console-canvas' in i.lower() for i in items), str(items))
        await pg.locator('.menu .mi').nth(1).click()
        await pg.wait_for_function("location.search !== '?p=tingly-box-console-canvas'")
        check('picking a project in the menu switches to it without the launcher', True)
        await pg.locator('.pmenu').wait_for()
        # the project just opened may still redraw its bar once it has read its files, which closes a menu opened
        # before that; open it again rather than wait out the click's 30 s on a menu that is gone
        for attempt in range(3):
            await pg.locator('.pmenu > button.tb').click()
            try:
                await pg.locator('.menu .mi', has_text='新建项目').click(timeout=5000)
                break
            except PlaywrightTimeout:
                if attempt == 2: raise
                await pg.keyboard.press('Escape')
        await expect(dlg).to_have_count(1)
        check('"new project" in the menu opens the same dialog', await dlg.locator('.kinds [role=radio][aria-checked=true]').count() == 1)
        await pg.keyboard.press('Escape')
        # a project that cannot be opened says so and leads home, instead of an empty canvas editor
        before = len(errs)
        await pg.goto(f'{BASE}/?p=zz-not-a-project')
        alert = pg.locator('.project-loading [role=alert]')
        await expect(alert).to_contain_text('这个项目打不开')
        check('a project that cannot open says why and links to all projects, with no editor drawn',
              await alert.locator('a').get_attribute('href') == '?' and await pg.locator('.panel, .topbar').count() == 0)
        await pg.wait_for_load_state('networkidle')
        del errs[before:]  # the missing project's 404s are the point here
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project]').first.wait_for()

        # --- narrow screens --------------------------------------------------------------------
        await pg.set_viewport_size({'width': 390, 'height': 800})
        await pg.wait_for_timeout(300)
        overflow = await pg.evaluate('document.querySelector(".launcher").scrollWidth - document.querySelector(".launcher").clientWidth')
        check('no sideways scroll at phone width', overflow <= 0, str(overflow))
        await pg.screenshot(path=OUT + 'launcher-narrow.png')

        # the list view keeps a readable name and modified time at each narrow width
        await pg.locator('[data-view="list"]').click()
        await pg.locator('.lrow[data-project]').first.wait_for()
        for width in (760, 700, 390):
            await pg.set_viewport_size({'width': width, 'height': 800})
            await pg.wait_for_timeout(250)
            cells = await pg.locator('.lrow[data-project="tingly-box-usage-dashboard"]').evaluate("""e => {
                const r = e.getBoundingClientRect();
                const title = e.querySelector('.c-title').getBoundingClientRect();
                const name = e.querySelector('.name').getBoundingClientRect();
                const when = e.querySelector('.c-when').getBoundingClientRect();
                const more = e.closest('.lcell').querySelector('.lmore').getBoundingClientRect();
                const scroller = document.querySelector('.launcher');
                return {rowW: r.width, titleW: title.width, nameW: name.width, whenW: when.width,
                        titleRight: title.right, whenLeft: when.left, whenRight: when.right, moreLeft: more.left,
                        scroll: scroller.scrollWidth - scroller.clientWidth};
            }""")
            check(f'list at {width}px: the name and the modified time keep a readable width',
                  cells['titleW'] > 100 and cells['nameW'] > 40 and cells['whenW'] > 40, str(cells))
            check(f'list at {width}px: title, time and the row menu do not overlap',
                  cells['titleRight'] <= cells['whenLeft'] + 0.5 and cells['whenRight'] <= cells['moreLeft'] + 0.5, str(cells))
            check(f'list at {width}px: no sideways scroll', cells['scroll'] <= 0, str(cells))
            await pg.screenshot(path=OUT + f'launcher-list-{width}.png')

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    cleanup()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed: raise SystemExit(1)

# a run stopped by an exception (a timed-out wait) must not leave its projects behind: the next run refuses a dirty projects/
try:
    asyncio.run(main())
finally:
    cleanup()
