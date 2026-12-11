"""End-to-end checks for converting a deck into a new motion piece (.design/deck-to-motion.md):
the entry and confirm dialog, the new project's scenes/order/lengths, builds becoming timed
entrances, notes, pictures, faces, the skipped hidden slide, the report, the untouched original,
and a failed conversion leaving no half-made project.
Run with `pnpm dev` up: python3 e2e/slide_to_motion.py"""
import os, re, json, time, hashlib, shutil, base64, asyncio
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJECTS = os.path.join(REPO, 'projects')
SRC = os.path.join(PROJECTS, 'zz-deck-motion-src')
MOTION = os.path.join(PROJECTS, 'zz-deck-motion-src-motion')
MOTION2 = os.path.join(PROJECTS, 'zz-deck-motion-src-motion-2')

# a 1x1 transparent PNG
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')

check, results = checker()
def read(path):
    return open(path, encoding='utf-8').read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w', encoding='utf-8').write(text)


def snapshot(root):
    out = {}
    for base, _dirs, files in sorted(os.walk(root)):
        for f in sorted(files):
            p = os.path.join(base, f)
            rel = os.path.relpath(p, root)
            # the editor's own dot files (.journal.jsonl, .git) are local state, not the deck's content
            if any(seg.startswith('.') for seg in rel.split(os.sep)):
                continue
            out[rel] = hashlib.sha256(open(p, 'rb').read()).hexdigest()
    return out


def digest_folder(root):
    """A hash of every file under `root` (name and bytes), so "the deck is unchanged" is exact."""
    h = hashlib.sha256()
    for rel, d in sorted(snapshot(root).items()):
        h.update(rel.encode())
        h.update(bytes.fromhex(d))
    return h.hexdigest()


def make_deck():
    shutil.rmtree(SRC, ignore_errors=True)
    for p in (MOTION, MOTION2):
        shutil.rmtree(p, ignore_errors=True)
        if os.path.lexists(p):
            os.unlink(p)
    os.makedirs(os.path.join(SRC, 'slides'), exist_ok=True)
    os.makedirs(os.path.join(SRC, 'uploads'), exist_ok=True)
    open(os.path.join(SRC, 'uploads', 'pic.png'), 'wb').write(PNG)
    write(os.path.join(SRC, 'deck.json'), json.dumps({
        'v': 4,
        'title': 'Conversion deck',
        'size': [1920, 1080],
        'order': ['intro', 'numbers', 'hidden-one', 'last'],
        'sections': {},
        'faces': {'inter': {'family': 'Inter', 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}},
        'designSystems': [],
    }, indent=2) + '\n')
    write(os.path.join(SRC, 'slides', 'intro.html'),
          '<section id="intro" style="background:#ffffff;color:#111111" data-transition="fade">\n'
          '<h1 style="font-size:96px">Welcome</h1>\n'
          '<p style="font-size:32px">Hello there</p>\n'
          '<img src="uploads/pic.png" alt="" style="width:200px;height:200px">\n'
          '<aside>Say hello slowly.</aside>\n'
          '</section>\n')
    write(os.path.join(SRC, 'slides', 'numbers.html'),
          '<section id="numbers" style="background:#ffffff;color:#111111" data-transition="magic">\n'
          '<h2 style="font-size:64px">Numbers</h2>\n'
          '<p data-build-in="rise order 1" style="font-size:40px">First point</p>\n'
          '<p data-build-in="fade order 2" style="font-size:40px">Second point</p>\n'
          '<p data-build-in="pop order 2 auto" style="font-size:40px">And a tag</p>\n'
          '</section>\n')
    write(os.path.join(SRC, 'slides', 'hidden-one.html'),
          '<section id="hidden-one" style="background:#ffffff;color:#111111" hidden>\n'
          '<h1 style="font-size:96px">Secret</h1>\n'
          '</section>\n')
    write(os.path.join(SRC, 'slides', 'last.html'),
          '<section id="last" style="background:#ffffff;color:#111111">\n'
          '<h1 style="font-size:96px">Thanks</h1>\n'
          '</section>\n')


async def main():
    os.makedirs(OUT, exist_ok=True)
    make_deck()
    before = digest_folder(SRC)
    before_snap = snapshot(SRC)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and '409 (Conflict)' not in m.text and '500 (Internal Server Error)' not in m.text and errs.append(m.text))

        # --- the entry and confirm dialog -------------------------------------
        await pg.goto(BASE + '/?p=zz-deck-motion-src')
        await expect(pg.locator('.thumb')).to_have_count(4)
        await pg.locator('button[aria-label="导入 / 导出"]').first.click()
        menu = pg.get_by_role('menu', name='导入 / 导出')
        await expect(menu.get_by_role('menuitem', name='转换为动效…')).to_be_visible()
        check('the only conversion entry is in Import / Export', await pg.locator('[data-convert-motion]').count() == 0)
        await menu.get_by_role('menuitem', name='转换为动效…').click()
        dlg = pg.locator('[role=dialog]')
        await expect(dlg).to_be_visible()
        check('the Import / Export menu opens a Convert to Motion dialog', await dlg.locator('input.input').input_value() == 'zz-deck-motion-src-motion')
        check('the dialog says a new project is made and the deck stays', '不会改变' in (await dlg.inner_text()))
        await pg.screenshot(path=OUT + 'slide-to-motion-dialog.png')
        await dlg.locator('button[type=submit]').click()

        # --- the new project opens, with its scenes ---------------------------
        await pg.wait_for_url(re.compile(r'[?&]p=zz-deck-motion-src-motion'))
        await expect(pg.locator('.dashtitle')).to_contain_text('Conversion deck')
        await expect(pg.locator('.mscene')).to_have_count(3)
        toast = pg.locator('.toast')
        check('the new piece opens with a summary toast', '已创建' in (await toast.first.inner_text()))
        await pg.screenshot(path=OUT + 'slide-to-motion-motion.png')

        motion = json.loads(read(os.path.join(MOTION, 'motion.json')))
        check('the hidden slide is left out and the order is kept', motion['order'] == ['intro', 'numbers', 'last'], str(motion['order']))
        check('the deck size is the primary format', motion['formats'] == {'wide': {'size': [1920, 1080]}}, str(motion['formats']))
        check('the faces carry over', motion['faces'] == {'inter': {'family': 'Inter', 'href': 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'}})
        check('the piece is titled for its source', str(motion.get('title', '')).startswith('Conversion deck'), motion.get('title'))

        intro = read(os.path.join(MOTION, 'scenes', 'intro.html'))
        check('a plain slide gets the 3 s default', 'data-duration="3s"' in intro, intro)
        check('the slide transition becomes a scene transition', 'data-transition="fade 500ms"' in intro, intro)
        check('speaker notes become the scene note', '<aside>Say hello slowly.</aside>' in intro, intro)
        check('text, colour and the picture carry over', '>Hello there</p>' in intro and 'color:#111111' in intro and 'src="uploads/pic.png"' in intro)

        numbers = read(os.path.join(MOTION, 'scenes', 'numbers.html'))
        check('a build becomes a timed entrance', 'data-in="rise @1s"' in numbers and 'data-build-in' not in numbers, numbers)
        check('build steps are one second apart', 'data-in="fade @2s"' in numbers, numbers)
        check('an auto build joins the step before it, staggered', 'data-in="pop @2.15s"' in numbers, numbers)
        check('builds grow the scene length', 'data-duration="5s"' in numbers, numbers)
        check('magic goes across (and the report says it fades)', 'data-transition="magic 500ms"' in numbers, numbers)
        check('the hidden slide makes no scene file', not os.path.exists(os.path.join(MOTION, 'scenes', 'hidden-one.html')))

        check('the picture is copied with the project', open(os.path.join(MOTION, 'uploads', 'pic.png'), 'rb').read() == PNG)
        report = read(os.path.join(MOTION, 'CONVERSION.md'))
        check('the report names the skipped slide', 'hidden-one' in report)
        check('the report lists the build timing', '1s' in report and '2s' in report and 'rise' in report and 'pop' in report, report)
        check('the report notes the magic transition', 'magic' in report)
        after = snapshot(SRC)
        changed = {k: after.get(k) for k in set(after) | set(before_snap) if after.get(k) != before_snap.get(k)}
        check('the original deck is byte-for-byte unchanged', not changed, str(changed))

        # --- a failed conversion leaves nothing half-made ---------------------
        # a dangling symlink at the next name: existsSync false, so the server picks it, and mkdir fails
        await pg.goto(BASE + '/?p=zz-deck-motion-src')
        await expect(pg.locator('.thumb')).to_have_count(4)
        os.symlink('/nonexistent-convert-target', MOTION2)
        await pg.locator('button[aria-label="导入 / 导出"]').first.click()
        await pg.get_by_role('menu', name='导入 / 导出').get_by_role('menuitem', name='转换为动效…').click()
        dlg = pg.locator('[role=dialog]')
        await expect(dlg).to_be_visible()
        await dlg.locator('button[type=submit]').click()
        await expect(pg.locator('.toast.error')).to_be_visible(timeout=10000)
        check('a failed conversion stays on the deck', 'zz-deck-motion-src-motion' not in pg.url or pg.url.rstrip('/').endswith('zz-deck-motion-src'), pg.url)
        check('the half-made folder and the failed name are rolled back', not os.path.lexists(MOTION2))
        check('the deck is still unchanged after the failed conversion', digest_folder(SRC) == before)

        check('no page errors', not errs, '; '.join(errs[:3]))
        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    if bad:
        raise SystemExit(1)


if __name__ == '__main__':
    asyncio.run(main())
