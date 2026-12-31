"""End-to-end checks for the run feed: the request echoed above the prompt, a run's steps in plain words,
elapsed time, stopping, a busy bar that keeps what was typed, the files a run changed, undoing a run, an
editor that opens mid-run, and the same feed in every kind.
Run after `pnpm build`: python3 e2e/run_feed.py  (DC_CHROME=/path/to/chrome to use another Chromium)
Starts its own server (production mode, PORT=0) on a fresh projects folder, with a stand-in `claude`
that reports steps slowly, so it needs neither `pnpm dev` nor an API key."""
import os, sys, asyncio, json, shutil, subprocess, tempfile, threading, time, urllib.request, urllib.error
from playwright.async_api import async_playwright, expect
from common import checker

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HERE = os.path.dirname(os.path.abspath(__file__))
CHROME = os.environ.get('DC_CHROME')

check, results = checker()
# A stand-in for Claude Code that works like the real one, slowly: it says something, reads the format
# reference and the index, searches, then edits the first content file of the folder (absolute paths, as
# Claude Code reports them). "SLOW" in the request makes it pause long enough to be stopped; "FAIL" makes
# it fail after editing; "MARKDOWN" answers with Markdown of every shape, unsafe parts included, to check
# what is read and what is dropped. It records each request.
FAKE_CLAUDE = r'''#!/usr/bin/env python3
import sys, json, os, re, time, glob
if '--version' in sys.argv: print('0.0.0 (fake)'); sys.exit(0)
args = sys.argv[1:]
# stream-json input (the server's normal shape now): the first user message is on stdin
prompt = json.loads(sys.stdin.readline())['message']['content'] if '--input-format' in args and args[args.index('--input-format') + 1] == 'stream-json' else args[args.index('-p') + 1]
open(os.environ['FAKE_CLAUDE_LOG'], 'a').write(json.dumps({'prompt': prompt, 'resume': args[args.index('--resume') + 1] if '--resume' in args else None}) + '\n')
folder = os.path.abspath(re.search(r'folder: (\S+)/', prompt).group(1))
def out(o): print(json.dumps(o), flush=True)
print(json.dumps({'type': 'system', 'session_id': '5b0c1a2e-3d4f-4a6b-8c9d-0e1f2a3b4c5d'}), flush=True)
def say(t): out({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': t}]}})
def tool(name, inp): out({'type': 'assistant', 'message': {'content': [{'type': 'tool_use', 'name': name, 'input': inp}]}})
d = 0.4
say('先看格式说明。'); time.sleep(d)
tool('Read', {'file_path': os.path.join(os.getcwd(), '.claude/skills/slides/SKILL.md')}); time.sleep(d)
idx = sorted(glob.glob(folder + '/*.json'))
if idx: tool('Read', {'file_path': idx[0]}); time.sleep(d)
tool('Grep', {'pattern': 'title', 'path': folder}); time.sleep(d)
if 'SLOW' in prompt: time.sleep(30)
if 'PAUSE' in prompt: time.sleep(3)
cands = sorted(glob.glob(folder + '/*.dc.html')) + sorted(glob.glob(folder + '/slides/*.html')) + sorted(glob.glob(folder + '/tabs/*.md')) \
    + sorted(glob.glob(folder + '/scenes/*.html')) + sorted(glob.glob(folder + '/files/index.html')) + sorted(glob.glob(folder + '/README.md'))
p = cands[0]
tool('Edit', {'file_path': p}); time.sleep(d)
s = open(p).read()
open(p, 'w').write(s + '\n<!-- run-feed -->\n' if p.endswith('.md') else s.replace('</', '<!-- run-feed --></', 1))
time.sleep(d * 2)
if 'FAIL' in prompt:
    out({'type': 'result', 'result': 'API Error: overloaded', 'is_error': True}); sys.exit(1)
if 'MARKDOWN' in prompt:
    answer = '\n'.join([
        '## 检查结果',
        '',
        '**粗体** 和 `npm run build`。',
        '',
        '- 第一项',
        '- 第二项',
        '',
        '| 文件 | 改动 |',
        '| --- | --- |',
        '| Main.dc.html | 标题 |',
        '',
        '[说明](https://example.com/docs) 与 [危险](javascript:window.__xss=1)',
        '',
        '```bash',
        'npm run build',
        '```',
        '',
        '<script>window.__xss = 1</script><img src=x onerror="window.__xss = 1">',
    ])
    out({'type': 'result', 'result': answer, 'is_error': False}); sys.exit(0)
out({'type': 'result', 'result': '改好了标题。', 'is_error': False})
'''

def delete(url):
    try:
        return urllib.request.urlopen(urllib.request.Request(url, method='DELETE')).status
    except urllib.error.HTTPError as e:
        return e.code

def lines(path):
    try: return [json.loads(l) for l in open(path) if l.strip()]
    except FileNotFoundError: return []

async def main():
    if not os.path.exists(os.path.join(REPO, 'apps/editor/dist/index.html')):
        raise SystemExit('no editor build: run pnpm build first')
    tmp = tempfile.mkdtemp(prefix='dc-runfeed-')
    projects = os.path.join(tmp, 'projects')
    shutil.copytree(os.path.join(REPO, 'projects'), projects, ignore=shutil.ignore_patterns('.journal.jsonl', '.runs.json', 'renders'))
    bin_dir = os.path.join(tmp, 'bin'); os.makedirs(bin_dir)
    open(os.path.join(bin_dir, 'claude'), 'w').write(FAKE_CLAUDE); os.chmod(os.path.join(bin_dir, 'claude'), 0o755)
    claude_log = os.path.join(tmp, 'claude.log')
    server = subprocess.Popen(
        [os.path.join(REPO, 'apps/server/node_modules/.bin/tsx'), 'src/index.ts'], cwd=os.path.join(REPO, 'apps/server'),
        env={**os.environ, 'NODE_ENV': 'production', 'PORT': '0', 'DC_PROJECTS': projects, 'DC_EXIT_WITH_STDIN': '1',
             'PATH': bin_dir + os.pathsep + os.environ['PATH'], 'FAKE_CLAUDE_LOG': claude_log},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    port = None; t = time.time()
    while time.time() - t < 30:
        line = server.stdout.readline()
        if line.startswith('TINGLY_DESIGN_READY '):
            port = json.loads(line.split(' ', 1)[1])['port']; break
        if not line and server.poll() is not None: break
    if not port: raise SystemExit('the server did not start')
    threading.Thread(target=lambda: [None for _ in server.stdout], daemon=True).start()
    base = f'http://127.0.0.1:{port}'
    read = lambda proj, f: open(os.path.join(projects, proj, f)).read()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            pg = await b.new_page(locale='zh-CN', viewport={'width': 1280, 'height': 800})
            await pg.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base)
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            feed = pg.locator('.runfeed')
            box = pg.locator('textarea[aria-label="请求"]:not([aria-hidden])')
            await pg.goto(f'{base}/?p=tingly-box-console-canvas')
            await pg.wait_for_selector('.board')
            await pg.wait_for_timeout(800)

            # Claude Code: one summary line, single-line records, detail in the conversation column
            original = {f: read('tingly-box-console-canvas', f) for f in os.listdir(os.path.join(projects, 'tingly-box-console-canvas')) if f.endswith('.dc.html')}
            long_prompt = 'PAUSE 把标题改短，顺便把副标题也缩短一点，并检查所有页面里的标题是否一致，把不一致的地方也一并改掉，最后告诉我改了哪些文件，请保持排版不变，只改文字'
            await box.fill(long_prompt)
            await box.press('Enter')
            await expect(feed.locator('.run-summary')).to_be_visible(timeout=5000)
            await expect(feed).to_contain_text('Claude Code 正在', timeout=5000)
            records = feed.locator('.run-steps.records li')
            await expect(records.first).to_be_visible(timeout=5000)
            req = feed.locator('.run-request')
            await expect(req).to_be_visible(timeout=5000)
            check('the feed echoes the request in one line above the state', (await req.inner_text()).strip().endswith('只改文字'), await req.inner_text())
            check('the echo is a single ellipsised line whose title holds the whole request',
                  await req.evaluate("el => getComputedStyle(el).whiteSpace === 'nowrap' && getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth")
                  and await req.get_attribute('title') == long_prompt, await req.evaluate('el => [el.scrollWidth, el.clientWidth]'))
            check('the floating feed does not echo the request in a bubble', await feed.locator('.run-ask').count() == 0)
            check('the summary says what the run did in totals', '读' in await feed.locator('.run-summary').inner_text(), await feed.locator('.run-summary').inner_text())
            check('records are one line each', all(h < 26 for h in await records.evaluate_all('els => els.map(e => e.getBoundingClientRect().height)')), await records.evaluate_all('els => els.map(e => e.getBoundingClientRect().height)'))
            check('a step names project files relative to the project', tmp not in await feed.inner_text(), await feed.inner_text())
            check('what Claude Code says is a record line', await feed.locator('.run-say', has_text='先看格式说明').count() == 1)
            check('a running run shows its elapsed time', '已 ' in await feed.locator('.run-time').inner_text())
            # the list is about three rows tall and scrolls; reading up pauses the follow until the person asks for the latest again
            for _ in range(60):
                if await records.count() >= 4: break
                await pg.wait_for_timeout(100)
            check('the records scroll inside the card', await feed.locator('.run-steps.records').evaluate('el => el.scrollHeight > el.clientHeight'))
            await feed.locator('.run-steps.records').evaluate("el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); }")
            await expect(feed.locator('.run-jump')).to_be_visible(timeout=3000)
            seen = await records.count()
            for _ in range(60):
                if await records.count() > seen: break
                await pg.wait_for_timeout(100)
            check('a record arriving while the person reads up does not pull the list down', await feed.locator('.run-steps.records').evaluate('el => el.scrollTop') < 4, await feed.locator('.run-steps.records').evaluate('el => el.scrollTop'))
            await feed.locator('.run-jump').click()
            await expect(feed.locator('.run-jump')).to_have_count(0, timeout=3000)
            # as in Tingly Box, send into the turn shows beside stop once there is something to send
            await box.fill('再改一下副标题')
            check('while it runs the bar offers both stop and send into the turn', await pg.locator('.prompt .send.stop').count() == 1 and await pg.locator('.prompt .send:not(.stop)').count() == 1)
            await box.press('Enter')
            await expect(feed.locator('.run-interject')).to_contain_text('再改一下副标题')
            check('a message sent while busy goes into the running turn', await box.input_value() == '')
            await expect(pg.locator('.board .badge.claude')).to_have_count(1, timeout=8000)
            check('the artboard being changed says so', True)
            await expect(feed).to_contain_text('Claude Code 完成', timeout=15000)
            summary = await feed.locator('.run-summary').inner_text()
            check('a finished run keeps only its totals in the card', '读了' in summary and '改了 1 个文件' in summary, summary)
            check('the card draws no answer body', await feed.locator('.run-result.md').count() == 0 and await feed.locator('table').count() == 0)
            check('the card lists no changed file chips', await feed.locator('.file-chip').count() == 0)
            # a record (and the summary) hands the detail to the conversation column, at this turn
            await records.first.click()
            await expect(pg.locator('.chat-pane')).to_have_count(1, timeout=5000)
            turn = pg.locator('.chat-pane .turn').last
            await expect(turn).to_contain_text('把标题改短')
            await expect(turn).to_contain_text('改好了标题。', timeout=5000)
            check('a record opens the conversation where the answer and files are', await turn.locator('.file-chip').count() >= 1)
            check('the turn the record pointed at is in view', await turn.evaluate("e => { const f = e.closest('.chat-feed').getBoundingClientRect(); const b = e.getBoundingClientRect(); return b.top < f.bottom && b.bottom > f.top; }"))
            await pg.locator('.chat-pane').get_by_role('button', name='关闭对话').click()
            await expect(pg.locator('.chat-pane')).to_have_count(0)
            await feed.locator('.run-open').click()
            await expect(pg.locator('.chat-pane')).to_have_count(1)
            check('the summary opens the conversation too', await pg.locator('.chat-pane .turn').last.locator('.x-markdown').count() >= 1)
            await pg.locator('.chat-pane').get_by_role('button', name='关闭对话').click()
            await expect(pg.locator('.chat-pane')).to_have_count(0)
            await feed.get_by_role('button', name='撤销这次改动').click()
            await expect(feed).to_contain_text('已撤销', timeout=5000)
            await pg.wait_for_timeout(1500)
            check('undoing the run puts the files back', all(read('tingly-box-console-canvas', f) == original[f] for f in original))
            await feed.get_by_role('button', name='收起').click()
            check('the feed can be closed', await feed.count() == 0)

            # a failed run hands the request back
            await box.fill('FAIL 改标题')
            await box.press('Enter')
            await expect(feed).to_contain_text('没能完成', timeout=15000)
            check('a failed run says why', 'overloaded' in await feed.inner_text())
            await feed.get_by_role('button', name='放回输入框').click()
            check('a failed request can be put back in the box', await box.input_value() == 'FAIL 改标题')
            await box.fill('')

            # an answer is read as Markdown in the conversation column: the shapes it uses, a copyable code frame, safe links only
            await box.fill('MARKDOWN 改标题')
            await box.press('Enter')
            await expect(feed).to_contain_text('Claude Code 完成', timeout=15000)
            check('the card still draws no answer body', await feed.locator('.run-result.md').count() == 0)
            await feed.locator('.run-open').click()
            await expect(pg.locator('.chat-pane')).to_have_count(1)
            turn = pg.locator('.chat-pane .turn').last
            await expect(turn).to_contain_text('检查结果', timeout=5000)
            res = turn.locator('.x-markdown').last  # the answer: Tingly Box's transcript Markdown
            await expect(res).to_be_visible()
            check('an answer is read as Markdown: a heading, bold and a list',
                  await res.locator('h2', has_text='检查结果').count() == 1 and await res.locator('strong', has_text='粗体').count() == 1
                  and await res.locator('li').count() == 2, await res.inner_text())
            check('a table in an answer is a table', await res.locator('table th', has_text='文件').count() == 1
                  and await res.locator('table td', has_text='Main.dc.html').count() == 1)
            mdcode = res.locator('pre').locator('xpath=..')  # the code block: a header (language, copy) over the highlighted code
            await expect(mdcode.locator('[data-copy-state]')).to_have_count(1)  # the highlighter is its own chunk: wait for it, not the plain fallback
            check('a fenced block keeps its language and its code', 'bash' in await mdcode.inner_text()
                  and (await mdcode.locator('pre').inner_text()).strip() == 'npm run build')
            await mdcode.locator('[data-copy-state]').click()
            await expect(mdcode.locator('[data-copy-state]')).to_have_attribute('data-copy-state', 'copied')
            clip = await pg.evaluate('navigator.clipboard.readText()')
            check('the code frame copies its code', clip.strip() == 'npm run build', clip)
            safe = res.locator('a', has_text='说明')
            check('a web link opens in a new tab, safely', await safe.get_attribute('href') == 'https://example.com/docs'
                  and await safe.get_attribute('target') == '_blank' and 'noopener' in (await safe.get_attribute('rel') or ''))
            danger = res.locator('a', has_text='危险')
            check('a link that is not http, https or mailto loses its address',
                  (await danger.count() == 0 or await danger.get_attribute('href') is None) and await res.get_by_text('危险').count() >= 1)
            check('a script or a picture in an answer does nothing and is not there',
                  await pg.evaluate('window.__xss') is None and await res.locator('script, img').count() == 0)
            check('raw HTML in an answer is shown as the text it is', '<script>window.__xss = 1</script>' in await res.inner_text())
            await pg.locator('.chat-pane').get_by_role('button', name='关闭对话').click()
            await expect(pg.locator('.chat-pane')).to_have_count(0)

            # stopping, and an editor that opens mid-run
            await box.fill('SLOW 改标题')
            await box.press('Enter')
            await expect(feed).to_contain_text('Claude Code 正在', timeout=5000)
            await expect(feed.locator('.run-steps.records li', has_text='搜索')).to_have_count(1, timeout=10000)
            pg2 = await b.new_page(locale='zh-CN', viewport={'width': 1280, 'height': 800})
            await pg2.goto(f'{base}/?p=tingly-box-console-canvas')
            await expect(pg2.locator('.runfeed .run-summary')).to_be_visible(timeout=8000)
            await expect(pg2.locator('.runfeed .run-summary')).to_contain_text('读', timeout=8000)
            await expect(pg2.locator('.runfeed .run-steps.records li').nth(2)).to_be_visible(timeout=10000)
            check('an editor opened mid-run sees the records so far', await pg2.locator('.runfeed .run-steps.records li').count() >= 3)
            await pg2.close()
            await pg.locator('.prompt .send.stop').click()
            await expect(feed).to_contain_text('已停止', timeout=8000)
            check('a stopped run says so', await pg.locator('.prompt .send:not(.stop)').count() == 1)
            st = delete(f'{base}/api/projects/tingly-box-console-canvas/delegate/nope')
            check('stopping a run that is not running is refused', st == 404, st)

            # every kind gets the same feed
            await pg.set_viewport_size({'width': 1600, 'height': 900})
            for proj, kind, unit in [('tingly-design-intro-slides', 'slides', 'slides/'), ('tingly-design-system', 'design-system', 'README.md'), ('tingly-box-usage-dashboard', 'dashboard', 'files/index.html'),
                                     ('tingly-design-guide-doc', 'docs', 'tabs/'), ('tingly-design-motion', 'motion', 'scenes/')]:
                await pg.goto(f'{base}/?p={proj}')
                await box.wait_for(timeout=10000)
                await pg.wait_for_timeout(800)
                if kind in ('slides', 'motion'):
                        n = len(lines(claude_log))
                await box.fill('改一下标题')
                await box.press('Enter')
                await expect(feed).to_contain_text('Claude Code 完成', timeout=15000)
                check(f'{kind}: the feed summarises the run and the file it changed', '改了 1 个文件' in await feed.locator('.run-summary').inner_text(), await feed.locator('.run-summary').inner_text())
                await feed.locator('.run-open').click()
                await expect(pg.locator('.chat-pane')).to_have_count(1)
                pane_turn = pg.locator('.chat-pane .turn').last
                chips = await pane_turn.locator('.file-chip').all_inner_texts()
                check(f'{kind}: the conversation lists the file it changed', any(c.startswith(unit) for c in chips), chips)
                if kind == 'motion':
                    sent = lines(claude_log)[n]['prompt']
                    check('motion: where the playhead stopped is told to Claude Code but not echoed as the request', 'into scene' in sent and await pane_turn.locator('[data-message-id^="turn:"] p').first.inner_text() == '改一下标题', sent[:300])
                await pg.locator('.chat-pane').get_by_role('button', name='关闭对话').click()
                await expect(pg.locator('.chat-pane')).to_have_count(0)
            # the agent panel (motion is still open): history, new conversation, fold, and no shifting
            new_btn = pg.get_by_role('button', name='新对话')
            check('a finished conversation offers an explicit new-conversation button', await new_btn.count() == 1 and await new_btn.is_enabled())
            stage = pg.locator('.mstage')
            h0 = (await stage.bounding_box())['height']
            n = len(lines(claude_log))
            await box.fill('SLOW 再改一下')
            await box.press('Enter')
            await expect(feed).to_contain_text('Claude Code 正在', timeout=5000)
            await expect(feed.locator('.run-step').first).to_be_visible(timeout=15000)
            h1 = (await stage.bounding_box())['height']
            check('the stage does not move while a run shows its steps', abs(h0 - h1) < 1, (h0, h1))
            for _ in range(100):
                if len(lines(claude_log)) > n: break
                await pg.wait_for_timeout(100)
            check('a request after a finished run resumes its session', lines(claude_log)[n]['resume'] == '5b0c1a2e-3d4f-4a6b-8c9d-0e1f2a3b4c5d', lines(claude_log)[n])
            await pg.locator('.prompt .send.stop').click()
            await expect(pg.locator('.prompt .send:not(.stop)')).to_be_visible(timeout=10000)
            await pg.locator('.bar-tools button').first.click()
            rows = pg.locator('.run-history .hist')
            check('the history lists the requests of the session, newest first', await rows.count() >= 2 and '再改一下' in await rows.first.inner_text(), await pg.locator('.run-history').inner_text())
            check('the history says which request continued a conversation', '接着上次' in await rows.first.inner_text())
            await rows.first.get_by_role('button', name='把这条请求放回输入框').click()
            check('a history row can be put back in the box', await box.input_value() == 'SLOW 再改一下')
            await pg.locator('.bar-tools button').first.click()
            await box.fill('改一下标题')
            await new_btn.click()
            await expect(feed).to_have_count(0)
            check('new conversation clears the card and says the history stays', '之前的请求仍留在历史里' in await pg.locator('.toast').first.inner_text())
            check('the new-conversation button goes away once no context is left', await new_btn.count() == 0)
            await pg.locator('.bar-tools button').first.click()
            check('new conversation keeps the earlier requests in the history', await pg.locator('.run-history .hist').count() >= 2)
            await pg.locator('.bar-tools button').first.click()
            n = len(lines(claude_log))
            await box.press('Enter')
            await expect(feed).to_contain_text('Claude Code 完成', timeout=15000)
            check('a request after a new conversation starts a fresh session', lines(claude_log)[n]['resume'] is None, lines(claude_log)[n])
            await pg.get_by_role('button', name='收起输入栏').click()
            check('the bar folds to a pill', await pg.locator('.bar-pill').count() == 1 and await box.count() == 0)
            await pg.reload()
            await pg.wait_for_selector('.bar-pill')
            check('the fold is remembered', True)
            await pg.locator('.bar-pill').click()
            await expect(box).to_be_visible()
            check('no page errors', not errs, errs)
            await b.close()
    finally:
        try: server.stdin.close()
        except Exception: pass
        server.wait(timeout=10)
        subprocess.run(['rm', '-rf', tmp])
    passed = sum(ok for _, ok in results)
    print(f'\n{passed}/{len(results)} passed')
    sys.exit(0 if passed == len(results) else 1)

asyncio.run(main())
