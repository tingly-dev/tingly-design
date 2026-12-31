"""End-to-end checks for sending a message into a running Claude Code turn (.design/chat-interject.md), and for
the x-markdown rendering of answers. Needs `pnpm dev` started with `e2e/fake-claude` first on PATH (the fake
models the CLI: with stream-json input a second message is read right after the running step, then echoed).

python3 e2e/chat_interject.py   (DC_URL=... to point at another editor)
"""
import os, sys, asyncio, json, time, urllib.request
from playwright.async_api import async_playwright, expect
from functools import partial
from common import api_at
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out') + '/'
LOG = os.environ.get('FAKE_CLAUDE_LOG', '/tmp/fake-claude.log')
PROJECT = 'tingly-box-console-canvas'
LOCAL = [os.path.join(REPO, 'projects', PROJECT, '.transcript.jsonl'), os.path.join(REPO, 'projects', PROJECT, '.claude-session.json')]

check, results = checker()
api = partial(api_at, BASE)

def calls():
    return [json.loads(l) for l in open(LOG)] if os.path.exists(LOG) else []

def transcript():
    return api(f'/api/projects/{PROJECT}/transcript')

async def wait_until(pred, timeout=20):
    t = time.time()
    while time.time() - t < timeout:
        if pred(): return True
        await asyncio.sleep(0.2)
    return False

def restore_local(saved):
    for path, content in saved.items():
        if content is None:
            if os.path.exists(path): os.remove(path)
        else:
            open(path, 'w').write(content)

async def main():
    when = time.time()
    os.makedirs(OUT, exist_ok=True)
    if not os.path.exists(LOG): open(LOG, 'a').close()
    api(f'/api/projects/{PROJECT}/conversation', method='DELETE')
    saved = {p: (open(p).read() if os.path.exists(p) else None) for p in LOCAL}
    saved_t = LOCAL[0]
    if os.path.exists(saved_t): os.remove(saved_t)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            pg = await b.new_page(locale='en-US', viewport={'width': 1440, 'height': 900})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'{BASE}/?p={PROJECT}')
            await pg.wait_for_selector('.board')
            bar = pg.locator('.prompt')
            box = bar.locator('textarea:not([aria-hidden])')

            async def start(text):
                await box.fill(text)
                await box.press('Enter')
                await expect(bar.locator('.send.stop')).to_be_visible(timeout=10000)

            async def interject(text):
                await box.fill(text)
                await box.press('Enter')
                await expect(bar.locator('.run-interject')).to_contain_text(text, timeout=6000)

            # 1. a message sent while the turn works: it shows at once, the process receives it before it ends,
            #    and the answer goes on from both requests
            mark = len(calls())
            await start('HOLD STREAMSLOW change the title')
            await interject('also make the subtitle bold')
            await expect(bar.locator('.run-interject.sent')).to_contain_text('Inserted — read after the current step', timeout=6000)
            await pg.screenshot(path=OUT + 'chat-interject-sent.png')
            await expect(bar.locator('.run-interject.read')).to_contain_text('Claude read it', timeout=15000)
            await pg.screenshot(path=OUT + 'chat-interject-read.png')
            await expect(bar.locator('.runfeed')).to_contain_text('Claude Code finished', timeout=25000)
            check('the compact card draws no answer body', await bar.locator('.runfeed .run-result.md').count() == 0)
            await bar.locator('.runfeed .run-open').click()
            await expect(pg.locator('.chat-pane')).to_have_count(1)
            answer = await pg.locator('.chat-pane .turn').last.locator('.run-result.md').inner_text()
            check('the answer acknowledges the inserted message', 'also make the subtitle bold' in answer, answer[:200])
            ran = calls()[mark:]
            recv = next((i for i, c in enumerate(ran) if c.get('ev') == 'received' and 'subtitle' in c.get('text', '')), None)
            read = next((i for i, c in enumerate(ran) if c.get('ev') == 'read' and 'subtitle' in c.get('text', '')), None)
            end = next((i for i, c in enumerate(ran) if c.get('ev') == 'end' and c.get('code') == 0), None)
            check('the running process received the message before it ended', recv is not None and end is not None and recv < end, ran)
            check('the CLI echoed it as read', read is not None and recv is not None and read > recv, ran)
            check('the message joined the turn without starting a new one', len([t for t in transcript() if 'change the title' in t['prompt']]) == 1)
            stored = next(t for t in transcript() if 'change the title' in t['prompt'])
            kept = [e for e in stored['steps'] if 'interject' in e]
            check('the transcript keeps the message and its state', bool(kept) and kept[0]['state'] == 'read' and 'subtitle' in kept[0]['interject'], stored)
            check('the answer is read as x-markdown', await pg.locator('.chat-pane .turn').last.locator('.run-result.md.xmd .x-markdown').count() == 1)
            await pg.locator('.chat-pane').get_by_role('button', name='Close the conversation').click()
            await expect(pg.locator('.chat-pane')).to_have_count(0)

            # reload: the record still holds it, in place
            await pg.reload()
            await pg.wait_for_selector('.board')
            await pg.locator('[data-pane=chat]').click()
            await expect(pg.locator('.chat-pane .turn')).to_have_count(1, timeout=8000)
            await expect(pg.locator('.chat-pane .run-interject.read')).to_have_count(1, timeout=5000)
            check('after a reload the inserted message is still in the record', 'also make the subtitle bold' in await pg.locator('.chat-pane .run-interject.read').inner_text())
            await pg.locator('.chat-pane').get_by_role('button', name='Close the conversation').click()
            await expect(pg.locator('.chat-pane')).to_have_count(0)

            # 2. stopping while a message is still unread: it says so, and goes back to the box, never silently dropped
            await start('HOLD stop test')
            await interject('send this before stopping')
            await expect(bar.locator('.run-interject.sent')).to_have_count(1, timeout=6000)
            await bar.locator('.send.stop').click()
            await expect(bar.locator('.runfeed')).to_contain_text('Stopped', timeout=12000)
            await expect(bar.locator('.run-interject.failed')).to_contain_text('Not delivered', timeout=6000)
            check('an undelivered message is marked, not dropped', True)
            await bar.locator('.run-interject.failed button', has_text='Put it back in the box').click()
            check('its resend puts the text back in the box', await box.input_value() == 'send this before stopping', await box.input_value())
            await box.fill('')
            n = len(transcript())
            await pg.wait_for_timeout(1500)
            check('stopping does not start a turn with it by itself', len(transcript()) == n)

            # 3. a claude that rejects stream input: the message is queued, then delivered as the next turn
            mark = len(calls())
            await start('REJECT_STREAM HOLD queue test')
            await interject('the second one waits for the next turn')
            await expect(bar.locator('.run-interject.queued')).to_contain_text('Queued for after this turn', timeout=6000)
            check('a stream-less claude queues it and says so', True)
            await expect(bar.locator('.runfeed')).to_contain_text('Claude Code finished', timeout=25000)
            ok = await wait_until(lambda: any('the second one waits for the next turn' == t['prompt'] for t in transcript()), 25)
            check('the queued message ran as its own next turn', ok)
            starts = [c for c in calls()[mark:] if c.get('ev') == 'start']
            queued = next((s for s in starts if 'the second one waits for the next turn' in s['prompt']), None)
            check('the next turn was handed to claude', queued is not None, starts)
            check('the next turn continued the same conversation', bool(queued) and queued['resume'] is not None)
            await expect(bar.locator('.runfeed')).to_contain_text('Claude Code finished', timeout=25000)

            # 4. answers read as x-markdown: live partial text, then the final answer once, sanitized, with
            #    code + copy, table, safe links and images
            await start('MARKDOWN STREAMSLOW')
            await bar.locator('.runfeed .run-open').click()
            await expect(pg.locator('.chat-pane')).to_have_count(1)
            turn = pg.locator('.chat-pane .turn').last
            await expect(turn.locator('.run-result.md.xmd')).to_have_count(1, timeout=10000)
            live = await turn.locator('.run-result.md.xmd').inner_text()
            check('the partial answer is drawn while it streams', '检查结果' in live or '正在' in live, live[:80])
            await expect(turn).to_have_attribute('data-state', 'done', timeout=30000)
            await expect(turn).to_contain_text('检查结果', timeout=10000)
            res = turn.locator('.run-result.md.xmd')
            await expect(res).to_have_count(1)
            text = await res.inner_text()
            check('the final answer is shown once, not twice', text.count('检查结果') == 1, text[:200])
            check('a table is read as a table', await res.locator('.x-markdown table tr').count() >= 2)
            check('a code block keeps its language and a copy button', await res.locator('pre code').count() == 1 and await res.locator('.md-copy').count() >= 1)
            check('a safe link opens in a new tab', await res.locator('a[href="https://example.com/docs"][target="_blank"]').count() == 1)
            check('a javascript link never becomes an anchor', await res.locator('a[href^="javascript"]').count() == 0 and '危险' in text)
            check('a remote image is a picture and a local one is its alt text', await res.locator('img[src="https://example.com/a.png"]').count() == 1 and await res.locator('.md-image').count() >= 1)
            check('a script in the answer does not run', await pg.evaluate('window.__xss') is None and await res.locator('script').count() == 0)
            check('raw HTML in the answer is shown as text, never as elements',
                  await res.locator('.x-markdown h1, .x-markdown img[src="x"], .x-markdown iframe, .x-markdown style, .x-markdown [onerror]').count() == 0
                  and '<h1>' in text and '<script>window.__xss = 1</script>' in text and '<iframe src=' in text, text[-400:])
            check('the words after a literal <h1> stay body text', '后面的话照常' in await res.locator('p', has_text='后面的话照常').first.inner_text())
            check('a raw javascript anchor is text, not a link', await res.locator('a', has_text='原始链接').count() == 0 and await pg.evaluate("getComputedStyle(document.body).display") != 'none')
            # the card stays compact; the conversation column shows the whole answer
            await expect(pg.locator('.chat-pane .turn').last).to_contain_text('检查结果', timeout=8000)
            await pg.locator('.chat-pane .turn').last.scroll_into_view_if_needed()
            await pg.wait_for_timeout(300)
            await pg.screenshot(path=OUT + 'chat-markdown.png')

            # 5. a long record (100 turns) still opens promptly
            lines = []
            for i in range(100):
                lines.append(json.dumps({
                    'id': f'perf-{i}', 'agent': 'claude', 'prompt': f'Request {i}', 'source': 'editor',
                    'state': 'done', 'continued': i > 0, 'startedAt': 1700000000000 + i * 1000, 'endedAt': 1700000000500 + i * 1000,
                    'steps': [{'step': {'kind': 'edit', 'op': 'edit', 'target': f'Board{i}.dc.html'}, 'at': 1700000000100 + i * 1000}],
                    'answer': f'**Done** with request {i}.', 'files': []}))
            open(saved_t, 'w').write('\n'.join(lines) + '\n')
            t0 = time.time()
            await pg.goto(f'{BASE}/?p={PROJECT}')
            await pg.wait_for_selector('.board')
            if not await pg.locator('.chat-pane').count():
                await pg.locator('[data-pane=chat]').click()
            await expect(pg.locator('.chat-pane .turn')).to_have_count(100, timeout=20000)
            ms = (time.time() - t0) * 1000
            check('100 turns render promptly', ms < 8000, f'{ms:.0f}ms')
            print(f'     100-turn record opened in {ms:.0f}ms')
            check('no page errors', not errs, errs)
            await b.close()
    finally:
        restore_local(saved)
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed in {time.time() - when:.0f}s')
    raise SystemExit(1 if failed else 0)

asyncio.run(main())
