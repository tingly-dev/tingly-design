"""End-to-end checks for a project whose editor chunk fails to load once (`.design/suite-architecture.md` §1.2):
the opening screen shows the browser's own error and a retry instead of spinning, and the retry fetches the same
script under a new URL and opens the project without a page reload.

Run with `pnpm dev` up: python3 e2e/project_open.py  (or `pnpm e2e project_open`).
Covers both chunks a project passes through: the console chunk (`src/sdk/react.tsx`) and a kind's editor chunk
(`src/components/motion/MotionApp.tsx`). Each scenario opens a fresh page, because a failed import is cached
by the browser for the life of the document.
"""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
CHROME = os.environ.get('DC_CHROME')
MOTION = 'tingly-design-motion'

check, results = checker()


async def block_once(pg, pattern):
    """Abort the first request for `pattern`, serve every later one; returns the addresses the page asked for."""
    asked = []

    async def route(r):
        asked.append(r.request.url)
        if len(asked) == 1:
            await r.abort()
        else:
            await r.continue_()

    await pg.route(pattern, route)
    return asked


async def expect_failed(pg, lang='en'):
    """The opening screen says what failed, offers a retry, and is no longer a loading screen."""
    failed = pg.locator('[data-load-failed]')
    await expect(failed).to_be_visible(timeout=15000)
    title = 'This project couldn\'t be opened.' if lang == 'en' else '这个项目没能打开。'
    await expect(failed.locator('p').first).to_have_text(title)
    detail = await failed.locator('.detail').first.inner_text()
    check(f'[{lang}] the browser\'s own error is shown', bool(detail.strip()) and re.search(r'module|script|模块|脚本', detail) is not None, detail)
    check(f'[{lang}] no loading line is left behind the error', await pg.locator('.project-loading .slow').count() == 0)
    check(f'[{lang}] the error offers a retry', await failed.locator('button.btn').count() == 1)


async def main():
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})

        # --- the console chunk: the project never reaches its editor -----------------------------
        pg = await ctx.new_page()
        navigations = []
        pg.on('framenavigated', lambda f: navigations.append(f.url) if f == pg.main_frame else None)
        console_asked = await block_once(pg, '**/src/sdk/react.tsx*')
        await pg.goto(BASE + f'/?p={MOTION}&lang=en&theme=light')
        await expect_failed(pg)
        await pg.screenshot(path=OUT + 'project-open-console-failed.png')
        await pg.locator('[data-load-failed] button.btn').click()
        await expect(pg.locator('.mtime')).to_contain_text(re.compile(r'/ \d+\.\d'), timeout=30000)
        check('the retry opens the project after the console chunk failed', await pg.locator('.medit').count() == 1)
        check('the retry fetched the script again under a new URL', len(console_asked) >= 2 and 'dc-retry=' in console_asked[1], str(console_asked))
        check('no page reload was needed', len(navigations) == 1, str(navigations))
        check('the error is gone once the project is open', await pg.locator('[data-load-failed]').count() == 0)
        await pg.screenshot(path=OUT + 'project-open-console-retried.png')
        await pg.close()

        # --- a kind's editor chunk: the console arrives, the motion editor does not ---------------
        pg = await ctx.new_page()
        kind_asked = await block_once(pg, '**/src/components/motion/MotionApp.tsx*')
        await pg.goto(BASE + f'/?p={MOTION}&lang=zh&theme=light')
        await expect_failed(pg, 'zh')
        await pg.locator('[data-load-failed] button.btn').click()
        await expect(pg.locator('.mtime')).to_contain_text(re.compile(r'/ \d+\.\d'), timeout=30000)
        check('the retry opens a kind editor whose chunk failed', await pg.locator('.medit').count() == 1)
        check('that retry also asked for its script under a new URL', len(kind_asked) >= 2 and 'dc-retry=' in kind_asked[1], str(kind_asked))
        await pg.screenshot(path=OUT + 'project-open-kind-retried.png')
        await pg.close()

        await b.close()

    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed' + (f'; failed: {failed}' if failed else ''))


asyncio.run(main())
