"""Run the end-to-end suites with one command and print one table: `pnpm e2e` (or python3 e2e/run.py).

Each suite needs something different running: most want `pnpm dev` with the mock model, ai_settings wants it
with no model configured, a few build the editor and start their own server, embed starts the bundle. This
starts what each group needs, runs its suites one after another, stops it, and writes e2e/out/report.md
and report.json with every suite's checks, failures and time; each suite's output is in e2e/out/logs/.
A suite's `WARN` lines (baseline's pictures that differ from their baselines) are reported, and annotated on GitHub
Actions, without failing the run; its `FAIL` lines, a crash or a timeout fail it.

  python3 e2e/run.py                 every suite but delegate (which calls the real `claude`)
  python3 e2e/run.py slides docs     only these suites (the groups they need still start)
  python3 e2e/run.py --smoke         the per-PR subset (SMOKE below)
  python3 e2e/run.py --list          the suites, their group and whether they are in the smoke subset
  --real      also run delegate.py   --force   run even when projects/ has uncommitted changes
  --timeout N seconds per suite (default 600; also --timeout=N)
  --shard I/N run only the I-th of N balanced slices of the picked suites (CI runs one per job; I counts from 1)
  --skip S    leave these suites out (space-separated; CI runs `baseline` in its own job, on a clean checkout)
  --parallel N run the suites of PARALLEL (each works only on projects it makes itself) N at a time against
              their group's one server, then the rest one after another
  --jobs N    run N slices side by side on this machine, each in its own copy of the repository with its own
              ports (a suite edits the samples in place, so two cannot share a checkout); one report for all

The suites edit the sample projects in place and put them back with `git checkout`, so the run refuses to
start when projects/ has uncommitted changes. DC_CHROME defaults to Playwright's chromium_headless_shell
when it is installed: full Chromium in headless mode misplaces clicks inside a zoomed artboard."""
import glob, json, os, re, shutil, signal, socket, subprocess, sys, tempfile, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from common import write_config_from_env

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out')
# A parallel lane shifts every port by its offset (DC_E2E_OFFSET, 100 per lane), so lanes on one machine do not meet.
OFFSET = int(os.environ.get('DC_E2E_OFFSET', 0))
MOCK_PORT, API_PORT, EDITOR_PORT = 8790 + OFFSET, 8787 + OFFSET, 5173 + OFFSET
IMAGES_PORT = MOCK_PORT + 1  # the OpenAI-style images mock (image_gen)

# suite -> group. A group is what has to be running before the suite starts.
SUITES = {
    'e2e': 'dev', 'slides': 'dev', 'slide_layouts': 'dev', 'slide_player': 'dev', 'present': 'dev', 'ds': 'dev', 'dash': 'dev', 'docs': 'dev', 'motion': 'dev', 'motion_editor': 'dev', 'motion_flow': 'dev', 'motion_p1': 'dev', 'motion_grid': 'dev', 'motion_effects': 'dev', 'motion_audio': 'dev', 'motion_score': 'dev', 'layers': 'dev', 'multi_select': 'dev', 'modifiers': 'dev', 'expand': 'dev', 'tweak_text': 'dev', 'template_values': 'dev', 'content_values': 'dev', 'theme_switch': 'dev', 'design_system_theme': 'dev', 'files': 'dev', 'image_crop': 'dev', 'canvas_sections': 'dev', 'gif': 'dev', 'canvas_scale': 'dev',
    'prototype': 'dev',
    'launcher': 'dev', 'delete': 'dev', 'dialogs': 'dev', 'menus': 'dev', 'templates': 'dev', 'folders': 'dev', 'nested': 'dev', 'git': 'dev', 'theme': 'dev', 'i18n': 'dev', 'search': 'dev', 'palette': 'dev', 'page_links': 'dev', 'versions': 'dev', 'preview': 'dev',
    'export_menu': 'dev', 'wechat': 'dev', 'doc_theme': 'dev', 'export_image': 'dev', 'export': 'dev', 'pptx': 'dev', 'pptx_edit': 'dev', 'archive': 'dev', 'claude_design': 'dev', 'copy_png': 'dev', 'copy_markdown': 'dev', 'block_bar': 'dev',
    'project_open': 'dev', 'markdown_file': 'dev',
    'slide_to_motion': 'dev',
    'post': 'dev',
    'scroll': 'dev', 'scroll_editor': 'dev',
    'cross_kind_pages': 'dev',
    'element_move': 'dev',
    'baseline': 'dev', 'external_edit': 'dev', 'pointer': 'dev',
    'ai_settings': 'dev-bare', 'image_gen': 'dev-bare',
    'conversation': 'fake-claude', 'follow_up': 'fake-claude', 'folder_groups': 'fake-claude', 'agent_project': 'fake-claude', 'review': 'fake-claude', 'slides_look': 'fake-claude', 'canvas_look': 'fake-claude', 'chat_interject': 'fake-claude', 'agent_requests': 'fake-claude',
    'attach': 'build', 'run_feed': 'build', 'ds_ask': 'build', 'chat_panel': 'build', 'chat_copy': 'build', 'side_resize': 'build', 'import_here': 'build', 'import_board': 'build', 'linked_page': 'build',
    'check_snapshots': 'build', 'export_fonts': 'build',
    'embed': 'bundle',
    # the browser checks kept in apps/editor/test; each starts what it needs, after the groups above have stopped theirs
    'editor_host': 'own', 'backend_node': 'own', 'backend_go': 'own',
    'delegate': 'real',
    # a self-contained large-project benchmark: its own fixtures, server and editor (scripts/make-perf-projects.mjs)
    'perf': 'perf',
}
# Suites that only touch projects they make themselves (their own names), no sample and nothing server-wide (the
# launcher's list, the trash, AI settings, a mock's log) and time nothing, so --parallel can run them side by side on
# one server.
# Add a suite here only when that is true of it.
PARALLEL = {
    'motion_editor', 'motion_grid', 'motion_effects', 'motion_audio', 'motion_score', 'multi_select', 'modifiers', 'expand', 'tweak_text', 'template_values',
    'content_values', 'image_crop', 'canvas_sections', 'canvas_scale', 'search', 'pptx_edit',
    'slide_to_motion', 'post', 'scroll', 'scroll_editor', 'cross_kind_pages',
}
# The per-PR subset: open, edit and save in every kind, plus the cross-kind chrome every kind shares
# (project search, the command palette, the request bar's run feed).
SMOKE = ['e2e', 'slides', 'present', 'slide_layouts', 'ds', 'dash', 'docs', 'motion', 'search', 'palette', 'run_feed']
# Seconds per suite measured on the nightly run of 2026-12-07 (four slices); baseline was re-measured locally on
# 2026-12-10 after recording each project once and running the looks side by side (e2e/baseline.py).
# They balance the slices (an unlisted suite counts WEIGHT_DEFAULT). Re-measure when suites get noticeably faster or slower.
WEIGHTS = {'baseline': 60, 'pptx': 82, 'export_menu': 81, 'copy_png': 69, 'prototype': 68, 'archive': 54,
           'launcher': 53, 'chat_panel': 51, 'external_edit': 49, 'export': 48, 'claude_design': 48,
           'pointer': 46, 'run_feed': 45, 'chat_interject': 43, 'check_snapshots': 38, 'linked_page': 38,
           'export_image': 37, 'folders': 36, 'chat_copy': 35, 'side_resize': 33, 'folder_groups': 32,
           'i18n': 31, 'ds': 30, 'element_move': 30, 'e2e': 27, 'dialogs': 27, 'docs': 26, 'perf': 26,
           'import_here': 24, 'design_system_theme': 22, 'multi_select': 22, 'search': 21, 'palette': 20,
           'cross_kind_pages': 20, 'post': 30, 'preview': 25,
           'editor_host': 105, 'backend_node': 250, 'backend_go': 330}
WEIGHT_DEFAULT = 15
GROUP_ORDER = ['dev', 'dev-bare', 'fake-claude', 'build', 'bundle', 'own', 'real', 'perf']


def say(msg): print(msg, flush=True)


def sweep_strays():
    """Remove the scratch projects (`zz-*`) a suite left in projects/: one that deletes its own project while the
    server is still writing to it (a journal line, a late save) can leave a folder behind, and the next suites
    would list it (the launcher's cards, embed's copy of the samples). Tracked samples are never touched."""
    root = os.path.join(REPO, 'projects')
    tracked = {f.split('/')[1] for f in subprocess.run(['git', 'ls-files', 'projects'], cwd=REPO, capture_output=True, text=True).stdout.split() if f.count('/') >= 2}
    for d in os.listdir(root):
        if d.startswith('zz-') and d not in tracked and os.path.islink(os.path.join(root, d)):
            os.unlink(os.path.join(root, d))  # a suite that stopped early leaves its link holding the name
        elif d.startswith('zz-') and d not in tracked and os.path.isdir(os.path.join(root, d)):
            for _ in range(3):  # a writer racing the removal can put a file back; try again
                shutil.rmtree(os.path.join(root, d), ignore_errors=True)
                if not os.path.exists(os.path.join(root, d)): break
                time.sleep(0.3)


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
            return True  # it answered
        except Exception:
            time.sleep(0.5)
    return False


def start(cmd, env, log):
    return subprocess.Popen(cmd, cwd=REPO, env=env, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                            start_new_session=True)


def stop(proc):
    if proc and proc.poll() is None:
        try: os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError: return
        try: proc.wait(10)
        except subprocess.TimeoutExpired: os.killpg(proc.pid, signal.SIGKILL)


def short_tmp(prefix):
    """A scratch folder with a short path. A Unix socket path holds ~107 bytes and a longer one is cut, so with a long TMPDIR
    (an agent thread's is ~130) every tsx the suites start (the CLI, `tsx watch`) binds the same cut `tsx-<uid>/<pid>.pipe` and the
    second one fails with EADDRINUSE; Chrome's singleton socket breaks the same way."""
    base = tempfile.gettempdir()
    if len(base) > 40 and os.path.isdir('/tmp') and os.access('/tmp', os.W_OK): base = '/tmp'
    return tempfile.mkdtemp(prefix=prefix, dir=base)


def base_env(tmp):
    # the server's own settings are the config file; only the launch contract and the model keys stay in the environment
    moved = ('DC_THEME', 'DC_LANG', 'DC_LINKS', 'DC_FRAME_ANCESTORS', 'DC_LOG_LEVEL', 'DC_LOG_FORMAT', 'DC_FFMPEG', 'DC_DELEGATE_MODEL')
    # a token in the developer's shell would otherwise make every request of a test 401
    env = {k: v for k, v in os.environ.items() if not k.startswith(('ANTHROPIC_', 'DC_IMAGE_', 'DC_CLAUDE_', 'DC_VERSIONS_')) and k not in moved and k != 'DC_API_TOKEN'}
    if not env.get('DC_CHROME'):
        # where Playwright puts its headless shell: this container's /opt/pw-browsers, or its cache on a runner (two layouts)
        shell = sorted(p for root in ('/opt/pw-browsers', os.path.expanduser('~/.cache/ms-playwright'))
                       for p in glob.glob(f'{root}/chromium_headless_shell-*/chrome-linux/headless_shell')
                       + glob.glob(f'{root}/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell'))
        if shell: env['DC_CHROME'] = shell[-1]
    # `DC_CHROME` / `DC_CHROME_SANDBOX` are the runner's own knobs; they become `tools` in the config.
    # The moved `DC_*` values are still in os.environ: they are translated into the file, then stripped from the child.
    # trial features the suites exercise (a feature off by default has to be on for its own suite; each is also checked off)
    env['DC_EXPERIMENTAL'] = 'score'
    env['TMPDIR'] = tmp  # short (see short_tmp): every child, the CLI the suites call included, binds its sockets under it
    env['DC_CONFIG'] = write_config_from_env(os.path.join(tmp, 'config.json'), {**os.environ, **env})
    env.update(DC_URL=f'http://localhost:{EDITOR_PORT}', DC_API=f'http://localhost:{API_PORT}', DC_EDITOR_URL=f'http://localhost:{EDITOR_PORT}/', DC_E2E_OFFSET=str(OFFSET))
    return env


class Group:
    """Starts what a group of suites needs and stops it afterwards."""
    def __init__(self, name, tmp, logs):
        self.name, self.tmp, self.logs, self.procs = name, tmp, logs, []
        self.env = base_env(tmp)
        if name != 'real':
            # A run on the person's own sign-in carries their Claude Code settings' env (core `userClaudeCarry`), and a
            # developer's ~/.claude/settings.json may name a gateway and token: give the server an empty Claude Code folder.
            # The `real` group keeps the developer's, since it calls the real model.
            self.env['CLAUDE_CONFIG_DIR'] = os.path.join(tmp, 'claude-config')
            os.makedirs(self.env['CLAUDE_CONFIG_DIR'], exist_ok=True)

    def log(self, what): return open(os.path.join(self.logs, f'_{self.name}-{what}.log'), 'w')

    def __enter__(self):
        try:
            return self.start()
        except BaseException:
            self.__exit__()  # Python skips __exit__ when __enter__ raises; don't leave the mock or `pnpm dev` behind
            raise

    def start(self):
        if self.name in ('dev', 'dev-bare', 'fake-claude'):
            busy = [p for p in (EDITOR_PORT, API_PORT, MOCK_PORT, *([IMAGES_PORT] if self.name == 'dev-bare' else [])) if port_busy(p)]
            if busy: raise RuntimeError(f'ports {busy} are in use; stop the running dev server (or mock) first')
            # ai_settings tests a custom Claude Code endpoint against the mock
            self.procs.append(start([sys.executable, os.path.join(HERE, 'mock_anthropic.py'), os.path.join(OUT, 'mock.log'), str(MOCK_PORT)], self.env, self.log('mock')))
            if self.name == 'dev-bare':
                self.procs.append(start([sys.executable, os.path.join(HERE, 'mock_images.py'), os.path.join(OUT, 'mock-images.log'), str(IMAGES_PORT)], self.env, self.log('mock-images')))
                self.env.update(DC_MOCK_IMAGES_URL=f'http://127.0.0.1:{IMAGES_PORT}', DC_MOCK_URL=f'http://127.0.0.1:{MOCK_PORT}', DC_MOCK_LOG=os.path.join(OUT, 'mock-images.log'))
            if self.name == 'fake-claude':
                # a stand-in `claude` first on PATH, so no real model is called and every call is recorded
                self.env['PATH'] = os.path.join(HERE, 'fake-claude') + os.pathsep + self.env['PATH']
                self.env['FAKE_CLAUDE_LOG'] = os.path.join(self.tmp, 'fake-claude.log')
            # what `pnpm dev` runs, with ports of this lane: the server and the editor take different PORTs
            if subprocess.run(['pnpm', '--filter', '@dc/sandbox', 'build'], cwd=REPO, env=self.env, stdout=self.log('sandbox'), stderr=subprocess.STDOUT).returncode:
                raise RuntimeError(f'the sandbox did not build; see e2e/out/logs/_{self.name}-sandbox.log')
            self.procs.append(start(['pnpm', '--filter', '@dc/server', 'dev'], {**self.env, 'PORT': str(API_PORT)}, self.log('server')))
            self.procs.append(start(['pnpm', '--filter', '@dc/editor', 'dev'], {**self.env, 'PORT': str(EDITOR_PORT), 'DC_SERVER_PORT': str(API_PORT)}, self.log('editor')))
            if not (wait_http(f'http://localhost:{API_PORT}/api/projects') and wait_http(f'http://localhost:{EDITOR_PORT}/')):
                raise RuntimeError(f'the dev server did not come up; see e2e/out/logs/_{self.name}-server.log and -editor.log')
        elif self.name in ('build', 'bundle'):
            cmd = ['pnpm', self.name]
            say(f'  {" ".join(cmd)} …')
            with self.log(self.name) as f:
                if subprocess.run(cmd, cwd=REPO, env=self.env, stdout=f, stderr=subprocess.STDOUT).returncode:
                    raise RuntimeError(f'`{" ".join(cmd)}` failed; see e2e/out/logs/_{self.name}-{self.name}.log')
        return self

    def __exit__(self, *exc):
        for p in reversed(self.procs): stop(p)


def run_suite(name, env, timeout, logs):
    path = os.path.join(logs, f'{name}.log')
    t = time.time()
    with open(path, 'w') as f:
        # its own session, so a timeout also stops what the suite started (a mock, a server)
        proc = start([sys.executable, os.path.join(HERE, f'{name}.py')], env, f)
        try:
            code, timed_out = proc.wait(timeout), False
        except subprocess.TimeoutExpired:
            code, timed_out = None, True
        stop(proc)
    text = open(path, encoding='utf-8', errors='replace').read()
    passed = len(re.findall(r'^PASS\b', text, re.M))
    failed = re.findall(r'^FAIL\b ?(.*)$', text, re.M)
    warned = re.findall(r'^WARN\b ?(.*)$', text, re.M)
    if timed_out: status = 'timeout'
    elif failed: status = 'fail'
    elif code != 0 or passed + len(warned) == 0: status = 'error'  # crashed, or printed no checks at all
    elif warned: status = 'warn'
    else: status = 'pass'
    tail = '' if status in ('pass', 'warn') else '\n'.join(text.strip().splitlines()[-8:])
    return {'suite': name, 'group': SUITES[name], 'status': status, 'passed': passed, 'failed': len(failed),
            'failures': [s.strip() for s in failed], 'warnings': [s.strip() for s in warned], 'exit': code, 'seconds': round(time.time() - t, 1),
            'log': os.path.relpath(path, REPO), 'tail': tail}


def report(results, total_s):
    icon = {'pass': 'ok', 'warn': 'ok, warnings', 'fail': 'FAIL', 'error': 'ERROR', 'timeout': 'TIMEOUT', 'skipped': 'skipped'}
    lines = ['| Suite | Group | Result | Checks | Time |', '|---|---|---|---|---|']
    for r in results:
        checks = f"{r['passed']}/{r['passed'] + r['failed']}" if r['status'] != 'skipped' else ''
        lines.append(f"| {r['suite']} | {r['group']} | {icon[r['status']]} | {checks} | {r.get('seconds', 0):.0f}s |")
    bad = [r for r in results if r['status'] not in ('pass', 'warn', 'skipped')]
    warned = [r for r in results if r.get('warnings')]
    body = '\n'.join(lines) + f"\n\n{len(results) - len(bad)}/{len(results)} suites passed in {total_s / 60:.1f} min"
    body += f", {sum(len(r['warnings']) for r in warned)} warnings (a warning does not fail the run)\n" if warned else '\n'
    for r in warned:
        body += f"\n## {r['suite']}: warnings\n\n"
        body += ''.join(f'- {w}\n' for w in r['warnings'])
    for r in bad:
        body += f"\n## {r['suite']}: {r['status']}\n\n"
        body += ''.join(f'- {f}\n' for f in r.get('failures', [])) or ''
        if r.get('tail'): body += f"\n```\n{r['tail']}\n```\n"
        if r.get('log'): body += f"\nLog: `{r['log']}`\n"
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'report.md'), 'w').write('# E2E report\n\n' + body)
    json.dump({'seconds': round(total_s, 1), 'suites': results}, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
    if os.environ.get('GITHUB_ACTIONS') == 'true':  # on the run page and the PR's checks, not only in the log
        for r in warned:
            for w in r['warnings']:
                say(f"::warning title=e2e {r['suite']}::{w.replace('%', '%25').replace(chr(10), '%0A')}")
    return body, bad


def shard_of(names, i, n):
    """The i-th (from 1) of n slices: the heaviest suite goes to the lightest slice so far."""
    slices = [[] for _ in range(n)]
    load = [0] * n
    for name in sorted(names, key=lambda x: -WEIGHTS.get(x, WEIGHT_DEFAULT)):
        k = load.index(min(load))
        slices[k].append(name); load[k] += WEIGHTS.get(name, WEIGHT_DEFAULT)
    keep = set(slices[i - 1])
    return [x for x in names if x in keep]


def run_jobs(picked, n, argv):
    """n lanes at once, each a copy of this checkout (the suites edit projects/ in place and `git checkout` it back)."""
    n = max(1, min(n, len(picked)))
    base = short_tmp('dc-e2e-lanes-')
    flags = [a for a in argv if a.startswith(('--timeout', '--parallel')) or a in ('--real',)]
    lanes, t0 = [], time.time()
    for k in range(1, n + 1):
        names = shard_of(picked, k, n)
        if not names: continue
        root = os.path.join(base, f'lane{k}')
        shutil.copytree(REPO, root, symlinks=True, ignore=lambda d, names: ['out'] if d == HERE else [])
        say(f'lane {k}: {", ".join(names)}')
        log = open(os.path.join(base, f'lane{k}.log'), 'w')
        proc = subprocess.Popen([sys.executable, os.path.join(root, 'e2e', 'run.py'), '--force', *flags, *names],
                                cwd=root, env={**os.environ, 'DC_E2E_OFFSET': str(OFFSET + (k - 1) * 100)}, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
        lanes.append((k, root, proc))
    results = []
    for k, root, proc in lanes:
        proc.wait()
        try: results += json.load(open(os.path.join(root, 'e2e', 'out', 'report.json')))['suites']
        except (OSError, ValueError): say(f'lane {k} left no report; see {base}/lane{k}.log')
        say(f'lane {k} finished')
    logs = os.path.join(OUT, 'logs')
    shutil.rmtree(logs, ignore_errors=True); os.makedirs(logs)
    for k, root, _ in lanes:
        src = os.path.join(root, 'e2e', 'out', 'logs')
        if os.path.isdir(src): shutil.copytree(src, logs, dirs_exist_ok=True)
    for r in results:
        if r.get('log'): r['log'] = os.path.join('e2e', 'out', 'logs', os.path.basename(r['log']))
    got = {r['suite'] for r in results}
    results += [{'suite': s_, 'group': SUITES[s_], 'status': 'error', 'passed': 0, 'failed': 0, 'failures': [], 'seconds': 0, 'tail': 'its lane left no result'} for s_ in picked if s_ not in got]
    results.sort(key=lambda r: picked.index(r['suite']))
    body, bad = report(results, time.time() - t0)
    say('\n' + body)
    say('Report: e2e/out/report.md')
    shutil.rmtree(base, ignore_errors=True)
    return 1 if bad else 0


def main(argv):
    timeout = 600
    if '--timeout' in argv:  # also `--timeout 300`
        i = argv.index('--timeout')
        argv = argv[:i] + [f'--timeout={argv[i + 1] if i + 1 < len(argv) else ""}'] + argv[i + 2:]
    for a in argv:
        if a.startswith('--timeout='):
            try: timeout = int(a.split('=', 1)[1])
            except ValueError: say('--timeout takes a number of seconds'); return 2
    opts = {}
    for o in ('--shard', '--jobs', '--skip', '--parallel'):  # also `--jobs 4`, `--skip baseline`
        if o in argv:
            i = argv.index(o)
            argv = argv[:i] + [f'{o}={argv[i + 1] if i + 1 < len(argv) else ""}'] + argv[i + 2:]
    for a in argv:
        for o in ('--shard', '--jobs', '--skip', '--parallel'):
            if a.startswith(o + '='): opts[o] = a.split('=', 1)[1]
    args = [a for a in argv if not a.startswith('--')]
    flags = {a for a in argv if a.startswith('--') and not a.startswith(('--timeout', '--shard', '--jobs', '--skip', '--parallel'))}
    if '--list' in flags:
        for s, g in SUITES.items(): say(f"{s:14} {g:9} {'smoke' if s in SMOKE else ''}")
        return 0
    unknown = [a for a in args if a not in SUITES]
    if unknown:
        say(f'unknown suite(s): {", ".join(unknown)}; see --list'); return 2
    picked = args or (SMOKE if '--smoke' in flags else [s for s, g in SUITES.items() if g != 'real' or '--real' in flags])
    skipped = set(opts.get('--skip', '').split())
    if skipped:
        picked = [s for s in picked if s not in skipped]
        say(f'skipping: {", ".join(sorted(skipped))}')
    try:
        if '--shard' in opts:
            i, n = (int(x) for x in opts['--shard'].split('/'))
            if not 1 <= i <= n: raise ValueError
            picked = shard_of(picked, i, n)
            say(f'slice {i}/{n}: {", ".join(picked) or "(nothing)"}')
        jobs = int(opts['--jobs']) if '--jobs' in opts else 0
        parallel = int(opts['--parallel']) if '--parallel' in opts else 1
    except ValueError:
        say('--shard takes I/N (I from 1 to N), --jobs and --parallel a number'); return 2
    dirty = subprocess.run(['git', 'status', '--porcelain', '--', 'projects'], cwd=REPO, capture_output=True, text=True).stdout
    # a folder holding only ignored files (a change log left by an earlier run) is not in git status, but takes a name
    tracked = {f.split('/')[1] for f in subprocess.run(['git', 'ls-files', 'projects'], cwd=REPO, capture_output=True, text=True).stdout.split() if f.count('/') >= 2}
    dirty += ''.join(f'?? projects/{d}/ (no tracked files)\n' for d in sorted(os.listdir(os.path.join(REPO, 'projects')))
                     if not d.startswith('.') and os.path.isdir(os.path.join(REPO, 'projects', d)) and d not in tracked and f'projects/{d}/' not in dirty)
    if dirty and '--force' not in flags:
        say('projects/ has uncommitted changes, and the suites put the samples back with `git checkout`.\n'
            'Commit or stash them first, or pass --force to run anyway (they will be lost).\n' + dirty)
        return 2

    if jobs > 1: return run_jobs(picked, jobs, argv)
    if not picked: return 0
    logs = os.path.join(OUT, 'logs')
    shutil.rmtree(logs, ignore_errors=True); os.makedirs(logs)
    tmp = short_tmp('dc-e2e-')
    results, t0 = [], time.time()
    for g in GROUP_ORDER:
        names = [s for s in picked if SUITES[s] == g]
        if not names: continue
        say(f'[{g}] {", ".join(names)}')
        try:
            with Group(g, tmp, logs) as grp:
                def one(n):
                    r = run_suite(n, grp.env, timeout, logs)
                    results.append(r)
                    say(f"  {r['status']:7} {n:14} {r['passed']}/{r['passed'] + r['failed']}  {r['seconds']:.0f}s")
                together = [n for n in names if n in PARALLEL] if parallel > 1 else []
                if together:
                    sweep_strays()  # only around the batch: in the middle of it, a zz- project is someone's
                    # the longest first, so the batch does not end waiting for one of them
                    with ThreadPoolExecutor(parallel) as pool:
                        list(pool.map(one, sorted(together, key=lambda x: -WEIGHTS.get(x, WEIGHT_DEFAULT))))
                for n in names:
                    if n in together: continue
                    sweep_strays()
                    one(n)
            sweep_strays()  # the group's server is stopped now, so nothing writes behind the sweep
        except RuntimeError as e:
            say(f'  could not start: {e}')
            for n in names:
                if not any(r['suite'] == n for r in results):
                    results.append({'suite': n, 'group': g, 'status': 'error', 'passed': 0, 'failed': 0, 'failures': [],
                                    'seconds': 0, 'tail': str(e)})
    shutil.rmtree(tmp, ignore_errors=True)
    body, bad = report(results, time.time() - t0)
    say('\n' + body)
    say('Report: e2e/out/report.md')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
