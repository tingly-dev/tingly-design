"""End-to-end checks for the agent asking the person (.design/agent-host-integration.md): a tool that waits for the person (a question, a plan)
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

    # 1. a tool that waits for the person (a question): the CLI asks, the run card shows the card with three answers
    mark = len(calls())
    await box.fill('FAKE_ASK: AskUserQuestion')
    await box.press('Enter')
    card = pg.locator('.runfeed .agent-request')
    await expect(card).to_be_visible(timeout=15000)
    check(f'{lang}: the card names the tool', await card.locator('.agent-request-title').inner_text() == ('Claude Code 请求使用 AskUserQuestion' if zh else 'Claude Code asks to use AskUserQuestion'))
    check(f'{lang}: the card shows what it would run', await card.locator('.agent-request-detail').inner_text() == 'askuserquestion --fake')
    check(f'{lang}: the card gives the agent\'s reason', await card.locator('.agent-request-reason').inner_text() == 'the fake wants AskUserQuestion')
    started = [c for c in calls()[mark:] if c.get('ev') == 'start']
    check(f'{lang}: a request from the editor lets the CLI ask', bool(started) and '--permission-prompt-tool' in started[-1]['args'] and started[-1]['args'][started[-1]['args'].index('--permission-prompt-tool') + 1] == 'stdio')
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        await pg.locator('.runfeed').screenshot(path=os.path.join(SHOTS, f'request-card-{lang}-light.png'))
    await card.get_by_role('button', name='本次请求都允许' if zh else 'Allow for this request').click()
    await expect(bar.locator('.runfeed')).to_have_attribute('data-state', 'done', timeout=15000)
    answered = [c for c in calls()[mark:] if c.get('ev') == 'answered']
    check(f'{lang}: the answer reaches the CLI with the tool call', bool(answered) and answered[-1]['res'] == {'behavior': 'allow', 'updatedInput': {'command': 'askuserquestion --fake'}})
    line = bar.locator('.run-asked .agent-request-line')
    check(f'{lang}: the record keeps one line for it', (await line.inner_text()).endswith('本次请求已允许 AskUserQuestion' if zh else 'Allowed AskUserQuestion for this request'))
    t = [x for x in api(f'/api/projects/{PROJECT}/transcript') if x['prompt'] == 'FAKE_ASK: AskUserQuestion'][-1]
    kinds = [e.get('kind') or e.get('role') for e in t['entries']]
    check(f'{lang}: the transcript keeps the request and its answer', 'approval_request' in kinds and 'approval_response' in kinds and t['answer'] == 'Allowed AskUserQuestion', str(kinds))

    # 1b. launched as a Tingly Box thread is (.design/agent-scope.md): the person's own Claude Code configuration
    # loads, no tool list or rules of ours, and the permission mode (auto unless chosen) is the limit
    args = started[-1]['args'] if started else []
    check(f'{lang}: the run loads the person\'s own settings, CLAUDE.md, plugins and MCP', not any(a.startswith('--setting-sources') or a == '--safe-mode' for a in args), args)
    check(f'{lang}: the run gets no tool list or rules of ours', not any(a in args for a in ('--tools', '--allowedTools', '--disallowedTools')), args)
    check(f'{lang}: the run starts in auto mode', '--permission-mode' in args and args[args.index('--permission-mode') + 1] == 'auto', args)

    # 1c. the request bar's permission mode (Tingly Box's picker): the next request starts in the chosen mode
    picker = bar.locator('.permission-mode')
    await expect(picker).to_contain_text('自动' if zh else 'Auto')
    await picker.click()
    menu = pg.get_by_role('listbox')
    check(f'{lang}: the picker offers Tingly Box\'s three modes', await menu.get_by_role('option').all_inner_texts() == (['全部询问', '自动', '从不询问'] if zh else ['Ask for everything', 'Auto', 'Never ask']))
    if SHOTS:
        # the menu fades in: shoot it settled, with the bar it opens from
        await pg.wait_for_timeout(500)
        box_ = await bar.bounding_box()
        await pg.screenshot(path=os.path.join(SHOTS, f'permission-menu-{lang}-light.png'), clip={'x': box_['x'] - 20, 'y': box_['y'] - 120, 'width': box_['width'] + 40, 'height': box_['height'] + 140})
    await menu.get_by_role('option', name='从不询问' if zh else 'Never ask').click()
    await expect(picker).to_contain_text('从不询问' if zh else 'Never ask')
    mark = len(calls())
    await box.fill('hello in another mode')
    await box.press('Enter')
    await expect(bar.locator('.runfeed', has_text='hello in another mode')).to_have_attribute('data-state', re.compile('done|error'), timeout=15000)
    started = [c for c in calls()[mark:] if c.get('ev') == 'start']
    a2 = started[-1]['args'] if started else []
    check(f'{lang}: the chosen mode reaches Claude Code', '--permission-mode' in a2 and a2[a2.index('--permission-mode') + 1] == 'bypassPermissions', a2)
    await pg.reload()
    await pg.wait_for_selector('.board')
    await expect(bar.locator('.permission-mode')).to_contain_text('从不询问' if zh else 'Never ask')
    check(f'{lang}: the project keeps its mode in this browser', True)
    await bar.locator('.permission-mode').click()
    await pg.get_by_role('listbox').get_by_role('option', name='自动' if zh else 'Auto').click()

    # 2. refused from the conversation column: the agent hears the refusal
    mark = len(calls())
    await box.fill('FAKE_ASK: ExitPlanMode')
    await box.press('Enter')
    await expect(pg.locator('.runfeed .agent-request')).to_be_visible(timeout=15000)
    # open the conversation at this turn: the same card is there
    await pg.locator('.runfeed .run-open').click()
    # the column draws Tingly Box's approval card (@tingly/transcript)
    chat_card = pg.locator('.turn-body [data-request-id]').filter(has=pg.get_by_role('button', name='不允许' if zh else 'Deny'))
    await expect(chat_card).to_be_visible(timeout=10000)
    if SHOTS:
        await pg.locator('.turn-body.running').screenshot(path=os.path.join(SHOTS, f'request-chat-{lang}-light.png'))
    await chat_card.get_by_role('button', name='不允许' if zh else 'Deny').click()
    await expect(pg.locator('.turn-body [data-outcome=denied]').last).to_be_visible(timeout=15000)
    answered = [c for c in calls()[mark:] if c.get('ev') == 'answered']
    check(f'{lang}: a refusal reaches the CLI', bool(answered) and answered[-1]['res'].get('behavior') == 'deny')
    deadline = time.time() + 15
    t = []
    while time.time() < deadline:
        t = [x for x in api(f'/api/projects/{PROJECT}/transcript') if x['prompt'] == 'FAKE_ASK: ExitPlanMode' and x['state'] != 'running']
        if t: break
        await asyncio.sleep(0.2)
    check(f'{lang}: the agent says it was refused', bool(t) and t[-1].get('answer', '').startswith('Refused:'))

    # 3. from the command line no one is there to ask: what needs the person is refused at once
    mark = len(calls())
    r = api(f'/api/projects/{PROJECT}/delegate', method='POST', body={'prompt': 'FAKE_ASK: AskUserQuestion', 'source': 'cli'})
    deadline = time.time() + 15
    while time.time() < deadline and not any(c.get('ev') == 'end' for c in calls()[mark:]):
        await asyncio.sleep(0.2)
    answered = [c for c in calls()[mark:] if c.get('ev') == 'answered']
    check(f'{lang}: a request from the command line is refused what needs the person', bool(r.get('id')) and bool(answered) and answered[-1]['res'] == {'behavior': 'deny', 'message': 'Not allowed in this run.'}, str(answered))
    check(f'{lang}: no page errors', not errs, '; '.join(errs[:3]))
    await ctx.close()


asyncio.run(main())
