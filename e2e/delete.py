"""End-to-end checks for deleting: a whole project (the launcher's trash, Undo, Restore, Delete forever) and a page
inside one (a canvas artboard, a doc tab, a motion scene, a slide: the Delete key, Undo, and the last one going too,
the kind showing how to start again). Uses only projects this suite makes (zz-del-*). Run with `pnpm dev` up:
python3 e2e/delete.py"""
import os, json, time, asyncio, subprocess, urllib.request
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJECTS = os.path.join(REPO, 'projects')
TRASH = os.path.join(PROJECTS, '.trash')
MADE = ['zz-del-slides', 'zz-del-ds', 'zz-del-dash', 'zz-del-a', 'zz-del-a-2', 'zz-del-b', 'zz-del-canvas', 'zz-del-pages', 'zz-del-doc', 'zz-del-motion']

def sweep():
    for n in MADE: subprocess.run(['rm', '-rf', os.path.join(PROJECTS, n)])
    if os.path.isdir(TRASH):
        for d in os.listdir(TRASH):
            if d.startswith('zz-del-'): subprocess.run(['rm', '-rf', os.path.join(TRASH, d)])
    gf = os.path.join(PROJECTS, '.groups.json')
    if os.path.exists(gf):
        kept = {k: v for k, v in json.load(open(gf, encoding='utf-8')).items() if k not in MADE}
        if kept: json.dump(kept, open(gf, 'w', encoding='utf-8'))
        else: os.remove(gf)

def api(method, path, body=None):
    req = urllib.request.Request(BASE + '/api/' + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'content-type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'null')

def make(name, kind): return api('POST', 'projects', {'name': name, 'title': name, 'kind': kind})
def trashed(): return sorted(d for d in os.listdir(TRASH) if d.startswith('zz-del-') and os.path.isdir(os.path.join(TRASH, d))) if os.path.isdir(TRASH) else []
def exists(*parts): return os.path.exists(os.path.join(PROJECTS, *parts))
def readj(*parts): return json.load(open(os.path.join(PROJECTS, *parts), encoding='utf-8'))

async def wait_for(pred, timeout=6.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if pred(): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    return False

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

async def main():
    os.makedirs(OUT, exist_ok=True)
    sweep()
    for n, k in (('zz-del-a', 'design'), ('zz-del-b', 'docs'), ('zz-del-canvas', 'design'), ('zz-del-pages', 'design'), ('zz-del-doc', 'docs'), ('zz-del-motion', 'motion')): make(n, k)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and errs.append(m.text))

        # --- a whole project: the launcher ---------------------------------------------------------------
        await pg.goto(BASE + '/')
        await pg.locator('.lcard[data-project="zz-del-a"]').wait_for()
        before = open(os.path.join(PROJECTS, 'zz-del-a', 'canvas.json'), encoding='utf-8').read()
        await pg.locator('[data-more="zz-del-a"]').click()
        check('a project made here offers Move to trash in its menu', await pg.locator('.menu .mi.danger', has_text='Move to trash').count() == 1)
        await pg.screenshot(path=OUT + 'delete-menu.png')
        await pg.locator('.menu .mi', has_text='Move to trash').click()
        await expect(pg.locator('.lcard[data-project="zz-del-a"]')).to_have_count(0)
        check('the card leaves the launcher at once, with nothing asked', True)
        check('the folder moved into the trash, whole', not exists('zz-del-a') and len(trashed()) == 1 and os.path.exists(os.path.join(TRASH, trashed()[0], 'canvas.json')), str(trashed()))
        await expect(pg.locator('.toast')).to_contain_text('Moved “zz-del-a” to the trash')
        await pg.screenshot(path=OUT + 'delete-toast.png')
        await pg.locator('.toast-act').click()
        await pg.locator('.lcard[data-project="zz-del-a"]').wait_for()
        check('Undo in the toast brings the project back unchanged', exists('zz-del-a') and not trashed() and open(os.path.join(PROJECTS, 'zz-del-a', 'canvas.json'), encoding='utf-8').read() == before)

        # recently deleted: restore, and a name taken meanwhile
        api('PATCH', 'projects/zz-del-a', {'group': 'Del group'})
        await pg.reload()
        await pg.locator('[data-more="zz-del-a"]').click()
        await pg.locator('.menu .mi', has_text='Move to trash').click()
        await expect(pg.locator('[data-trash-open]')).to_be_visible()
        await expect(pg.locator('[data-trash-open] .n')).to_have_text('1')
        check('Recently deleted appears with a count once something is in the trash', True)
        await pg.locator('[data-trash-open]').click()
        dlg = pg.locator('.trashdlg')
        await expect(dlg.locator('[data-trashed="zz-del-a"]')).to_be_visible()
        await pg.screenshot(path=OUT + 'delete-trash.png')
        await dlg.locator('[data-restore="zz-del-a"]').click()
        await pg.locator('.lcard[data-project="zz-del-a"]').wait_for()
        check('Restore puts it back (and the dialog closes when the trash is empty)', exists('zz-del-a') and not trashed() and await pg.locator('.trashdlg').count() == 0)
        status, groups = api('GET', 'projects')
        check('its launcher group comes back with it', next(c for c in groups if c['name'] == 'zz-del-a').get('group') == 'Del group')

        await pg.locator('[data-more="zz-del-a"]').click()
        await pg.locator('.menu .mi', has_text='Move to trash').click()
        await expect(pg.locator('.lcard[data-project="zz-del-a"]')).to_have_count(0)
        make('zz-del-a', 'design')
        await pg.reload()
        await pg.locator('[data-trash-open]').click()
        await pg.locator('.trashdlg [data-restore="zz-del-a"]').click()
        await pg.locator('.lcard[data-project="zz-del-a-2"]').wait_for()
        check('Restore never overwrites: a name in use is restored under the next free one', exists('zz-del-a') and exists('zz-del-a-2'))

        # delete forever asks; cancelling keeps it
        await pg.locator('[data-more="zz-del-b"]').click()
        await pg.locator('.menu .mi', has_text='Move to trash').click()
        await expect(pg.locator('.lcard[data-project="zz-del-b"]')).to_have_count(0)
        await pg.locator('[data-trash-open]').click()
        await pg.locator('.trashdlg [data-forever="zz-del-b"]').click()
        await expect(pg.locator('.confirmdlg')).to_contain_text('Delete “zz-del-b” forever?')
        await pg.locator('.confirmdlg .btn.outline').click()
        check('Delete forever asks first, and Cancel keeps the project in the trash', len(trashed()) == 1)
        await pg.locator('.trashdlg [data-forever="zz-del-b"]').click()
        await pg.locator('.confirmdlg .btn.danger').click()
        ok = await wait_for(lambda: not trashed())
        check('confirmed, Delete forever removes it from the disk', ok)
        await expect(pg.locator('.trashdlg')).to_have_count(0)
        status, _ = api('DELETE', 'projects/zz-del-nothing')
        check('deleting a project that does not exist is a 404', status == 404, str(status))
        status, _ = api('POST', 'trash/not-there/restore')
        check('restoring something that is not in the trash is a 404', status == 404, str(status))

        # every kind moves to the trash whole and comes back through the same route
        for name, kind, index in (('zz-del-slides', 'slides', 'deck.json'), ('zz-del-ds', 'design-system', 'design-system.json'), ('zz-del-dash', 'dashboard', 'dash.json'), ('zz-del-motion', 'motion', 'motion.json'), ('zz-del-doc', 'docs', 'doc.json'), ('zz-del-canvas', 'design', 'canvas.json')):
            if kind in ('slides', 'design-system', 'dashboard'): make(name, kind)
            status, got = api('DELETE', 'projects/' + name)
            moved = status == 200 and not exists(name) and os.path.exists(os.path.join(TRASH, got['id'], index))
            status, back = api('POST', f"trash/{got['id']}/restore") if status == 200 else (0, {})
            check(f'a {kind} project goes to the trash and comes back whole', moved and status == 200 and back.get('name') == name and exists(name, index), f'{moved} {status}')

        # --- a page inside a project ---------------------------------------------------------------------
        # canvas: the last artboard can go too, and the page says how to start again
        await pg.goto(BASE + '/?p=zz-del-canvas')
        await pg.locator('.layers .lr').first.wait_for()
        boards = list(readj('zz-del-canvas', 'canvas.json')['boards'])
        check('a new canvas starts with one artboard', len(boards) == 1, str(boards))
        await pg.locator(f'.layers .lr[data-key="{boards[0]}"]').click()
        await pg.keyboard.press('Delete')
        ok = await wait_for(lambda: readj('zz-del-canvas', 'canvas.json')['boards'] == {} and not exists('zz-del-canvas', boards[0]))
        check('the last artboard can be deleted (Delete key)', ok)
        await expect(pg.locator('.layers .empty')).to_be_visible()
        await pg.locator('.toast', has_text='Deleted').last.locator('.toast-act').click()
        check('Undo brings the last artboard back', await wait_for(lambda: exists('zz-del-canvas', boards[0]) and boards[0] in readj('zz-del-canvas', 'canvas.json')['boards']))

        # slides: the last slide
        await pg.goto(BASE + '/?p=zz-del-slides')
        await pg.locator('.thumb').first.wait_for()
        sid = readj('zz-del-slides', 'deck.json')['order'][0]
        await pg.locator('.thumb').first.click(button='right')
        await pg.get_by_role('menuitem', name='Delete').click()
        ok = await wait_for(lambda: readj('zz-del-slides', 'deck.json')['order'] == [] and not exists('zz-del-slides', f'slides/{sid}.html'))
        check('the last slide can be deleted, leaving a deck that says how to start again', ok)
        await expect(pg.locator('.stage .empty')).to_contain_text('No slides')
        await pg.locator('.toast', has_text='Deleted').last.locator('.toast-act').click()
        check('Undo brings the last slide back', await wait_for(lambda: readj('zz-del-slides', 'deck.json')['order'] == [sid] and exists('zz-del-slides', f'slides/{sid}.html')))

        # canvas: a page goes from the page menu with its artboards (and their files) and its notes; Undo
        # brings it back; the last page can go too, leaving the canvas saying how to draw a new artboard
        PAGES = os.path.join(PROJECTS, 'zz-del-pages')
        BOARD = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<div style="width:400px;height:300px;box-sizing:border-box;padding:24px;background:#ffffff">
  <h1 style="margin:0;font-size:24px">{title}</h1>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":400,"height":300}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
'''
        for one in ('One', 'Two'):
            open(os.path.join(PAGES, one + '.dc.html'), 'w', encoding='utf-8').write(BOARD.replace('{title}', one))
        with open(os.path.join(PAGES, 'canvas.json'), 'w', encoding='utf-8') as f:
            json.dump({'v': 3, 'title': 'zz-del-pages',
                       'boards': {'One.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'One', 'page': 'p1'},
                                  'Two.dc.html': {'x': 0, 'y': 0, 'w': 400, 'h': 300, 'title': 'Two', 'page': 'p2'}},
                       'order': ['One.dc.html', 'Two.dc.html'],
                       'notes': {'n1': {'x': 20, 'y': 20, 'text': 'left', 'page': 'p1'},
                                 'n2': {'x': 20, 'y': 20, 'text': 'right', 'page': 'p2'}},
                       'pages': [{'id': 'p1', 'name': 'Page 1'}, {'id': 'p2', 'name': 'Page 2'}],
                       'launch': {'view': 'canvas'}, 'designSystems': []}, f)
        async def select_page(name):
            if name not in await pg.locator('.bar.left .tb.text').inner_text():
                await pg.locator('.bar.left .tb.text').click()
                await pg.locator('.menu .mi', has_text=name).click()
        async def delete_page():
            await pg.locator('.bar.left .tb.text').click()
            await pg.locator('.menu .mi.danger').click()
        await pg.goto(BASE + '/?p=zz-del-pages')
        await pg.locator('[data-board="One.dc.html"]').wait_for()
        await select_page('Page 2')
        await pg.locator('[data-board="Two.dc.html"]').wait_for()
        check('each page shows only its own artboard', await pg.locator('[data-board="One.dc.html"]').count() == 0)
        await pg.locator('.bar.left .tb.text').click()
        check('the page menu offers Delete for a page', await pg.locator('.menu .mi.danger').count() == 1, 'the page menu has no Delete item')
        await pg.screenshot(path=OUT + 'delete-page-menu.png')
        await pg.locator('.menu .mi.danger').click()
        ok = await wait_for(lambda: [p['id'] for p in readj('zz-del-pages', 'canvas.json')['pages']] == ['p1']
                            and 'Two.dc.html' not in readj('zz-del-pages', 'canvas.json')['boards']
                            and 'Two.dc.html' not in readj('zz-del-pages', 'canvas.json')['order']
                            and 'n2' not in readj('zz-del-pages', 'canvas.json')['notes']
                            and not exists('zz-del-pages', 'Two.dc.html'))
        check('deleting a page removes it, its artboard file and its note', ok)
        check('the other page keeps its artboard and note', exists('zz-del-pages', 'One.dc.html') and 'One.dc.html' in readj('zz-del-pages', 'canvas.json')['boards'] and 'n1' in readj('zz-del-pages', 'canvas.json')['notes'])
        await pg.locator('.toast', has_text='Deleted “Page 2”').locator('.toast-act').click()
        ok = await wait_for(lambda: [p['id'] for p in readj('zz-del-pages', 'canvas.json')['pages']] == ['p1', 'p2']
                            and 'Two.dc.html' in readj('zz-del-pages', 'canvas.json')['boards']
                            and 'n2' in readj('zz-del-pages', 'canvas.json')['notes']
                            and exists('zz-del-pages', 'Two.dc.html'))
        check('Undo brings the page, its artboard file and its note back', ok)

        # down to one page, then the last one goes too and the canvas shows its empty state
        await select_page('Page 2')
        await delete_page()
        check('a page can be deleted down to one', await wait_for(lambda: [p['id'] for p in readj('zz-del-pages', 'canvas.json')['pages']] == ['p1']))
        await delete_page()
        ok = await wait_for(lambda: readj('zz-del-pages', 'canvas.json')['pages'] == []
                            and readj('zz-del-pages', 'canvas.json')['boards'] == {}
                            and readj('zz-del-pages', 'canvas.json')['notes'] == {}
                            and not exists('zz-del-pages', 'One.dc.html'))
        check('the last page can be deleted too, leaving an empty canvas', ok)
        await expect(pg.locator('.layers .empty')).to_be_visible()
        await pg.screenshot(path=OUT + 'delete-page-empty.png')
        await pg.locator('.bar.left .tb.text').click()
        check('the empty canvas still offers New page', await pg.locator('.menu .mi', has_text='New page').count() == 1)
        await pg.keyboard.press('Escape')
        await pg.locator('.toast', has_text='Deleted “Page 1”').locator('.toast-act').click()
        ok = await wait_for(lambda: [p['id'] for p in readj('zz-del-pages', 'canvas.json')['pages']] == ['p1']
                            and 'One.dc.html' in readj('zz-del-pages', 'canvas.json')['boards']
                            and 'n1' in readj('zz-del-pages', 'canvas.json')['notes']
                            and exists('zz-del-pages', 'One.dc.html'))
        check('Undo brings the last page back', ok)

        # docs: a page's subpages stay when it is deleted; the last page can go and “+ Tab” starts again
        await pg.goto(BASE + '/?p=zz-del-doc')
        await pg.locator('.tabrow').first.wait_for()
        await pg.locator('.addtab').click()
        await expect(pg.locator('.tabrow')).to_have_count(2)
        tabs = [t['id'] for t in readj('zz-del-doc', 'doc.json')['tabs']]
        check('two tabs to start', len(tabs) == 2, str(tabs))
        second = pg.locator('.tabrow').nth(1).locator('.tabname')
        await second.focus()
        await pg.keyboard.press('Delete')
        await expect(pg.locator('.tabrow')).to_have_count(1)
        ok = await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 1)
        check('Delete on a focused tab deletes it, asking nothing', ok)
        await pg.locator('.toast').last.locator('.toast-act').click()
        await expect(pg.locator('.tabrow')).to_have_count(2)
        check('Undo brings the tab back', await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 2))
        await pg.locator('.tabrow').nth(1).locator('.tabname').focus()
        await pg.keyboard.press('Backspace')
        await expect(pg.locator('.tabrow')).to_have_count(1)

        # a root with a subpage: deleting it keeps the subpage, as a page of its own
        root = readj('zz-del-doc', 'doc.json')['tabs'][0]['id']
        await pg.locator('.tabrow .more').first.click()
        await pg.locator('.menu .mi', has_text='Add subtab').click()
        await expect(pg.locator('.tabrow')).to_have_count(2)
        child = [t['id'] for t in readj('zz-del-doc', 'doc.json')['tabs'] if t.get('parent') == root][0]
        await pg.locator('.tabrow:not(.sub) .tabname').first.focus()
        await pg.keyboard.press('Delete')
        ok = await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 1)
        left = readj('zz-del-doc', 'doc.json')['tabs']
        check('deleting a page keeps its subpage, which becomes a page of its own', ok and left[0]['id'] == child and 'parent' not in left[0], str(left))
        check('the page file is gone and the subpage file stays', not exists('zz-del-doc', f'tabs/{root}.md') and exists('zz-del-doc', f'tabs/{child}.md'))
        await pg.locator('.toast', has_text='Deleted').last.locator('.toast-act').click()
        back = await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 2)
        rows = readj('zz-del-doc', 'doc.json')['tabs']
        check('Undo puts the page back and its subpage under it', back and next(t for t in rows if t['id'] == child).get('parent') == root and exists('zz-del-doc', f'tabs/{root}.md'), str(rows))

        # the last page can be deleted; the empty doc names the way to start again
        await pg.locator('.tabrow:not(.sub) .tabname').first.focus()
        await pg.keyboard.press('Delete')
        await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 1)
        await pg.locator('.tabrow .tabname').first.focus()
        await pg.keyboard.press('Delete')
        ok = await wait_for(lambda: readj('zz-del-doc', 'doc.json')['tabs'] == [])
        check('the last tab can be deleted', ok)
        await expect(pg.locator('.docempty')).to_contain_text('No pages yet')
        await pg.locator('.toast', has_text='Deleted').last.locator('.toast-act').click()
        check('Undo brings the last tab back', await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 1))
        await pg.locator('.tabrow .tabname').first.focus()
        await pg.keyboard.press('Delete')
        await wait_for(lambda: readj('zz-del-doc', 'doc.json')['tabs'] == [])
        await pg.locator('.addtab').click()
        check('“+ Tab” starts a page in the empty doc', await wait_for(lambda: len(readj('zz-del-doc', 'doc.json')['tabs']) == 1))

        # motion: a selected scene; the last one can go too
        await pg.goto(BASE + '/?p=zz-del-motion')
        await pg.locator('.mscene').first.wait_for()
        n0 = len(readj('zz-del-motion', 'motion.json')['order'])
        await pg.locator('.mscene').first.click(button='right')
        await pg.get_by_role('menuitem', name='Duplicate').click()
        await expect(pg.locator('.mscene')).to_have_count(n0 + 1)
        await pg.locator('.mscene').nth(1).focus()
        await pg.keyboard.press('Delete')
        await expect(pg.locator('.mscene')).to_have_count(n0)
        ok = await wait_for(lambda: len(readj('zz-del-motion', 'motion.json')['order']) == n0)
        check('Delete on a focused scene deletes it', ok)
        await pg.locator('.toast').last.locator('.toast-act').click()
        await expect(pg.locator('.mscene')).to_have_count(n0 + 1)
        check('Undo brings the scene back', await wait_for(lambda: len(readj('zz-del-motion', 'motion.json')['order']) == n0 + 1))
        while await pg.locator('.mscene').count():
            await pg.locator('.mscene').first.click(button='right')
            await pg.get_by_role('menuitem', name='Delete').click()
            await pg.wait_for_timeout(300)
        ok = await wait_for(lambda: readj('zz-del-motion', 'motion.json')['order'] == [])
        check('the last scene can be deleted, leaving a piece that says how to start again', ok)
        await expect(pg.locator('.lhint')).to_contain_text('no scenes')
        await pg.locator('.toast', has_text='Deleted').last.locator('.toast-act').click()
        check('Undo brings the last scene back', await wait_for(lambda: len(readj('zz-del-motion', 'motion.json')['order']) == 1))

        check('no page errors', not errs, '; '.join(errs[:3]))
        await b.close()
    sweep()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    raise SystemExit(1 if bad else 0)

asyncio.run(main())
