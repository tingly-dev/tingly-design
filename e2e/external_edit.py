"""An edit made outside the page (an agent, a terminal, git) shows up in an open editor of every kind, with no reload.
The suite writes straight into the file, the way Claude Code does, and waits for the new text on screen.
It also replaces a picture an artboard or a slide shows (uploads/pic.svg) and waits for the new picture, drawn again in that
artboard only.
And it checks that a run of edits to the markup lands on the drawn page, not on a rebuilt one: every element on screen keeps its
identity (a marker set on the DOM node survives) through a change deep in a part, a new sibling in front of it, and a quick burst of writes.
And that a write left half-done (an artboard's script cut off mid-edit) shows its error only until the file is whole again: then the artboard
draws again and its error badge goes, with no reload.
Run with `pnpm dev` up: python3 e2e/external_edit.py (or pnpm e2e external_edit). Leaves the sample projects as committed."""
import asyncio, json, os, subprocess, time
from playwright.async_api import async_playwright
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')

# kind -> (sample project, file, text on screen at first, what the edit turns it into)
CASES = {
    'design': ('tingly-box-console-canvas', 'Flow.dc.html', 'Translated', 'Translated by hand'),
    'slides': ('tingly-design-intro-slides', 'slides/cover.html', 'Meet Tingly', 'Met Tingly outside'),
    'design-system': ('tingly-design-system', 'README.md', 'Tingly Design System', 'Tingly Design System outside'),
    'dashboard': ('tingly-box-usage-dashboard', 'files/index.html', 'Gateway usage', 'Gateway usage outside'),
    'docs': ('tingly-design-guide-doc', 'tabs/overview.md', 'Tingly Design handbook', 'Tingly Design handbook outside'),
    'motion': ('tingly-design-motion', 'scenes/cover.html', 'Tingly Design', 'Tingly Design outside'),
}

check, results = checker()
def restore(project): subprocess.run(['git', 'checkout', '--', f'projects/{project}'], cwd=REPO)

async def shown(pg, text, timeout=8.0):
    """Is the text on the page or in any of its frames (artboards, slides and scenes live in iframes)?"""
    t = time.time()
    while time.time() - t < timeout:
        for fr in pg.frames:
            try:
                if await fr.get_by_text(text, exact=False).count(): return True
            except Exception: pass
        await asyncio.sleep(0.3)
    return False

# kind -> (sample project, file, text after which the picture goes in)
PICTURES = {
    'design': ('tingly-box-console-canvas', 'Flow.dc.html', '<x-dc>\n'),
    'slides': ('tingly-design-intro-slides', 'slides/cover.html', '>\n'),
}
SVG = lambda color: f'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="{color}"/></svg>'

async def picture_bytes(pg):
    """A screenshot of the first picture in any frame of the page."""
    for fr in pg.frames:
        try:
            el = await fr.query_selector('img[src*="uploads/pic.svg"]')
            if el: return await el.screenshot()
        except Exception: pass
    return None

# kind -> (sample project, file, text of a leaf element written directly after its opening tag)
PROGRESSIVE = {
    'design': ('tingly-box-console-canvas', 'Flow.dc.html', 'Translated'),
    'slides': ('tingly-design-intro-slides', 'slides/cover.html', 'Meet Tingly'),
    'motion': ('tingly-design-motion', 'scenes/poster.html', 'AI drafts. You decide.'),  # the poster is the scene the stage opens on
}
# stamp every element the page drew; how many of them are still the stamped nodes
STAMP = "() => { const all = [...document.getElementById('dc-app').querySelectorAll('*')]; all.forEach((e, i) => { e.__keep = i + 1; }); return all.length; }"
KEPT = "() => [...document.getElementById('dc-app').querySelectorAll('*')].filter((e) => e.__keep).length"

async def frame_with(pg, text, timeout=8.0):
    """The frame that draws the text (the open artboard, slide or scene), or None."""
    t = time.time()
    while time.time() - t < timeout:
        for fr in pg.frames:
            try:
                if await fr.locator('#dc-app').get_by_text(text, exact=False).count(): return fr
            except Exception: pass
        await asyncio.sleep(0.3)
    return None

async def wait_in(fr, text, timeout=8.0):
    """Does this frame draw the text within the time?"""
    t = time.time()
    while time.time() - t < timeout:
        try:
            if await fr.locator('#dc-app').get_by_text(text, exact=False).count(): return True
        except Exception: pass
        await asyncio.sleep(0.2)
    return False

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        for kind, (project, file, anchor) in PROGRESSIVE.items():
            path = os.path.join(REPO, 'projects', project, file)
            pg = await b.new_page(viewport={'width': 1440, 'height': 900})
            try:
                await pg.goto(f'{BASE}/?p={project}')
                await pg.wait_for_timeout(2500)
                # motion also keeps a hidden player frame (a whole piece, rebuilt on a change): the editable stage is the one to check
                fr = await frame_with(pg, anchor) if kind != 'motion' else await (await pg.wait_for_selector('.medit iframe')).content_frame()
                check(f'{kind}: progressive edits: the sample shows "{anchor}"', fr is not None and await wait_in(fr, anchor))
                if fr is None: continue
                n = await fr.evaluate(STAMP)
                src = open(path, encoding='utf-8').read()
                at = src.index(anchor)
                # a change deep inside a part: every element above and around it must stay the same node
                open(path, 'w', encoding='utf-8').write(src[:at] + anchor + ' edited' + src[at + len(anchor):])
                check(f'{kind}: progressive edits: the text change is drawn', await wait_in(fr, anchor + ' edited'))
                check(f'{kind}: progressive edits: a change inside a part keeps all {n} drawn nodes', await fr.evaluate(KEPT) == n, await fr.evaluate(KEPT))
                # a new sibling in front of it: the ones after it are not rebuilt (keyed by their own tag, not by position)
                src = open(path, encoding='utf-8').read()
                at = src.rindex('<', 0, src.index(anchor))
                open(path, 'w', encoding='utf-8').write(src[:at] + '<div style="position:absolute;left:0;top:0;font-size:12px">probe sibling</div>' + src[at:])
                check(f'{kind}: progressive edits: the new sibling is drawn', await wait_in(fr, 'probe sibling'))
                check(f'{kind}: progressive edits: a new sibling keeps all {n} drawn nodes', await fr.evaluate(KEPT) == n, await fr.evaluate(KEPT))
                # several writes in a row, the way a run saves a file again and again
                src = open(path, encoding='utf-8').read()
                for i in range(1, 7):
                    open(path, 'w', encoding='utf-8').write(src.replace('probe sibling', f'probe burst {i}', 1))
                    await asyncio.sleep(0.12)
                check(f'{kind}: progressive edits: the last of a burst of writes is drawn', await wait_in(fr, 'probe burst 6'))
                check(f'{kind}: progressive edits: a burst of writes keeps all {n} drawn nodes', await fr.evaluate(KEPT) == n, await fr.evaluate(KEPT))
            finally:
                restore(project)
                await pg.close()
        # a write left half-done: the script cut off mid-statement, then the whole file again
        project, file, anchor = PROGRESSIVE['design']
        path = os.path.join(REPO, 'projects', project, file)
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        try:
            await pg.goto(f'{BASE}/?p={project}')
            await pg.wait_for_timeout(2500)
            fr = await frame_with(pg, anchor)
            check('design: half-written: the sample shows its artboard', fr is not None)
            if fr is not None:
                whole = open(path, encoding='utf-8').read()
                cut = whole.index('renderVals() {') + len('renderVals() {')
                open(path, 'w', encoding='utf-8').write(whole[:cut] + '\n    return {\n</script>\n</x-dc>\n')
                check('design: half-written: the frame shows the error', await wait_in(fr, 'failed'))
                badge = pg.locator('.board .badge.err')
                check('design: half-written: the artboard carries an error badge', await badge.count() > 0)
                open(path, 'w', encoding='utf-8').write(whole.replace(anchor, anchor + ' again', 1))
                check('design: half-written: the whole file is drawn again', await wait_in(fr, anchor + ' again'))
                check('design: half-written: the error box is gone', not await fr.locator('#dc-app').get_by_text('failed', exact=False).count())
                check('design: half-written: the error badge is gone', await badge.count() == 0)
        finally:
            restore(project)
            await pg.close()
        for kind, (project, file, old, new) in CASES.items():
            path = os.path.join(REPO, 'projects', project, file)
            pg = await b.new_page(viewport={'width': 1440, 'height': 900})
            try:
                await pg.goto(f'{BASE}/?p={project}')
                await pg.wait_for_timeout(2500)
                check(f'{kind}: the sample shows "{old}"', await shown(pg, old))
                src = open(path, encoding='utf-8').read()
                open(path, 'w', encoding='utf-8').write(src.replace(old, new, 1))
                check(f'{kind}: an outside edit appears with no reload', await shown(pg, new))
            finally:
                restore(project)
                await pg.close()
        for kind, (project, file, after) in PICTURES.items():
            root = os.path.join(REPO, 'projects', project)
            path = os.path.join(root, file)
            pic = os.path.join(root, 'uploads', 'pic.svg')
            pg = await b.new_page(viewport={'width': 1440, 'height': 900})
            try:
                os.makedirs(os.path.dirname(pic), exist_ok=True)
                open(pic, 'w').write(SVG('red'))
                src = open(path, encoding='utf-8').read()
                i = src.index(after, src.index('<section') if kind == 'slides' else 0) + len(after)
                open(path, 'w', encoding='utf-8').write(src[:i] + '<img src="uploads/pic.svg" style="position:absolute;left:0;top:0;width:40px;height:40px;z-index:9">' + src[i:])
                await pg.goto(f'{BASE}/?p={project}')
                await pg.wait_for_timeout(3000)
                first = await picture_bytes(pg)
                check(f'{kind}: the picture is on screen', first is not None)
                # count each frame's full draws (the runtime reports its error state once per draw)
                await pg.evaluate("""() => { window.__draws = {}; addEventListener('message', (e) => {
                    if (!e.data || e.data.dc !== 'error') return;
                    const fr = [...document.querySelectorAll('iframe')].find((f) => f.contentWindow === e.source);
                    const k = fr ? fr.title : '?'; window.__draws[k] = (window.__draws[k] || 0) + 1; }); }""")
                open(pic, 'w').write(SVG('blue'))
                changed = False
                for _ in range(20):
                    await pg.wait_for_timeout(300)
                    now = await picture_bytes(pg)
                    if now is not None and now != first: changed = True; break
                check(f'{kind}: a picture replaced outside shows with no reload', changed)
                if kind == 'design':
                    # only the artboard showing the picture draws again; the canvas's other artboards keep theirs
                    draws = await pg.evaluate('() => window.__draws')
                    title = json.load(open(os.path.join(root, 'canvas.json'), encoding='utf-8'))['boards'][file].get('title', file)
                    check(f'{kind}: only the artboard that shows the picture draws again', set(draws) == {title}, str(draws))
            finally:
                restore(project)
                if os.path.exists(pic): os.remove(pic)
                try: os.rmdir(os.path.dirname(pic))
                except OSError: pass
                await pg.close()
        await b.close()

asyncio.run(main())
failed = [n for n, ok in results if not ok]
print(f'\n{len(results) - len(failed)}/{len(results)} passed')
raise SystemExit(1 if failed else 0)
