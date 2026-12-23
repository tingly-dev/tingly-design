import type { LookData } from './looks.types';

/**
 * The WeChat look's variants: the eight styles of vscode-wechat-md (the maintainer's own plugin) as plain design systems
 * that declare `"platform": "wechat"` (`.design/platform-profile.md`). Each is the default WeChat look with its palette,
 * heading sizes and heading dressing changed; `PLATFORMS.wechat` is checked against every one in looks.test.ts, so a
 * variant that the platform would draw badly (low contrast, gradients, a code block with unreadable text) does not ship.
 *
 * Where the plugin's value failed the profile it was adjusted, and the adjustment is written next to it:
 * - contrast: an accent used as text (links, coloured headings) was darkened until it read 4.5:1 on the page; the original
 *   hue stays as the quote bar and decoration where it is not text.
 * - translucent grounds (`rgba(...)` heading backgrounds) became the solid colour they look like on the page, because the
 *   platform's dark mode inverts a translucent ground unpredictably.
 * - a dark code block under dark-on-light text became a light one (a doc's code text has one colour for both).
 */
interface Variant {
  id: string;
  page: string;
  ink: string;
  muted: string;
  accent: string;
  /** coloured text: links and the second/third-level headings; the accent itself where that reads, else a darker step of it */
  textAccent: string;
  heading: string;
  quoteBg: string;
  codeBg: string;
  codeInk: string;
  line: string;
  /** sizes of h1..h3 and the decoration of the headings (CSS declarations with `{alias}`es) */
  sizes?: [number, number, number];
  weight?: number;
  decor?: Partial<Record<'h1' | 'h2' | 'h3', string>>;
  body?: number;
  line_?: number;
  dark?: boolean;
  /** the second heading colour for h3 */
  h3?: string;
}

const VARIANTS: Variant[] = [
  {
    id: 'wechat-elegant',
    page: '#fffef9', ink: '#2c2c2c', muted: '#5c5446', accent: '#8b7355', textAccent: '#7a6347', heading: '#1c1c1c',
    quoteBg: '#f6f1e7', codeBg: '#f3efe6', codeInk: '#7a6347', line: '#e4dccb',
    sizes: [26, 22, 18], weight: 600,
    decor: { h2: 'color: {doc-link}' },
  },
  {
    id: 'wechat-modern',
    page: '#f8fafc', ink: '#1f2937', muted: '#475569', accent: '#2563eb', textAccent: '#2563eb', heading: '#111827',
    quoteBg: '#eef2ff', codeBg: '#e8eef7', codeInk: '#1d4ed8', line: '#d9e2ef',
    sizes: [28, 24, 20], weight: 800,
    decor: { h2: 'color: {doc-link}; background-color: #eef3fe; padding: 6px 12px; border-radius: 6px' },
  },
  {
    id: 'wechat-minimal',
    page: '#ffffff', ink: '#374151', muted: '#4b5563', accent: '#6b7280', textAccent: '#4b5563', heading: '#111827',
    quoteBg: '#f9fafb', codeBg: '#f3f4f6', codeInk: '#374151', line: '#e5e7eb',
    sizes: [24, 20, 18],
  },
  {
    id: 'wechat-tech',
    page: '#111827', ink: '#e5e7eb', muted: '#cbd5e1', accent: '#8b5cf6', textAccent: '#a78bfa', heading: '#f9fafb',
    quoteBg: '#1f2937', codeBg: '#1f2937', codeInk: '#c4b5fd', line: '#374151',
    sizes: [24, 20, 18], body: 15, dark: true,
    decor: { h2: 'color: {doc-link}', h3: 'color: #c4b5fd' },
  },
  {
    id: 'wechat-claude',
    page: '#faf9f5', ink: '#3d3929', muted: '#5f5a47', accent: '#d97757', textAccent: '#a84e2e', heading: '#3d3929',
    quoteBg: '#f1efe6', codeBg: '#f0eee5', codeInk: '#a84e2e', line: '#e3e0d3',
    sizes: [24, 20, 18],
    decor: { h2: 'color: {doc-link}; background-color: #f5e6dd; padding: 4px 10px; border-radius: 4px', h3: 'color: {doc-link}' },
  },
  {
    id: 'wechat-pikachu',
    page: '#fffdf3', ink: '#2b2b2b', muted: '#5b5547', accent: '#ee1c25', textAccent: '#cf0f18', heading: '#2b2b2b',
    quoteBg: '#fff6d8', codeBg: '#fff3cc', codeInk: '#cf0f18', line: '#f0e3b2',
    sizes: [24, 20, 18],
    decor: { h2: 'color: {doc-link}; background-color: #ffe98a; padding: 4px 10px; border-radius: 4px', h3: 'color: #a85800' },
  },
  {
    id: 'wechat-blue',
    page: '#ffffff', ink: '#2c3e50', muted: '#4a5b6c', accent: '#0066cc', textAccent: '#0066cc', heading: '#003366',
    quoteBg: '#e8f4fd', codeBg: '#f0f7ff', codeInk: '#0052a3', line: '#d3e3f3',
    sizes: [28, 24, 20], weight: 700, line_: 1.75,
    decor: { h1: 'background-color: #e8f4fd; padding: 12px 16px; border-radius: 6px', h2: 'color: #004080', h3: 'color: #0052a3' },
  },
];

/** The variants as looks, each the base WeChat look with its changes. */
export function wechatVariants(base: LookData): LookData[] {
  return VARIANTS.map((v) => {
    const doc = base.doc!;
    return {
      ...base,
      id: v.id,
      dark: !!v.dark,
      colors: {
        ...base.colors,
        surface: v.page, 'surface-soft': v.quoteBg, 'surface-raised': v.codeBg, 'surface-raised-2': v.quoteBg,
        line: v.line, 'line-strong': v.line, ink: v.ink, 'ink-muted': v.muted, 'ink-faint': v.muted,
        accent: v.accent, 'accent-2': v.textAccent, 'on-accent': v.id === 'wechat-claude' ? '#2b1208' : '#ffffff',
      },
      doc: {
        ...doc,
        colors: {
          'doc-heading': v.heading,
          'doc-link': v.textAccent,
          'doc-quote-bar': v.accent,
          'doc-quote-bg': v.quoteBg,
          'doc-code-bg': v.codeBg,
          'doc-code-ink': v.codeInk,
          'doc-table-head': v.codeBg,
          'doc-rule': v.line,
        },
        styles: doc.styles.map((s) => {
          const i = ['doc-h1', 'doc-h2', 'doc-h3'].indexOf(s.name);
          return {
            ...s,
            ...(i >= 0 && v.sizes ? { size: v.sizes[i] } : {}),
            ...(s.name.startsWith('doc-h') && v.weight ? { weight: v.weight } : {}),
            ...(s.name === 'doc-body' ? { ...(v.body ? { size: v.body } : {}), ...(v.line_ ? { line: v.line_ } : {}) } : {}),
          };
        }),
        // the base look's picture frame stays; the heading bar is the default's and a variant dresses its headings its own way
        decor: { ...(v.decor ?? {}), img: doc.decor?.img },
      },
    };
  });
}
