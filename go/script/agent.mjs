// Regenerate the Go backend's agent prompts and format references from Node's own:
//   node --import tsx go/script/agent.mjs          (from the repository root)
//   node --import tsx go/script/agent.mjs --check  (fails when go/agent.json or go/skills/ is stale)
// The system prompts, notes and the sample requests' expected words come from packages/core/src/agentBrief.ts,
// so a Go run says exactly what a Node run says (.design/go-agent.md).
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const check = process.argv.includes('--check');
process.env.DC_PROJECTS ??= await mkdtemp(join(tmpdir(), 'agent-'));
const { agentPromptText, agentSystemText, pageLinkNote, interjectNote } = await import('../../packages/core/src/agentBrief.ts');
const { replyLanguage } = await import('../../apps/server/src/i18n.ts');

const KINDS = ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'];
const SKILL = { design: 'dc-canvas', slides: 'slides', 'design-system': 'design-system', dashboard: 'dashboard', docs: 'docs', motion: 'motion' };
// what Go has not got: no command line to check with, no image generation; the skill path is filled in at run time
const SKILL_MARK = '@@SKILL@@';
const PROJECT_MARK = '__PROJECT__'; // encodeURIComponent keeps it as it is
const TEXT_MARK = '@@TEXT@@';

const out = { kinds: {}, replyLanguage: {}, interject: interjectNote(TEXT_MARK), interrupted: {}, samples: [] };
// what the transcript says of a turn the server lost with its process (routes/delegate.ts)
for (const lang of ['en', 'zh']) out.interrupted[lang] = (await import(`../../packages/i18n/src/locales/${lang}/prompt.ts`)).default.run.interrupted;
for (const kind of KINDS) {
  out.kinds[kind] = {
    skill: SKILL[kind],
    system: agentSystemText(kind, SKILL_MARK, '', null, '/unused'),
    pageLink: pageLinkNote(PROJECT_MARK, kind) ?? '',
  };
}
for (const lang of ['en', 'zh']) out.replyLanguage[lang] = replyLanguage(lang);

// sample requests whose words Go must reproduce exactly (go/agent_prompt_test.go)
const full = {
  prompt: 'Make the title “bigger”.',
  file: 'slides/a.html',
  pointed: { handle: 'dc3', tag: 'h1', label: 'Hello', snippet: '<h1>Hello</h1>' },
  journal: ['10:00 human edited slides/a.html', '10:01 claude wrote deck.json'],
  attachments: [{ name: 'shot "1".png', path: 'uploads/shot-1.png' }],
  context: '  Playhead at 1.2 s  ',
};
for (const [i, kind] of KINDS.entries()) {
  const req = i % 2 ? { prompt: 'Only a request' } : full;
  const project = i === 4 ? 'my doc (2)' : `demo-${kind}`;
  const dir = `/projects/${project}`;
  const lang = i % 3 === 0 ? 'zh' : 'en';
  out.samples.push({ kind, project, dir, lang, request: req, prompt: agentPromptText(req, kind, dir, replyLanguage(lang), [pageLinkNote(project, kind) ?? '']) });
}

const jsonFile = new URL('../agent.json', import.meta.url);
const text = JSON.stringify(out, null, 2) + '\n';
const stale = [];
if (check) {
  if ((await readFile(jsonFile, 'utf8').catch(() => '')) !== text) stale.push('go/agent.json');
} else await writeFile(jsonFile, text);

// the format references, embedded in the Go module (the module cannot reach ../.claude)
const from = new URL('../../.claude/skills/', import.meta.url).pathname;
const to = new URL('../skills/', import.meta.url).pathname;
const list = async (root) => {
  const files = new Map();
  for (const skill of Object.values(SKILL)) {
    const entries = await readdir(join(root, skill), { recursive: true, withFileTypes: true }).catch(() => []);
    for (const e of entries) if (e.isFile()) {
      const rel = join(e.parentPath ?? e.path, e.name).slice(root.length);
      files.set(rel, await readFile(join(root, rel), 'utf8'));
    }
  }
  return files;
};
const want = await list(from);
if (check) {
  const have = await list(to);
  for (const [rel, content] of want) if (have.get(rel) !== content) stale.push(`go/skills/${rel}`);
  for (const rel of have.keys()) if (!want.has(rel)) stale.push(`go/skills/${rel}`);
} else {
  await rm(to, { recursive: true, force: true });
  for (const [rel, content] of want) {
    await mkdir(dirname(join(to, rel)), { recursive: true });
    await writeFile(join(to, rel), content);
  }
}
if (stale.length) {
  console.error(`Regenerate with node --import tsx go/script/agent.mjs:\n${stale.join('\n')}`);
  process.exit(1);
}
