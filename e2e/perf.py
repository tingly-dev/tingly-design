#!/usr/bin/env python3
"""Large-project performance suite: build the fixtures, start a server and the editor on its own ports,
open each big project in Chromium and write the numbers to e2e/out/perf/report.{json,md}.

    python3 e2e/perf.py                  (or `pnpm perf`; or `pnpm e2e perf`)
    pnpm e2e perf                        the same through the suite runner (not in the per-PR smoke set)

It is self-contained on purpose: the server reads `e2e/out/perf/projects` (DC_PROJECTS), so the
sample projects and the checkout's `projects/` are never touched, and it can run beside a dev lane.

What it measures, for a doc with 40 tabs, a deck with 80 slides and a canvas with 300 artboards and
sticky notes (`scripts/make-perf-projects.mjs`):

  open_*        navigation start → the project's first interactive screen (the editor's own timeline)
  api_files_*   the server's GET /api/projects/<p>/files read + JSON (Python, no browser)
  switch_*      a project opened from another kind in a warm browser
  flip_ms       a slide flip: keydown → the next slide's strip row is current (p50/p95)
  canvas_fps    frame intervals while wheel-panning and wheel-zooming the canvas (avg/p95, dropped)
  memory_mb     JS heap after the project is on screen
  longtask_ms   main-thread long tasks before the first interactive screen

Thresholds are regression guards with headroom, not the product targets: the product targets are in
.design/performance.md. A machine under load may miss a threshold; the suite prints every number.
"""
import asyncio, json, os, shutil, socket, subprocess, sys, statistics, tempfile, time, urllib.request
from playwright.async_api import async_playwright
os.environ['DC_E2E_SHIELD'] = '0'  # a route would turn the HTTP cache off and time Playwright's fetch, not the editor
from common import write_config

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out', 'perf')
FIXTURES = os.environ.get('DC_PERF_PROJECTS') or os.path.join(OUT, 'projects')
CHROME = os.environ.get('DC_CHROME')
# its own lane, away from the dev/e2e ports (which another lane may hold)
OFFSET = int(os.environ.get('DC_E2E_OFFSET', 0))
API_PORT = 11087 + OFFSET
EDITOR_PORT = 10573 + OFFSET

KINDS = [
    # project, kind, a selector only that kind draws, and the screen that means "interactive"
    ('perf-docs', 'docs', '.docbody', 'window.__dc && window.__dc.getState().loaded && document.querySelector(".docbody h1")'),
    ('perf-slides', 'slides', '.stage', 'window.__dc && window.__dc.getState().loaded && document.querySelector(".stage .sframe.f-stage iframe") && document.querySelector(".thumb.on")'),
    ('perf-canvas', 'design', '.canvas', 'window.__dc && window.__dc.getState().loaded && document.querySelector(".canvas") && document.querySelectorAll(".board").length > 0'),
]
# Regression guards (a measured number above this fails the suite). The product goals are lower;
# see .design/performance.md. Headroom leaves room for a loaded machine and a slower CI runner.
THRESHOLDS = {
    'open_docs': 2500,
    'open_slides': 2500,
    'open_design': 5000,
    'open_canvas_settled': 18000,
    'switch_max': 5000,
    'api_files_max': 1500,
    'flip_p95': 150,
    'search_build_max': 1200,
    'search_query_max': 100,
    'canvas_pan_p95': 80,
    'canvas_pan_fps': 12,
    'canvas_zoom_p95': 80,
    'canvas_zoom_fps': 12,
    'canvas_zoom_dropped': 0.5,
    'dropped_share': 0.8,
}

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))


def say(msg): print(msg, flush=True)


def port_busy(port):
    with socket.socket() as s:
        return s.connect_ex(('127.0.0.1', port)) == 0


def wait_http(url, timeout=180):
    t = time.time()
    while time.time() - t < timeout:
        try:
            urllib.request.urlopen(url, timeout=3)
            return True
        except urllib.error.HTTPError:
            return True
        except Exception:
            time.sleep(0.4)
    return False


def make_fixtures():
    say(f'building the large projects in {FIXTURES} …')
    r = subprocess.run(['node', os.path.join(REPO, 'scripts', 'make-perf-projects.mjs'), FIXTURES, '--force'], cwd=REPO, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f'fixtures failed: {r.stderr.strip() or r.stdout.strip()}')
    return json.loads(r.stdout)


class Server:
    """The sandbox build, the server over the fixture folder and the editor's dev server, on this lane's ports."""
    def __init__(self, logdir):
        self.logdir, self.procs = logdir, []
        os.makedirs(logdir, exist_ok=True)

    def __enter__(self):
        if port_busy(API_PORT) or port_busy(EDITOR_PORT):
            raise RuntimeError(f'ports {API_PORT}/{EDITOR_PORT} are in use; set DC_E2E_OFFSET to a free lane')
        env = {k: v for k, v in os.environ.items() if not k.startswith('ANTHROPIC_')}
        tmp = tempfile.mkdtemp(prefix='dc-perf-')
        config = write_config(os.path.join(tmp, 'config.json'), ai={}, tools={'chrome': CHROME} if CHROME else None)
        env.update(DC_PROJECTS=FIXTURES, DC_CONFIG=config, DC_URL=f'http://localhost:{EDITOR_PORT}', DC_API=f'http://localhost:{API_PORT}')
        try:
            say('building the sandbox …')
            log = open(os.path.join(self.logdir, 'sandbox.log'), 'w')
            if subprocess.run(['pnpm', '--filter', '@dc/sandbox', 'build'], cwd=REPO, env=env, stdout=log, stderr=subprocess.STDOUT).returncode:
                raise RuntimeError('the sandbox did not build; see e2e/out/perf/logs/sandbox.log')
            say(f'starting the server (: {API_PORT}) and the editor (: {EDITOR_PORT}) …')
            # `tsx` without `watch`: its IPC pipe is per-user, and a dev lane's watcher may already hold it
            self.procs.append(subprocess.Popen(['pnpm', '--filter', '@dc/server', 'exec', 'tsx', 'src/index.ts'], cwd=REPO, env={**env, 'PORT': str(API_PORT)},
                                               stdout=open(os.path.join(self.logdir, 'server.log'), 'w'), stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True))
            self.procs.append(subprocess.Popen(['pnpm', '--filter', '@dc/editor', 'exec', 'vite'], cwd=REPO, env={**env, 'PORT': str(EDITOR_PORT), 'DC_SERVER_PORT': str(API_PORT)},
                                               stdout=open(os.path.join(self.logdir, 'editor.log'), 'w'), stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True))
            if not (wait_http(f'http://localhost:{API_PORT}/api/projects') and wait_http(f'http://localhost:{EDITOR_PORT}/')):
                raise RuntimeError('the dev servers did not come up; see e2e/out/perf/logs/')
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *exc):
        for p in reversed(self.procs):
            if p.poll() is None:
                try:
                    os.killpg(p.pid, 15)
                except ProcessLookupError:
                    pass
                try:
                    p.wait(8)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, 9)
        self.procs = []


def api_time(path):
    """GET a server path and return (ms, bytes), without the browser in the way."""
    url = f'http://localhost:{API_PORT}{path}'
    t = time.perf_counter()
    with urllib.request.urlopen(url, timeout=60) as r:
        data = r.read()
    return round((time.perf_counter() - t) * 1000, 1), len(data)


READY_HELPERS = """() => {
  window.__perf = window.__perf || { long: [] };
  if (!window.__perf.observed) {
    window.__perf.observed = true;
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.long.push({ start: e.startTime, dur: e.duration }); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
  }
}"""


async def open_project(page, project, kind, selector, ready_js, wait=30000):
    """Navigate to a project and stop at its first interactive screen; return the numbers on the way."""
    t = time.perf_counter()
    await page.goto(f'http://localhost:{EDITOR_PORT}/?p={project}', wait_until='domcontentloaded')
    await page.wait_for_function(f'() => {{ const perf = (window.__perf = window.__perf || {{ long: [] }}); const ok = {ready_js}; if (ok && !perf.readyAt) perf.readyAt = performance.now(); return ok; }}', timeout=wait)
    await page.evaluate('() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))')
    wall = round((time.perf_counter() - t) * 1000, 1)
    metrics = await page.evaluate('''() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const files = performance.getEntriesByType('resource').filter((r) => /\\/files$/.test(new URL(r.name).pathname)).at(-1);
      const long = (window.__perf.long || []).filter((e) => e.start <= (window.__perf.readyAt || Infinity));
      return {
        ready: Math.round(window.__perf.readyAt || 0),
        load: Math.round(nav.loadEventEnd || 0),
        filesMs: files ? Math.round(files.duration) : null,
        filesBytes: files ? files.transferSize || files.encodedBodySize : null,
        longMs: Math.round(long.reduce((n, e) => n + e.dur, 0)),
        longMax: Math.round(Math.max(0, ...long.map((e) => e.dur))),
        longCount: long.length,
        heapMb: +(performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0).toFixed(1),
        iframes: document.querySelectorAll('iframe').length,
        dom: document.getElementsByTagName('*').length,
      };
    }''')
    metrics['project'], metrics['kind'], metrics['wallMs'] = project, kind, wall
    return metrics


FLIP_PROBE = """() => {
  const list = document.querySelector('.slist');
  const old = document.querySelector('.thumb.on')?.dataset.slide ?? null;
  window.__flip = { old, start: null, end: null };
  const key = (e) => { if (window.__flip.start === null) window.__flip.start = performance.now(); };
  document.addEventListener('keydown', key, { capture: true, once: true });
  const obs = new MutationObserver(() => {
    const cur = document.querySelector('.thumb.on')?.dataset.slide;
    if (cur && cur !== old && window.__flip.end === null) { window.__flip.end = performance.now(); obs.disconnect(); }
  });
  obs.observe(list, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
}"""


FRAME_PROBE = """async (frames) => {
  const times = []; let last = performance.now(); let i = 0;
  await new Promise((done) => { function step(ts) { times.push(ts - last); last = ts; if (++i < frames) requestAnimationFrame(step); else done(); } requestAnimationFrame(step); });
  const iv = times.slice(2);
  return iv.reduce((a, b) => a + b, 0) / iv.length;
}"""

# The editor builds project search's index from the files it already holds (apps/editor/src/search.ts,
# core's buildSearchIndex). Its build cost is exposed on the cached result; re-import the module and
# force one build, then time a query over the same index.
SEARCH_PROBE = """async (word) => {
  const m = await import('/src/search.ts');
  m.resetSearchIndex();
  const t0 = performance.now();
  const r = m.projectIndex();
  const build = performance.now() - t0;
  const t1 = performance.now();
  const hits = m.runSearch(word).hits.length;
  const query = performance.now() - t1;
  return { build: +build.toFixed(1), query: +query.toFixed(1), entries: r.index.length, hits, failed: r.failed };
}"""


async def settle(page, timeout=25):
    """Wait until the page's animation frames are steady (iframes loading and drawing a big canvas
    make them slow for a few seconds); return how long that took. The editor keeps an SSE connection
    open, so `networkidle` would never fire; steady frames are the real signal."""
    t = time.perf_counter()
    steady = 0
    while time.perf_counter() - t < timeout:
        avg = await page.evaluate(FRAME_PROBE, 20)
        steady = steady + 1 if avg < 18 else 0
        if steady >= 3 and time.perf_counter() - t > 1:
            return round((time.perf_counter() - t) * 1000)
        await asyncio.sleep(0.2)
    return None


async def measure_flips(page, n=12):
    flips = []
    for _ in range(n):
        await page.evaluate(FLIP_PROBE)
        await page.keyboard.press('ArrowRight')
        try:
            await page.wait_for_function('() => window.__flip.end !== null', timeout=5000)
        except Exception:
            break
        d = await page.evaluate('() => ({ ms: window.__flip.end - window.__flip.start, now: document.querySelector(".thumb.on")?.dataset.slide })')
        if d.get('now') and d['now'] != (await page.evaluate('() => window.__flip.old')):
            flips.append(round(d['ms'], 1))
    return flips[1:] if len(flips) > 1 else flips  # the first flip also paints the stage the first time


FRAMES = """async ({ frames, zoom }) => {
  const el = document.querySelector('.canvas');
  const r = el.getBoundingClientRect();
  const times = [];
  let last = performance.now();
  const long = [];
  const t0 = performance.now();
  let i = 0;
  await new Promise((done) => {
    function step(ts) {
      times.push(ts - last); last = ts;
      el.dispatchEvent(new WheelEvent('wheel', { deltaX: zoom ? 0 : 9, deltaY: zoom ? -6 : 7, ctrlKey: !!zoom, clientX: r.left + r.width * 0.6, clientY: r.top + r.height * 0.5, bubbles: true, cancelable: true }));
      if (++i < frames) requestAnimationFrame(step);
      else done();
    }
    requestAnimationFrame(step);
  });
  const wall = performance.now() - t0;
  return { intervals: times, wall };
}"""


async def measure_canvas(page):
    initial = await page.evaluate('() => window.__dc.getState().view')
    pan = await page.evaluate(FRAMES, {'frames': 120, 'zoom': False})
    await page.evaluate('(v) => window.__dc.setState({ view: v })', initial)
    await asyncio.sleep(0.4)
    # a short zoom-in from the same view (zooming far would change what is measured, not how fast it is)
    zoom = await page.evaluate(FRAMES, {'frames': 60, 'zoom': True})
    await page.evaluate('(v) => window.__dc.setState({ view: v })', initial)
    def stats(intervals, wall):
        iv = intervals[2:] or intervals  # the first frames include the dispatch's own start
        return {
            'avg': round(statistics.mean(iv), 1),
            'p95': round(sorted(iv)[int(len(iv) * 0.95) - 1], 1),
            'max': round(max(iv), 1),
            'dropped': round(sum(1 for x in iv if x > 50) / len(iv), 3),
            'dropped32': round(sum(1 for x in iv if x > 32) / len(iv), 3),
            'fps': round(1000 / statistics.mean(iv), 1),
            'wall': round(wall, 1),
        }
    return {'pan': stats(pan['intervals'], pan['wall']), 'zoom': stats(zoom['intervals'], zoom['wall'])}


async def measure_doc_tab(page):
    """A doc tab switch: click the second tab, time until its heading is on screen."""
    rows = page.locator('.doctabs .tabrow .tabname')
    if await rows.count() < 2:
        return None
    t = time.perf_counter()
    old = await page.evaluate('() => document.querySelector(".docbody h1")?.textContent ?? ""')
    await rows.nth(1).click()
    try:
        await page.wait_for_function('(old) => (document.querySelector(".docbody h1")?.textContent ?? "") !== old', arg=old, timeout=5000)
    except Exception:
        return None
    return round((time.perf_counter() - t) * 1000, 1)


async def main():
    os.makedirs(OUT, exist_ok=True)
    fixture = make_fixtures()
    report = {'fixtures': fixture, 'offset': OFFSET, 'metrics': {}, 'thresholds': THRESHOLDS}

    # server-side reads, without the browser
    api = {}
    for project, kind, _, _ in KINDS:
        ms, size = api_time(f'/api/projects/{project}/files')
        api[kind] = {'ms': ms, 'bytes': size, 'mb': round(size / 1048576, 2)}
    lst_ms, lst_size = api_time('/api/projects')
    api['launcher'] = {'ms': lst_ms, 'bytes': lst_size}
    report['api'] = api
    say('server: ' + ', '.join(f"{k} {v['ms']} ms" + (f" ({v['mb']} MB)" if 'mb' in v else '') for k, v in api.items()))

    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}), args=['--enable-precise-memory-info'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, locale='en-US')
        await ctx.add_init_script(f'({READY_HELPERS})()')
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))

        # a warm-up open: the editor's own bundle is fetched and Vite pre-bundles its deps once, so the
        # numbers below are the project's (give the first one time on a cold checkout)
        await open_project(page, *KINDS[0][:4], wait=120000)
        warm = await page.evaluate('() => performance.getEntriesByType("navigation")[0]?.loadEventEnd || 0')

        opens, search = {}, {}
        for project, kind, selector, ready in KINDS:
            m = await open_project(page, project, kind, selector, ready)
            opens[kind] = m
            report['metrics'][f'open_{kind}'] = m['wallMs']
            say(f'open {kind:7} {m["wallMs"]:7.0f} ms  ready {m["ready"]:5.0f}  files {m["filesMs"] or 0:5.0f} ms  long {m["longMs"]} ms/{m["longCount"]}  heap {m["heapMb"]} MB  {m["iframes"]} iframes  {m["dom"]} nodes')
            try:
                sm = await page.evaluate(SEARCH_PROBE, 'gateway')
                search[kind] = sm
                report['metrics'][f'search_build_{kind}'] = sm['build']
                report['metrics'][f'search_query_{kind}'] = sm['query']
                say(f'search {kind:7} build {sm["build"]:6.1f} ms ({sm["entries"]} entries)  query {sm["query"]:5.1f} ms  {sm["hits"]} hits')
            except Exception as e:  # a built (not Vite-dev) editor has no /src/search.ts to import
                search[kind] = {'error': str(e)[:120]}
        report['opens'] = opens
        report['search'] = search
        report['warmLoadMs'] = round(warm, 1)

        # a switch in a warm browser: docs is open, now open the deck and then the canvas again
        switches = []
        for project, kind, selector, ready in KINDS[1:] + KINDS[:1]:
            m = await open_project(page, project, kind, selector, ready)
            switches.append(m['wallMs'])
        report['metrics']['switch_max'] = max(switches)
        report['switches'] = switches
        say(f'switch (warm) max {max(switches):.0f} ms  all {switches}')

        # slides: 10 page flips on the big deck
        await open_project(page, *KINDS[1][:4])
        flips = await measure_flips(page, 10)
        report['flips'] = flips
        if flips:
            report['metrics']['flip_p50'] = round(statistics.median(flips), 1)
            report['metrics']['flip_p95'] = round(sorted(flips)[max(0, int(len(flips) * 0.95) - 1)], 1)
            say(f'slide flip p50 {report["metrics"]["flip_p50"]} ms  p95 {report["metrics"]["flip_p95"]} ms  ({len(flips)} flips)')

        # canvas: settle (every iframe drawn and loading done), then wheel-pan and wheel-zoom frame intervals
        await open_project(page, *KINDS[2][:4])
        waited = await settle(page)
        settled_ms = round(await page.evaluate('() => performance.now()'), 0)
        report['metrics']['open_design_settled'] = settled_ms
        if waited is None:
            say('canvas did not settle within 20 s')
        canvas = await measure_canvas(page)
        report['canvas'] = canvas
        report['metrics']['canvas_pan_p95'] = canvas['pan']['p95']
        report['metrics']['canvas_pan_fps'] = canvas['pan']['fps']
        report['metrics']['canvas_zoom_p95'] = canvas['zoom']['p95']
        report['metrics']['canvas_zoom_fps'] = canvas['zoom']['fps']
        report['metrics']['canvas_zoom_dropped'] = canvas['zoom']['dropped']
        report['metrics']['dropped_share'] = canvas['pan']['dropped']
        say(f'canvas pan  {canvas["pan"]["fps"]} fps  p95 {canvas["pan"]["p95"]} ms  dropped {canvas["pan"]["dropped"] * 100:.0f}%')
        say(f'canvas zoom {canvas["zoom"]["fps"]} fps  p95 {canvas["zoom"]["p95"]} ms  dropped {canvas["zoom"]["dropped"] * 100:.0f}%')

        # docs: a tab switch (the closest thing this editor has to an index: the tab list plus one parsed tab)
        await open_project(page, *KINDS[0][:4])
        tab_ms = await measure_doc_tab(page)
        if tab_ms is not None:
            report['metrics']['doc_tab_ms'] = tab_ms
            say(f'doc tab switch {tab_ms} ms')
        report['errors'] = errs[:10]
        await b.close()

    # thresholds
    m, t = report['metrics'], THRESHOLDS
    check('open docs within threshold', m.get('open_docs', 1e9) <= t['open_docs'], f"{m.get('open_docs')} > {t['open_docs']} ms")
    check('open slides within threshold', m.get('open_slides', 1e9) <= t['open_slides'], f"{m.get('open_slides')} > {t['open_slides']} ms")
    check('open canvas within threshold', m.get('open_design', 1e9) <= t['open_design'], f"{m.get('open_design')} > {t['open_design']} ms")
    check('canvas settled within threshold', m.get('open_design_settled', 1e9) <= t['open_canvas_settled'], f"{m.get('open_design_settled')} > {t['open_canvas_settled']} ms")
    check('kind switch within threshold', m.get('switch_max', 1e9) <= t['switch_max'], f"{m.get('switch_max')} > {t['switch_max']} ms")
    check('server files read within threshold', max(v['ms'] for k, v in api.items() if k != 'launcher') <= t['api_files_max'],
          f"{max(v['ms'] for k, v in api.items() if k != 'launcher')} > {t['api_files_max']} ms")
    check('slide flip p95 within threshold', m.get('flip_p95', 1e9) <= t['flip_p95'], f"{m.get('flip_p95')} > {t['flip_p95']} ms")
    builds = [v['build'] for v in report['search'].values() if isinstance(v, dict) and 'build' in v]
    queries = [v['query'] for v in report['search'].values() if isinstance(v, dict) and 'query' in v]
    if builds:
        check('search index build within threshold', max(builds) <= t['search_build_max'], f"{max(builds)} > {t['search_build_max']} ms")
        check('search query within threshold', max(queries) <= t['search_query_max'], f"{max(queries)} > {t['search_query_max']} ms")
    check('canvas pan p95 within threshold', m.get('canvas_pan_p95', 1e9) <= t['canvas_pan_p95'], f"{m.get('canvas_pan_p95')} > {t['canvas_pan_p95']} ms")
    check('canvas pan fps within threshold', m.get('canvas_pan_fps', -1) >= t['canvas_pan_fps'], f"{m.get('canvas_pan_fps')} < {t['canvas_pan_fps']} fps")
    check('canvas zoom p95 within threshold', m.get('canvas_zoom_p95', 1e9) <= t['canvas_zoom_p95'], f"{m.get('canvas_zoom_p95')} > {t['canvas_zoom_p95']} ms")
    check('canvas zoom fps within threshold', m.get('canvas_zoom_fps', -1) >= t['canvas_zoom_fps'], f"{m.get('canvas_zoom_fps')} < {t['canvas_zoom_fps']} fps")
    check('canvas zoom dropped-frame share within threshold', m.get('canvas_zoom_dropped', 1) <= t['canvas_zoom_dropped'], f"{m.get('canvas_zoom_dropped')} > {t['canvas_zoom_dropped']}")
    check('canvas dropped-frame share within threshold', m.get('dropped_share', 1) <= t['dropped_share'], f"{m.get('dropped_share')} > {t['dropped_share']}")
    check('no page errors', not report['errors'], '; '.join(report['errors'][:3]))

    report['passed'] = all(ok for _, ok in results)
    os.makedirs(OUT, exist_ok=True)
    json.dump(report, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
    write_markdown(report)
    say(f'\nReport: {os.path.relpath(os.path.join(OUT, "report.json"), REPO)} and report.md')
    return 0 if report['passed'] else 1


def write_markdown(r):
    m, t = r['metrics'], r['thresholds']
    fmt = lambda v, d=1: '—' if v is None else f'{v:.{d}f}'
    lines = [
        '# Large-project performance',
        '',
        f"Fixtures: {r['fixtures']['docs']['tabs']} doc tabs, {r['fixtures']['slides']['slides']} slides, "
        f"{r['fixtures']['canvas']['boards']} artboards + {r['fixtures']['canvas']['notes']} notes, "
        f"{r['fixtures']['totalBytes'] / 1048576:.1f} MB on disk.",
        '',
        '| Metric | Value | Guard |',
        '|---|---|---|',
        f"| Open docs → interactive | {fmt(m.get('open_docs'), 0)} ms | ≤ {t['open_docs']} ms |",
        f"| Open slides → interactive | {fmt(m.get('open_slides'), 0)} ms | ≤ {t['open_slides']} ms |",
        f"| Open canvas → interactive | {fmt(m.get('open_design'), 0)} ms | ≤ {t['open_design']} ms |",
        f"| Open canvas → settled (60 fps) | {fmt(m.get('open_design_settled'), 0)} ms | ≤ {t['open_canvas_settled']} ms |",
        f"| Kind switch, warm browser | {fmt(m.get('switch_max'), 0)} ms | ≤ {t['switch_max']} ms |",
        f"| Slide flip p50 / p95 | {fmt(m.get('flip_p50'), 0)} / {fmt(m.get('flip_p95'), 0)} ms | p95 ≤ {t['flip_p95']} ms |",
        f"| Canvas pan p95 | {fmt(m.get('canvas_pan_p95'))} ms | ≤ {t['canvas_pan_p95']} ms |",
        f"| Canvas pan fps | {fmt(m.get('canvas_pan_fps'))} | ≥ {t['canvas_pan_fps']} |",
        f"| Canvas zoom p95 | {fmt(m.get('canvas_zoom_p95'))} ms | ≤ {t['canvas_zoom_p95']} ms |",
        f"| Canvas zoom fps | {fmt(m.get('canvas_zoom_fps'))} | ≥ {t['canvas_zoom_fps']} |",
        f"| Canvas zoom dropped frames | {fmt((m.get('canvas_zoom_dropped') or 0) * 100, 0)}% | ≤ {t['canvas_zoom_dropped'] * 100:.0f}% |",
        f"| Canvas dropped frames | {fmt((m.get('dropped_share') or 0) * 100, 0)}% | ≤ {t['dropped_share'] * 100:.0f}% |",
        f"| Doc tab switch | {fmt(m.get('doc_tab_ms'), 0)} ms | — |",
        f"| Search index build | {fmt(max(m.get('search_build_' + k, 0) for k in ('docs', 'slides', 'design')), 0)} ms | ≤ {t['search_build_max']} ms |",
        f"| Search query | {fmt(max(m.get('search_query_' + k, 0) for k in ('docs', 'slides', 'design')), 1)} ms | ≤ {t['search_query_max']} ms |",
        '',
        '## Search index (per project)',
        '',
        '| Project | Build | Entries | Query | Hits |',
        '|---|---|---|---|---|',
    ]
    for kind, sm in r.get('search', {}).items():
        if isinstance(sm, dict) and 'build' in sm:
            lines.append(f"| {kind} | {sm['build']:.1f} ms | {sm['entries']} | {sm['query']:.1f} ms | {sm['hits']} |")
    lines += [
        '',
        '## Server reads (no browser)',
        '',
        '| Request | Time | Size |',
        '|---|---|---|',
    ]
    for k, v in r['api'].items():
        lines.append(f"| /api/projects{'/' + k + '/files' if k != 'launcher' else ''} | {v['ms']} ms | {v.get('mb', round(v['bytes'] / 1024)) } {'MB' if 'mb' in v else 'KB'} |")
    lines += [
        '',
        '## Opening each project',
        '',
        '| Project | Interactive | Server files | Long tasks | Heap | iframes | DOM nodes |',
        '|---|---|---|---|---|---|---|',
    ]
    for kind, o in r['opens'].items():
        lines.append(f"| {kind} | {o['wallMs']:.0f} ms | {o.get('filesMs') or 0:.0f} ms | {o['longMs']} ms ({o['longCount']}) | {o['heapMb']} MB | {o['iframes']} | {o['dom']} |")
    lines += ['', 'Result: ' + ('PASS' if r['passed'] else 'FAIL (a guard failed above; the numbers are still recorded).')]
    open(os.path.join(OUT, 'report.md'), 'w').write('\n'.join(lines) + '\n')


if __name__ == '__main__':
    try:
        shutil.rmtree(os.path.join(OUT, 'logs'), ignore_errors=True)
        with Server(os.path.join(OUT, 'logs')):
            sys.exit(asyncio.run(main()))
    except RuntimeError as e:
        print(f'FAIL {e}')
        sys.exit(1)
