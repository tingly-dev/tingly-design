"""Runs the browser checks of apps/editor/test as suites of e2e/run.py: one PASS or FAIL line per script run.
The scripts stay where they are and stay runnable by hand; this only supplies what they need."""
import os
import subprocess
import sys
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def check(script, *args, label=None):
    """Run apps/editor/test/<script> from the repository root; True when it exits 0."""
    label = label or script
    print(f'--- {label}', flush=True)
    code = subprocess.run([sys.executable, '-I', os.path.join('apps', 'editor', 'test', script), *args], cwd=REPO).returncode
    print(f'PASS {label}' if code == 0 else f'FAIL {label} (exit {code})', flush=True)
    return code == 0


def with_editor(scripts):
    """Run scripts that take the URL of the editor's Vite server, with one started on this lane's editor port."""
    port = 5173 + int(os.environ.get('DC_E2E_OFFSET', 0))
    url = f'http://127.0.0.1:{port}'
    vite = subprocess.Popen([os.path.join('node_modules', '.bin', 'vite'), '--host', '127.0.0.1', '--port', str(port), '--strictPort'],
                            cwd=os.path.join(REPO, 'apps', 'editor'))
    try:
        while True:  # until it answers or has given up; the runner's own timeout bounds this
            if vite.poll() is not None:
                sys.exit(f'FAIL the editor did not start on port {port} (in use, or another Vite runs for this checkout)')
            try:
                urllib.request.urlopen(url, timeout=3)
                break
            except OSError:
                time.sleep(0.2)
        return all([check(script, url) for script in scripts])
    finally:
        vite.terminate()
        vite.wait(10)


def build_sandbox():
    subprocess.run(['pnpm', '--filter', '@dc/sandbox', 'build'], cwd=REPO, check=True)
