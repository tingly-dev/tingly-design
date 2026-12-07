"""Helpers every end-to-end suite had copied: waiting on the page, restoring a sample project, reading a
file, and recording one check. A suite imports what it needs; its own constants (paths, project names)
stay in the suite. The suites run as scripts (`python3 e2e/<name>.py`), so `e2e/` is on `sys.path`."""

import asyncio
import json
import os
import subprocess
import threading
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECTS = os.path.join(REPO, 'projects')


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
