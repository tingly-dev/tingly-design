"""The open canvas looks at what Claude Code drew (.design/agent-tools.md), with the stand-in `claude`
(e2e/fake-claude): a request makes it write an artboard with a wide empty band, then wait for `.runs.json`
the way the canvas prompt tells a model to. While the run is under way the open canvas draws the changed
board, runs the layout probe in it, keeps a picture in renders/look/ and writes the findings; the stand-in
reads them before its run ends, and the run card says the run was checked. With no run under way, a hand
edit writes no report.
Run with `pnpm dev` started with e2e/fake-claude first on PATH: python3 e2e/canvas_look.py (or pnpm e2e canvas_look)"""
import os, json, time, shutil, asyncio
from playwright.async_api import async_playwright
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG = os.environ.get('FAKE_CLAUDE_LOG', '/tmp/fake-claude.log')
NAME = 'zz-canvas-look'
DIR = os.path.join(REPO, 'projects', NAME)
RUNS = os.path.join(DIR, '.runs.json')
SHOTS = os.environ.get('SHOTS')

check, results = checker()
def calls(): return [json.loads(l) for l in open(LOG)] if os.path.exists(LOG) else []

BOARD = '''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Main</title><script src="./support.js"></script></head>
<body><x-dc><div style="width:800px;height:900px;box-sizing:border-box;background:#ffffff;color:#111111;font-family:Arial,sans-serif;padding:40px;display:flex;flex-direction:column;gap:24px">
<h1 style="margin:0;font-size:48px">Hello</h1>
<p style="margin:0;font-size:18px">A line, then a band of nothing under it.</p>
<div style="height:520px"></div>
</div></x-dc></body></html>'''
CANVAS = {'v': 3, 'title': 'Canvas look', 'boards': {'Main.dc.html': {'x': 0, 'y': 0, 'w': 800, 'h': 900, 'title': 'Main'}}, 'order': ['Main.dc.html'], 'notes': {}, 'pages': [], 'designSystems': []}

async def main():
    os.path.exists(LOG) and os.remove(LOG)
    shutil.rmtree(DIR, ignore_errors=True)
    os.makedirs(DIR)
    json.dump(CANVAS, open(os.path.join(DIR, 'canvas.json'), 'w'))
    open(os.path.join(DIR, 'Main.dc.html'), 'w').write(BOARD + '\n')
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            pg = await b.new_page(locale='en-US', viewport={'width': 1440, 'height': 900})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'{BASE}/?p={NAME}&lang=en')
            await pg.wait_for_selector('.topbar')
            await pg.wait_for_timeout(2000)

            # a hand edit with no run under way: nothing is looked at
            open(os.path.join(DIR, 'Main.dc.html'), 'w').write(BOARD.replace('Hello', 'Hello now') + '\n')
            await pg.wait_for_timeout(4000)
            check('with no Claude Code run, an edit writes no report', not os.path.exists(RUNS))

            # the run works in a folder of its own, so the files it writes are named absolutely
            request = f'Add a band of space.\nFAKE_WRITE: {os.path.join(DIR, "Main.dc.html")}\n{BOARD}\nFAKE_END\nFAKE_WAIT: {RUNS}'
            await pg.locator('.prompt textarea:not([aria-hidden])').fill(request)
            await pg.locator('.prompt .send').click()
            t = time.time()
            while time.time() - t < 45 and not any(c['ev'] == 'end' for c in calls()): await asyncio.sleep(0.3)
            log = calls()
            read = next((c for c in log if c['ev'] == 'read' and c.get('path', '').endswith('.runs.json')), None)
            check('the run wrote the artboard', any(c['ev'] == 'wrote' and c['path'].endswith('Main.dc.html') for c in log), json.dumps(log)[:300])
            check('the open canvas wrote .runs.json while the run waited for it', read is not None and bool(read.get('text')), json.dumps(read)[:300])
            runs = json.loads(read['text']) if read and read.get('text') else {}
            check('the report is a canvas report', runs.get('kind') == 'design' and isinstance(runs.get('problems'), list), json.dumps(runs)[:300])
            looks = {l.get('file'): l for l in runs.get('looks', [])}
            look = looks.get('Main.dc.html', {})
            rules = {p.get('rule') for p in look.get('problems', [])}
            check('the changed board was drawn and probed', look.get('pick') == 'Main.dc.html' and 'gap' in rules, str(rules))
            pic = os.path.join(DIR, look.get('picture', '-'))
            check('a picture of the board is kept where the report says', look.get('picture') == 'renders/look/Main.png' and os.path.exists(pic) and open(pic, 'rb').read(8) == b'\x89PNG\r\n\x1a\n', pic)
            await pg.wait_for_timeout(2000)
            print('RUNS:', json.dumps(runs)[:1500])
            print('BADGES:', await pg.locator('.run-verify').evaluate_all("els => els.map(e => e.dataset.verify + ':' + e.textContent)"))
            await pg.locator('.run-verify[data-verify=verified]').wait_for(timeout=15000)
            check('the run card says the run was checked', await pg.locator('.run-verify[data-verify=verified]').count() > 0)
            if SHOTS:
                # the picture is for review: show the request a person would write, not the stand-in's directions
                await pg.locator('.run-request').evaluate_all("els => els.forEach(e => { e.textContent = '❯ Add a band of space.'; e.title = 'Add a band of space.' })")
                os.makedirs(SHOTS, exist_ok=True)
                await pg.screenshot(path=os.path.join(SHOTS, 'canvas-verified.png'))
            # a check that failed (no Chrome) is a recorded failure, not silence
            await pg.locator('.prompt textarea:not([aria-hidden])').fill('Check it.\nFAKE_CHECK_ERROR: no Chrome on this machine')
            await pg.locator('.prompt .send').click()
            await pg.locator('.run-verify[data-verify=failed]').wait_for(timeout=30000)
            check('a failed check is marked failed', await pg.locator('.run-verify[data-verify=failed]').count() > 0)
            await pg.locator('.run-verify.failed').wait_for(timeout=15000)
            check('and says why', 'no Chrome' in await pg.locator('.run-verify.failed').inner_text())
            await pg.locator('.run-step.error').wait_for(timeout=15000)
            check('the failed tool call has its own line', await pg.locator('.run-step.error').count() > 0)
            check('no page errors', not errs, str(errs))
            await b.close()
    finally:
        shutil.rmtree(DIR, ignore_errors=True)
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    raise SystemExit(1 if failed else 0)

asyncio.run(main())
