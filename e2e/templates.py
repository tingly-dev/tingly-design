"""End-to-end checks for starter templates in the New dialog.

Run with `pnpm dev` up: python3 e2e/templates.py  (DC_CHROME=/path/to/chrome for another Chromium)

Covers: Blank plus three real templates for slides, canvas and docs in the New dialog, each card's name,
one-line description and size, previews drawn from the template's own files; keyboard selection; creating
a slides project from a template through the dialog (measured from click to editable) and exporting a page;
creating the canvas and docs projects through the API and checking their files and editors; a Chinese
template written in Chinese; and a failed creation leaving no project behind.

It makes only projects named zz-tpl-* and removes them afterwards.
"""
import asyncio, json, os, re, shutil, subprocess, time, urllib.error, urllib.request
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
API = os.environ.get('DC_API', 'http://localhost:8787')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
MADE = ['zz-tpl-slides', 'zz-tpl-canvas', 'zz-tpl-doc', 'zz-tpl-zh', 'zz-tpl-bad', 'zz-tpl-mismatch']

results = []
def check(name, ok, extra=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  :: {extra}' if extra and not ok else ''))

def api(method, path, body=None, lang=None):
    headers = {'content-type': 'application/json'}
    if lang: headers['x-dc-lang'] = lang
    req = urllib.request.Request(API + path, method=method, headers=headers,
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')

def files_of(name):
    status, body = api('GET', f'/api/projects/{name}/files')
    return status, {k: v.get('content') for k, v in body.get('files', {}).items()}

def exists(name):
    status, _ = api('GET', f'/api/projects/{name}/files')
    return status == 200

def cleanup():
    for n in MADE:
        shutil.rmtree(os.path.join(REPO, 'projects', n), ignore_errors=True)

async def open_new(pg, kind):
    await pg.goto(BASE + '/')
    await pg.locator('.lnewbtn').click()
    await pg.locator(f'.menu [data-new="{kind}"]').click()
    await expect(pg.locator('.ldialog')).to_be_visible()

async def main():
    os.makedirs(OUT, exist_ok=True)
    cleanup()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 960}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and errs.append(m.text))

        # --- the gallery: Blank plus three real templates for each of the three kinds -------------------
        await open_new(pg, 'slides')
        cards = await pg.locator('.ldialog .tplcard').evaluate_all('cs => cs.map(c => c.dataset.template)')
        check('slides: Blank and three templates', cards == ['blank', 'quarterly-review', 'product-launch', 'project-retro'], str(cards))
        check('slides: each template has a name, a one-line line and its size',
              await pg.locator('.tplcard[data-template="quarterly-review"] .tplname').inner_text() == 'Quarterly review'
              and 'board-ready' in await pg.locator('.tplcard[data-template="quarterly-review"] .tpldesc').inner_text()
              and await pg.locator('.tplcard[data-template="quarterly-review"] .tplcount').inner_text() == '6 slides')
        cover = pg.frame_locator('.tplcard[data-template="quarterly-review"] .lpreview iframe')
        await expect(cover.locator('section#cover h1')).to_contain_text('A quarter of steady growth', timeout=15000)
        check('slides: the preview is the template\'s own cover, really rendered', True)
        await pg.locator('.ldialog').screenshot(path=OUT + 'templates-slides.png')

        await pg.locator('.kopt[data-kind="design"]').click()
        await expect(pg.locator('.tplcard[data-template="flowchart"] .lp-mini rect')).to_have_count(2)
        board = pg.frame_locator('.tplcard[data-template="flowchart"] .lpreview iframe')
        await expect(board.locator('h1')).to_contain_text('Checkout flow', timeout=15000)
        check('canvas: three templates with a mapped preview of their real boards',
              await pg.locator('.ldialog .tplcard').count() == 4 and await pg.locator('.tplcard[data-template="flowchart"] .tplcount').inner_text() == '2 artboards')
        await pg.locator('.ldialog').screenshot(path=OUT + 'templates-canvas.png')

        await pg.locator('.kopt[data-kind="docs"]').click()
        await expect(pg.locator('.tplcard[data-template="meeting-notes"] .tpl-docpage h1')).to_contain_text('Weekly product sync', timeout=15000)
        check('docs: three templates, the first tab rendered as the card\'s page',
              await pg.locator('.ldialog .tplcard').count() == 4
              and await pg.locator('.tplcard[data-template="meeting-notes"] .tplcount').inner_text() == '1 tab'
              and await pg.locator('.tplcard[data-template="product-spec"] .tpl-docpage h2').count() > 0)
        await pg.locator('.ldialog').screenshot(path=OUT + 'templates-docs.png')

        await pg.locator('.kopt[data-kind="motion"]').click()
        check('a kind with no templates shows no gallery (Blank is what the dialog already is)', await pg.locator('.ldialog .tpl').count() == 0)
        await pg.locator('.kopt[data-kind="slides"]').click()
        await expect(pg.frame_locator('.tplcard[data-template="quarterly-review"] .lpreview iframe').locator('section#cover h1')).to_contain_text('A quarter of steady growth', timeout=15000)

        # --- keyboard ---------------------------------------------------------------------------------
        await pg.locator('.tplcard[data-template="blank"]').focus()
        await pg.keyboard.press('ArrowRight')
        check('arrow keys move and pick: the first template is chosen', await pg.locator('.tplcard[data-template="quarterly-review"]').get_attribute('aria-checked') == 'true')
        await pg.keyboard.press('End')
        check('End reaches the last template', await pg.locator('.tplcard[data-template="project-retro"]').get_attribute('aria-checked') == 'true')
        await pg.keyboard.press('Home')
        check('Home goes back to Blank', await pg.locator('.tplcard[data-template="blank"]').get_attribute('aria-checked') == 'true')
        await pg.keyboard.press('ArrowRight')
        check('the template fills the title until the person types one', await pg.locator('input[aria-label="Title"]').input_value() == 'Northwind Q3 review')
        check('a template has its own page size, so the size step steps aside', await pg.locator('.ldialog .sizes').count() == 0)
        await pg.wait_for_timeout(400)  # the frames fade in 150 ms after they render
        await pg.locator('.ldialog').screenshot(path=OUT + 'templates-selected.png')

        # --- create from the dialog, click to editable, export a page ----------------------------------
        await pg.locator('.ldialog .folder input').fill('zz-tpl-slides')
        t0 = time.perf_counter()
        await pg.locator('.ldialog footer .btn.primary').click()
        await expect(pg.locator('.thumb')).to_have_count(6, timeout=20000)
        ms = round((time.perf_counter() - t0) * 1000)
        check(f'creating from a template opens the deck editable in under 2 s ({ms} ms)', ms < 2000)
        await expect(pg.frame_locator('.sframe.f-stage iframe').locator('section#cover h1')).to_contain_text('A quarter of steady growth', timeout=15000)
        check('the deck opens on its cover', True)
        await pg.screenshot(path=OUT + 'templates-made-slides.png')

        status, files = files_of('zz-tpl-slides')
        deck = json.loads(files.get('deck.json') or '{}')
        check('the project on disk is a real six-slide deck, every slide written',
              status == 200 and len(deck.get('order', [])) == 6 and all(f'slides/{i}.html' in files for i in deck['order']))
        check('the copy follows the editor language', 'A quarter of steady growth' in (files.get('slides/cover.html') or ''))

        await pg.locator('button[aria-label="Import / Export"]').first.click()
        async with pg.expect_download(timeout=60000) as dl:
            await pg.get_by_role('menuitem', name=re.compile('^PNG image$')).click()
        d = await dl.value
        path = OUT + d.suggested_filename
        await d.save_as(path)
        head = open(path, 'rb').read(8)
        check('a page exports: the cover saves as a PNG', head == b'\x89PNG\r\n\x1a\n' and d.suggested_filename.endswith('.png'), str(head))

        # --- canvas and docs through the API, then their editors ---------------------------------------
        status, _ = api('POST', '/api/projects', {'name': 'zz-tpl-canvas', 'title': 'Checkout flow', 'kind': 'design', 'template': 'flowchart'})
        check('canvas: a template project is created', status == 200)
        status, files = files_of('zz-tpl-canvas')
        canvas = json.loads(files.get('canvas.json') or '{}')
        check('canvas: two artboards with their own files and text',
              status == 200 and len(canvas.get('order', [])) == 2
              and 'Checkout flow' in (files.get('Flow.dc.html') or '')
              and 'Where it can branch' in (files.get('Branches.dc.html') or ''))
        await pg.goto(BASE + '/?p=zz-tpl-canvas')
        await expect(pg.locator('[data-board]')).to_have_count(2, timeout=20000)
        await expect(pg.frame_locator('[data-board] iframe').first.locator('h1')).to_contain_text('Checkout flow', timeout=20000)
        check('canvas: the editor opens both boards and draws the flow', True)
        await pg.screenshot(path=OUT + 'templates-made-canvas.png')

        status, _ = api('POST', '/api/projects', {'name': 'zz-tpl-doc', 'title': 'Weekly product sync', 'kind': 'docs', 'template': 'meeting-notes'})
        check('docs: a template project is created', status == 200)
        status, files = files_of('zz-tpl-doc')
        doc = json.loads(files.get('doc.json') or '{}')
        notes = files.get('tabs/notes.md') or ''
        check('docs: one tab with a real meeting note in it',
              status == 200 and [t['id'] for t in doc.get('tabs', [])] == ['notes']
              and '## Attendees' in notes and '## Action items' in notes)
        await pg.goto(BASE + '/?p=zz-tpl-doc')
        await expect(pg.locator('.docbody h1')).to_contain_text('Weekly product sync', timeout=20000)
        check('docs: the editor opens on the note', await pg.locator('.tabrow').count() == 1)
        await pg.screenshot(path=OUT + 'templates-made-doc.png')

        # --- Chinese ----------------------------------------------------------------------------------
        status, _ = api('POST', '/api/projects', {'name': 'zz-tpl-zh', 'title': '季度回顾', 'kind': 'slides', 'template': 'quarterly-review'}, lang='zh')
        status2, files = files_of('zz-tpl-zh')
        check('the same template in Chinese writes Chinese copy',
              status == 200 and status2 == 200 and '稳步增长的一个季度' in (files.get('slides/cover.html') or ''))

        # --- failure leaves no half-made project ------------------------------------------------------
        status, body = api('POST', '/api/projects', {'name': 'zz-tpl-bad', 'title': 'Bad', 'kind': 'slides', 'template': 'nope'})
        check('an unknown template is refused in words', status == 400 and 'nope' in json.dumps(body), f'{status} {body}')
        check('...and leaves no project folder', not exists('zz-tpl-bad'))
        status, body = api('POST', '/api/projects', {'name': 'zz-tpl-mismatch', 'title': 'Wrong', 'kind': 'docs', 'template': 'quarterly-review'})
        check('a template from another kind is refused', status == 400, f'{status} {body}')
        check('...and leaves no project folder', not exists('zz-tpl-mismatch'))
        check('no page errors', not errs, '; '.join(errs[:4]))

        # --- reduced motion ---------------------------------------------------------------------------
        await ctx.close()
        rm = await b.new_context(locale='en-US', viewport={'width': 1280, 'height': 900}, reduced_motion='reduce')
        rp = await rm.new_page()
        await rp.goto(BASE + '/')
        await rp.locator('.lnewbtn').click()
        await rp.locator('.menu [data-new="slides"]').click()
        await expect(rp.locator('.ldialog')).to_be_visible()
        dur = await rp.locator('.tplcard[data-template="quarterly-review"]').evaluate('e => getComputedStyle(e).transitionDuration')
        frame = await rp.locator('.tplcard[data-template="quarterly-review"] .lpreview .lframe').first.evaluate('e => getComputedStyle(e).transitionDuration')
        check('reduced motion: the gallery does not animate', dur in ('0s', '0s, 0s') and frame in ('0s', '0s, 0s'), f'{dur} / {frame}')
        await rm.close()
        await b.close()

    await summarize()

async def summarize():
    passed = sum(ok for _, ok in results)
    print(f'\n{passed}/{len(results)} passed')
    raise SystemExit(0 if passed == len(results) else 1)

if __name__ == '__main__':
    try:
        asyncio.run(main())
    finally:
        cleanup()
