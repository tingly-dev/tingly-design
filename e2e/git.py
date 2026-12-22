"""End-to-end checks for committing a project to git. Run with `pnpm dev` up: python3 e2e/git.py"""
import os, asyncio, subprocess, json, shutil, urllib.request
from playwright.async_api import async_playwright, expect
from common import capture
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
API = os.environ.get('DC_API', 'http://localhost:8787')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
SHOTS = os.environ.get('DC_SHOTS')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
TMP = os.path.realpath('/tmp/dc-git-e2e')
SAMPLES = {'tingly-box-console-canvas': 'design', 'tingly-design-intro-slides': 'slides', 'tingly-design-system': 'design-system', 'tingly-box-usage-dashboard': 'dashboard', 'tingly-design-guide-doc': 'docs', 'tingly-design-motion': 'motion'}

check, results = checker()
def call(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'content-type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')

def git(cwd, *args):
    return subprocess.run(['git', *args], cwd=cwd, capture_output=True, text=True).stdout.strip()

def links():
    f = os.path.join(REPO, 'projects', '.links.json')
    return json.load(open(f)) if os.path.exists(f) else {}

def cleanup():
    for name, path in links().items():
        if path.startswith(TMP): call('DELETE', f'/api/links/{name}')
    shutil.rmtree(TMP, ignore_errors=True)

def copy(sample, dst):
    shutil.copytree(os.path.join(REPO, 'projects', sample), dst, ignore=shutil.ignore_patterns('.journal.jsonl', '.runs.json', 'renders'))
    return call('POST', '/api/links', {'path': dst})[1]['name']

async def shot(pg, name):
    await capture(pg, OUT + f'git-{name}.png', SHOTS, f'{name}.png')

async def open_commit(pg, name):
    await pg.goto(BASE + f'/?p={name}')
    await pg.locator('header.topbar').wait_for(timeout=15000)
    await pg.locator('.syncchip').click()
    await pg.locator('[data-commit]').click()
    dlg = pg.locator('.ldialog.lcommit')
    await expect(dlg.locator('.commit-where:not([data-state="checking"])')).to_be_visible()
    return dlg

async def main():
    os.makedirs(OUT, exist_ok=True)
    if SHOTS: os.makedirs(SHOTS, exist_ok=True)
    cleanup()
    os.makedirs(TMP)
    loose = copy('tingly-design-guide-doc', os.path.join(TMP, 'notes'))
    code = os.path.join(TMP, 'code')
    os.makedirs(code)
    git(code, 'init', '-q', '-b', 'main')
    open(os.path.join(code, 'README.md'), 'w').write('code\n')
    git(code, 'add', '.'); git(code, 'commit', '-q', '-m', 'start')
    inside = copy('tingly-box-console-canvas', os.path.join(code, 'design'))
    open(os.path.join(code, 'README.md'), 'a').write('work in progress\n')

    st, g = call('GET', f'/api/projects/{loose}/git')
    check('a folder in no repository says so, with the folder a new one would go in', g.get('repo') is None and g.get('folder', '').endswith('/notes'), str(g))
    st, g = call('GET', f'/api/projects/{inside}/git')
    check('a folder inside a code repository has no repository of its own; the code repository is named as left alone', g.get('repo') is None and (g.get('outer') or '').endswith('/code') and g.get('changes') == 0, str(g))
    st, r = call('POST', f'/api/projects/{loose}/commit', {'message': 'x'})
    check('committing with no repository and no consent changes nothing', not r.get('ok') and not os.path.exists(os.path.join(TMP, 'notes', '.git')), str(r))

    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        for lang, scheme in (('zh-CN', 'light'), ('en-US', 'dark')):
            ctx = await b.new_context(locale=lang, viewport={'width': 1440, 'height': 900}, color_scheme=scheme)
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            tag = f'{lang[:2]}-{scheme}'
            if lang == 'zh-CN':
                # --- no repository: the stages tab says to commit first ----------------------------
                await pg.goto(BASE + f'/?p={loose}')
                await pg.locator('header.topbar').wait_for(timeout=15000)
                await pg.locator('.syncchip').click()
                await pg.locator('[data-jtab="stages"]').click()
                await expect(pg.locator('[data-stages] .empty')).to_contain_text('阶段')
                check('with no repository, the stages tab says to commit first', True)
                # --- no repository: the first commit creates one, in one confirmation ------------
                dlg = await open_commit(pg, loose)
                await expect(dlg.locator('.commit-where')).to_contain_text(os.path.join(TMP, 'notes'))
                check('the commit dialog says a repository will be created in the project folder', await dlg.locator('.commit-where[data-state="new"]').count() == 1)
                await shot(pg, f'commit-new-{tag}')
                await dlg.locator('button[type=submit]').click()
                await expect(dlg).to_have_count(0)
                check('confirming creates the repository and makes the first commit', git(os.path.join(TMP, 'notes'), 'rev-list', '--count', 'HEAD') == '1')
                dlg = await open_commit(pg, loose)
                check('with nothing changed, commit is disabled and says why', await dlg.locator('button[type=submit]').is_disabled() and await dlg.locator('.commit-changes').count() == 1)
                await pg.keyboard.press('Escape')
                tab = next(f for f in os.listdir(os.path.join(TMP, 'notes', 'tabs')))
                open(os.path.join(TMP, 'notes', 'tabs', tab), 'a').write('\nA new line.\n')
                dlg = await open_commit(pg, loose)
                await expect(dlg.locator('.commit-changes')).to_contain_text('1')
                await dlg.locator('input').fill('docs: a new line')
                await dlg.locator('button[type=submit]').click()
                await expect(dlg).to_have_count(0)
                check('the next commit lands in the project\'s own repository', git(os.path.join(TMP, 'notes'), 'log', '-1', '--format=%s') == 'docs: a new line')

            # --- jump back to a stage: the project's commits, forward-only, one toast Undo ---------
            notes_dir = os.path.join(TMP, 'notes')
            tabfile = os.path.join(notes_dir, 'tabs', next(f for f in os.listdir(os.path.join(notes_dir, 'tabs'))))
            st, s = call('GET', f'/api/projects/{loose}/git/stages')
            check(f'[{tag}] the stages endpoint lists the project\'s commits, newest first', s.get('repo') and len(s.get('stages', [])) == 2 and s['stages'][0]['message'] == 'docs: a new line', str(s))
            st, r = call('POST', f'/api/projects/{loose}/git/restore', {'stage': 'deadbeef'})
            check(f'[{tag}] a stage that is not a commit of the project is refused', st == 400, str(r))
            open(tabfile, 'a').write('\nSecond change, not committed.\n')
            before = open(tabfile).read()
            await pg.goto(BASE + f'/?p={loose}')
            await pg.locator('header.topbar').wait_for(timeout=15000)
            await pg.locator('.syncchip').click()
            await pg.locator('[data-jtab="stages"]').click()
            rows = pg.locator('.sline')
            await expect(rows).to_have_count(2)
            await shot(pg, f'stage-list-{tag}')
            await rows.last.locator('[data-jump]').click()
            dlg = pg.locator('.ldialog.lcommit')
            await expect(dlg.locator('.commit-where').last).not_to_contain_text('…')
            await shot(pg, f'stage-jump-{tag}')
            check(f'[{tag}] the jump dialog counts what it would change, from a real dry run', '1' in await dlg.locator('.commit-where').last.inner_text())
            await dlg.locator('button[type=submit]').click()
            await expect(dlg).to_have_count(0)
            await expect(pg.locator('.toast-act')).to_be_visible()
            restored = subprocess.run(['git', 'show', 'HEAD~1:./' + os.path.relpath(tabfile, notes_dir).replace(os.sep, '/')], cwd=notes_dir, capture_output=True, text=True).stdout
            check(f'[{tag}] jumping back writes the stage\'s files over the project', open(tabfile).read() == restored and open(tabfile).read() != before)
            st, j = call('GET', f'/api/projects/{loose}/journal')
            last = (j if isinstance(j, list) else j.get('journal') or [{}])[-1]
            check(f'[{tag}] the jump lands in the change log', last.get('summary', '').startswith('restored stage'), str(last))
            await pg.locator('.toast-act').click()
            for _ in range(20):
                if open(tabfile).read() == before:
                    break
                await asyncio.sleep(0.25)
            check(f'[{tag}] the toast\'s Undo writes the pre-jump work back', open(tabfile).read() == before)

            # --- inside someone's repository: the project gets its own, the code repository is left alone ---
            dlg = await open_commit(pg, inside)
            if lang == 'zh-CN':
                await expect(dlg.locator('.commit-where[data-state="new"]')).to_have_count(1)
                await expect(dlg.locator('[data-outer]')).to_contain_text('code')
                check(f'[{tag}] the dialog says the project gets its own repository and names the one around it as left alone', True)
            else:
                # the first pass gave it its own: that one is named, the code repository is not
                await expect(dlg.locator('.commit-where[data-state="repo"]')).to_contain_text('design')
                check(f'[{tag}] once it has its own repository the dialog names that one', await dlg.locator('[data-outer]').count() == 0)
            await shot(pg, f'commit-repo-{tag}')
            if lang == 'zh-CN':
                head = git(code, 'rev-parse', 'HEAD')
                await dlg.locator('button[type=submit]').click()
                await expect(dlg).to_have_count(0)
                own = os.path.join(code, 'design')
                check('the commit lands in a repository of the project\'s own, in its folder', git(own, 'rev-list', '--count', 'HEAD') == '1' and git(own, 'rev-parse', '--show-toplevel') == os.path.realpath(own))
                check('the code repository around it keeps its history and its index', git(code, 'rev-parse', 'HEAD') == head and git(code, 'diff', '--cached', '--name-only') == '' and 'README.md' in git(code, 'status', '--porcelain'))
            else:
                await pg.keyboard.press('Escape')

            # --- every kind has the commit button ------------------------------------------------
            if lang == 'zh-CN':
                for sample, kind in SAMPLES.items():
                    await pg.goto(BASE + f'/?p={sample}')
                    await pg.locator('header.topbar').wait_for(timeout=15000)
                    await pg.locator('.syncchip').click()
                    check(f'the {kind} editor has commit in its change log', await pg.locator('[data-commit]').count() == 1)
                    await pg.locator('[data-jtab="stages"]').click()
                    check(f'the {kind} editor has the stages tab in its change log', await pg.locator('[data-stages]').count() == 1)

            # --- new project: optional repository from the start ---------------------------------
            await pg.goto(BASE + '/')
            await pg.locator('.lmain [data-project]').first.wait_for()
            await pg.locator('.lnewbtn').click()
            await pg.locator('.menu [data-new="docs"] [role=menuitem], .menu [data-new="docs"] button').first.click()
            nd = pg.locator('.ldialog')
            await expect(nd.locator('[data-git]')).to_be_visible()
            check(f'[{tag}] in the projects folder (itself in a repository) a repository of its own is offered', True)
            await nd.locator('.folder .input').fill(os.path.join(code, 'more'))
            await expect(nd.locator('.where-hint')).to_contain_text('more')
            await expect(nd.locator('[data-git]')).to_be_visible()
            check(f'[{tag}] inside another repository it is offered too', True)
            fresh = os.path.join(TMP, f'fresh-{lang[:2]}')
            await nd.locator('.folder .input').fill(fresh)
            await expect(nd.locator('[data-git]')).to_be_visible()
            await nd.locator('[data-git] input').check()
            await nd.locator('input').first.fill('Brief' if lang == 'en-US' else '简报')
            await shot(pg, f'new-git-{tag}')
            await nd.locator('button[type=submit]').click()
            await pg.wait_for_url('**/?p=fresh*')
            await pg.locator('header.topbar').wait_for()
            check(f'[{tag}] ticking it creates the project with a repository and a first commit', git(fresh, 'rev-list', '--count', 'HEAD') == '1')
            check(f'[{tag}] no page errors', not errs, str(errs[:3]))
            await ctx.close()
        await b.close()
    cleanup()
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    if failed: raise SystemExit(1)

# a run stopped by an exception (a timed-out wait) must not leave its projects behind: the next run refuses a dirty projects/
try:
    asyncio.run(main())
finally:
    cleanup()
