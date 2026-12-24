"""The single-file HTML a deck exports (.design/single-page-html.md §9): pages and the long view.
Run with `pnpm dev` up: python3 e2e/slide_player.py. Set DC_PLAYER_OUT to keep the exported file and a recording."""
import os, re, asyncio, subprocess, shutil, tempfile
from playwright.async_api import async_playwright
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')
KEEP = os.environ.get('DC_PLAYER_OUT')
check, results = checker()


async def export(pg, name, path):
    await pg.locator('.topbar [aria-label="导入 / 导出"]').click()
    async with pg.expect_download() as dl:
        await pg.get_by_role('menuitem', name=name, exact=True).click()
    await (await dl.value).save_as(path)
    return open(path, encoding='utf-8').read()


async def main():
    tmp = tempfile.mkdtemp(prefix='player')
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        await pg.goto(BASE + '/?p=tingly-design-intro-slides&s=box')
        await pg.locator('.thumb').first.wait_for()
        file = os.path.join(tmp, 'deck.html')
        html = await export(pg, 'HTML 网页', file)
        notes_html = await export(pg, '含讲者备注的 HTML', os.path.join(tmp, 'notes.html'))
        check('speaker notes stay out of the shared file', '<aside' not in html)
        check('the notes variant carries them', '<aside' in notes_html and 'dp-notes' in notes_html)
        check('the file carries the player and no external script', 'dp-ui' in html and '<script src' not in html)
        await ctx.close()

        errs = []
        async def open_deck(w, h, hash='', **kw):
            c = await b.new_context(viewport={'width': w, 'height': h}, **kw)
            page = await c.new_page()
            page.on('pageerror', lambda e: errs.append(str(e)))
            await page.goto('file://' + file + hash)
            await page.wait_for_timeout(300)
            return c, page

        # --- pages ---------------------------------------------------------------
        c, v = await open_deck(1280, 720)
        n = await v.locator('.deck>.dc-slide-host').count()
        visible = await v.evaluate("[...document.querySelectorAll('.deck>.dc-slide-host')].filter(h=>h.style.display!=='none').length")
        check('paged by default: one page shows', n == 8 and visible == 1 and await v.evaluate('document.documentElement.dataset.view') == 'page', f'{n} {visible}')
        await v.keyboard.press('ArrowRight')
        await v.keyboard.press('ArrowRight')
        check('keys turn the page and the address follows', (await v.evaluate('location.hash')) in ('#2', '#3'), await v.evaluate('location.hash'))
        await v.keyboard.press('o')
        check('O shows the overview of every page', await v.evaluate('document.documentElement.dataset.view') == 'grid')
        await v.locator('.dc-slide-host').nth(4).click()
        check('a click in the overview opens that page', await v.evaluate('document.documentElement.dataset.view') == 'page' and await v.evaluate('location.hash') == '#5', await v.evaluate('location.hash'))

        # --- the long page -------------------------------------------------------
        await v.keyboard.press('v')
        await v.wait_for_timeout(300)
        geo = await v.evaluate("""() => { const hs=[...document.querySelectorAll('.dc-slide-host')]; const r=hs[0].getBoundingClientRect();
          return {view: document.documentElement.dataset.view, w: r.width, h: r.height, total: document.documentElement.scrollHeight, n: hs.length,
                  shown: hs.every(h => getComputedStyle(h).display !== 'none')} }""")
        check('V stacks every page, scaled to the width', geo['view'] == 'long' and geo['shown'] and abs(geo['w'] - 1280) < 2 and abs(geo['h'] - 720) < 2 and abs(geo['total'] - 8 * 720) < 40, str(geo))
        pre = await v.evaluate("[...document.querySelectorAll('.dc-slide-host')].map(h=>h.classList.contains('pre'))")
        check('pages out of view wait to play', pre.count(True) >= 5, str(pre))
        await v.evaluate('scrollTo(0, 0)')
        await v.evaluate('document.documentElement.style.scrollSnapType="none"')
        await v.evaluate('scrollTo(0, document.documentElement.scrollHeight)')
        await v.wait_for_timeout(500)
        pre = await v.evaluate("[...document.querySelectorAll('.dc-slide-host')].map(h=>h.classList.contains('pre'))")
        bar = await v.evaluate("parseFloat(document.querySelector('.dp-bar').style.width)")
        check('the last page plays when it arrives', pre[-1] is False, str(pre))
        check('the progress bar reaches the end', bar > 95, str(bar))
        await v.keyboard.press('Home')
        await v.wait_for_timeout(2500)
        check('Home goes to the first page', await v.evaluate('scrollY') < 5, str(await v.evaluate('scrollY')))
        await v.keyboard.press('a')
        y0 = await v.evaluate('scrollY')
        await v.wait_for_timeout(5000)
        y1 = await v.evaluate('scrollY')
        check('autoplay scrolls on by itself', y1 > y0 + 300, f'{y0} {y1}')
        await v.mouse.wheel(0, 40)
        await v.wait_for_timeout(300)
        check('a touch of the wheel stops it', await v.evaluate("!document.documentElement.hasAttribute('data-auto')"))
        await v.screenshot(path=os.path.join(tmp, 'long.png'))
        await c.close()

        # --- long styles: section label, entrances, which pages are on screen ---------
        check('every page carries its section for the label', html.count('data-sec="') == 8 and 'data-sec="Opening: two projects' in html)
        story = os.path.join(tmp, 'story.html')
        open(story, 'w', encoding='utf-8').write(html.replace('STYLE="clean"', 'STYLE="story"'))
        c = await b.new_context(viewport={'width': 1280, 'height': 720})
        v = await c.new_page()
        await v.goto('file://' + story + '#long')
        await v.wait_for_timeout(400)
        info = await v.evaluate("""() => ({ ls: document.documentElement.dataset.ls, lo: [...document.querySelectorAll('.dc-slide-host')].map(h => h.dataset.lo),
          tag: document.querySelector('.dp-tag').textContent, tagShown: getComputedStyle(document.querySelector('.dp-tag')).display,
          vis: [...document.querySelectorAll('.dc-slide-host')].map(h => h.hasAttribute('data-vis')) })""")
        check('story: pages rise in and the section is named', info['ls'] == 'story' and set(info['lo']) == {'rise'} and info['tag'].startswith('Opening') and info['tagShown'] != 'none', str(info))
        check('only the pages in the window are on screen', info['vis'][0] and not any(info['vis'][2:]), str(info['vis']))
        await v.keyboard.press('v')
        vis = await v.evaluate("[...document.querySelectorAll('.dc-slide-host')].map(h => h.hasAttribute('data-vis'))")
        check('paged: only the open page is on screen', vis.count(True) == 1, str(vis))
        await c.close()
        c = await b.new_context(viewport={'width': 1280, 'height': 720})
        v = await c.new_page()
        await v.goto('file://' + file + '#long')
        await v.wait_for_timeout(300)
        check('clean: no section label and no entrance', await v.evaluate("document.querySelector('.dp-tag').textContent") == 'Opening: two projects for working with AI agents' and await v.evaluate("getComputedStyle(document.querySelector('.dp-tag')).display") == 'none' and await v.evaluate("document.querySelector('.dc-slide-host').dataset.lo") == 'none')
        await c.close()

        # --- touch and narrow windows --------------------------------------------
        c, v = await open_deck(1280, 720, has_touch=True)
        await v.evaluate("""() => { const t = (x) => new Touch({identifier: 1, target: document.body, clientX: x, clientY: 300});
          document.dispatchEvent(new TouchEvent('touchstart', {touches: [t(600)], bubbles: true}));
          document.dispatchEvent(new TouchEvent('touchend', {changedTouches: [t(400)], bubbles: true})) }""")
        await v.wait_for_timeout(200)
        check('a swipe turns the page', await v.evaluate('location.hash') == '#2', await v.evaluate('location.hash'))
        await c.close()
        c, v = await open_deck(390, 800)
        check('a narrow window opens as one long page', await v.evaluate('document.documentElement.dataset.view') == 'long')
        await c.close()
        # a landscape deck opened long on a phone says its text is small, once; closing it is remembered; a vertical window needs none
        c, v = await open_deck(390, 800)
        shown = await v.evaluate("getComputedStyle(document.querySelector('.dp-hint')).display")
        check('a landscape deck on a phone shows the hint', shown != 'none', shown)
        await v.locator('.dp-hint button').click()
        check('closing it hides it', await v.evaluate("getComputedStyle(document.querySelector('.dp-hint')).display") == 'none')
        await v.reload()
        await v.wait_for_timeout(300)
        check('and the choice is kept', await v.evaluate("getComputedStyle(document.querySelector('.dp-hint')).display") == 'none')
        await v.set_viewport_size({'width': 800, 'height': 390})
        await v.evaluate("localStorage.clear()")
        await v.wait_for_timeout(200)
        check('turned sideways the hint is gone', await v.evaluate("getComputedStyle(document.querySelector('.dp-hint')).display") == 'none')
        await c.close()
        c, v = await open_deck(1280, 720, '#long-3')
        check('#long-3 opens the long view at page 3', await v.evaluate('document.documentElement.dataset.view') == 'long' and abs(await v.evaluate('scrollY') - 2 * 720) < 40, str(await v.evaluate('scrollY')))
        await c.close()

        # --- a recording of the long page playing, for the review ----------------
        if KEEP:
            os.makedirs(KEEP, exist_ok=True)
            vd = os.path.join(tmp, 'video')
            c, v = await open_deck(1280, 720, record_video_dir=vd, record_video_size={'width': 1280, 'height': 720})
            await v.keyboard.press('v')
            await v.wait_for_timeout(600)
            await v.keyboard.press('a')
            await v.wait_for_function("!document.documentElement.hasAttribute('data-auto')", timeout=60000)
            await v.wait_for_timeout(1500)
            await v.screenshot(path=os.path.join(KEEP, 'long-end.png'))
            await c.close()
            webm = [os.path.join(vd, f) for f in os.listdir(vd)][0]
            shutil.copy(file, os.path.join(KEEP, 'intro-slides-long-picture.html'))
            shutil.copy(os.path.join(tmp, 'long.png'), os.path.join(KEEP, 'long.png'))
            mp4 = os.path.join(KEEP, 'long-picture.mp4')
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4])
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=8,scale=640:-1:flags=lanczos', os.path.join(KEEP, 'long-picture.gif')])
        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    shutil.rmtree(tmp, ignore_errors=True)
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed: raise SystemExit(1)

asyncio.run(main())
