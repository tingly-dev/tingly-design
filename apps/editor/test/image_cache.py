"""A protected host's pictures belong to one mounted session: the same project name and path under another
client, or after a remount, is read again. Run against the editor Vite dev server, like host.py:
  python3 -I apps/editor/test/image_cache.py http://localhost:5173
"""
import base64
import re
import sys
from pathlib import Path
from playwright.sync_api import Error, sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's folder out
from stable import shield

runtime = Path(__file__).resolve().parents[3] / 'packages/sandbox/dist/runtime.js'
PATH = 'uploads/pic.svg'


def svg(name):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>{name}</title></svg>'


KINDS = {
    'canvas': {
        'canvas.json': '{"v":3,"launch":{"view":"canvas"},"pages":[],"order":["A.dc.html"],"boards":{"A.dc.html":{"x":0,"y":0,"w":480,"h":320}}}',
        'A.dc.html': f'<x-dc><img src="{PATH}"></x-dc>',
    },
    'slides': {
        'deck.json': '{"v":4,"title":"Same","order":["a"]}',
        'slides/a.html': f'<section id="a" style="background:#fff"><img src="{PATH}" style="width:200px;height:200px"></section>',
    },
}

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for kind, files in [(k, f) for k, f in KINDS.items() if k in (sys.argv[2:] or KINDS)]:
        page = browser.new_page()
        shield(page, sys.argv[1])
        errors, reads, held = [], [], []
        page.on('pageerror', lambda e: errors.append(e))
        page.route('**/static/sandbox/runtime.js', lambda route: route.fulfill(path=runtime))
        # per backend: the picture it holds now, and whether its reads answer at once, later, or fail
        picture = {name: name for name in 'abcd'}
        mode = {}

        def service(route):
            backend, path = route.request.url.split(f'{sys.argv[1]}/', 1)[1].split('/api/', 1)
            if path == 'health':
                return route.fulfill(json={'ok': True, 'backendCapabilities': {'write': True, 'entries': True, 'events': True}})
            if path == 'projects/same/files':
                return route.fulfill(json={'files': {name: {'version': '1', 'content': c} for name, c in files.items()}})
            if path.startswith('projects/same/entry?') and 'pic.svg' in path:
                reads.append(backend)
                body = svg(picture[backend])
                answer = lambda: route.fulfill(body=body, content_type='image/svg+xml')
                if mode.get(backend) == 'slow':
                    return held.append(answer)
                if mode.get(backend) == 'fail':
                    return route.fulfill(status=403, json={'error': 'denied'})
                return answer()
            route.fulfill(status=404, json={'error': path})

        page.route(re.compile(r'.*/[abcd]/api/.*'), service)
        page.goto(sys.argv[1] + '/test/host.html')
        page.wait_for_function('typeof window.mountProtected === "function"')

        def shown():
            """The titles of the pictures any frame draws now ('' for the empty stand-in of a failed read)."""
            found = set()
            for frame in page.frames[1:]:
                try:
                    sources = frame.evaluate('[...document.querySelectorAll("img")].map(i => i.getAttribute("src"))')
                except Error:
                    continue  # the frame went with its session while being read
                for src in sources:
                    if src and src.startswith('data:image/svg+xml;base64,'):
                        found.add(base64.b64decode(src.split(',', 1)[1]).decode().split('<title>')[1].split('<')[0])
                    elif src == 'data:,':
                        found.add('')
            return found

        def mount(backend):
            page.evaluate('b => window.mountProtected(b)', backend)
            if backend is None:
                expect(page.locator('.app')).to_have_count(0)

        def until(what, check):
            for _ in range(100):
                if check():
                    return
                page.wait_for_timeout(100)
            raise AssertionError(f'{kind}: {what}; shown={shown()} reads={reads}')

        def never(what, name):
            for _ in range(8):
                assert name not in shown(), f'{kind}: {what}; reads={reads}'
                page.wait_for_timeout(100)

        def release():
            while held:
                held.pop(0)()

        mount('a')
        until('first mount draws its picture', lambda: shown() == {'a'})

        # #954 within one session: an unrelated asset reads nothing, a changed one keeps the old picture meanwhile
        reads.clear()
        page.evaluate("emitAsset('uploads/other.png')")
        page.wait_for_timeout(500)
        assert not reads and shown() == {'a'}, (kind, reads, shown())
        picture['a'], mode['a'] = 'a2', 'slow'
        page.evaluate('p => emitAsset(p)', PATH)
        until('a changed picture is read', lambda: held)
        page.wait_for_timeout(300)
        assert shown() == {'a'}, (kind, shown())
        release()
        until('then drawn', lambda: shown() == {'a2'})

        # changed while the editor was closed
        mount(None)
        picture['a'], mode['a'] = 'a3', None
        reads.clear()
        mount('a')
        until('a remount reads again', lambda: shown() == {'a3'})
        assert reads, kind

        # another host, after an unmount, with a slow read
        mount(None)
        mode['b'] = 'slow'
        reads.clear()
        mount('b')
        until('the second host asks for its own picture', lambda: 'b' in reads)
        never('first host picture shown during a slow read', 'a3')
        release()
        until('second host picture', lambda: shown() == {'b'})

        # another host whose read fails
        mount(None)
        mode['c'] = 'fail'
        reads.clear()
        mount('c')
        until('the third host asks for its own picture', lambda: 'c' in reads)
        until('a failed read draws the stand-in only', lambda: shown() == {''})

        # the client swapped in place (no unmount between), while the old host's read is still going
        mount(None)
        mode['d'], mode['a'] = None, 'slow'
        picture['a'] = 'late'
        reads.clear()
        mount('a')
        until('a read is in flight', lambda: held)
        mount('d')
        until('the swapped-in host reads its own', lambda: shown() == {'d'})
        for answer in held:
            try:
                answer()
            except Exception:
                pass  # the request was aborted with its session
        held.clear()
        never('late answer of the previous host drawn', 'late')
        mount('b')
        mode['b'] = None
        until('swap in place reads the other host', lambda: shown() == {'b'})

        assert not errors, errors
        page.close()
        print(f'{kind}: image cache isolation OK')
    browser.close()
