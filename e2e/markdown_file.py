"""End-to-end checks for a Markdown file opened on its own (.design/standalone-markdown.md).

`tingly-design open ./README.md` (relative and absolute) on a file in a temporary folder outside the projects folder
opens it as a full doc: the same DocsApp, its one tab the file. Edits are written to the file in place with front
matter and untouched blocks kept; nothing is made beside it and nothing joins the launcher. A change made outside is
taken in, and one made while editing is merged with the edit rather than overwritten. Comments and history live in
the server's own folder and come back when the file is opened again. Claude Code asks first: nothing is sent before
the person allows it, a refusal sends nothing, an allowance is remembered and can be taken back. What reaches past
the file (project zips, imports, uploads) is not offered. A file that cannot be written says so. The launcher's
Open a Markdown file… picks a file in the browser instead: a lighter page, saved through the browser.
Run with `pnpm dev` up: python3 e2e/markdown_file.py"""
import os, re, json, asyncio, shutil, stat, subprocess, tempfile, urllib.request, urllib.error
from playwright.async_api import async_playwright, expect
from common import checker, wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
API = os.environ.get('DC_API', 'http://localhost:8787')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECTS = os.environ.get('DC_PROJECTS') or os.path.join(REPO, 'projects')
CHROME = os.environ.get('DC_CHROME')
SHOTS = os.environ.get('DC_SHOTS')
TSX = os.path.join(REPO, 'node_modules', '.bin', 'tsx')
CLI = os.path.join(REPO, 'apps', 'server', 'src', 'cli.ts')
# a 2×2 red PNG
PNG = bytes.fromhex('89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a73000000164944415478da63f8cfc0f01f0418181818fe03000f3f01ffa5e1d2e80000000049454e44ae426082')
README = '---\ntitle: Notes\n---\n# Notes\n\nFirst paragraph.\n\n![logo](img/logo.png)\n\n* star item\n* second   item\n\n| a |  b |\n|---|---|\n| 1 | 2 |\n\nLast paragraph.\n'
KEPT = '* star item\n* second   item\n\n| a |  b |\n|---|---|\n| 1 | 2 |\n'

check, results = checker()


def cli(cwd, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith('ANTHROPIC_')}
    r = subprocess.run([TSX, CLI, *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=60)
    return r.returncode, r.stdout, r.stderr


def http(path, method='GET', body=None):
    req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'content-type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def listing(d):
    return sorted(os.path.relpath(os.path.join(r, f), d) for r, _, fs in os.walk(d) for f in fs)


def listed_projects():
    return [p['name'] for p in json.loads(http('/api/projects')[1])]


async def type_at_end(pg, text, where='First paragraph.'):
    await pg.locator('.docbody p', has_text=where).first.click()
    await pg.keyboard.press('End')
    await pg.keyboard.type(text)


async def main():
    tmp = tempfile.mkdtemp(prefix='dc-md-e2e-')
    folder = os.path.join(tmp, 'notes')
    os.makedirs(os.path.join(folder, 'img'))
    readme = os.path.join(folder, 'README.md')
    open(readme, 'w').write(README)
    open(os.path.join(folder, 'img', 'logo.png'), 'wb').write(PNG)
    open(os.path.join(tmp, 'secret.png'), 'wb').write(PNG)
    open(os.path.join(folder, 'secret.txt'), 'w').write('do not serve')
    os.symlink(os.path.join(tmp, 'secret.png'), os.path.join(folder, 'img', 'link.png'))
    beside = sorted(['README.md', 'img/logo.png', 'img/link.png', 'secret.txt'])
    before_projects = listed_projects()
    shadows = set()
    errs = []
    try:
        # ---------------------------------------------------------------- command line
        code, out, err = cli(folder, 'open', './README.md', '--json')
        check('cli: open ./README.md attaches to the running editor', code == 0, err[-400:])
        url = json.loads(out)['url'] if code == 0 else ''
        m = re.search(r'[?&]p=(md-[A-Za-z0-9_-]{24})', url)
        project = m.group(1) if m else ''
        shadows.add(project)
        check('cli: the address names a doc, not the path', bool(project) and folder not in url and 'README' not in url, url)
        code, out2, err = cli(tmp, 'open', readme, '--json')
        check('cli: an absolute path opens the same doc', code == 0 and json.loads(out2)['url'] == url, err[-300:])
        code, _, err = cli(folder, 'open', './missing.md', '--json')
        check('cli: a file that is not there is refused, in words', code != 0 and 'missing.md' in (err + _), err[-300:])
        check('cli: nothing joins the launcher', listed_projects() == before_projects, listed_projects())
        check('cli: nothing is made beside the file', listing(folder) == beside, listing(folder))

        # ---------------------------------------------------------------- boundaries over HTTP
        status, _ = http('/api/md/open', 'POST', {'path': readme})
        check('http: a path from a client without the open token is refused', status == 403, status)
        for rel in ['..%2Fsecret.png', '%2e%2e/secret.png', 'img/link.png', 'secret.txt', 'README.md']:
            status, _ = http(f'/api/projects/{project}/raw/tabs/{rel}')
            check(f'http: {rel} is not served', status >= 400, status)
        status, data = http(f'/api/projects/{project}/raw/tabs/img/logo.png')
        check('http: the picture beside the file is served', status == 200 and data == PNG, status)
        status, _ = http(f'/api/projects/{project}/delegate', 'POST', {'prompt': 'x'})
        check('http: Claude Code is refused before the person allowed it', status == 403, status)

        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            delegates = []
            # a run is never started for real here: the request is caught and answered
            async def fake_delegate(route):
                delegates.append(route.request.post_data or '')
                await route.fulfill(status=200, content_type='application/json', body=json.dumps({'id': 'e2e-run'}))
            await pg.route(re.compile(r'/api/projects/[^/]+/delegate$'), fake_delegate)

            # ---------------------------------------------------------------- a full doc, in place
            await pg.goto(f'{BASE}/?p={project}&theme=light')
            body = pg.locator('.docbody')
            await expect(body.locator('h1')).to_have_text('Notes', timeout=20000)
            parts = [await pg.locator('.app.docs').count(), await pg.locator('.doctabs .tabrow').count(), await pg.locator('.dsask').count()]
            check('doc: it is the doc editor, with its tabs, top bar and request bar', parts[0] == 1 and parts[1] == 1 and parts[2] >= 1, parts)
            check('doc: the top bar says it is a file', await pg.locator('[data-file-doc-badge]').is_visible())
            check('doc: one tab, no way to add another', await pg.locator('.addtab').count() == 0 and await pg.locator('[data-file-doc]').is_visible())
            check('doc: front matter is not shown as text', 'title: Notes' not in await body.inner_text())
            check('doc: front matter stays out of the outline too', 'title: Notes' not in await pg.locator('.doctabs').inner_text())
            check('doc: no references to other work in the request bar', await pg.locator('.dsask', has_text='Reference').count() == 0)
            img = body.locator('img').first
            await wait_for(lambda: img.evaluate('i => i.complete && i.naturalWidth > 0'), 8)
            check('doc: the relative picture is drawn', await img.evaluate('i => i.naturalWidth') == 2, await img.get_attribute('src'))
            if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'markdown-file-en-light.png'))
            await type_at_end(pg, ' Added here.')
            ok = await wait_for(lambda: 'First paragraph. Added here.' in open(readme).read(), 8)
            disk = open(readme).read()
            check('save: the edit is written to the file in place', ok, disk)
            check('save: front matter and the relative picture survive', disk.startswith('---\ntitle: Notes\n---\n') and '](img/logo.png)' in disk, disk)
            check('save: blocks not edited keep their own bytes', KEPT in disk, disk)
            check('save: nothing beside the file, nothing in the launcher', listing(folder) == beside and listed_projects() == before_projects)

            # ---------------------------------------------------------------- outside changes
            open(readme, 'w').write(disk.replace('Last paragraph.', 'Changed outside.'))
            ok = await wait_for(lambda: body.locator('p', has_text='Changed outside.').count(), 10)
            check('outside: a change made outside shows in the open doc', ok)
            await type_at_end(pg, ' Mine.')
            theirs = open(readme).read().replace('Changed outside.', 'Theirs again.')
            open(readme, 'w').write(theirs)
            ok = await wait_for(lambda: 'Mine.' in open(readme).read() and 'Theirs again.' in open(readme).read(), 10)
            check('outside: an edit and a change made outside meanwhile are both kept, not written over', ok, repr(open(readme).read()))

            # ---------------------------------------------------------------- comments and history, kept for the file
            await body.locator('p', has_text='Theirs again.').dblclick(position={'x': 12, 'y': 8})
            await pg.locator('.bubble button[aria-label="Comment"]').click()
            await pg.locator('.crail textarea').fill('Is this still true?')
            await pg.locator('.crail button', has_text='Send').first.click()
            shadow = os.path.join(PROJECTS, '.files', project[3:])
            ok = await wait_for(lambda: os.path.exists(os.path.join(shadow, 'comments.json')) and 'Is this still true?' in open(os.path.join(shadow, 'comments.json')).read(), 8)
            check('comments: kept in the server\'s own folder, not beside the file', ok and listing(folder) == beside, listing(folder))
            code, out3, err = cli(folder, 'open', 'README.md', '--json')
            check('reopen: the same file opens the same doc', code == 0 and json.loads(out3)['url'] == url)
            await pg.reload()
            await expect(body.locator('h1')).to_have_text('Notes', timeout=20000)
            ok = await wait_for(lambda: body.locator('.cmark').count(), 8)
            check('reopen: the comment is still pinned to its words', ok)
            status, hist = http(f'/api/projects/{project}/history?path=tabs/file.md')
            check('reopen: the tab keeps its earlier versions', status == 200 and len(json.loads(hist)) >= 1, hist[:200])

            # ---------------------------------------------------------------- what stays inside the file
            check('menu: nothing comes in — the bar offers Export, not Import / Export', await pg.locator('button[aria-label="Import / Export"]').count() == 0)
            await pg.locator('button[aria-label="Export"]').first.click()
            names = [re.sub(r'\s+', ' ', (await i.inner_text()).split('\n')[0]) for i in await pg.get_by_role('menu').get_by_role('menuitem').all()]
            await pg.keyboard.press('Escape')
            check('menu: exports stay, project zips and imports are not offered', 'Markdown' in names and 'PDF' in names and not any('Whole project' in n or 'Project files only' in n or 'another project' in n for n in names), names)

            # ---------------------------------------------------------------- Claude Code asks first
            prompt = pg.locator('.dsask textarea:not([aria-hidden])').first
            await prompt.fill('Make the first paragraph shorter')
            await prompt.press('Enter')
            ask = pg.get_by_role('dialog', name=re.compile('Let Claude Code work on README.md'))
            await expect(ask).to_be_visible(timeout=8000)
            check('agent: the first request asks, naming the file and only the file', 'this one file' in await ask.inner_text())
            if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'markdown-file-agent-ask-en-light.png'))
            await ask.get_by_role('button', name='Cancel').click()
            await expect(pg.locator('.toast', has_text='Not sent')).to_be_visible(timeout=5000)
            check('agent: a refusal sends nothing', delegates == [] and json.loads(http(f'/api/projects/{project}/file-agent')[1])['agent'] == 'denied')
            check('agent: the request stays in the box to send again', 'shorter' in await prompt.input_value())
            await prompt.press('Enter')
            await expect(ask).to_be_visible(timeout=8000)
            await ask.get_by_role('button', name='Allow for this file').click()
            ok = await wait_for(lambda: len(delegates) == 1, 8)
            check('agent: once allowed, the request goes', ok and json.loads(http(f'/api/projects/{project}/file-agent')[1])['agent'] == 'allowed', delegates)
            await pg.locator('[data-file-agent-revoke]').click()
            ok = await wait_for(lambda: json.loads(http(f'/api/projects/{project}/file-agent')[1])['agent'] == 'denied', 5)
            check('agent: the allowance can be taken back from the top bar', ok)

            # ---------------------------------------------------------------- a file that cannot be written
            os.chmod(readme, stat.S_IRUSR)
            before = open(readme).read()
            await type_at_end(pg, ' Unsaveable.')
            ok = await wait_for(lambda: pg.locator('.toast', has_text='cannot be written').count(), 8)
            check('read-only: a save the file refuses says so, and the file is left alone', ok and open(readme).read() == before)
            os.chmod(readme, stat.S_IRUSR | stat.S_IWUSR)
            await pg.close()

            # ---------------------------------------------------------------- Chinese
            pg = await ctx.new_page()
            await pg.goto(f'{BASE}/?p={project}&lang=zh&theme=light')
            await expect(pg.locator('.docbody h1')).to_be_visible(timeout=20000)
            check('zh: the doc says it is a file, in Chinese', (await pg.locator('[data-file-doc-badge]').inner_text()).strip() == '文件')
            if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'markdown-file-zh-light.png'))
            await pg.close()

            # ---------------------------------------------------------------- the launcher, a browser that can write files
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.add_init_script("""
              window.__file = { name: 'local.md', text: '# Local\\n\\nHello.\\n', modified: 1 };
              window.showOpenFilePicker = async () => [{
                name: window.__file.name,
                getFile: async () => new File([window.__file.text], window.__file.name, { lastModified: window.__file.modified }),
                queryPermission: async () => 'granted',
                requestPermission: async () => 'granted',
                createWritable: async () => { let next = ''; return { write: async (t) => { next += t; }, close: async () => { window.__file.text = next; window.__file.modified++; } }; },
              }];
            """)
            await pg.goto(f'{BASE}/?theme=light')
            await pg.locator('.lnewbtn').first.click()
            await pg.locator('[data-new="markdown-file"]').click()
            await expect(pg.locator('.docbody h1')).to_have_text('Local', timeout=15000)
            check('launcher: Open a Markdown file opens a browser file without a project', await pg.locator('.mdfile-name').inner_text() == 'local.md' and listed_projects() == before_projects)
            await type_at_end(pg, ' From the browser.', 'Hello.')
            ok = await wait_for(lambda: pg.evaluate("window.__file.text.includes('From the browser.')"), 8)
            check('launcher: a writable browser file is saved in place', ok, await pg.evaluate('window.__file.text'))
            await pg.close()

            # ---------------------------------------------------------------- a browser that cannot write files
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.add_init_script('delete window.showOpenFilePicker')
            await pg.goto(f'{BASE}/?theme=light')
            await pg.locator('.lnewbtn').first.click()
            local = os.path.join(tmp, 'plain.md')
            open(local, 'w').write('# Plain\n\nText.\n')
            async with pg.expect_file_chooser() as fc:
                await pg.locator('[data-new="markdown-file"]').click()
            await (await fc.value).set_files(local)
            await expect(pg.locator('.docbody h1')).to_have_text('Plain', timeout=15000)
            check('fallback: the page says saving downloads a copy', await pg.locator('[data-mdfile-note="download"]').is_visible())
            await type_at_end(pg, ' Copy.', 'Text.')
            async with pg.expect_download() as dl:
                await pg.locator('[data-mdfile-save]').click()
            path = await (await dl.value).path()
            check('fallback: Save a copy downloads the edited file', 'Copy.' in open(path).read() and open(local).read() == '# Plain\n\nText.\n')
            await b.close()
        check('no page errors', not errs, errs[:3])
    finally:
        try:
            os.chmod(readme, stat.S_IRUSR | stat.S_IWUSR)
        except OSError:
            pass
        shutil.rmtree(tmp, ignore_errors=True)
        # the doc's state this suite made in the projects folder
        for p_ in shadows:
            if p_: shutil.rmtree(os.path.join(PROJECTS, '.files', p_[3:]), ignore_errors=True)
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    raise SystemExit(1 if bad else 0)


asyncio.run(main())
