"""Screenshot baselines for the editor itself: the launcher and every kind's sample, in light and dark, English and
Chinese, compared with the pictures on the `e2e-baselines` branch. Run with `pnpm dev` up: python3 e2e/baseline.py

A picture counts as the same when fewer than 0.2% of its pixels differ by more than a little (antialiasing and font
hinting move single pixels); a different one is a warning, not a failure (`WARN`, which e2e/run.py reports without
failing the run): baselines go stale whenever the UI changes on purpose, and a stale picture should not stop a release.
The picture, its baseline and a diff are kept in e2e/out/baseline-diffs/ for a person to look at. The checks that the
editor reached a state (a dialog open, a column shown) still fail. A picture with no baseline yet passes and says so. Baselines depend on the machine's fonts and Chromium, so they
are recorded where they are compared: DC_RECORD=1 writes every picture to e2e/out/baselines-new/ without comparing,
and the E2E patrol workflow run by hand with "record baselines" pushes that folder to the branch. DC_BASELINES=<folder> compares against
a folder instead of the branch.

Recording loads each project once per look and takes its first screen and its open states on that page; a project page
is waited for by its files, fonts and pictures, not a fixed sleep. The launcher is the exception: its live preview cards
keep the old networkidle + 2500 ms path, because both change what those four pictures show. DC_BASELINE_WORKERS (4 by
default) records the light/dark x en/zh looks side by side."""
import os, re, sys, asyncio, base64, shutil, subprocess
from playwright.async_api import async_playwright
import common  # noqa: F401  (DC_E2E_SHIELD=1)

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out', 'baseline')
DIFFS = os.path.join(HERE, 'out', 'baseline-diffs')
NEW = os.path.join(HERE, 'out', 'baselines-new')
RECORD = os.environ.get('DC_RECORD') == '1'
BRANCH = 'e2e-baselines'
SCREENS = {'launcher': '', 'canvas': 'tingly-box-console-canvas', 'slides': 'tingly-design-intro-slides', 'design-system': 'tingly-design-system',
           'dashboard': 'tingly-box-usage-dashboard', 'docs': 'tingly-design-guide-doc', 'motion': 'tingly-design-motion'}
# the same kinds with the conversation open as a right-hand pane (dc.pane.<kind> = chat)
CHAT = {f'{k}-chat': v for k, v in SCREENS.items() if v}
KIND = {'canvas': 'design', 'slides': 'slides', 'design-system': 'design-system', 'dashboard': 'dashboard', 'docs': 'docs', 'motion': 'motion'}
LOOKS = [('light', 'en'), ('dark', 'en'), ('light', 'zh'), ('dark', 'zh')]
# open states of the editor's chrome, not only the first screen: project, then how to reach the state
STATES = {'canvas-theme': ('tingly-box-console-canvas', 'theme'), 'canvas-shortcuts': ('tingly-box-console-canvas', 'shortcuts')}
# a pixel differs when a channel moves by more than this; a picture differs when more than this share of pixels do
PIXEL, SHARE = 24, 0.002

def workers():
    """How many of the looks are recorded side by side: DC_BASELINE_WORKERS, 4 by default, never more than LOOKS."""
    try: n = int(os.environ.get('DC_BASELINE_WORKERS', '4'))
    except ValueError: n = 4
    return max(1, min(n, len(LOOKS)))

results, warnings = [], []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

def differs(name, known, shot, extra, diff=None):
    """A picture that is not its baseline: a warning, with the three pictures kept side by side in DIFFS."""
    warnings.append(name)
    print(f'WARN {name} differs from its baseline  :: {extra}; see e2e/out/baseline-diffs/')
    os.makedirs(DIFFS, exist_ok=True)
    shutil.copyfile(known, os.path.join(DIFFS, name.replace('.png', '-baseline.png')))
    open(os.path.join(DIFFS, name), 'wb').write(shot)
    if diff: open(os.path.join(DIFFS, name.replace('.png', '-diff.png')), 'wb').write(diff)

def baselines():
    """The folder to compare with: DC_BASELINES, or the branch's pictures fetched into e2e/out/baselines/."""
    if os.environ.get('DC_BASELINES'):
        print(f'NOTE baselines from {os.environ["DC_BASELINES"]} (a folder, no record of when it was taken)')
        return os.environ['DC_BASELINES']
    dest = os.path.join(HERE, 'out', 'baselines')
    shutil.rmtree(dest, ignore_errors=True); os.makedirs(dest)
    if subprocess.run(['git', 'fetch', '-q', 'origin', BRANCH], cwd=REPO, capture_output=True).returncode == 0:
        # when the branch was last recorded and from which commit, so a stale baseline is visible in the log
        when = subprocess.run(['git', 'log', '-1', '--format=%cI %h %s', 'FETCH_HEAD'], cwd=REPO, capture_output=True, text=True).stdout.strip()
        if when: print(f'NOTE baselines from the {BRANCH} branch, recorded {when}')
        tar = subprocess.run(['git', 'archive', 'FETCH_HEAD'], cwd=REPO, capture_output=True).stdout
        subprocess.run(['tar', '-x', '-C', dest], input=tar)
    return dest

# in the page: how many pixels of two same-sized PNGs differ, and a picture of where (red on a faded copy)
COMPARE = """async ([a, b, pixel]) => {
  const load = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });
  const [x, y] = await Promise.all([load(a), load(b)]);
  if (x.width !== y.width || x.height !== y.height) return { size: [x.width, x.height, y.width, y.height] };
  const c = document.createElement('canvas'); c.width = x.width; c.height = x.height;
  const g = c.getContext('2d');
  g.drawImage(x, 0, 0); const p = g.getImageData(0, 0, c.width, c.height);
  g.drawImage(y, 0, 0); const q = g.getImageData(0, 0, c.width, c.height);
  let n = 0;
  for (let i = 0; i < p.data.length; i += 4) {
    const d = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2]));
    if (d > pixel) { n++; q.data[i] = 255; q.data[i + 1] = 0; q.data[i + 2] = 0; q.data[i + 3] = 255; }
    else q.data[i + 3] = 60;
  }
  g.clearRect(0, 0, c.width, c.height); g.putImageData(q, 0, 0);
  return { differ: n, total: p.data.length / 4, diff: c.toDataURL('image/png') };
}"""

# the launcher's "3 minutes ago" and the recency order both follow file times, which differ on every checkout and run;
# the card's own is taken out of the line (not only hidden), or a longer "2 hours ago" wraps the line and the card grows
STILL = ('*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'
         '.lmeta>span:last-child:not(.kbadge){display:none!important}.c-when{visibility:hidden!important}')
# the conversation keeps every turn of a project on the server, so what an earlier suite sent to a sample
# would show in the picture; the Agent tab is drawn empty here and its turns are the chat_panel suite's
NO_TURNS = '**/api/projects/*/transcript'

def shots_of(screen):
    """The pictures of one project, in the order they are taken. The names, and therefore the files on the
    baseline branch, stay the same as when every picture loaded the project again. A kind with open states
    takes them before its conversation tab: opening that tab narrows the request bar, and the bar keeps
    the height it grew to, which a fresh load of the state would not have."""
    states = [(s, v[1]) for s, v in STATES.items() if v[0] == SCREENS[screen]]
    if states:
        return [(screen, 'base'), *states, (f'{screen}-chat', 'chat')]
    return [(screen, 'base'), (f'{screen}-chat', 'chat')]

async def settled(pg):
    """Everything that can still move a laid-out page: the fonts and the pictures of the page and of every
    frame it holds (the artboards and slides are iframes), then two frames of layout. The editor keeps a live
    connection open, so `networkidle` is no signal for this; the project data and the frames' own resources are.
    Every wait is bounded: one picture that never finishes must not hold the whole recording."""
    for frame in pg.frames:
        try:
            await asyncio.wait_for(frame.evaluate("""async () => {
                const stop = (ms) => new Promise((done) => setTimeout(done, ms));
                await Promise.race([document.fonts.ready, stop(1500)]);
                const pending = [...document.images].filter((i) => !i.complete);
                await Promise.race([
                    Promise.all(pending.map((i) => new Promise((done) => { i.onload = i.onerror = done; }))),
                    stop(1500),
                ]);
                await Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), stop(500)]);
            }"""), timeout=4)
        except Exception:
            pass

async def opened(pg, project):
    """The dev store can exist before a project is selected or its lazy editor mounts.
    Require the rendered editor in both builds; a timeout must stop recording."""
    await pg.wait_for_function(
        """project => {
            const s = window.__dc?.getState?.();
            return (!s || (s.project === project && s.loaded)) && !!document.querySelector('.topbar');
        }""", arg=project, timeout=15000)
    await settled(pg)

async def project_ready(pg, project):
    """The loaded project, its frames, and a short settle for the fit/zoom that follows the first layout."""
    await opened(pg, project)
    await pg.wait_for_timeout(120)


async def main():
    ref = None if RECORD else baselines()
    os.makedirs(OUT, exist_ok=True)
    shutil.rmtree(DIFFS, ignore_errors=True)
    if RECORD: shutil.rmtree(NEW, ignore_errors=True); os.makedirs(NEW)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        async def shoot(pg, name, scratch):
            """The picture of the state the page is in: wait for the fonts it may still load, a short settle
            for the layout that follows, then save it and compare it where asked."""
            for frame in pg.frames:
                try: await frame.evaluate('document.fonts.ready')
                except Exception: pass
            await pg.wait_for_timeout(400)
            shot = await pg.screenshot()
            if RECORD: open(os.path.join(NEW, name), 'wb').write(shot)
            else: open(os.path.join(OUT, name), 'wb').write(shot)
            if RECORD:  # recording replaces the baselines, so a changed picture is what is wanted here
                check(f'{name} recorded', True)
                return
            known = os.path.join(ref, name)
            if not os.path.exists(known):
                check(f'{name}: no baseline yet', True)
                return
            url = lambda data: 'data:image/png;base64,' + base64.b64encode(data).decode()
            r = await scratch.evaluate(COMPARE, [url(open(known, 'rb').read()), url(shot), PIXEL])
            if 'size' in r:
                differs(name, known, shot, f'size changed: {r["size"]}')
            elif r['differ'] > SHARE * r['total']:
                differs(name, known, shot, f'{r["differ"]} pixels ({100 * r["differ"] / r["total"]:.2f}%) differ',
                        base64.b64decode(r['diff'].split(',')[1]))
            else:
                check(f'{name} matches its baseline', True)

        async def look(scheme, lang, scratch):
            ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme=scheme, reduced_motion='reduce',
                                      locale='zh-CN' if lang == 'zh' else 'en-US')
            # the launcher draws its own live preview cards; keep its path exactly as it was (networkidle
            # right after the load event, then 2500 ms), because both decide what those four pictures show
            pg = await ctx.new_page()
            await pg.route(NO_TURNS, lambda route: route.fulfill(json=[]) if route.request.method == 'GET' else route.continue_())
            await pg.add_init_script("try { localStorage.removeItem('dc.chat') } catch (e) {}")
            await pg.goto(f'{BASE}/?lang={lang}')
            try: await pg.wait_for_load_state('networkidle', timeout=3000)
            except Exception: pass
            await pg.add_style_tag(content=STILL)
            if await pg.locator('.lsort').count(): await pg.select_option('.lsort', 'name')
            await pg.wait_for_timeout(2500)
            await shoot(pg, f'launcher-{scheme}-{lang}.png', scratch)
            await pg.close()

            # one page per project per look: its first screen, the conversation tab, then the open states
            for screen, project in SCREENS.items():
                if not project: continue
                kind = KIND[screen]
                pg = await ctx.new_page()
                await pg.route(NO_TURNS, lambda route: route.fulfill(json=[]) if route.request.method == 'GET' else route.continue_())
                # a page's own frames are sandboxed and have no storage, so the write is guarded
                await pg.add_init_script(f"try {{ localStorage.removeItem('dc.barMode'); localStorage.removeItem('dc.pane.{kind}'); localStorage.removeItem('dc.chat') }} catch (e) {{}}")
                await pg.goto(f'{BASE}/?lang={lang}&p={project}')
                await pg.add_style_tag(content=STILL)
                await project_ready(pg, project)
                # Independent capture guard: never accept a loading screen as a first view.
                if not await pg.locator('[data-pane="chat"]').is_visible():
                    raise AssertionError(f'{project}: editor controls missing before first screenshot')
                for shot_screen, setup in shots_of(screen):
                    name = f'{shot_screen}-{scheme}-{lang}.png'
                    if setup == 'chat':
                        await pg.locator('[data-pane="chat"]').click()
                        await pg.wait_for_selector('.chat-pane')
                        # the canvas fits its artboards into the stage it has; the tab may change that
                        # stage, and the boot-time picture was fitted with the column already open
                        if screen == 'canvas':
                            await pg.keyboard.press('Shift+1')
                        await pg.wait_for_timeout(150)
                        # the click leaves its focus ring on the button; a page loaded with the column open has none
                        await pg.evaluate('document.activeElement && document.activeElement.blur()')
                        check(f'{name}: the conversation is open as the right column\'s Agent tab', await pg.locator('.chat-pane').count() == 1 and await pg.locator('.chat-pane').evaluate('e => Math.abs(e.getBoundingClientRect().right - innerWidth) < 2'))
                    elif setup == 'theme':
                        await pg.locator('.topbar [data-theme-button]').click()
                        await pg.locator('.themepop').wait_for()
                        await pg.wait_for_timeout(500)
                    elif setup == 'shortcuts':
                        await pg.evaluate('document.activeElement && document.activeElement.blur()')
                        await pg.keyboard.press('?')
                        await pg.wait_for_timeout(500)
                        check(f'{name}: the shortcuts dialog is open', await pg.locator('.shortcutsdlg').count() == 1)
                    await shoot(pg, name, scratch)
                    # put the chrome back for the next state on the same page
                    if setup == 'chat':
                        await pg.locator('[data-pane="chat"]').click()
                        await pg.wait_for_selector('.chat-pane', state='detached')
                        if screen == 'canvas':
                            await pg.keyboard.press('Shift+1')
                            await pg.wait_for_timeout(150)
                    elif setup == 'theme':
                        await pg.keyboard.press('Escape')
                        await pg.wait_for_selector('.themepop', state='detached')
                    elif setup == 'shortcuts':
                        await pg.keyboard.press('Escape')
                        await pg.wait_for_selector('.shortcutsdlg', state='detached')
                await pg.close()
            await ctx.close()

        n = workers()
        scratches = [await b.new_page() for _ in LOOKS]
        sem = asyncio.Semaphore(n)
        async def run_look(i, spec):
            async with sem:
                await look(*spec, scratches[i])
        print(f'NOTE recording {len(LOOKS)} looks with {n} worker(s)')
        await asyncio.gather(*(run_look(i, spec) for i, spec in enumerate(LOOKS)))
        await b.close()
    if RECORD: print(f'\nrecorded {len(os.listdir(NEW))} pictures in {os.path.relpath(NEW, REPO)}')
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed' + (f', {len(warnings)} pictures differ from their baselines' if warnings else ''))
    sys.exit(1 if failed else 0)

asyncio.run(main())
