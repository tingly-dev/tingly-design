"""Install one real tarball outside the workspace, build once and exercise both servers."""
import argparse
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen


@contextmanager
def server(command, path, **settings):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    url = f'http://127.0.0.1:{port}'
    process = subprocess.Popen(command(port), cwd=host, env=dict(env, PORT=port, **settings))
    probe = Request(url + path)
    if path.endswith('/health'):
        probe.add_header('Authorization', 'Bearer ' + settings['DC_API_TOKEN'])
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError(f'Server exited: {process.returncode}')
            try:
                with urlopen(probe, timeout=1):
                    break
            except URLError:
                time.sleep(.1)
        else:
            raise TimeoutError(url + path)
        yield url
    finally:
        process.terminate()
        process.wait(timeout=10)


def exercise(name, prefix, command):
    projects = root / name / 'projects'
    for project in ('cover', 'poster'):
        shutil.copytree(args.fixture, projects / project)
    board = projects / 'poster/Main.dc.html'
    board.write_text(board.read_text().replace('Before</h1>', 'Poster</h1><img src="assets/pixel.png" width="80" height="80" alt="Sample">'))
    token = secrets.token_hex(32)
    with server(command, prefix + '/api/health', DC_BASE_PATH=prefix, DC_API_TOKEN=token,
                DC_PROJECTS=str(projects), DC_CONFIG=str(projects.parent / 'config.json')) as backend:
        with server(lambda port: ['node', 'node_modules/vite/bin/vite.js', 'preview', '--port', port],
                    '/content', BACKEND=backend + prefix, DC_API_TOKEN=token) as preview:
            subprocess.run([sys.executable, '-I', here / 'script/check.py', preview, *([args.output.resolve()] if args.output else [])],
                           cwd=host, env=dict(env, CHECK_BACKEND=name), check=True)
            assert 'Saved in Studio</h1>' in (projects / 'cover/Main.dc.html').read_text()


here = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('tarball', type=Path)
parser.add_argument('go_server', type=Path)
parser.add_argument('fixture', type=Path)
parser.add_argument('output', type=Path, nargs='?', help='save light screenshots in this directory')
args = parser.parse_args()
env = {k: v for k, v in os.environ.items() if not k.startswith(('DC_', 'ANTHROPIC_', 'NODE_PATH'))}
with tempfile.TemporaryDirectory(prefix='studio-') as tmp:
    root = Path(tmp)
    host = root / 'host'
    host.mkdir()
    for file in ('package.json', 'vite.config.js', 'index.html', 'main.jsx', 'studio.css'):
        shutil.copy2(here / file, host)
    shutil.copyfile(args.tarball, host / 'sdk.tgz')
    print('SDK sha256', sha256(args.tarball.read_bytes()).hexdigest(), flush=True)
    for cmd in (['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'],
                ['npm', 'ls', 'react', 'react-dom', 'tingly-design', 'vite'], ['npm', 'run', 'build']):
        subprocess.run(cmd, cwd=host, env=env, check=True)
    sdk = host / 'node_modules/tingly-design'
    assert not sdk.is_symlink() and json.loads((sdk / 'package.json').read_text())['name'] == 'tingly-design'
    exercise('go', '/td', lambda port: [args.go_server.resolve(), '-addr', '127.0.0.1:' + port])
    exercise('node', '/sdk', lambda port: ['node', sdk / 'server.mjs'])
