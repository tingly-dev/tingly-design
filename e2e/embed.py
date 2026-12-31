"""End-to-end checks for embedding: the bundle a host runs, under a base path, inside a host page.
Run after `pnpm bundle`: python3 e2e/embed.py  (DC_CHROME=/path/to/chrome to use another Chromium)
Starts dist/tingly-design/server.mjs itself, the way a host does (docs/en/embedding.md), with a
fresh projects folder, and serves a host page from another origin that frames the editor."""
import os, asyncio, json, shutil, subprocess, tempfile, threading, time, urllib.request, urllib.error
from http.server import HTTPServer, SimpleHTTPRequestHandler
from playwright.async_api import async_playwright, expect
from common import checker, write_config

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUNDLE = os.path.join(REPO, 'dist', 'tingly-design')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
CHROME = os.environ.get('DC_CHROME')
PREFIX = '/design'
PROTOCOL = 2
CAPS = sorted(['saveFile', 'openExternal', 'notify', 'selection', 'runState', 'theme', 'language'])

check, results = checker()
def launch(projects, prefix=PREFIX, config=None, **env):
    """Start the bundle as a host would: PORT=0, a base path, its own projects folder; wait for the ready line."""
    cfg = write_config(os.path.join(os.path.dirname(os.path.abspath(projects)), 'config.json'), ai={}, tools={'chrome': CHROME} if CHROME else None, **(config or {}))
    proc = subprocess.Popen(
        ['node', os.path.join(BUNDLE, 'server.mjs')],
        env={**os.environ, 'PORT': '0', 'DC_BASE_PATH': prefix, 'DC_PROJECTS': projects, 'DC_EXIT_WITH_STDIN': '1', 'DC_CONFIG': cfg, **env},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    t = time.time()
    while time.time() - t < 20:
        line = proc.stdout.readline()
        if line.startswith('TINGLY_DESIGN_READY '):
            ready = json.loads(line.split(' ', 1)[1])
            threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
            return proc, ready
        if not line and proc.poll() is not None: break
    raise SystemExit('the bundle did not print its ready line')

def get(url):
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, method='GET'))
        return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None

HOST_PAGE = """<!doctype html><meta charset="utf-8"><title>host</title>
<style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style>
<iframe id="ed" src="%s"></iframe>
<script>
  window.got = [];
  addEventListener('message', (e) => { if (e.source === ed.contentWindow && String(e.data && e.data.type).startsWith('tingly-design:')) got.push(e.data); });
  window.send = (m) => ed.contentWindow.postMessage(m, '*');
</script>"""

async def main():
    if not os.path.exists(os.path.join(BUNDLE, 'server.mjs')):
        raise SystemExit('no bundle: run pnpm bundle first')
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='dc-embed-')
    projects = os.path.join(tmp, 'data', 'projects')

    # --- the bundle on its own -------------------------------------------------------------
    manifest = json.load(open(os.path.join(BUNDLE, 'tingly-design.json')))
    check('the bundle carries a manifest', manifest.get('entry') == 'server.mjs' and manifest.get('protocol') == PROTOCOL and manifest.get('version'), str(manifest))
    check('the bundle carries no sample projects', not os.path.exists(os.path.join(BUNDLE, 'samples')) and not os.path.exists(os.path.join(BUNDLE, 'projects')))
    # a first start leaves the projects folder empty: the server never adds projects of its own
    empty_dir = os.path.join(tmp, 'empty-data', 'projects')
    eproc, _ = launch(empty_dir)
    seeded = sorted(d for d in os.listdir(empty_dir) if os.path.isdir(os.path.join(empty_dir, d))) if os.path.isdir(empty_dir) else []
    check('a first projects folder stays empty', seeded == [], str(seeded))
    eproc.stdin.close()
    try:
        eproc.wait(5)
    except subprocess.TimeoutExpired:
        eproc.kill()
    # the suite places the repository's projects itself, as a host or a person would
    samples = sorted({f.split('/')[1] for f in subprocess.run(['git', 'ls-files', 'projects'], cwd=REPO, capture_output=True, text=True).stdout.split() if f.count('/') >= 2})
    os.makedirs(projects, exist_ok=True)
    for name in samples:
        shutil.copytree(os.path.join(REPO, 'projects', name), os.path.join(projects, name), ignore=shutil.ignore_patterns('.*', 'renders'))
    proc, ready = launch(projects)
    port = ready['port']
    root = f'http://127.0.0.1:{port}'
    check('PORT=0 picks a port and the ready line names it', port > 0 and ready['basePath'] == PREFIX and ready['protocol'] == PROTOCOL, str(ready))
    # nothing is seeded: the projects are exactly the folders copied above, and the server's .server.json sits beside them
    seeded = sorted(d for d in os.listdir(projects) if os.path.isdir(os.path.join(projects, d)))
    check('the projects folder holds only what was put there', seeded == samples, f'{seeded} != {samples}')
    check('…without anyone\'s journal or run reports', not any(f.startswith('.') for d in seeded for f in os.listdir(os.path.join(projects, d))))
    status, body, _ = get(root + PREFIX + '/api/health')
    health = json.loads(body)
    check('health answers under the base path', status == 200 and health['basePath'] == PREFIX and health['protocol'] == PROTOCOL and health['version'] == manifest['version'], str(health))
    opener = urllib.request.build_opener(NoRedirect)
    try:
        opener.open(root + PREFIX + '?x=1')
        loc = None
    except urllib.error.HTTPError as e:
        loc = (e.code, e.headers.get('location'))
    check('the bare prefix redirects to prefix/ (assets are relative to it)', loc == (308, PREFIX + '/?x=1'), str(loc))
    check('nothing answers outside the prefix', get(root + '/api/health')[0] == 404)
    status, _, headers = get(root + PREFIX + '/api/projects/tingly-design-system/raw/assets/Marks/tingly-mark.svg')
    check('project assets are served under the prefix', status == 200 and 'svg' in headers.get('content-type', ''), str(status))
    status, body, headers = get(root + PREFIX + '/')
    check('the editor\'s page loads its assets relatively', status == 200 and b'src="./sdk/spa.js"' in body and b'href="./assets/' in body)
    check('the page\'s script is the SDK build, served under the prefix', get(root + PREFIX + '/sdk/spa.js')[0] == 200 and get(root + PREFIX + '/sdk/missing.js')[0] == 404)
    check('no frame-ancestors header unless the host asks for one', not headers.get('content-security-policy'), str(headers.get('content-security-policy')))
    req = urllib.request.Request(root + PREFIX + '/api/projects/tingly-design-guide-doc/commit', data=b'{}', method='POST', headers={'content-type': 'application/json'})
    out = json.loads(urllib.request.urlopen(req).read())
    check('committing in a projects folder outside git explains why it cannot', out['ok'] is False and 'git' in out['output'], str(out))

    # a host page on another origin
    host_dir = tempfile.mkdtemp(prefix='dc-host-')
    class Quiet(SimpleHTTPRequestHandler):
        def __init__(self, *a, **k): super().__init__(*a, directory=host_dir, **k)
        def log_message(self, *a): pass
    hs = HTTPServer(('127.0.0.1', 0), Quiet)
    threading.Thread(target=hs.serve_forever, daemon=True).start()
    open(os.path.join(host_dir, 'host.html'), 'w').write(HOST_PAGE % (f'{root}{PREFIX}/?theme=dark'))
    host = f'http://localhost:{hs.server_address[1]}/host.html'

    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1280, 'height': 800})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and errs.append(m.text))

        # --- standalone under the prefix --------------------------------------------------------
        await pg.goto(root + PREFIX + '/')
        await pg.locator('.lmain [data-project]').first.wait_for()
        n = await pg.locator('.lmain [data-project]').count()
        check('the launcher lists every project', n == len(samples), f'{n} cards, {len(samples)} samples')
        await pg.locator('.lrow[data-project="tingly-design-intro-slides"]').hover()
        cover = pg.frame_locator('.lpeek[data-peek="tingly-design-intro-slides"] .lframe iframe')
        await expect(cover.locator('section#cover h1')).to_contain_text('Meet Tingly')
        check('live previews run the sandbox from prefix/sandbox/', True)
        await pg.locator('.lmain [data-project="tingly-box-console-canvas"]').click()
        await pg.wait_for_url('**' + PREFIX + '/?p=tingly-box-console-canvas')
        main_board = pg.frame_locator('[data-board="Main.dc.html"] iframe')
        await expect(main_board.locator('h1').first).to_be_visible()
        check('opening a project stays under the prefix and renders its artboards', True)
        await pg.goto(root + PREFIX + '/?p=tingly-design-guide-doc')
        body = pg.locator('.docbody')
        await expect(body.locator('h1')).to_have_text('Tingly Design handbook')
        overview = os.path.join(projects, 'tingly-design-guide-doc', 'tabs', 'overview.md')
        await body.locator('ul[data-type=taskList] li').first.locator('input[type=checkbox]').click()
        t = time.time()
        while time.time() - t < 6 and '- [x] Run `pnpm install`' not in open(overview).read(): await asyncio.sleep(0.1)
        check('an edit is written to the host\'s projects folder', '- [x] Run `pnpm install`' in open(overview).read())
        await pg.locator('.pmenu a.tb').click()
        await pg.wait_for_url(root + PREFIX + '/')
        check('the home link goes back to the launcher under the prefix', True)

        # --- inside a host page -----------------------------------------------------------------
        await pg.goto(host)
        fr = pg.frame_locator('#ed')
        await fr.locator('.lmain [data-project]').first.wait_for()
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:ready")')
        got = await pg.evaluate('got')
        r = next(m for m in got if m['type'] == 'tingly-design:ready')
        check('the editor tells its host it is ready, with version and protocol', r['version'] == manifest['version'] and r['protocol'] == PROTOCOL and r['project'] is None, str(r))
        check('…and the host capabilities it understands', sorted(r.get('capabilities') or []) == CAPS, str(r))
        check('…and the product surface it shows, which is the portal with no project', r.get('surface') == 'portal' and 'kind' not in r, str(r))
        check('…and the theme the host asked for by URL', any(m['type'] == 'tingly-design:theme-changed' and m['theme']['id'] == 'dark' for m in got), str(got))

        # a hello the host sends once the frame is up; a malformed one and an unknown message change nothing
        await pg.evaluate('got.length = 0; send({ type: "tingly-design:hello", protocol: 2, capabilities: { saveFile: true, unknown: true } }); send({ type: "tingly-design:set-language", language: "en" })')
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:language-changed" && m.language === "en")')
        check('a hello with known and unknown capabilities is accepted and other host messages still work', True)
        before = len(errs)
        await pg.evaluate('send({ type: "tingly-design:hello", protocol: "two", capabilities: [] }); send({ type: "tingly-design:future", x: 1 })')
        await pg.wait_for_timeout(400)
        check('a malformed hello and an unknown message are ignored without errors', len(errs) == before, '\n'.join(errs[before:]))

        await pg.evaluate('got.length = 0; send({ type: "tingly-design:open", project: "tingly-design-intro-slides" })')
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:ready" && m.project === "tingly-design-intro-slides")')
        r = next(m for m in await pg.evaluate('got') if m['type'] == 'tingly-design:ready' and m.get('project') == 'tingly-design-intro-slides')
        check('a console tells its host the console surface and the project\'s kind', r.get('surface') == 'console' and r.get('kind') == 'slides', str(r))
        check('the host can open a project', True)
        await fr.locator('.thumb[data-slide="box"]').click()
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:location" && m.search.includes("s=box"))')
        loc = [m for m in await pg.evaluate('got') if m['type'] == 'tingly-design:location'][-1]
        check('moving inside a project tells the host the new address', loc['project'] == 'tingly-design-intro-slides' and 'p=tingly-design-intro-slides' in loc['search'], str(loc))
        await pg.screenshot(path=OUT + 'embed-host-slides.png')

        await pg.evaluate('got.length = 0; send({ type: "tingly-design:open", surface: "console" }); send({ type: "tingly-design:open", surface: "preview" })')
        await pg.wait_for_timeout(600)
        check('a surface this build cannot show is left alone (a console needs a project; preview has no route)', await pg.evaluate('got.length') == 0 and await fr.locator('.thumb').count() == 8)

        await pg.evaluate('got.length = 0; send({ type: "tingly-design:open", project: "../etc" })')
        await pg.wait_for_timeout(600)
        check('a project name that is not one is ignored', await pg.evaluate('got.length') == 0 and await fr.locator('.thumb').count() == 8)

        await pg.evaluate('got.length = 0; send({ type: "tingly-design:open", search: "?p=tingly-design-guide-doc&t=workflow" })')
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:ready" && m.project === "tingly-design-guide-doc")')
        r = next(m for m in await pg.evaluate('got') if m['type'] == 'tingly-design:ready')
        check('the host can restore a full address it mirrored', 't=workflow' in r['search'], str(r))
        check('…and the restored console names its kind', r.get('surface') == 'console' and r.get('kind') == 'docs', str(r))

        await pg.evaluate('got.length = 0; send({ type: "tingly-design:open", project: null })')
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:ready" && m.project === null)')
        await fr.locator('.lmain [data-project]').first.wait_for()
        r = next(m for m in await pg.evaluate('got') if m['type'] == 'tingly-design:ready' and m.get('project') is None)
        check('back at the launcher the host hears the portal surface again', r.get('surface') == 'portal' and 'kind' not in r, str(r))
        check('…or send it back to the launcher', True)

        await pg.evaluate('send({ type: "tingly-design:set-theme", theme: { palette: { mode: "light", primary: { main: "#D97757" } } } })')
        await pg.wait_for_function('got.some(m => m.type === "tingly-design:theme-changed" && m.theme.scheme === "light")')
        accent = await fr.locator('html').evaluate('h => getComputedStyle(h).getPropertyValue("--accent").trim()')
        check('the host\'s palette still themes the editor', accent.lower() == '#d97757', accent)
        await pg.screenshot(path=OUT + 'embed-host-launcher.png')

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    hs.shutdown()

    # --- lifecycle ---------------------------------------------------------------------------
    proc.stdin.close()
    try:
        proc.wait(5)
        gone = True
    except subprocess.TimeoutExpired:
        proc.kill()
        gone = False
    check('with DC_EXIT_WITH_STDIN=1 it exits when the host closes stdin', gone)

    # an existing projects folder is left exactly as it is
    proc2, _ = launch(projects)
    check('an existing projects folder is never seeded again', open(overview).read().count('- [x] Run `pnpm install`') == 1)
    check('…and holds only the projects that were put there', sorted(d for d in os.listdir(projects) if os.path.isdir(os.path.join(projects, d))) == samples)
    proc2.terminate()
    try:
        proc2.wait(5)
        check('SIGTERM stops it', True)
    except subprocess.TimeoutExpired:
        proc2.kill()
        check('SIGTERM stops it', False)

    # --- a multi-segment prefix, the shape an embedding host's capability address takes -----------------
    multi = '/apps/design/k3y7'
    multi_projects = os.path.join(tempfile.mkdtemp(prefix='dc-embed-multi-'), 'data', 'projects')
    os.makedirs(multi_projects, exist_ok=True)
    for name in samples:
        shutil.copytree(os.path.join(REPO, 'projects', name), os.path.join(multi_projects, name), ignore=shutil.ignore_patterns('.*', 'renders'))
    proc3, ready3 = launch(multi_projects, prefix=multi, config={'server': {'frameAncestors': "'self' http://localhost:*"}})
    root3 = f'http://127.0.0.1:{ready3["port"]}'
    check('a multi-segment prefix is named by the ready line', ready3['basePath'] == multi and ready3['protocol'] == PROTOCOL, str(ready3))
    status, body, _ = get(root3 + multi + '/api/health')
    health3 = json.loads(body)
    check('health answers under a multi-segment prefix', status == 200 and health3['basePath'] == multi and health3['protocol'] == PROTOCOL, str(health3))
    opener3 = urllib.request.build_opener(NoRedirect)
    try:
        opener3.open(root3 + multi + '?x=1')
        loc3 = None
    except urllib.error.HTTPError as e:
        loc3 = (e.code, e.headers.get('location'))
    check('the bare multi-segment prefix redirects to prefix/', loc3 == (308, multi + '/?x=1'), str(loc3))
    check('nothing answers outside a multi-segment prefix', get(root3 + '/api/health')[0] == 404)
    status, body, headers = get(root3 + multi + '/')
    check('the editor loads its assets relatively under a multi-segment prefix', status == 200 and b'src="./sdk/spa.js"' in body and get(root3 + multi + '/sdk/spa.js')[0] == 200, str(status))
    check('DC_FRAME_ANCESTORS adds the frame-ancestors CSP', 'frame-ancestors' in (headers.get('content-security-policy') or ''), str(headers.get('content-security-policy')))
    status, _, headers = get(root3 + multi + '/sandbox/runtime.js')
    check('the sandbox runtime is served under a multi-segment prefix', status == 200 and 'javascript' in headers.get('content-type', ''), str(status))
    status, _, headers = get(root3 + multi + '/api/projects/tingly-design-system/raw/assets/Marks/tingly-mark.svg')
    check('project assets are served under a multi-segment prefix', status == 200 and 'svg' in headers.get('content-type', ''), str(status))

    async with async_playwright() as p:
        b3 = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        pg3 = await b3.new_page()
        await pg3.goto(root3 + multi + '/')
        await pg3.locator('.lmain [data-project]').first.wait_for()
        n3 = await pg3.locator('.lmain [data-project]').count()
        check('the launcher lists the projects under a multi-segment prefix', n3 == len(samples), f'{n3} cards, {len(samples)} samples')
        await pg3.locator('.lmain [data-project="tingly-box-console-canvas"]').click()
        await pg3.wait_for_url('**' + multi + '/?p=tingly-box-console-canvas')
        board3 = pg3.frame_locator('[data-board="Main.dc.html"] iframe')
        await expect(board3.locator('h1').first).to_be_visible()
        check('a project and its sandbox run under a multi-segment prefix', True)
        await b3.close()
    proc3.terminate()
    try:
        proc3.wait(5)
        check('SIGTERM stops the multi-segment server', True)
    except subprocess.TimeoutExpired:
        proc3.kill()
        check('SIGTERM stops the multi-segment server', False)

    passed = sum(1 for _, ok in results if ok)
    print(f'\n{passed}/{len(results)} passed')
    if passed != len(results): raise SystemExit(1)

asyncio.run(main())
