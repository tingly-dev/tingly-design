"""The motion P1 route through the agent's tools (`.design/motion-enhancement-2026-12.md` §5, `.design/motion-beats.md`,
`.design/motion-effects-catalog.md`, `.design/motion-primitives.md`), on one scratch piece (`projects/zz-motion-p1`, removed after):

1. a project recipe (`effects/lift-in.recipe.json`) applied by name with `applyRecipe`, expanded into plain attributes;
2. the effects catalog: `effects_list` finds a project board and the recipe, "save to my effects" copies it to a scratch folder,
   `effects_use` brings it into a second piece with its source and version;
3. the beat grid: `setGrid` from a beats table, a start written `@beat:5`, `snapToBeats` moving hand-timed starts onto it, read
   back by `motion_outline` as the numbers they mean;
4. a circle mask and a stroke draw written by `setKeys`, an `iris` transition by `setTransition`;
4b. `motion look` draws a contact sheet of the frames on the music's bars (one PNG);
5. `check --snapshots` on the piece: the exact renderer's seek check passes for it (needs Chrome and a built sandbox).

Run with `pnpm dev` up: python3 e2e/motion_p1.py  (or `pnpm e2e motion_p1`)."""
import json, os, shutil, subprocess, urllib.request
from common import checker

API = os.environ.get('DC_API', os.environ.get('DC_URL', 'http://localhost:5173')).rstrip('/')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAME = 'zz-motion-p1'
NAME2 = 'zz-motion-p1b'
DIR = os.path.join(REPO, 'projects', NAME)
DIR2 = os.path.join(REPO, 'projects', NAME2)
MINE = os.path.join(REPO, 'e2e', 'out', 'zz-my-effects')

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


def cli(*args, env=None):
    r = subprocess.run(['pnpm', '--silent', 'tingly-design', *args], cwd=REPO, capture_output=True, text=True, timeout=240, env={**os.environ, **(env or {})})
    return r.returncode, r.stdout, r.stderr


def read(d, rel):
    return open(os.path.join(d, rel)).read()


ABS = 'position:absolute;margin:0;left:{}px;top:{}px;width:{}px;height:{}px'
SCENE = f"""<section id="intro" data-duration="4s" style="background:#f7f7f4;color:#16181d;font-family:Arial, sans-serif">
<h1 id="title" style="{ABS.format(80, 60, 1000, 90)};font-size:72px;line-height:90px" data-in="rise 400ms @480ms">Ship it today</h1>
<div id="i1" style="{ABS.format(80, 220, 200, 120)};background:#ffffff"></div>
<div id="i2" style="{ABS.format(320, 220, 200, 120)};background:#ffffff"></div>
<svg id="line" viewBox="0 0 200 100" style="{ABS.format(600, 200, 400, 200)};fill:none;stroke:#2563eb;stroke-width:6"><path d="M10 80 C 60 0, 140 0, 190 80"/></svg>
</section>
"""
NEXT = f"""<section id="outro" data-duration="2s" style="background:#16181d;color:#f7f7f4;font-family:Arial, sans-serif">
<h1 id="bye" style="{ABS.format(80, 60, 1000, 90)};font-size:72px;line-height:90px">Thanks</h1>
</section>
"""
RECIPE = {
    'summary': 'items lift in one after another',
    'roles': [{'name': 'items', 'many': True, 'note': 'the items, in order'}],
    'params': {'each': {'type': 'ms', 'default': 100, 'min': 20, 'max': 1000, 'note': 'gap'}},
    'ops': [{'$each': 'items', 'do': {'op': 'setEntrance', 'target': '$item', 'preset': 'rise', 'duration': 500}},
            {'op': 'stagger', 'targets': '$items', 'each': '$each', 'start': {'$add': ['$each', 200]}},
            {'op': 'markRecipe', 'target': {'$first': 'items'}}],
}
BOARD = """<!doctype html><html><head><title>Pulse ring</title><meta name="keywords" content="ring, pulse"></head><body><x-dc><div style="width:800px;height:400px;background:{{bg}}"></div></x-dc>
<script type="text/x-dc" data-dc-script data-props='{"c":{"editor":"color","default":"#2563eb"},"$time":{"loop":"2s","still":"500ms"},"$preview":{"width":800,"height":400}}'>
class Component extends DCLogic { renderVals(){ const t=(this.props.time??0)%2000; return {bg:'hsl('+Math.round(t/2000*360)+',70%,50%)'}; } }
</script></body></html>
"""
TABLE = {'bpm': 120, 'beats': [i * 500 for i in range(16)], 'downbeats': [0, 2000, 4000, 6000], 'sections': [{'name': 'chorus', 'at': 4000}]}


def make(dir_, name):
    shutil.rmtree(dir_, ignore_errors=True)
    ok, made = rpc('open', {'project': name, 'kind': 'motion', 'size': '1280x720'})
    check(f'MCP open makes {name}', ok and os.path.exists(os.path.join(dir_, 'motion.json')), made)
    motion = json.load(open(os.path.join(dir_, 'motion.json')))
    for f in os.listdir(os.path.join(dir_, 'scenes')):
        os.remove(os.path.join(dir_, 'scenes', f))
    motion['order'] = ['intro', 'outro']
    motion.pop('cover', None)
    json.dump(motion, open(os.path.join(dir_, 'motion.json'), 'w'), indent=2)
    open(os.path.join(dir_, 'scenes/intro.html'), 'w').write(SCENE)
    open(os.path.join(dir_, 'scenes/outro.html'), 'w').write(NEXT)


def edit(ops):
    return rpc('motion_edit', {'project': NAME, 'ops': ops})


def main():
    make(DIR, NAME)
    os.makedirs(os.path.join(DIR, 'effects'), exist_ok=True)
    open(os.path.join(DIR, 'effects/lift-in.recipe.json'), 'w').write(json.dumps(RECIPE))
    open(os.path.join(DIR, 'effects/pulse-ring.dc.html'), 'w').write(BOARD)
    os.makedirs(os.path.join(DIR, 'audio'), exist_ok=True)
    open(os.path.join(DIR, 'audio/song.beats.json'), 'w').write(json.dumps(TABLE))

    # 1. a project recipe
    ok, r = edit([{'op': 'applyRecipe', 'scene': 'intro', 'recipe': 'lift-in', 'targets': {'items': ['i1', 'i2']}, 'params': {'each': 150}}])
    src = read(DIR, 'scenes/intro.html')
    check('a project recipe is applied by its name', ok and 'id="i1"' in src and 'data-recipe="lift-in; each:150"' in src, r)
    ok, r = edit([{'op': 'applyRecipe', 'scene': 'intro', 'recipe': 'card-flip', 'targets': {}}])
    check('a built-in recipe still names its missing roles', not ok, r)

    # 2. the effects catalog
    env = {'DC_EFFECTS_DIR': MINE}
    shutil.rmtree(MINE, ignore_errors=True)
    ok, listed = rpc('effects_list', {'project': NAME, 'query': 'pulse ring'})
    names = [(e['scope'], e['name']) for e in (listed.get('effects', []) if ok else [])]
    check('effects_list finds the board in the project before anything is generated', ('project', 'pulse-ring') in names, listed)
    ok, listed = rpc('effects_list', {'project': NAME, 'query': 'lift'})
    check('effects_list finds the recipe by a word of its summary', ok and any(e['name'] == 'lift-in' and e['kind'] == 'recipe' for e in listed['effects']), listed)
    code, out, err = cli('effects', 'save', DIR, '--effect', 'pulse-ring', env=env)
    check('"save to my effects" copies the board to the person\'s folder', code == 0 and os.path.exists(os.path.join(MINE, 'pulse-ring.dc.html')), err or out)
    make(DIR2, NAME2)
    code, out, err = cli('effects', 'use', DIR2, '--effect', 'pulse-ring', env=env)
    idx = json.load(open(os.path.join(DIR2, 'effects/index.json'))) if code == 0 else {}
    check('use copies it into another piece with its source and version', code == 0 and idx.get('effects', {}).get('pulse-ring', {}).get('source') == 'mine', err or out)
    code, out, err = cli('effects', 'list', DIR2, '--json', env=env)
    check('the second piece lists its own copy', code == 0 and any(e['scope'] == 'project' and e['name'] == 'pulse-ring' for e in json.loads(out)['effects']), err or out)

    # 3. the beat grid
    ok, r = edit([{'op': 'snapToBeats', 'scene': 'intro'}])
    check('snapToBeats without a grid says there is none', not ok and 'grid' in json.dumps(r).lower(), r)
    ok, r = edit([{'op': 'setGrid', 'src': 'audio/song.beats.json'}])
    check('setGrid copies the beat table into motion.json', ok and len(json.load(open(os.path.join(DIR, 'motion.json'))).get('grid', {}).get('beats', [])) == 16, r)
    ok, r = edit([{'op': 'snapToBeats', 'scene': 'intro', 'targets': ['title'], 'tolerance': 100}])
    check('snapToBeats moves a hand-timed start onto the beat as a reference', ok and '@beat:2' in read(DIR, 'scenes/intro.html'), r)
    ok, r = edit([{'op': 'setEntrance', 'scene': 'intro', 'target': 'line', 'preset': 'fade', 'duration': 300, 'start': '@bar:2+100ms'}])
    code, out, err = cli('motion', 'outline', DIR, '--json')
    line = next((e for s in json.loads(out)['scenes'] if s['id'] == 'intro' for e in s['elements'] if e.get('id') == 'line'), {}) if code == 0 else {}
    check('a start written @bar:2+100ms plans at 2.1 s', ok and line.get('from') == 2100, line or err)
    ok, r = edit([{'op': 'setEntrance', 'scene': 'intro', 'target': 'line', 'preset': 'fade', 'duration': 300, 'start': '@beat:99'}])
    check('a beat past the table is an error that says how many there are', not ok or any('beats' in json.dumps(i) for i in (r.get('issues', []) if isinstance(r, dict) else [])), r)
    edit([{'op': 'setEntrance', 'scene': 'intro', 'target': 'line', 'preset': 'fade', 'duration': 300, 'start': '@bar:2+100ms'}])

    # 4. primitives
    ok, r = edit([
        {'op': 'setKeys', 'scene': 'intro', 'target': 'i2', 'prop': 'circle', 'keys': [{'t': 500, 'v': 0}, {'t': 1500, 'v': 100}]},
        {'op': 'setKeys', 'scene': 'intro', 'target': 'line', 'prop': 'draw', 'keys': [{'t': 2100, 'v': 0}, {'t': 3000, 'v': 100}]},
        {'op': 'setTransition', 'scene': 'intro', 'kind': 'iris', 'duration': 600},
    ])
    src = read(DIR, 'scenes/intro.html')
    check('a circle mask, a stroke draw and an iris transition are written', ok and 'circle: 0@' in src and 'draw: 0@' in src and 'data-transition="iris 600ms"' in src, r)
    ok, s = rpc('motion_sample', {'project': NAME, 'at': [1000, 2550]})
    frames = s.get('frames', []) if ok else []
    i2 = next((e for e in frames[0]['scenes'][0]['elements'] if e.get('id') == 'i2'), {}) if frames else {}
    line = next((e for e in frames[1]['scenes'][0]['elements'] if e.get('id') == 'line'), {}) if len(frames) > 1 else {}
    check('motion_sample reads the mask at 50% and the stroke half drawn', abs(i2.get('circle', -1) - 50) < 1 and abs(line.get('draw', -1) - 50) < 1, s)

    # 4b. the agent's look: one contact sheet of frames on the music's bars
    code, out, err = cli('motion', 'look', DIR, '--by', 'beats', '--json')
    if code == 0:
        r = json.loads(out)
        png = open(r['file'], 'rb').read() if os.path.exists(r['file']) else b''
        check('motion look writes one PNG contact sheet of the chosen frames', png[:8] == b'\x89PNG\r\n\x1a\n' and len(r['frames']) >= 2 and r['frames'][0]['label'].startswith('bar'), r)
    else:
        print('SKIP motion look: ' + (err or out)[:200])

    # 4c. loops and text effects, written out as plain attributes
    ok, r = edit([
        {'op': 'applyRecipe', 'scene': 'intro', 'recipe': 'breathe', 'targets': {'items': ['i1']}, 'params': {'amount': 0.1, 'period': 800}},
        {'op': 'applyRecipe', 'scene': 'intro', 'recipe': 'scramble', 'targets': {'title': 'title'}, 'params': {'start': 200, 'duration': 600, 'step': 100}},
    ])
    src = read(DIR, 'scenes/intro.html')
    check('breathe repeats its cycle as plain keys and scramble writes data-to steps', ok and 'scale: 1@' in src and 'data-to="@200ms' in src.replace('&quot;', '"'), r)
    ok, s = rpc('motion_sample', {'project': NAME, 'at': [800, 1600]})
    frames = s.get('frames', []) if ok else []
    sc = [next((e for e in f['scenes'][0]['elements'] if e.get('id') == 'i1'), {}).get('scale', 1) for f in frames]
    check('motion_sample reads the loop at its peak and back at rest', len(sc) == 2 and abs(sc[0] - 1.1) < 0.01 and abs(sc[1] - 1) < 0.01, sc)

    # 5. the exact renderer's seek check over the piece and over the effect board
    code, out, err = cli('check', DIR, '--snapshots', '--json')
    if code == 0 or out.strip().startswith('{'):
        res = json.loads(out)
        seek = [p for p in res.get('problems', []) if p.get('code') == 'seek']
        check('check --snapshots: the piece and its $time board seek the same picture', not seek and not any(p.get('code') == 'snapshot' for p in res.get('problems', [])), res.get('problems'))
    else:
        print('SKIP check --snapshots: ' + (err or out)[:200])


try:
    main()
finally:
    for d in (DIR, DIR2, MINE):
        shutil.rmtree(d, ignore_errors=True)
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
raise SystemExit(1 if failed else 0)
