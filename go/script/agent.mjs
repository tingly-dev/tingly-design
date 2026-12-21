// The Go backend's agent: its format references, and samples of what core says for a Go run.
//   node --import tsx go/script/agent.mjs          (from the repository root)
//   node --import tsx go/script/agent.mjs --check  (fails when go/skills/ or go/testdata/agent.json is stale)
// The prompts are core's agentBrief and the turn's rules core's AgentSession; Go runs both in Goja
// (go/core.js), so this only copies the skills the module cannot reach and records Node's answers
// that go/agent_prompt_test.go must match (.design/go-agent.md).
import { readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';

const check = process.argv.includes('--check');
const { agentBrief, agentSkillName, replyLanguageLine } = await import('../../packages/core/src/agentBrief.ts');
const { modelLanguageName } = await import('../../packages/i18n/src/languages.ts');

const KINDS = ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'];
const stale = [];

// what core briefs a Go run with (no command line, no image generation, no scripts): Go's Goja copy must say the same
const full = {
  prompt: 'Make the title “bigger”.',
  file: 'slides/a.html',
  pointed: { handle: 'dc3', tag: 'h1', label: 'Hello', snippet: '<h1>Hello</h1>' },
  journal: ['10:00 human edited slides/a.html', '10:01 claude wrote deck.json'],
  attachments: [{ name: 'shot "1".png', path: 'uploads/shot-1.png' }],
  context: '  Playhead at 1.2 s  ',
};
const samples = [];
for (const [i, kind] of KINDS.entries()) {
  const ask = i % 2 ? { prompt: 'Only a request' } : full;
  const project = i === 4 ? 'my doc (2)' : `demo-${kind}`;
  const dir = `/projects/${project}`;
  const lang = i % 3 === 0 ? 'zh' : 'en';
  const skillFile = '/skills/.claude/skills/@@SKILL@@/SKILL.md';
  const brief = agentBrief({ kind, project, dir, absProject: dir, skillFile: skillFile.replace('@@SKILL@@', agentSkillName(kind)), ask, replyLanguage: replyLanguageLine(modelLanguageName(lang)), kindTools: false, newProject: false, images: false, cli: null, readDirs: ['/skills/.claude/skills'], denyDirs: ['/skills/.claude/skills'] });
  samples.push({ kind, project, dir, lang, skillFile, ask, skill: agentSkillName(kind), brief });
}
const interrupted = {};
for (const lang of ['en', 'zh']) interrupted[lang] = (await import(`../../packages/i18n/src/locales/${lang}/prompt.ts`)).default.run.interrupted;
const jsonFile = new URL('../testdata/agent.json', import.meta.url);
const text = JSON.stringify({ samples, interrupted }, null, 1) + '\n';
if (check) {
  if ((await readFile(jsonFile, 'utf8').catch(() => '')) !== text) stale.push('go/testdata/agent.json');
} else await writeFile(jsonFile, text);

// the format references, embedded in the Go module (the module cannot reach ../.claude)
const from = new URL('../../.claude/skills/', import.meta.url).pathname;
const to = new URL('../skills/', import.meta.url).pathname;
const list = async (root) => {
  const files = new Map();
  for (const kind of KINDS) {
    const skill = agentSkillName(kind);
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
