/**
 * An adopted work's words and values by key (content.json, resolved in the language shown), handed
 * over with each render (`.design/content-i18n.md` §13). A single-language work has none, and every
 * page is drawn as written.
 */
let values: Record<string, unknown> = {};

export function setContentValues(v: Record<string, unknown> | undefined): void {
  values = v ?? {};
}

export function contentValuesNow(): Record<string, unknown> {
  return values;
}

/** `{"key": "a.b"}` in data-props: the value is the key's; anything else is itself. */
export function keyed(v: unknown): unknown {
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { key?: unknown }).key === 'string' ? values[(v as { key: string }).key] : v;
}
