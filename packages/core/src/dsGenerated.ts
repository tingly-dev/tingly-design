/**
 * The files a design system's page writes from its sources, in the original Design System
 * type's layout (`.design/design-system-generated.md`): `manifest.json` (v3, the entry point a
 * reader opens first), the `api/` cards (`tokens.md`, `components/<Comp>.md`, `assets/<Group>.md`,
 * `icons.md`) and the README appendix (`## Consuming this system` and `## Index`, both
 * "generated — do not edit"). Pure: the server hands it the files it read and writes what comes
 * back whenever a source changes, never on a generated file's own change.
 *
 * Tingly Design keeps `design-system.json` as the index it edits (title, namespace, libraries,
 * asset-group order, last change); `manifest.json` is written from it for readers that follow
 * the original layout, never read back. Cards and appendix are written for models, so they are
 * English like the other model-facing text.
 */
import {
  DS_INDEX,
  DS_README,
  DS_TOKENS,
  DS_TOKENS_CSS,
  componentNames,
  cssVar,
  parseBundleHeader,
  parseCardMarker,
  sectionFiles,
  type DsColor,
  type DsIndex,
  type DsTokens,
} from './designSystem';

export const DS_MANIFEST = 'manifest.json';
export const DS_API = 'api/';
export const GUIDE_HEADING = '## Consuming this system (generated — do not edit)';
export const INDEX_HEADING = '## Index (generated — do not edit)';
const BEGIN = '<!-- consuming-this-system:begin -->';
const END = '<!-- consuming-this-system:end -->';

/** A path the page writes itself; a change to one never starts another write. */
export function isDsGenerated(path: string): boolean {
  return path === DS_MANIFEST || path === DS_TOKENS_CSS || path.startsWith(DS_API);
}

/** A path whose change can change a generated file (README.md changes only its own appendix, which needs nothing else). */
export function isDsSource(path: string): boolean {
  if (isDsGenerated(path) || path === DS_README) return false;
  return path === DS_TOKENS || path === DS_INDEX || /^(components|assets|fonts)\//.test(path) || (/\.md$/i.test(path) && !/^archived\//.test(path));
}

// ------------------------------------------------------------------ helpers

const STATE_RE = /-(hover|active|pressed|focus|focused|disabled|selected|visited)$/;
const RAMP_RE = /^(.+?)-(\d{2,4})$/;
const cell = (s: string | undefined) => (s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (s: string) => '`' + s.replace(/`/g, '') + '`';
const table = (head: string[], rows: string[][]) =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

/** Colour tokens named `<ramp>-<step>` (three or more with the same ramp) in step order. */
function ramps(colors: DsColor[]): { ramp: string; steps: DsColor[] }[] {
  const by = new Map<string, DsColor[]>();
  for (const c of colors) {
    const m = RAMP_RE.exec(c.name);
    if (m) by.set(m[1], [...(by.get(m[1]) ?? []), c]);
  }
  return [...by.entries()]
    .filter(([, v]) => v.length >= 3)
    .map(([ramp, steps]) => ({ ramp, steps: steps.sort((a, b) => Number(RAMP_RE.exec(a.name)![2]) - Number(RAMP_RE.exec(b.name)![2])) }));
}

/** A Markdown text without its leading `# Title` line. */
const withoutTitle = (md: string) => md.replace(/^\s*#\s[^\n]*\n+/, '');

/** The first sentence of a text (the manifest's `summary`), at most 160 characters. */
export function firstSentence(md: string): string {
  const text = oneLine(
    withoutTitle(md)
      .split(/\n\s*\n/)
      .find((p) => p.trim() && !/^\s*(#|```|~~~|\||<|!\[|[-*+]\s|\d+[.)]\s|>)/.test(p)) ?? '',
  )
    .replace(/[*_`]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const m = /^(.+?[.!?])(\s|$)/.exec(text);
  return clip((m ? m[1] : text).trim(), 160);
}

/** A section's title: its first `#` heading, else its file name. */
export function sectionTitle(path: string, md: string | undefined): string {
  const h = md ? /^\s*#\s+(.+?)\s*#*\s*$/m.exec(md) : null;
  return h ? h[1] : path.replace(/^.*\//, '').replace(/\.md$/i, '');
}

// -------------------------------------------------------------------- props

export interface DsProp {
  name: string;
  type: string;
  required: boolean;
  note?: string;
}

/** The body of `interface <name> … { … }` or `type <name> = { … }` in a .d.ts text, braces balanced, with what it extends. */
function declBody(dts: string, name: string): { body: string; extends: string[] } | null {
  const re = new RegExp(`(?:interface\\s+${name}\\b([^{]*)\\{|type\\s+${name}\\s*=\\s*([^{;]*?)\\{)`, 'g');
  const m = re.exec(dts);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  let quote = '';
  for (; i < dts.length && depth > 0; i++) {
    const c = dts[i];
    if (quote) {
      if (c === quote && dts[i - 1] !== '\\') quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
  }
  if (depth) return null;
  const head = (m[1] ?? m[2] ?? '').replace(/^\s*(<[^>]*>)?\s*extends\s*/, '').replace(/&\s*$/, '');
  return { body: dts.slice(start, i - 1), extends: head.trim() ? head.split(/\s*[,&]\s*/).map((s) => s.trim()).filter(Boolean) : [] };
}

/** Splits a declaration body at its top-level `;` / `,` / newlines into members, each with the doc comment above it. */
function members(body: string): { doc: string; text: string }[] {
  const out: { doc: string; text: string }[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  let doc = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (!quote && depth === 0 && body.startsWith('/*', i)) {
      const end = body.indexOf('*/', i + 2);
      const comment = body.slice(i + 2, end < 0 ? body.length : end);
      if (!cur.trim()) doc = comment;
      i = end < 0 ? body.length : end + 1;
      continue;
    }
    if (!quote && depth === 0 && body.startsWith('//', i)) {
      const end = body.indexOf('\n', i);
      i = end < 0 ? body.length : end;
      if (cur.trim()) out.push({ doc, text: cur }), (cur = ''), (doc = '');
      continue;
    }
    if (quote) {
      if (c === quote && body[i - 1] !== '\\') quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('{([<'.includes(c)) depth++;
    else if ('})]>'.includes(c) && !(c === '>' && body[i - 1] === '=')) depth--;
    else if (depth === 0 && (c === ';' || c === ',' || c === '\n')) {
      if (cur.trim()) out.push({ doc, text: cur }), (cur = ''), (doc = '');
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push({ doc, text: cur });
  return out;
}

const docText = (doc: string) =>
  oneLine(
    doc
      .split('\n')
      .map((l) => l.replace(/^\s*\*\s?/, ''))
      .filter((l) => !/^\s*@/.test(l))
      .join(' '),
  );

/**
 * The props of `<Comp>Props` in a component's types (`components/<Comp>/<Comp>.d.ts` first, then
 * `components/index.d.ts`): name, type, whether it is required, and the doc comment with its
 * `@default`. Types are documentation, never checked; a type this cannot read gives `null`.
 */
export function readProps(comp: string, ...sources: (string | undefined)[]): { props: DsProp[]; extends: string[]; summary?: string } | null {
  for (const dts of sources) {
    if (!dts) continue;
    const name = `${comp}Props`;
    const d = declBody(dts, name);
    if (!d) continue;
    const before = dts.slice(0, dts.search(new RegExp(`(interface|type)\\s+${name}\\b`)));
    const lead = /\/\*\*((?:(?!\*\/)[^])*)\*\/\s*(export\s+)?$/.exec(before);
    const props: DsProp[] = [];
    for (const m of members(d.body)) {
      const r = /^\s*(readonly\s+)?(["']?)([A-Za-z_$][\w$-]*)\2(\?)?\s*:\s*([^]+?)\s*$/.exec(m.text);
      if (!r) continue;
      const def = /@default\s+([^\n*]+)/.exec(m.doc)?.[1]?.trim();
      const note = [docText(m.doc), def ? `default ${code(def)}` : ''].filter(Boolean).join('; ');
      props.push({ name: r[3], type: oneLine(r[5]), required: !r[4], ...(note ? { note } : {}) });
    }
    return { props, extends: d.extends, ...(lead ? { summary: docText(lead[1]) } : {}) };
  }
  return null;
}

/** `IconName` as a union of string literals in the types: the icon names. */
function iconNames(dts: string | undefined): string[] {
  const m = dts ? /type\s+IconName\s*=\s*([^;]+);/.exec(dts) : null;
  return m ? [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]) : [];
}

// ------------------------------------------------------------------- sources

export interface DsSources {
  index: DsIndex;
  /** resolved tokens.json; absent when the system has none */
  tokens?: DsTokens;
  /** text of the files the cards read, by path (README and sections, components/**, assets/<Group>/README.md) */
  text: Record<string, string | undefined>;
  /** every file of the project, binary ones too */
  files: string[];
}

export interface DsComponentInfo {
  name: string;
  group?: string;
  summary?: string;
  page?: boolean;
  subtitle?: string;
  props: DsProp[] | null;
  extends: string[];
  readme?: string;
}

/** The component catalogue with what each one's files say (marker, README, props). */
export function dsComponents(s: Pick<DsSources, 'text' | 'files'>): DsComponentInfo[] {
  const names = componentNames(s.files, s.text['components/bundle.js']);
  return names.map((name) => {
    const marker = parseCardMarker(s.text[`components/${name}/preview.html`] ?? '');
    const readme = s.text[`components/${name}/README.md`];
    const types = readProps(name, s.text[`components/${name}/${name}.d.ts`], s.text['components/index.d.ts']);
    const summary = (readme && firstSentence(readme)) || types?.summary || undefined;
    return {
      name,
      ...(marker.group ? { group: marker.group } : {}),
      ...(summary ? { summary } : {}),
      ...(marker.page ? { page: true } : {}),
      ...(marker.subtitle ? { subtitle: marker.subtitle } : {}),
      props: types?.props ?? null,
      extends: types?.extends ?? [],
      ...(readme ? { readme } : {}),
    };
  });
}

/** Asset groups in display order: the index's order first, then the folders under assets/ (a file directly under assets/ is in "Other"). */
export function dsAssetGroups(index: DsIndex, files: string[]): { name: string; files: string[]; readme?: string }[] {
  const by = new Map<string, string[]>();
  for (const g of index.groups) by.set(g, []);
  for (const f of [...files].sort()) {
    if (!f.startsWith('assets/')) continue;
    const m = /^assets\/([^/]+)\/(.+)$/.exec(f);
    const g = m ? m[1] : 'Other';
    if (m && m[2] === 'README.md') {
      if (!by.has(g)) by.set(g, []);
      continue;
    }
    by.set(g, [...(by.get(g) ?? []), f]);
  }
  return [...by.entries()].map(([name, list]) => {
    const order = (index.assetGroups[name]?.order ?? []).map((n) => `assets/${name}/${n}`);
    const sorted = [...order.filter((p) => list.includes(p)), ...list.filter((p) => !order.includes(p))];
    const readme = files.includes(`assets/${name}/README.md`) ? `assets/${name}/README.md` : undefined;
    return { name, files: sorted, ...(readme ? { readme } : {}) };
  });
}

// --------------------------------------------------------------------- cards

/** `api/tokens.md`: every token, per theme, with its variable. */
export function tokensCard(t: DsTokens): string {
  const first = t.themes[0].id;
  const themed = t.themes.length > 1;
  const out: string[] = ['# Tokens', '', 'Every token of `tokens.json` with its CSS variable and value. Written from `tokens.json` each time it changes: change a value there, never here or in `tokens.css`.', ''];
  if (themed) {
    out.push(
      `Themes: ${t.themes.map((th) => code(th.id)).join(', ')}. ${code(first)} is the default (\`:root\`); for another put \`data-theme="<id>"\` on the element that wraps the page. The tables give each theme's value for the places a variable cannot go.`,
      '',
    );
  }
  if (t.colors.length) {
    const ramped = new Set(ramps(t.colors).flatMap((r) => r.steps.map((s) => s.name)));
    const states = t.colors.filter((c) => !ramped.has(c.name) && STATE_RE.test(c.name));
    const plain = t.colors.filter((c) => !ramped.has(c.name) && !STATE_RE.test(c.name));
    const head = ['token', 'CSS', ...(themed ? t.themes.map((th) => th.name || th.id) : []), 'use'];
    const row = (c: DsColor) => [
      code(c.name),
      code(`var(${cssVar(c.name)}, ${c.values[first]})`),
      ...(themed ? t.themes.map((th) => code(c.values[th.id] ?? c.values[first] ?? '')) : []),
      c.usage ?? '',
    ];
    out.push('## Colours', '');
    out.push(`Write a colour as ${code(`color: var(${cssVar(t.colors[0].name)}, ${t.colors[0].values[first]})`)}: the variable first, the ${code(first)} value as the fallback, both from the same row.`, '');
    if (plain.length) out.push(table(head, plain.map(row)), '');
    if (states.length) out.push('Interaction states:', '', table(head, states.map(row)), '');
    for (const r of ramps(t.colors)) {
      const step = (x: DsColor) => RAMP_RE.exec(x.name)![2];
      const differs = themed && r.steps.some((x) => t.themes.some((th) => x.values[th.id] !== x.values[first]));
      const line = (th: string) => r.steps.map((x) => `${step(x)} ${code(x.values[th] ?? x.values[first] ?? '')}`).join(', ');
      out.push(`Ramp ${code(r.ramp)}, variables ${code(`--${r.ramp.replace(/\./g, '\\.')}-<step>`)}:`, ...(differs ? t.themes.map((th) => `- ${th.name || th.id}: ${line(th.id)}`) : [`- ${line(first)}`]), '');
    }
  }
  const styles = t.groups.flatMap((g) => g.styles.map((s) => ({ s, g })));
  if (styles.length || Object.keys(t.families).length) {
    out.push('## Type', '');
    out.push('Set text in one of the styles below: give the element the class (a style `body` is `class="body"`), or write the values from the Styles table. No literal sizes of your own.', '');
    const fams = Object.entries(t.families);
    if (fams.length) out.push('Families:', '', table(['family', 'CSS variable', 'stack'], fams.map(([k, v]) => [code(k), code(`var(--font-${k})`), code(v)])), '');
    if (styles.length) {
      out.push(
        'Styles:',
        '',
        table(
          ['style', 'CSS', 'family', 'size', 'line height', 'weight', 'italic', 'letter spacing', 'optical size', 'use'],
          styles.map(({ s, g }) => {
            const fam = s.family ?? g.family;
            return [code(s.name), code(`.${s.name.replace(/\./g, '\\.')}`), fam ? code(fam) : '', code(s.fontSize), s.lineHeight ?? '', s.fontWeight ?? '', s.fontStyle === 'italic' ? 'yes' : '', s.letterSpacing ?? '', s.opticalSize ?? '', s.usage ?? ''];
          }),
        ),
        '',
      );
    }
  }
  for (const f of t.others) {
    if (!f.tokens.length) continue;
    const shadow = f.key === 'shadow';
    out.push(`## ${f.title}`, '');
    if (f.note) out.push(f.note, '');
    out.push(
      table(
        ['token', 'CSS', shadow && themed ? `value (${first})` : 'value', 'use'],
        f.tokens.map((x) => [code(x.name), code(`var(${cssVar(x.name)})`), code(shadow ? (x.values?.[first] ?? x.value) : x.value), x.usage ?? '']),
      ),
      '',
    );
  }
  if (t.docStyles.length) {
    out.push(
      '## Document decorations',
      '',
      'A document wearing this system adds these declarations to its elements (it reads them from `tokens.json`, not from any CSS bundle); `{name}` is the colour or length of that name in the theme the document wears.',
      '',
      table(['element', 'declarations'], t.docStyles.map((d) => [code(d.element), code(d.css)])),
      '',
    );
  }
  return out.join('\n');
}

const usesReact = (index: DsIndex) => index.libraries.some((l) => l?.name === 'react');

/** How a component is called in a page that loaded the bundle: JSX with React in `libraries`, else the function call the bundle exports. */
function usage(ns: string, c: DsComponentInfo, react: boolean): string {
  const req = (c.props ?? []).filter((p) => p.required && p.name !== 'children').slice(0, 3);
  const literal = (type: string) => /^\s*("[^"]*"|'[^']*')/.exec(type)?.[1].replace(/'/g, '"');
  const children = (c.props ?? []).some((p) => p.name === 'children');
  if (react) {
    const attrs = req
      .map((p) => {
        const lit = literal(p.type);
        return ' ' + p.name + (lit ? '=' + lit : p.type === 'string' ? '="…"' : p.type === 'number' ? '={0}' : p.type === 'boolean' ? '' : '={…}');
      })
      .join('');
    return children ? `<${ns}.${c.name}${attrs}>…</${ns}.${c.name}>` : `<${ns}.${c.name}${attrs} />`;
  }
  const args = req
    .map((p) => {
      const lit = literal(p.type);
      return `${p.name}: ${lit ?? (p.type === 'string' ? '"…"' : p.type === 'number' ? '0' : p.type === 'boolean' ? 'true' : '…')}`;
    })
    .join(', ');
  return `container.appendChild(${ns}.${c.name}(${args ? `{ ${args} }` : '{}'}));`;
}

/** `api/components/<Comp>.md`: purpose, how to use it, notes from its README and the props table. */
export function componentCard(index: DsIndex, c: DsComponentInfo, hasBundle: boolean, ns = index.namespace): string {
  const out: string[] = [`# ${c.name}`, '', c.summary || `${c.name}.`, ''];
  out.push([c.page ? 'showcase page' : code(`${ns}.${c.name}`), c.group, c.subtitle].filter(Boolean).join(' · '), '');
  out.push('## Use', '');
  if (c.page) out.push('A showcase page, not a component the bundle exports: there is nothing to mount.', '');
  else if (hasBundle) {
    const react = usesReact(index);
    out.push('In a page that loaded `components/bundle.js`' + (react ? ' (after React)' : '') + ':', '', '```' + (react ? 'jsx' : 'js'), usage(ns, c, react), '```', '');
    out.push(
      `On a canvas artboard or a slide, which cannot run the bundle, draw it from its preview (${code(`components/${c.name}/preview.html`)}) with the token values of ${code('api/tokens.md')}.`,
      '',
    );
  } else out.push(`Documentation only: this system ships no ${code('components/bundle.js')} to mount it from. Build to this card${c.readme ? ` and ${code(`components/${c.name}/README.md`)}` : ''}.`, '');
  const notes = c.readme ? oneLine(withoutTitle(c.readme)) : '';
  if (notes.length > 40) out.push('## Notes', '', clip(notes, 900), '');
  if (!(c.page && !c.props)) {
    out.push(`## Props${c.props ? ` (${c.name}Props)` : ''}`, '');
    if (!c.props) out.push(`_No ${code(`${c.name}Props`)} in ${code('components/index.d.ts')}._`, '');
    else if (!c.props.length) out.push(c.extends.length ? `_No props of its own; it takes what ${c.extends.map(code).join(', ')} takes._` : '_No props of its own._', '');
    else {
      out.push(
        table(
          ['prop', 'type', 'note'],
          c.props.map((p) => [code(p.name) + (p.required ? ' *' : ''), code(clip(p.type, 300)), clip(p.note ?? '', 160)]),
        ),
        '',
        '`*` required.',
        '',
      );
      if (c.extends.length) out.push(`_Also accepts: ${c.extends.map(code).join(', ')}._`, '');
    }
  }
  return out.join('\n');
}

/** `api/assets/<Group>.md`: the group's usage notes and its files by path. */
export function assetCard(g: { name: string; files: string[]; readme?: string }, readme: string | undefined): string {
  const out = [`# ${g.name}`, '', `${g.files.length} file${g.files.length === 1 ? '' : 's'} under ${code(`assets/${g.name === 'Other' ? '' : g.name + '/'}`)}. Use each by its path; never redraw one.`, ''];
  if (readme && withoutTitle(readme).trim()) out.push('## Notes', '', withoutTitle(readme).trim(), '');
  if (g.files.length) out.push('## Files', '', ...g.files.map((f) => `- ${code(f)}`), '');
  return out.join('\n');
}

/** `api/icons.md`, when the types name an `IconName` union. */
function iconsCard(ns: string, icon: string, names: string[], react: boolean): string {
  return [
    '# Icons',
    '',
    `${names.length} named glyphs. Never draw an SVG icon the system has.`,
    '',
    '## Use',
    '',
    '```' + (react ? 'jsx' : 'js'),
    react ? `<${ns}.${icon} name="${names[0]}" />` : `container.appendChild(${ns}.${icon}({ name: "${names[0]}" }));`,
    '```',
    '',
    '## Names',
    '',
    [...names].sort().map(code).join(', '),
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ manifest

/** `manifest.json` v3, from the index and the files (the original type's shape; Tingly Design never reads it back). */
export function dsManifest(s: DsSources, comps = dsComponents(s)): string {
  const ns = parseBundleHeader(s.text['components/bundle.js']).namespace || s.index.namespace;
  const sections: Record<string, string> = {};
  for (const f of sectionFiles(s.files)) if (f !== DS_README) sections[f] = sectionTitle(f, s.text[f]);
  const lastChange = s.index.lastChange && typeof s.index.lastChange.by === 'string' && typeof s.index.lastChange.at === 'string' ? s.index.lastChange : undefined;
  const m = {
    manifestVersion: 3,
    name: s.index.title,
    namespace: ns,
    libraries: s.index.libraries.filter((l) => l && typeof l.name === 'string').map((l) => ({ ...l })),
    components: comps.map((c) => ({ name: c.name, ...(c.group ? { group: c.group } : {}), ...(c.summary ? { summary: c.summary } : {}), ...(c.page ? { page: true } : {}) })),
    ...(lastChange ? { lastChange } : {}),
    assetGroups: dsAssetGroups(s.index, s.files).map((g) => {
      const meta = s.index.assetGroups[g.name];
      return { name: g.name, ...(meta?.tile ? { tile: meta.tile } : {}), ...(meta?.order?.length ? { order: meta.order } : {}) };
    }),
    ...(Object.keys(sections).length ? { sections } : {}),
  };
  return JSON.stringify(m, null, 2) + '\n';
}

// ------------------------------------------------------------------ appendix

interface Card {
  path: string;
  purpose: string;
}

/** The README appendix (markers included): `## Consuming this system` then `## Index`. */
function appendix(s: DsSources, comps: DsComponentInfo[], cards: { tokens?: Card; icons?: Card; assets: Card[]; components: Card[] }): string {
  const t = s.tokens;
  const ns = parseBundleHeader(s.text['components/bundle.js']).namespace || s.index.namespace;
  const hasBundle = s.files.includes('components/bundle.js');
  const hasCss = s.files.includes('components/bundle.css');
  const libs = s.index.libraries.filter((l) => l && typeof l.name === 'string');
  const out: string[] = [BEGIN, '---', '', GUIDE_HEADING, ''];
  const live = comps.filter((c) => !c.page);
  if (hasBundle && live.length) {
    out.push(
      `${code('components/bundle.js')} defines ${code(`window.${ns}`)} (${live.length} component${live.length === 1 ? '' : 's'})${hasCss ? `; ${code('components/bundle.css')} is its stylesheet` : ''}${t ? `; ${code(DS_TOKENS_CSS)} is every token as a CSS variable plus ${code('@font-face')} for the fonts` : ''}.${libs.length ? ` The bundle needs ${libs.map((l) => code(`${l.name}@${l.version}`)).join(', ')}, loaded before it.` : ''} Build any UI from these components; never hand-build a control the system provides.`,
      '',
    );
  } else if (comps.length) {
    out.push(`${comps.length} component${comps.length === 1 ? ' is' : 's are'} documented without a runnable ${code('components/bundle.js')}: read each one's card and build to it.`, '');
  } else if (t) {
    out.push('This system ships tokens' + (cards.assets.length ? ' and assets' : '') + ', no components: take colours, type and fonts from the tokens card for any page, deck or canvas.', '');
  } else out.push('This system has no readable tokens and no components yet: the text above is the whole guide.', '');

  const sheets = [t ? code(DS_TOKENS_CSS) : '', hasCss ? code('components/bundle.css') : ''].filter(Boolean);
  out.push(
    `- **Standalone page:** link ${sheets.length ? sheets.join(' then ') : 'nothing'}${hasBundle ? `, then load ${libs.length ? 'the libraries and ' : ''}${code('components/bundle.js')} as a classic script` : ''} (paths from the page to this system's folder).${t && t.themes.length > 1 ? ` ${code(t.themes[0].id)} is the default theme; \`data-theme="<id>"\` on the wrapping element picks another (${t.themes.map((th) => code(th.id)).join(', ')}).` : ''}`,
    `- **Design canvas:** install this system from the canvas's Theme panel (it is copied to ${code('ds/<folder>/')}). An artboard loads only inline styles and Google Fonts and cannot run the bundle: write each value from ${code('api/tokens.md')}, or copy the \`:root { … }\` blocks of ${code(DS_TOKENS_CSS)} into the artboard's \`<helmet><style>\` to keep the variables; draw a component from its preview's markup.`,
    `- **Slides deck:** install it the same way; a slide takes the token values (not \`var()\`) and the fonts below.`,
    `- **Document:** a doc wears this system from its Theme menu and reads ${code(DS_TOKENS)} only (colours, type and the \`doc\` family); nothing to copy.`,
    '',
  );
  if (t && (t.fonts.length || t.hosted.length || Object.keys(t.families).length)) {
    const rows: string[][] = [];
    const seen = new Set<string>();
    for (const f of t.fonts) {
      if (seen.has(f.family)) continue;
      seen.add(f.family);
      const files = t.fonts.filter((x) => x.family === f.family).map((x) => code(x.file));
      rows.push([code(f.family), `files ${files.join(', ')}${files.some((x) => /\.ttc`$/i.test(x)) ? ' (a .ttc collection is kept as a file; browsers do not load it in `@font-face`)' : ''}; ${code(DS_TOKENS_CSS)} declares the faces`]);
    }
    for (const h of t.hosted) if (!seen.has(h.family)) seen.add(h.family), rows.push([code(h.family), `Google Fonts (${h.href}), loaded by ${code(DS_TOKENS_CSS)}`]);
    for (const [k, v] of Object.entries(t.families)) {
      const name = /^\s*["']?([^"',]+)/.exec(v)?.[1]?.trim();
      if (name && !seen.has(name)) seen.add(name), rows.push([code(name), `not shipped: the stack ${code(`--font-${k}`)} falls back to ${code(v.split(',').slice(1).join(',').trim() || 'the browser default')}`]);
    }
    if (rows.length) out.push('**Fonts.**', '', table(['family', 'how to fetch it'], rows), '');
  }
  const readFirst = [cards.tokens ? code(cards.tokens.path) : '', cards.components.length ? `${code('api/components/<Comp>.md')} for a component` : '', cards.assets.length ? `${code('api/assets/<Group>.md')} for an asset group` : '', cards.icons ? code(cards.icons.path) : ''].filter(Boolean);
  if (readFirst.length) out.push(`**Read, per thing:** ${readFirst.join('; ')}. After this README, read the cards you need together; none depends on another.`, '');
  out.push(
    `**Two rules.** Before you use a thing (a component, a token, an icon, an asset) read its card from the index below; a value you did not read from a card is a guess. ${[t ? code(DS_TOKENS) : '', code(DS_MANIFEST), s.files.includes('components/index.d.ts') ? code('components/index.d.ts') : '', code(DS_INDEX)].filter(Boolean).join(', ')} are sources for tools: hand them over by path, never copy their text.`,
    '',
  );

  out.push(INDEX_HEADING, '');
  const line = (c: Card) => `- ${code(c.path)}: ${c.purpose}`;
  if (cards.tokens) out.push('**Tokens**', '', line(cards.tokens), '');
  if (cards.icons || cards.assets.length) out.push('**Icons and assets**', '', ...[...(cards.icons ? [cards.icons] : []), ...cards.assets].map(line), '');
  const sections = sectionFiles(s.files).filter((f) => f !== DS_README);
  if (sections.length) out.push('**Guidelines** (the rest of this brand book, a file each)', '', ...sections.map((f) => `- ${code(f)}: ${sectionTitle(f, s.text[f])}`), '');
  if (comps.length) {
    const pages = comps.filter((c) => c.page).length;
    out.push(`**Components** (${code('api/components/<Comp>.md')}, ${comps.length}${pages ? `; ${pages} of them showcase pages` : ''})`, '');
    const groups = new Map<string, DsComponentInfo[]>();
    for (const c of comps) groups.set(c.group ?? '', [...(groups.get(c.group ?? '') ?? []), c]);
    for (const [g, list] of groups) out.push('- ' + (g ? `**${g}**: ` : '') + list.map((c) => `${code(c.name)}${c.page ? ' (showcase page)' : ''}: ${(c.summary || c.name).replace(/\.+$/, '')}`).join(' · '));
    out.push('');
  }
  if (!cards.tokens && !cards.assets.length && !comps.length) out.push('No cards: this system has no tokens, components or assets yet.', '');
  out.push(END);
  return out.join('\n');
}

/**
 * Every generated file of a system: `manifest.json` and the `api/` cards by path, and the README
 * appendix (`guide`, to splice in with `withConsumingGuide`). A path not in `files` that sits under
 * `api/` is stale and goes.
 */
export function dsGenerated(s: DsSources): { files: Record<string, string>; guide: string } {
  const comps = dsComponents(s);
  const ns = parseBundleHeader(s.text['components/bundle.js']).namespace || s.index.namespace;
  const hasBundle = s.files.includes('components/bundle.js');
  const react = usesReact(s.index);
  const files: Record<string, string> = {};
  const cards: { tokens?: Card; icons?: Card; assets: Card[]; components: Card[] } = { assets: [], components: [] };
  if (s.tokens) {
    files['api/tokens.md'] = tokensCard(s.tokens);
    const t = s.tokens;
    const n = t.colors.length + t.groups.reduce((a, g) => a + g.styles.length, 0) + t.others.reduce((a, f) => a + f.tokens.length, 0);
    cards.tokens = { path: 'api/tokens.md', purpose: `every token per theme with its variable (${n} tokens${t.themes.length > 1 ? `, ${t.themes.length} themes` : ''}).` };
  }
  const icons = iconNames(s.text['components/index.d.ts']);
  if (icons.length) {
    const icon = comps.find((c) => /^Icon$/.test(c.name))?.name ?? 'Icon';
    files['api/icons.md'] = iconsCard(ns, icon, icons, react);
    cards.icons = { path: 'api/icons.md', purpose: `${icons.length} icon names for ${code(icon)}.` };
  }
  for (const g of dsAssetGroups(s.index, s.files)) {
    const path = `api/assets/${g.name}.md`;
    files[path] = assetCard(g, g.readme ? s.text[g.readme] : undefined);
    const note = g.readme ? firstSentence(s.text[g.readme] ?? '') : '';
    cards.assets.push({ path, purpose: `${g.files.length} file${g.files.length === 1 ? '' : 's'}${note ? `; ${note.replace(/\.+$/, '')}` : ''}.` });
  }
  for (const c of comps) {
    const path = `api/components/${c.name}.md`;
    files[path] = componentCard(s.index, c, hasBundle, ns);
    cards.components.push({ path, purpose: c.summary || c.name });
  }
  files[DS_MANIFEST] = dsManifest(s, comps);
  return { files, guide: appendix(s, comps, cards) };
}

/** The text files `dsGenerated` reads besides tokens.json and the index. */
export function dsGeneratedReads(files: string[]): string[] {
  return files.filter(
    (f) =>
      f === 'components/bundle.js' ||
      f === 'components/index.d.ts' ||
      /^components\/[A-Za-z_$][\w$]*\/(preview\.html|README\.md|[A-Za-z_$][\w$]*\.d\.ts)$/.test(f) ||
      /^assets\/[^/]+\/README\.md$/.test(f) ||
      (sectionFiles(files).includes(f) && f !== DS_README),
  );
}

// ----------------------------------------------------------- README splice

/** `readme` without the generated appendix (whatever sits between its markers, markers included), and whether it had one. */
export function withoutConsumingGuide(readme: string): { text: string; had: boolean } {
  const b = readme.lastIndexOf(END);
  const a = b >= 0 ? readme.lastIndexOf(BEGIN, b) : -1;
  if (a < 0) return { text: readme, had: false };
  return { text: (readme.slice(0, a) + readme.slice(b + END.length)).replace(/\s*$/, '\n'), had: true };
}

/** `readme` with the appendix replaced (between its markers) or appended; unchanged text keeps its bytes. */
export function withConsumingGuide(readme: string, guide: string): string {
  // the appendix is the last thing in the file: a marker quoted in the brand book above it is not the one
  const b = readme.lastIndexOf(END);
  const a = b >= 0 ? readme.lastIndexOf(BEGIN, b) : -1;
  if (a >= 0) return readme.slice(0, a) + guide + readme.slice(b + END.length);
  return readme.replace(/\s*$/, '') + '\n\n' + guide + '\n';
}

/**
 * `readme` without the sections the original Design System page generates at its end
 * (from `## Consuming this system` or any heading ending “— do not edit)” to the end, its
 * `## Index` included, with the `---` rule above), so a system brought in from Claude keeps one
 * appendix, ours, which is rebuilt from the files. The author's text above them, and a
 * migration's “## Moved to Claude” note, are kept.
 */
export function withoutOriginalAppendix(readme: string): string {
  const { text } = withoutConsumingGuide(readme);
  const lines = text.split('\n');
  let fence = false;
  let cut = -1;
  for (const [i, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    if (/^##\s+(Consuming this system\b.*|.*—\s*do not edit\)\s*)$/.test(line)) {
      cut = i;
      break;
    }
  }
  if (cut < 0) return readme;
  let from = cut;
  while (from > 0 && /^\s*(---+|\*\*\*+)?\s*$/.test(lines[from - 1])) from--;
  return lines.slice(0, from).join('\n').replace(/\s*$/, '\n');
}
