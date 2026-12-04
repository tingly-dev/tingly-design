"""End-to-end checks for the project-level version history (.design/version-history.md): an automatic version
after an edit in every kind, a manual version with a note, a restore that writes the old content and keeps the
state it replaced, the retention rule, content-addressed storage, a deleted file coming back, and the dialog in
the editor (including a restore while an edit is still saving).

The automatic/retention checks start a server of their own with small thresholds, so they do not wait five
minutes or depend on the shared server's settings. Run with `pnpm dev` up: python3 e2e/versions.py"""
import asyncio
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
API = os.environ.get('DC_API', 'http://localhost:8787')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJECTS = os.path.join(REPO, 'projects')
TRASH = os.path.join(PROJECTS, '.trash')
TSX = os.path.join(REPO, 'apps/server/node_modules/.bin/tsx')
UI_PROJECT = 'zz-versions-ui'

results = []


def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))


def sweep():
    shutil.rmtree(os.path.join(PROJECTS, UI_PROJECT), ignore_errors=True)
    if os.path.isdir(TRASH):
        for d in os.listdir(TRASH):
            if d.startswith('zz-versions-'): shutil.rmtree(os.path.join(TRASH, d), ignore_errors=True)


def request(base, method, path, body=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(
        base + path,
        method=method,
        data=data,
        headers={'content-type': 'application/octet-stream' if raw is not None else 'application/json'},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'null')


# ---------------------------------------------------------------- a server with small thresholds

def start_server():
    tmp = tempfile.mkdtemp(prefix='dc-versions-')
    env = {k: v for k, v in os.environ.items() if not k.startswith('ANTHROPIC_')}
    env.update(
        NODE_ENV='production',
        PORT='0',
        # tsx's IPC socket lives in TMPDIR and a Unix socket path is capped at ~108 bytes; the
        # project's own TMPDIR is longer than that, so the private server uses the short system one
        TMPDIR='/tmp',
        DC_PROJECTS=os.path.join(tmp, 'projects'),
        DC_SAMPLES='0',
        DC_EXIT_WITH_STDIN='1',
        DC_CONFIG=os.path.join(tmp, 'ai.json'),
        DC_VERSIONS_EVERY_MS='0',
        DC_VERSIONS_DEBOUNCE_MS='40',
        DC_VERSIONS_KEEP='3',
        DC_VERSIONS_DAYS='30',
    )
    proc = subprocess.Popen(
        [TSX, 'src/index.ts'],
        cwd=os.path.join(REPO, 'apps/server'),
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    base = None
    for line in proc.stdout:
        m = re.search(r'TINGLY_DESIGN_READY (\{.*\})', line)
        if m:
            base = f"http://127.0.0.1:{json.loads(m.group(1))['port']}"
            break
    assert base, 'the private server did not start'
    # keep draining its output so a full pipe cannot stall it
    threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
    return proc, base, tmp


def files_at(base, name):
    return request(base, 'GET', f'/api/projects/{urllib.parse.quote(name)}/files')[1]['files']


def put(base, name, path, content, version):
    q = urllib.parse.quote(path, safe='')
    return request(base, 'PUT', f'/api/projects/{urllib.parse.quote(name)}/file?path={q}', {'content': content, 'baseVersion': version, 'actor': 'human', 'summary': 'e2e'})


def delete_file(base, name, path, version):
    q = urllib.parse.quote(path, safe='')
    return request(base, 'DELETE', f'/api/projects/{urllib.parse.quote(name)}/file?path={q}&baseVersion={urllib.parse.quote(version)}')


def versions_at(base, name):
    return request(base, 'GET', f'/api/projects/{urllib.parse.quote(name)}/versions')[1]


def make_version(base, name, note):
    return request(base, 'POST', f'/api/projects/{urllib.parse.quote(name)}/versions', {'note': note})[1]['version']


def kind_file(kind, files):
    if kind == 'design': return next(f for f in files if f.endswith('.dc.html'))
    if kind == 'slides': return next(f for f in files if f.startswith('slides/') and f.endswith('.html'))
    if kind == 'motion': return next(f for f in files if f.startswith('scenes/') and f.endswith('.html'))
    if kind == 'docs': return next(f for f in files if f.startswith('tabs/') and f.endswith('.md'))
    if kind == 'design-system': return 'tokens.json'
    return 'files/index.html'


async def wait_api(pred, timeout=6.0):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if pred(): return True
        except Exception:
            pass
        await asyncio.sleep(0.1)
    return False


async def kind_flow(base, kind):
    name = f'zz-ver-{kind}'
    request(base, 'POST', '/api/projects', {'name': name, 'title': name, 'kind': kind})
    files = files_at(base, name)
    f = kind_file(kind, files)
    orig, v = files[f]['content'], files[f]['version']
    put(base, name, f, orig + '\n<!-- first -->', v)
    auto = await wait_api(lambda: any(x['trigger'] == 'auto' for x in versions_at(base, name)['versions']))
    check(f'{kind}: an edit leaves an automatic version', auto)
    man = make_version(base, name, f'{kind} note')
    check(f'{kind}: a manual version keeps its note', bool(man and man['note'] == f'{kind} note'))
    cur = files_at(base, name)[f]
    put(base, name, f, orig + '\n<!-- second -->', cur['version'])
    await wait_api(lambda: files_at(base, name)[f]['content'].endswith('<!-- second -->'))
    detail = request(base, 'GET', f"/api/projects/{name}/versions/{man['id']}")[1]
    check(f'{kind}: the version differs from the project now', detail['totals']['changed'] >= 1, str(detail.get('totals')))
    status, r = request(base, 'POST', f"/api/projects/{name}/versions/{man['id']}/restore", {})
    check(f'{kind}: restore writes the old file', status == 200 and not r['same'] and any(x['path'] == f for x in r['files']))
    check(f'{kind}: content is the version again', files_at(base, name)[f]['content'].endswith('<!-- first -->'))
    check(f'{kind}: restore itself leaves a version', any(x['trigger'] == 'restore' for x in versions_at(base, name)['versions']))
    if r.get('backup'):
        request(base, 'POST', f"/api/projects/{name}/versions/{r['backup']}/restore", {})
        check(f'{kind}: the pre-restore state can be restored in turn', files_at(base, name)[f]['content'].endswith('<!-- second -->'))


async def storage_checks(base, projects_dir):
    # content-addressed: the second snapshot of a project with one changed file stores almost nothing new
    name = 'zz-ver-big'
    request(base, 'POST', '/api/projects', {'name': name, 'title': name, 'kind': 'design'})
    files = files_at(base, name)
    board = kind_file('design', files)
    request(base, 'POST', f'/api/projects/{name}/assets?name=big.png', raw=b'\x89PNG\r\n\x1a\n' + b'x' * (512 * 1024))
    first = make_version(base, name, 'with a big upload')
    check('a first snapshot stores the upload once', first['added'] >= 512 * 1024, str(first.get('added')))
    files = files_at(base, name)
    put(base, name, board, files[board]['content'] + '\n<!-- small -->', files[board]['version'])
    second = make_version(base, name, 'one small file changed')
    check('a second snapshot stores only what changed', second['added'] < 4096, str(second.get('added')))
    usage = versions_at(base, name)['usage']
    check('the list reports the disk the objects use', usage['bytes'] >= 512 * 1024, str(usage))

    # a file added since a version is put back by restoring it
    files = files_at(base, name)
    request(base, 'PUT', f'/api/projects/{name}/file?path=extra.dc.html', {'content': '<div>extra</div>', 'baseVersion': None, 'actor': 'human'})
    with_extra = make_version(base, name, 'with an extra board')
    files = files_at(base, name)
    delete_file(base, name, 'extra.dc.html', files['extra.dc.html']['version'])
    check('the extra file is gone before the restore', 'extra.dc.html' not in files_at(base, name))
    request(base, 'POST', f"/api/projects/{name}/versions/{with_extra['id']}/restore", {})
    check('restoring a version puts a file added since back', 'extra.dc.html' in files_at(base, name))

    # restoring one project never touches another
    other = 'zz-ver-other'
    request(base, 'POST', '/api/projects', {'name': other, 'title': other, 'kind': 'design'})
    ofile = kind_file('design', files_at(base, other))
    before = files_at(base, other)[ofile]['content']
    man = make_version(base, name, 'isolated', )
    files = files_at(base, name)
    request(base, 'PUT', f'/api/projects/{name}/file?path={urllib.parse.quote(board, safe="")}', {'content': files[board]['content'] + '\n<!-- x -->', 'baseVersion': files[board]['version'], 'actor': 'human'})
    request(base, 'POST', f"/api/projects/{name}/versions/{man['id']}/restore", {})
    check('a restore touches only its own project', files_at(base, other)[ofile]['content'] == before)

    # retention: with KEEP=3, older automatic versions go and the manual one stays
    for i in range(5):
        files = files_at(base, name)
        put(base, name, board, files[board]['content'] + f'\n<!-- auto {i} -->', files[board]['version'])
        await asyncio.sleep(0.35)
    lst = versions_at(base, name)
    autos = [x for x in lst['versions'] if x['trigger'] == 'auto']
    check('retention keeps at most the configured number of automatic versions', len(autos) <= 3, str(len(autos)))
    check('retention never drops a manual version', any(x['trigger'] == 'manual' for x in lst['versions']))

    # a manifest from a newer format is refused, not written wrong
    vdir = os.path.join(projects_dir, name, '.history', 'versions')
    os.makedirs(vdir, exist_ok=True)
    future = '2099-01-01T00-00-00-000Z-abcd'
    with open(os.path.join(vdir, future + '.json'), 'w', encoding='utf-8') as fh:
        json.dump({'format': 99, 'id': future, 'at': '2099-01-01T00:00:00.000Z', 'trigger': 'auto', 'files': {}}, fh)
    status, body = request(base, 'GET', f'/api/projects/{name}/versions/{future}')
    check('a manifest from a newer format is refused with a clear error', status == 400 and 'newer' in (body.get('error') or ''), str(body))
    status, _ = request(base, 'POST', f'/api/projects/{name}/versions/{future}/restore', {})
    check('a newer-format version is not restored', status == 400)
    status, _ = request(base, 'GET', f'/api/projects/{name}/versions/2020-01-01T00-00-00-000Z-dead')
    check('an unknown version is a 404', status == 404)


# ---------------------------------------------------------------- the editor dialog

async def ui_checks():
    request(API, 'POST', '/api/projects', {'name': UI_PROJECT, 'title': UI_PROJECT, 'kind': 'design'})
    files = files_at(API, UI_PROJECT)
    board = kind_file('design', files)
    original = files[board]['content']
    request(API, 'POST', f'/api/projects/{UI_PROJECT}/versions', {'note': 'UI checkpoint'})
    # an outside change the dialog should offer to undo
    files = files_at(API, UI_PROJECT)
    put(API, UI_PROJECT, board, original + '\n<!-- ui now -->', files[board]['version'])

    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and errs.append(m.text))

        await pg.goto(BASE + f'/?p={UI_PROJECT}')
        await pg.locator('header.topbar').wait_for()
        main = pg.frame_locator('[data-board="Main.dc.html"] iframe')
        await main.locator('body').wait_for()

        async def open_history():
            await pg.locator('.pmenu button.tb').click()
            await pg.locator('.menu .mi', has_text='Version history').click()
            await pg.locator('.versionsdlg').wait_for()

        await open_history()
        check('the project menu opens the version history dialog', await pg.locator('.versionsdlg').is_visible())
        row = pg.locator('.versionsdlg .vrow', has_text='UI checkpoint')
        check('the timeline lists the manual version with its note', await row.count() == 1)
        await row.click()
        await pg.locator('.versionsdlg [data-versions-restore]').wait_for()
        check('the picked version shows what restoring would change', await pg.locator('.versionsdlg .vsummary').count() == 1)
        await pg.screenshot(path=OUT + 'versions-dialog.png')
        await pg.keyboard.press('Escape')
        await expect(pg.locator('.versionsdlg')).to_have_count(0)

        # a restore while a text edit is still saving: the confirm says the edit is saved first
        await pg.route('**/api/projects/*/file*', slow)
        await main.locator('p').first.dblclick()
        await pg.keyboard.type('PENDING')
        await pg.keyboard.press('Enter')
        await open_history()
        await pg.locator('.versionsdlg .vrow', has_text='UI checkpoint').click()
        await pg.locator('.versionsdlg [data-versions-restore]').wait_for()
        await pg.locator('.versionsdlg [data-versions-restore]').click()
        await pg.locator('.confirmdlg').wait_for()
        check('the confirm says pending edits are saved first', 'pending edits are saved first' in (await pg.locator('.confirmdlg').inner_text()))
        await pg.screenshot(path=OUT + 'versions-confirm.png')
        await pg.locator('.confirmdlg .btn.danger').click()
        try:
            await pg.locator('.toast', has_text='Version restored').wait_for(timeout=10000)
            toasted = True
        except Exception:
            toasted = False
        check('the restore reports back in a toast', toasted)
        ok = await wait_api(lambda: files_at(API, UI_PROJECT)[board]['content'] == original, 8)
        check('the pending edit is saved and then the version is restored', ok)
        await pg.unroute('**/api/projects/*/file*')

        # the shortcut opens it too
        await pg.keyboard.press('Escape')
        await pg.keyboard.press('Control+Shift+H')
        check('⇧⌘H opens the version history', await pg.locator('.versionsdlg').count() == 1)
        await pg.screenshot(path=OUT + 'versions-shortcut.png')
        await pg.keyboard.press('Escape')

        check('no page errors', not errs, '; '.join(errs[:3]))
        await b.close()


async def slow(route):
    await asyncio.sleep(1.5)
    try:
        await route.continue_()
    except Exception:
        pass


async def main():
    os.makedirs(OUT, exist_ok=True)
    sweep()
    proc, base, tmp = start_server()
    try:
        for kind in ('design', 'slides', 'motion', 'docs', 'design-system', 'dashboard'):
            await kind_flow(base, kind)
        await storage_checks(base, os.path.join(tmp, 'projects'))
    finally:
        try:
            proc.stdin.close()
        except Exception:
            pass
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)

    await ui_checks()
    sweep()

    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    raise SystemExit(1 if bad else 0)


asyncio.run(main())
