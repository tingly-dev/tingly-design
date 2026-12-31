"""End-to-end checks for the agent asking the person (.design/agent-host-integration.md): a tool the run was not given
raises a card in the run card and the conversation, Allow / Allow for this request / Refuse reach the CLI, and the
answer stays as one line. Needs `pnpm dev` started with `e2e/fake-claude` first on PATH (the fake asks with a
`can_use_tool` control request when the server passes `--permission-prompt-tool stdio`).

python3 e2e/agent_requests.py   (DC_URL=... to point at another editor; SHOTS=<dir> keeps pictures for a PR)
"""
import os, asyncio, json, re, time
from functools import partial
from playwright.async_api import async_playwright, expect
from common import api_at, checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
CHROME = os.environ.get('DC_CHROME')
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out') + '/'
SHOTS = os.environ.get('SHOTS')
LOG = os.environ.get('FAKE_CLAUDE_LOG', '/tmp/fake-claude.log')
PROJECT = 'tingly-box-console-canvas'
LOCAL = [os.path.join(REPO, 'projects', PROJECT, f) for f in ('.transcript.jsonl', '.claude-session.json')]

check, results = checker()
api = partial(api_at, BASE)


def calls():
    return [json.loads(l) for l in open(LOG)] if os.path.exists(LOG) else []


async def main():
    os.makedirs(OUT, exist_ok=True)
    if not os.path.exists(LOG): open(LOG, 'a').close()
    saved = {p: (open(p).read() if os.path.exists(p) else None) for p in LOCAL}
    for p in LOCAL:
        if os.path.exists(p): os.remove(p)
    try:
        async with async_playwright() as pw:
            b = await pw.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
            for lang in ('en', 'zh'):
                await run(b, lang)
            await b.close()
    finally:
        for path, content in saved.items():
            if content is None:
                if os.path.exists(path): os.remove(path)
            else:
                open(path, 'w').write(content)
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    raise SystemExit(1 if failed else 0)


async def run(b, lang):
    zh = lang == 'zh'
    ctx = await b.new_context(locale='zh-CN' if zh else 'en-US', viewport={'width': 1440, 'height': 900})
    pg = await ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(f'{BASE}/?p={PROJECT}&lang={lang}')
    await pg.wait_for_selector('.board')
    bar = pg.locator('.prompt')
    box = bar.locator('textarea:not([aria-hidden])')

    # 1. a tool the run was not given: the CLI asks, the run card shows the card with three answers
    mark = len(calls())
    await box.fill('FAKE_ASK: WebFetch')
    await box.press('Enter')
    card = pg.locator('.runfeed .agent-request')
    await expect(card).to_be_visible(timeout=15000)
    check(f'{lang}: the card names the tool', await card.locator('.agent-request-title').inner_text() == ('Claude Code 请求使用 WebFetch' if zh else 'Claude Code asks to use WebFetch'))
    check(f'{lang}: the card shows what it would run', await card.locator('.agent-request-detail').inner_text() == 'webfetch --fake')
    check(f'{lang}: the card gives the agent\'s reason', await card.locator('.agent-request-reason').inner_text() == 'the fake wants WebFetch')
    started = [c for c in calls()[mark:] if c.get('ev') == 'start']
    check(f'{lang}: a request from the editor lets the CLI ask', bool(started) and '--permission-prompt-tool' in started[-1]['args'] and started[-1]['args'][started[-1]['args'].index('--permission-prompt-tool') + 1] == 'stdio')
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        await pg.locator('.runfeed').screenshot(path=os.path.join(SHOTS, f'request-card-{lang}-light.png'))
    await card.get_by_role('button', name='本次请求都允许' if zh else 'Allow for this request').click()
    await expect(bar.locator('.runfeed')).to_have_attribute('data-state', 'done', timeout=15000)
    answered = [c for c in calls()[mark:] if c.get('ev') == 'answered']
    check(f'{lang}: the answer reaches the CLI with the tool call', bool(answered) and answered[-1]['res'] == {'behavior': 'allow', 'updatedInput': {'command': 'webfetch --fake'}})
    line = bar.locator('.run-asked .agent-request-line')
    check(f'{lang}: the record keeps one line for it', (await line.inner_text()).endswith('本次请求已允许 WebFetch' if zh else 'Allowed WebFetch for this request'))
    t = [x for x in api(f'/api/projects/{PROJECT}/transcript') if x['prompt'] == 'FAKE_ASK: WebFetch'][-1]
    kinds = [list(e.keys())[0] for e in t['steps']]
    check(f'{lang}: the transcript keeps the request and its answer', 'request' in kinds and 'decision' in kinds and t['answer'] == 'Allowed WebFetch', str(kinds))

    # 1b. the file boundary (.design/agent-scope.md): the run edits only its project, and a shell command,
    # whose reach on files cannot be told, is refused before anyone is asked
    args = started[-1]['args'] if started else []
    allowed = args[args.index('--allowedTools') + 1].split(',') if '--allowedTools' in args else []
    check(f'{lang}: the run loads no settings file', '--setting-sources=' in args, args)
    check(f'{lang}: the run gets no bare file tool and no acceptEdits', args[args.index('--permission-mode') + 1] == 'default' and allowed and not any(t in ('Read', 'Edit', 'Write', 'Glob', 'Grep') for t in allowed) and any(t.startswith('Edit(//') for t in allowed), str(allowed))
    await box.fill('FAKE_ASK: Bash')
    await box.press('Enter')
    deadline = time.time() + 15
    t = []
    while time.time() < deadline:
        t = [x for x in api(f'/api/projects/{PROJECT}/transcript') if x['prompt'] == 'FAKE_ASK: Bash' and x['state'] != 'running']
        if t: break
        await asyncio.sleep(0.2)
    # the editor has the turn's end too before the next request goes in (else it would join this turn)
    await expect(bar.locator('.runfeed', has_text='FAKE_ASK: Bash')).to_have_attribute('data-state', re.compile('done|error'), timeout=15000)
    decisions = [e['decision'] for e in (t[-1]['steps'] if t else []) if 'decision' in e]
    check(f'{lang}: a shell request is refused by the boundary, never put to the person', bool(decisions) and all(d['by'] == 'auto' and not d['allow'] for d in decisions) and t[-1].get('answer', '').startswith('Refused: Not allowed in this run: its reach on files cannot be bounded'), str(t[-1] if t else None))

    # 2. refused from the conversation column: the agent hears the refusal
    mark = len(calls())
    await box.fill('FAKE_ASK: WebSearch')
    await box.press('Enter')
    await expect(pg.locator('.runfeed .agent-request')).to_be_visible(timeout=15000)
    # open the conversation at this turn: the same card is there
    await pg.locator('.runfeed .run-open').click()
    chat_card = pg.locator('.turn-body .agent-request')
    await expect(chat_card).to_be_visible(timeout=10000)
    if SHOTS:
        await pg.locator('.turn-body.running').screenshot(path=os.path.join(SHOTS, f'request-chat-{lang}-light.png'))
    await chat_card.get_by_role('button', name='拒绝' if zh else 'Refuse').click()
    await expect(pg.locator('.turn-body .turn-request .agent-request-line.refused').last).to_be_visible(timeout=15000)
    answered = [c for c in calls()[mark:] if c.get('ev') == 'answered']
    check(f'{lang}: a refusal reaches the CLI', bool(answered) and answered[-1]['res'].get('behavior') == 'deny')
    deadline = time.time() + 15
    t = []
    while time.time() < deadline:
        t = [x for x in api(f'/api/projects/{PROJECT}/transcript') if x['prompt'] == 'FAKE_ASK: WebSearch' and x['state'] != 'running']
        if t: break
        await asyncio.sleep(0.2)
    check(f'{lang}: the agent says it was refused', bool(t) and t[-1].get('answer', '').startswith('Refused:'))

    # 3. from the command line no one is there to ask: the CLI is not given the prompt tool
    mark = len(calls())
    r = api(f'/api/projects/{PROJECT}/delegate', method='POST', body={'prompt': 'FAKE_ASK: Grep', 'source': 'cli'})
    deadline = time.time() + 15
    while time.time() < deadline and not any(c.get('ev') == 'end' for c in calls()[mark:]):
        await asyncio.sleep(0.2)
    started = [c for c in calls()[mark:] if c.get('ev') == 'start']
    check(f'{lang}: a request from the command line does not ask', bool(r.get('id')) and bool(started) and '--permission-prompt-tool' not in started[-1]['args'])
    check(f'{lang}: no page errors', not errs, '; '.join(errs[:3]))
    await ctx.close()


asyncio.run(main())
