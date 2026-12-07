/**
 * The start tag with attributes set, replaced or removed (`null`), an empty value written bare the
 * way the HTML subset writes it (`data-seek`, `hidden`). Shared by the page and deck converters so
 * both edit markup with the same rule.
 */
export function editTag(tag: string, set: Record<string, string | null>): string {
  let out = tag;
  for (const [name, value] of Object.entries(set)) {
    const re = new RegExp(`(\\s)${name}(?=[\\s=/>])(\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'i');
    if (value === null) {
      out = out.replace(re, '');
      continue;
    }
    const written = value === '' ? name : `${name}="${value.replace(/"/g, '&quot;')}"`;
    if (re.test(out)) out = out.replace(re, ` ${written}`);
    else {
      const close = /(\/?>)$/.exec(out);
      out = close ? `${out.slice(0, close.index)} ${written}${close[1]}` : `${out} ${written}`;
    }
  }
  return out;
}

/** Apply start-tag edits from the end of the source so earlier ranges stay valid. */
export function applyTagEdits(source: string, edits: { start: number; end: number; text: string }[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}
