/**
 * The determinism contract of a seekable effect (`.design/motion-enhancement-2026-12.md` §3.2): a frame
 * is a pure function of time. A `$time` artboard and a hand-written `<x-embed data-seek>` are drawn at
 * any `t` by export, so nothing in them may read a clock, run on its own, or be random without a seed.
 * Pure text in, data out (core carries no wording: a rule id plus the line).
 */
export type TimeRule = 'time-raf' | 'time-timer' | 'time-clock' | 'time-random' | 'time-css-animation';

export interface TimeIssue {
  /** 1-based line in the source linted */
  line: number;
  rule: TimeRule;
}

const RULES: { rule: TimeRule; re: RegExp }[] = [
  { rule: 'time-raf', re: /\brequestAnimationFrame\s*\(|\bcancelAnimationFrame\s*\(/ },
  { rule: 'time-timer', re: /\b(?:setInterval|setTimeout)\s*\(/ },
  { rule: 'time-clock', re: /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\.now\s*\(/ },
  { rule: 'time-random', re: /\bMath\.random\s*\(|\bcrypto\.getRandomValues\s*\(/ },
  // a CSS animation or transition runs on the page's own clock; a `transition: none` is fine
  { rule: 'time-css-animation', re: /(?:^|[;{\s"'])(?:animation|transition)(?:-[a-z-]+)?\s*:[ \t]*(?![ \t])(?!none\b|0s\b|initial\b|unset\b)[^;}"']+|@keyframes\b|\.animate\s*\(/ },
];

/** Comments are blanked (keeping line breaks) so a note that mentions `Date.now()` is not an issue. */
function withoutComments(src: string): string {
  return src
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"\w])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

export function lintTimeSource(src: string): TimeIssue[] {
  const clean = withoutComments(src);
  // an embed that answers `window.seek(t)` draws from t; its frames waited on (`requestAnimationFrame` to
  // let a canvas present) are not a clock, so only a page with no seek of its own is held to that rule
  const seeks = /\bwindow\.seek\s*=/.test(clean);
  const out: TimeIssue[] = [];
  clean.split('\n').forEach((text, i) => {
    for (const { rule, re } of RULES) if (!(seeks && rule === 'time-raf') && re.test(text)) out.push({ line: i + 1, rule });
  });
  return out;
}

/** Whether a board declares `$time`: its `data-props` is JSON, so a key lookup is enough (`"$time"`). */
export function declaresTime(src: string): boolean {
  return /["']\$time["']\s*:/.test(src) || /&quot;\$time&quot;/.test(src);
}

/** English wording for places that carry messages as text (a scene check); the canvas check words the rules in the i18n bundles. */
export const TIME_RULE_TEXT: Record<TimeRule, string> = {
  'time-raf': 'requestAnimationFrame runs on its own clock; a seekable embed is drawn from the time it is given',
  'time-timer': 'setInterval / setTimeout run on their own clock; a seekable embed is drawn from the time it is given',
  'time-clock': 'Date.now / new Date() / performance.now read the clock; use the time the embed is given',
  'time-random': 'Math.random differs on every draw; seed it so every frame is the same',
  'time-css-animation': 'a CSS animation, transition or @keyframes plays on its own clock; compute the value from the time instead',
};
