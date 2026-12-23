// Regenerate trusted blank files: node --import tsx go/script/blank.mjs
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'blank-'));
process.env.DC_PROJECTS = root;
try {
  const { createProject } = await import('../../apps/server/src/store/create.ts');
  const titles = {};
  for (const lang of ['en', 'zh']) {
    const app = (await import(`../../packages/i18n/src/locales/${lang}/app.ts`)).default;
    if (!app.duplicateProjectTitle) throw new Error('Missing app.duplicateProjectTitle');
    titles[lang] = app.duplicateProjectTitle;
  }
  const titleFile = new URL('../copy_titles.json', import.meta.url);
  const titleText = JSON.stringify(titles, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (await readFile(titleFile, 'utf8') !== titleText) throw new Error('Regenerate Go project titles');
  } else await writeFile(titleFile, titleText);
  // the size model (core boardSizes.ts), which Go checks a new project's size against
  const core = await import('../../packages/core/src/boardSizes.ts');
  const sizes = {
    min: core.SIZE_RANGE.min,
    max: core.SIZE_RANGE.max,
    kinds: Object.fromEntries(Object.entries(core.KIND_SIZE).filter(([, v]) => v)),
    motionFormats: core.MOTION_FORMAT_NAMES,
  };
  const sizesFile = new URL('../sizes.json', import.meta.url);
  const sizesText = JSON.stringify(sizes, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (await readFile(sizesFile, 'utf8') !== sizesText) throw new Error('Regenerate Go sizes: node --import tsx go/script/blank.mjs');
  } else await writeFile(sizesFile, sizesText);
  // the names of "which files are the project's" (core projectFiles.ts), which Go's walks read
  const rulesFile = new URL('../project_rules.json', import.meta.url);
  const rulesText = JSON.stringify((await import('../../packages/core/src/projectFiles.ts')).projectFileRules(), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (await readFile(rulesFile, 'utf8') !== rulesText) throw new Error('Regenerate Go project rules: node --import tsx go/script/blank.mjs');
  } else await writeFile(rulesFile, rulesText);
  const seeds = {};
  for (const kind of ['design', 'slides', 'motion', 'docs', 'dashboard', 'design-system']) {
    const files = seeds[kind] = {};
    for (const lang of ['en', 'zh']) {
      const name = `${kind}-${lang}`;
      await createProject(name, 'BlankSeed', kind, lang);
      const dir = join(root, name);
      const entries = await readdir(dir, { recursive: true, withFileTypes: true });
      for (const entry of entries.filter(e => e.isFile()).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
        const path = join(entry.parentPath, entry.name);
        const rel = path.slice(dir.length+1).replaceAll('\\', '/');
        const text = (await readFile(path, 'utf8')).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'SeedTime')
          .replace('"namespace": "BlankSeed"', '"namespace": "SeedNamespace"');
        if (lang === 'en') files[rel] = { en: text };
        else if (text !== files[rel].en) files[rel].zh = text;
      }
    }
  }
  if (process.argv.includes('--check')) {
    for (const kind of Object.keys(seeds)) {
      await createProject(kind, 'R&D <Demo> 42', kind, 'zh', {size: [720, 1280]});
    }
    execFileSync('go', ['test', '-C', 'go', '-count=1', '-run', '^TestNodeBlanks$'], {
      stdio: 'inherit', env: {...process.env, TD_BLANK_REFERENCE: root},
    });
  } else await writeFile(new URL('../blank.json', import.meta.url), JSON.stringify(seeds, null, 2)+'\n');
} finally {
  await rm(root, { recursive: true, force: true });
}
