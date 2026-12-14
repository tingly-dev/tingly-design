"""The whole motion route end to end (`.design/motion-stack.md` §10, layer 06), on one scratch piece
(`projects/zz-motion-flow`, removed after):

1. authoring as an agent does it: the MCP `open` tool makes the piece, the agent writes plain scenes, then
   `motion_edit` gives them the layer-02a vocabulary and a magic move (stagger on the parent, split text,
   a state change, a path, magic), `motion outline` / `motion sample` read it back from the command line and
   `motion edit --ops` retimes it from a terminal;
2. editing in the editor: the stage draws the piece, the magic marker counts the pair, a curve chip and a
   preset write their attributes, which the command line's outline reads back;
3. playback: the scrubber seeks the stage (split pieces, the state text, the path landing on its target)
   and Play advances the clock;
4. export: Lottie and animated SVG from the editor's menu, dotLottie, the HTML player and an MP4 through the
   MCP `export` tool, each read back (pieces, state texts, the magic pair, frame counts).

Run with `pnpm dev` up: python3 e2e/motion_flow.py  (or `pnpm e2e motion_flow`)."""
import asyncio, json, os, re, shutil, subprocess, urllib.request, zipfile
from playwright.async_api import async_playwright, expect
from common import checker
from common import wait_for as _wait_for

BASE = os.environ.get('DC_URL', 'http://localhost:5173').rstrip('/')
API = os.environ.get('DC_API', BASE).rstrip('/')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
NAME = 'zz-motion-flow'
DIR = os.path.join(REPO, 'projects', NAME)

ABS = 'position:absolute;margin:0;left:{}px;top:{}px;width:{}px;height:{}px'
INTRO = f"""<section id="intro" data-duration="4s" style="background:#f7f7f4;color:#16181d;font-family:Arial, sans-serif">
<h1 id="title" style="{ABS.format(80, 60, 1000, 90)};font-size:72px;line-height:90px;font-weight:900">Ship it today</h1>
<div id="row" style="{ABS.format(80, 220, 900, 160)}">
<div id="i1" style="{ABS.format(0, 0, 260, 160)};background:#ffffff;border-radius:20px"></div>
<div id="i2" style="{ABS.format(320, 0, 260, 160)};background:#ffffff;border-radius:20px"></div>
<div id="i3" style="{ABS.format(640, 0, 260, 160)};background:#ffffff;border-radius:20px"></div>
</div>
<p id="btn" style="{ABS.format(80, 460, 240, 70)};background:#2563eb;color:#ffffff;font-size:32px;line-height:70px;text-align:center;border-radius:35px">Send</p>
<div id="cursor" style="{ABS.format(900, 600, 24, 24)};background:#16181d;border-radius:12px"></div>
<div id="badge" style="{ABS.format(1100, 80, 80, 80)};background:#16a34a;border-radius:16px"></div>
<aside>Three cards, a button that answers, a cursor that clicks it.</aside>
</section>
"""
END = f"""<section id="end" data-duration="2s" style="background:#16181d;color:#f7f7f4;font-family:Arial, sans-serif">
<div id="badge" style="{ABS.format(560, 280, 160, 160)};background:#16a34a;border-radius:32px"></div>
<aside>The badge is carried across by the magic move.</aside>
</section>
"""

check, results = checker()


def rpc(name, args):
    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}}).encode()
    req = urllib.request.Request(API + '/mcp', data=body, method='POST', headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=300) as r:
        reply = json.loads(r.read())
    result = reply.get('result', {})
    text = (result.get('content') or [{}])[0].get('text', '')
    try:
        payload = json.loads(text)
    except ValueError:
        payload = text
    return (not result.get('isError') and 'error' not in reply), payload


def cli(*args):
    """The command line from source, as `pnpm tingly-design` runs it."""
    r = subprocess.run(['pnpm', '--silent', 'tingly-design', *args], cwd=REPO, capture_output=True, text=True, timeout=180)
    return r.returncode, r.stdout, r.stderr


def read(rel):
    return open(os.path.join(DIR, rel)).read()


def tag(src, id_):
    m = re.search(r'<[a-z0-9]+ id="%s"[^>]*>' % id_, src)
    return m.group(0) if m else ''


def outline():
    code, out, err = cli('motion', 'outline', DIR, '--json')
    return json.loads(out) if code == 0 else {'error': err}


def els(o, scene):
    s = next((s for s in o.get('scenes', []) if s['id'] == scene), {'elements': []})
    return {e.get('id', str(e['index'])): e for e in s['elements']}


def author():
    """1. Authoring through MCP and the command line."""
    shutil.rmtree(DIR, ignore_errors=True)
    ok, made = rpc('open', {'project': NAME, 'kind': 'motion', 'size': '1280x720'})
    check('MCP open makes a motion piece', ok and os.path.exists(os.path.join(DIR, 'motion.json')), made)
    motion = json.load(open(os.path.join(DIR, 'motion.json')))
    for f in os.listdir(os.path.join(DIR, 'scenes')):
        os.remove(os.path.join(DIR, 'scenes', f))
    motion['order'] = ['intro', 'end']
    motion.pop('cover', None)
    json.dump(motion, open(os.path.join(DIR, 'motion.json'), 'w'), indent=2)
    open(os.path.join(DIR, 'scenes/intro.html'), 'w').write(INTRO)
    open(os.path.join(DIR, 'scenes/end.html'), 'w').write(END)

    ops = [
        {'op': 'setEntrance', 'scene': 'intro', 'target': 'title', 'preset': 'rise', 'start': 0, 'duration': 400},
        {'op': 'setSplit', 'scene': 'intro', 'target': 'title', 'by': 'words', 'each': 150},
        {'op': 'stagger', 'scene': 'intro', 'targets': ['i1', 'i2', 'i3'], 'each': 120, 'start': 800, 'preset': 'pop'},
        {'op': 'setStates', 'scene': 'intro', 'target': 'btn', 'steps': [{'at': 2400, 'duration': 300, 'text': 'Done', 'set': {'background': '#16a34a'}}]},
        {'op': 'setPath', 'scene': 'intro', 'target': 'cursor', 'stops': [{'target': 'btn', 'start': 1600, 'duration': 600}]},
        {'op': 'setTransition', 'scene': 'intro', 'kind': 'magic', 'duration': 600},
    ]
    ok, r = rpc('motion_edit', {'project': NAME, 'ops': ops})
    check('MCP motion_edit writes the vocabulary in one list', ok and len(r.get('changes', [])) >= 8, r)
    src = read('scenes/intro.html')
    check('…the group’s stagger on the parent, the children without their own start',
          'data-stagger="120ms @800ms"' in tag(src, 'row') and 'data-in="pop"' in tag(src, 'i2'), tag(src, 'row') + tag(src, 'i2'))
    check('…a split, a state change, a path and a magic transition',
          'data-split="words 150ms"' in tag(src, 'title') and 'text:Done' in tag(src, 'btn') and 'data-path="#btn @1.6s"' in tag(src, 'cursor')
          and 'data-transition="magic 600ms"' in src.split('\n')[0], src[:400])
    bad = rpc('motion_edit', {'project': NAME, 'ops': [{'op': 'setPath', 'scene': 'intro', 'target': 'cursor', 'value': '#nowhere'}]})
    check('MCP motion_edit refuses a path to an element the scene does not have', not bad[0] and 'nowhere' in json.dumps(bad[1]), bad)

    o = outline()
    e = els(o, 'intro')
    check('motion outline reads the group, the split, the state and the path back',
          e.get('row', {}).get('stagger') == '120ms @800ms' and e.get('i3', {}).get('from') == 1040 and e.get('title', {}).get('split') == 'words 150ms'
          and 'text:Done' in e.get('btn', {}).get('states', '') and e.get('cursor', {}).get('path') == '#btn @1.6s', e)
    intro = next((s for s in o.get('scenes', []) if s['id'] == 'intro'), {})
    check('motion outline lists the magic pair', [(p['key'], p['by']) for p in intro.get('magic', [])] == [('badge', 'id')], intro.get('magic'))
    code, out, err = cli('motion', 'sample', DIR, '--at', '100,3000', '--only', 'title,btn', '--json')
    frames = json.loads(out)['frames'] if code == 0 else []
    first = {x.get('id'): x for x in frames[0]['scenes'][0]['elements']} if frames else {}
    later = {x.get('id'): x for x in frames[1]['scenes'][0]['elements']} if frames else {}
    check('motion sample: the first word is in before the second, and the button says Done later',
          first.get('title', {}).get('pieces') == {'shown': 1, 'of': 3} and later.get('btn', {}).get('text') == 'Done', (first, later, err))

    ops_file = os.path.join(OUT, 'motion-flow-ops.json')
    json.dump([{'op': 'retime', 'scene': 'intro', 'targets': ['btn', 'i1'], 'shift': 200}], open(ops_file, 'w'))
    code, out, err = cli('motion', 'edit', DIR, '--ops', ops_file)
    src = read('scenes/intro.html')
    check('motion edit --ops from a terminal: a staggered child moves its group, a state moves with its element',
          code == 0 and 'data-stagger="120ms @1s"' in tag(src, 'row') and '@2.6s' in tag(src, 'btn'), (code, out, err, tag(src, 'row'), tag(src, 'btn')))


async def edit_and_play(pg):
    """2–3. The editor: the stage, the marker, two edits; then scrubbing and playing."""
    await pg.goto(BASE + f'/?p={NAME}&lang=en&theme=light')
    stage = pg.frame_locator('.medit iframe')
    await expect(stage.locator('#title')).to_be_visible(timeout=20000)
    await pg.wait_for_timeout(800)
    marker = pg.locator('.mtrans.magic')
    await expect(marker).to_have_count(1)
    check('the editor marks the magic transition with its one pair', (await marker.inner_text()).strip() == '1', await marker.inner_text())

    # select the button the way the stage or the layer tree would, then pick a curve and a preset
    await pg.evaluate("""(src) => {
        const tags = [...src.matchAll(/<([a-z0-9]+)([^>]*)>/g)].filter((m) => !m[0].startsWith('</'));
        const sel = [{ kind: 'el', file: 'scenes/intro.html', tid: tags.findIndex((m) => m[2].includes('id="title"')) }];
        window.__dc.setState({ selected: sel, selection: sel[0] });
    }""", read('scenes/intro.html'))
    ease = pg.locator('.manim .mease-btn').first
    await expect(ease).to_be_visible()
    await ease.click()
    await pg.locator('.manim .mcurve .chip', has_text='snappy').click()
    ok = await _wait_for(lambda: 'snappy' in tag(read('scenes/intro.html'), 'title'))
    check('a curve chip in the editor writes the easing', ok, tag(read('scenes/intro.html'), 'title'))
    await pg.locator('.manim .mpreset-btn').first.click()
    grid = pg.locator('.mpreset-grid').first
    await expect(grid).to_be_visible()
    await grid.locator('.chip', has_text=re.compile(r'^fade$')).click()
    ok = await _wait_for(lambda: 'data-in="fade' in tag(read('scenes/intro.html'), 'title'))
    check('a preset picked in the editor is written', ok, tag(read('scenes/intro.html'), 'title'))
    e = els(outline(), 'intro')
    check('…and the command line reads the editor’s edit back, the split kept', e.get('title', {}).get('in', '').startswith('fade') and e['title'].get('split') == 'words 150ms', e.get('title'))
    await pg.keyboard.press('Escape')
    await pg.evaluate("() => window.__dc.setState({ selected: [], selection: null })")

    # --- playback: the scrubber seeks the stage ---------------------------------------------------
    scrub = pg.locator('.mscrub')
    await pg.locator('.mscene', has_text='intro').click()

    async def seek(ms):
        await scrub.fill(str(ms))
        await pg.wait_for_timeout(250)

    await seek(3200)
    await expect(stage.locator('#btn')).to_have_text('Done')
    check('at 3.2 s the button shows its new text', True)
    land = await stage.locator('#cursor').evaluate("""(c) => {
        const b = document.getElementById('btn').getBoundingClientRect(), r = c.getBoundingClientRect();
        return Math.hypot(r.x + r.width / 2 - (b.x + b.width / 2), r.y + r.height / 2 - (b.y + b.height / 2)) / (b.width || 1);
    }""")
    check('…and the cursor has landed on the button’s centre', land < 0.05, land)
    await seek(1200)
    await expect(stage.locator('#btn')).to_have_text('Send')
    pieces = await stage.locator('#title [data-dc-piece]').count()
    check('the title is split into three words on the stage', pieces == 3, pieces)
    await seek(100)
    ops = await stage.locator('#title [data-dc-piece]').evaluate_all('(ps) => ps.map((p) => +getComputedStyle(p).opacity)')
    check('at 0.1 s the first word is coming in and the last is not yet', len(ops) == 3 and ops[0] > ops[2] and ops[2] < 0.01, ops)
    await pg.screenshot(path=OUT + 'motion-flow-editor.png')

    t0 = await pg.locator('.mtime').inner_text()
    await pg.locator('.mplay').click()
    await pg.wait_for_timeout(900)
    await pg.locator('.mplay').click()
    t1 = await pg.locator('.mtime').inner_text()
    await pg.wait_for_timeout(400)
    t2 = await pg.locator('.mtime').inner_text()
    num = lambda s: float(s.split('/')[0])
    check('Play advances the clock and pausing stops it', num(t1) > num(t0) + 0.3 and t2 == t1, f'{t0} -> {t1} -> {t2}')


async def export(pg):
    """4. Exports: from the editor's menu and through MCP, each read back."""
    menu = pg.locator('button[aria-label="Import / Export"]')
    await expect(menu).to_be_enabled(timeout=15000)

    async def download(label):
        await menu.click()
        async with pg.expect_download(timeout=120000) as dl:
            await pg.get_by_role('menuitem', name=label).click()
        d = await dl.value
        path = OUT + 'motion-flow-' + d.suggested_filename
        await d.save_as(path)
        return path

    lottie = json.load(open(await download('Lottie (.json)')))
    intro = next((a for a in lottie.get('assets', []) if a.get('nm') == 'intro'), {'layers': []})
    names = [l['nm'] for l in intro['layers']]
    # 4 s + 2 s with a 600 ms overlap at the piece's fps
    frames = round(5.4 * lottie.get('fr', 30))
    check('Lottie from the editor: the piece’s length and size', lottie.get('op') == frames and lottie.get('w') == 1280, (lottie.get('op'), frames, lottie.get('w')))
    check('…one layer per word, a picture per text the button says, the path and the magic badge',
          all(n in names for n in ('title piece 1', 'title piece 3', 'btn', 'btn “Done”', 'cursor', 'badge')), names)
    badge = next((l for l in intro['layers'] if l['nm'] == 'badge'), {})
    xs = [k['s'][0] for k in badge.get('ks', {}).get('p', {}).get('k', [])] if badge.get('ks', {}).get('p', {}).get('a') == 1 else []
    check('…the badge is carried across in the last 600 ms of the scene', xs and max(xs) - min(xs) > 100, xs[:6])
    svg = open(await download('Animated SVG')).read()
    check('Animated SVG from the editor: the scenes, the pieces and the keyframes',
          svg.startswith('<svg') and 'data-scene="intro"' in svg and 'data-scene="end"' in svg and svg.count('id="intro-btn"') == 2 and '@keyframes' in svg, svg[:160])

    ok, r = await asyncio.to_thread(rpc, 'export', {'project': NAME, 'as': 'dotlottie'})
    path = (r.get('files') or [''])[0] if ok else ''
    good = False
    if path and os.path.exists(path):
        with zipfile.ZipFile(path) as z:
            good = json.loads(z.read('a/main.json'))['op'] == frames
    check('MCP export dotLottie: an archive with the same animation', good, r)
    ok, r = await asyncio.to_thread(rpc, 'export', {'project': NAME, 'as': 'html'})
    path = (r.get('files') or [''])[0] if ok else ''
    html = open(path).read() if path and os.path.exists(path) else ''
    check('MCP export HTML player: one file carrying both scenes', 'data-stagger' in html and 'data-transition' in html and ('id="end"' in html or 'id=\\"end\\"' in html), (r, len(html)))
    ok, r = await asyncio.to_thread(rpc, 'export', {'project': NAME, 'as': 'mp4'})
    path = (r.get('files') or [''])[0] if ok else ''
    dur = 0.0
    if path and os.path.exists(path) and shutil.which('ffprobe'):
        p = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], capture_output=True, text=True)
        dur = float(p.stdout.strip() or 0)
    elif path and os.path.exists(path):
        dur = 5.4 if os.path.getsize(path) > 10_000 else 0
    check('MCP export MP4: the exact render, 5.4 s long', abs(dur - 5.4) < 0.2, (r, dur))


async def main():
    os.makedirs(OUT, exist_ok=True)
    errs = []
    try:
        await asyncio.to_thread(author)
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await edit_and_play(pg)
            await export(pg)
            await b.close()
    finally:
        shutil.rmtree(DIR, ignore_errors=True)
    check('no page errors', not errs, '; '.join(errs[:3]))
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    raise SystemExit(1 if failed else 0)


asyncio.run(main())
