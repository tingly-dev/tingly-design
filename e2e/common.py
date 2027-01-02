"""Helpers every end-to-end suite had copied: waiting on the page, restoring a sample project, reading a
file, and recording one check. A suite imports what it needs; its own constants (paths, project names)
stay in the suite. The suites run as scripts (`python3 e2e/<name>.py`), so `e2e/` is on `sys.path`."""

import asyncio
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECTS = os.path.join(REPO, 'projects')


async def shielded_context(browser, **options):
    """`browser.new_context` for a suite that the machine's network changes break: Chrome fails requests with
    net::ERR_NETWORK_CHANGED when an interface comes or goes, so local requests are fetched by Playwright instead
    (apps/editor/test/stable.py). A route of the suite hands over with route.fallback(). The event stream stays
    with the browser and reconnects by itself; leave only its `NETWORK_CHANGED` console line out of the errors."""
    sys.path.append(os.path.join(REPO, 'apps', 'editor', 'test'))
    from stable import shield_context
    context = await browser.new_context(**options)
    await shield_context(context)
    return context


NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED'


def _shield_browsers():
    """`DC_E2E_SHIELD=1`, for a machine whose network interfaces keep changing: every suite's browser gets the
    shield of `shielded_context`, and the console line that error leaves is not passed to the suite. Off by
    default, so CI drives the browser's own networking."""
    if os.environ.get('DC_E2E_SHIELD') != '1':
        return
    from playwright.async_api import Browser, Page
    sys.path.append(os.path.join(REPO, 'apps', 'editor', 'test'))
    from stable import shield_context
    new_context, new_page, on = Browser.new_context, Browser.new_page, Page.on

    async def shielded(self, **options):
        context = await new_context(self, **options)
        await shield_context(context)
        return context

    async def shielded_page(self, **options):
        page = await new_page(self, **options)
        await shield_context(page.context)
        return page

    def filtered_on(self, event, handler):
        if event != 'console':
            return on(self, event, handler)
        return on(self, event, lambda message: None if NETWORK_CHANGED in message.text else handler(message))

    Browser.new_context, Browser.new_page, Page.on = shielded, shielded_page, filtered_on


_shield_browsers()


async def wait_for(pred, timeout=5.0, sleep=0.1, swallow=True):
    """Wait until `pred()` is true (it may be a coroutine function), or the timeout passes.

    `swallow=False` keeps a raising predicate loud, as the suites that turn it off expect."""
    t = time.time()
    while time.time() - t < timeout:
        try:
            r = pred()
            if asyncio.iscoroutine(r):
                r = await r
            if r:
                return True
        except Exception:
            if not swallow:
                raise
        await asyncio.sleep(sleep)
    return False


def restore_project(*paths, clean=True):
    """Put tracked sample files of each project path back; `clean` also removes what a suite added."""
    for path in paths:
        subprocess.run(['git', 'checkout', '--', path], cwd=REPO)
        if clean:
            subprocess.run(['git', 'clean', '-fdq', '--', path], cwd=REPO)


def read_text(path, encoding='utf-8'):
    return open(path, encoding=encoding).read()


def read_project(path, encoding='utf-8'):
    """A file inside the samples folder, by its path relative to `projects/`."""
    return open(os.path.join(PROJECTS, path), encoding=encoding).read()


def write_config(path, *, ai=None, editor=None, server=None, log=None, tools=None, versions=None):
    """Write the server's config file (`DC_CONFIG`, .design/config-env.md) for a suite's own server."""
    cfg = {'version': 1, 'ai': ai or {}}
    for name, section in (('editor', editor), ('server', server), ('log', log), ('tools', tools), ('versions', versions)):
        if section:
            cfg[name] = section
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, indent=2)
    return path


def write_config_from_env(path, env):
    """The suite runner's environment knobs (Chrome, score sound bank, theme, language, log, links, version retention) as a config."""
    tools = {}
    if env.get('DC_CHROME'):
        tools['chrome'] = env['DC_CHROME']
    if env.get('DC_CHROME_SANDBOX') == '0':
        tools['chromeSandbox'] = False
    if env.get('DC_SCORE_BANK') is not None:
        # a folder for the score sound bank: an empty one runs the suites as a server without it (.design/optional-features.md)
        tools['scoreBank'] = env['DC_SCORE_BANK']
    editor = {}
    if env.get('DC_THEME'):
        editor['theme'] = env['DC_THEME']
    if env.get('DC_LANG'):
        editor['lang'] = env['DC_LANG']
    log = {}
    if env.get('DC_LOG_LEVEL'):
        log['level'] = env['DC_LOG_LEVEL']
    if env.get('DC_LOG_FORMAT'):
        log['format'] = env['DC_LOG_FORMAT']
    server = {'links': False} if env.get('DC_LINKS') == '0' else None
    versions = {}
    for name, key in (('everyMs', 'DC_VERSIONS_EVERY_MS'), ('debounceMs', 'DC_VERSIONS_DEBOUNCE_MS'), ('keep', 'DC_VERSIONS_KEEP'), ('days', 'DC_VERSIONS_DAYS')):
        if env.get(key):
            versions[name] = int(env[key])
    return write_config(path, ai={}, editor=editor or None, server=server, log=log or None, tools=tools or None, versions=versions or None)



async def capture(pg, path, shots=None, shots_name=None):
    """A suite's screenshot: always to its `out/`, and to DC_SHOTS under `shots_name` when set."""
    await pg.screenshot(path=path)
    if shots:
        os.makedirs(shots, exist_ok=True)
        await pg.screenshot(path=os.path.join(shots, shots_name or os.path.basename(path)))


def api_at(base, path, body=None, method=None):
    """A request to the running server: JSON in and out, straight to `base` + `path`."""
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), method=method, headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


def start_server(projects, **env_extra):
    """Start the built server on a free port over `projects`; returns it and its port.

    The server says `TINGLY_DESIGN_READY {json}` on stdout, then its output is drained on a thread.
    """
    server = subprocess.Popen(
        [os.path.join(REPO, 'apps/server/node_modules/.bin/tsx'), 'src/index.ts'], cwd=os.path.join(REPO, 'apps/server'),
        env={**os.environ, 'NODE_ENV': 'production', 'PORT': '0', 'DC_PROJECTS': projects, 'DC_EXIT_WITH_STDIN': '1', **env_extra},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    port = None; t = time.time()
    while time.time() - t < 30:
        line = server.stdout.readline()
        if line.startswith('TINGLY_DESIGN_READY '):
            port = json.loads(line.split(' ', 1)[1])['port']; break
        if not line and server.poll() is not None: break
    if not port: raise SystemExit('the server did not start')
    threading.Thread(target=lambda: [None for _ in server.stdout], daemon=True).start()
    return server, port


def checker():
    """One suite's `check` and the results list its summary reads; PASS/FAIL lines are what run.py parses."""
    results = []

    def check(name, ok, extra=''):
        results.append((name, bool(ok)))
        print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''), flush=True)

    return check, results


async def drag_listeners(page):
    """Count live window listeners without patching the editor's event handling."""
    session = await page.context.new_cdp_session(page)
    try:
        result = await session.send('Runtime.evaluate', {
            'includeCommandLineAPI': True, 'returnByValue': True,
            'expression': """(() => {
                const all = getEventListeners(window);
                return ['pointermove', 'pointerup', 'pointercancel', 'blur', 'keydown'].map(k => all[k]?.length ?? 0);
            })()""",
        })
        return result['result']['value']
    finally:
        await session.detach()


def board_groups():
    """The size categories the pickers list, read from core's BOARD_GROUPS (not a hand-kept copy), plus Custom, which every picker adds last."""
    import os, re
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'packages/core/src/boardSizes.ts')).read()
    m = re.search(r"BOARD_GROUPS\s*=\s*\[([^\]]*)\]", src)
    return re.findall(r"'([^']+)'", m.group(1)) + ['custom']
