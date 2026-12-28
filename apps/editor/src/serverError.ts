import { resources } from '@dc/i18n';

type Translate = (key: string, params?: Record<string, unknown>) => string;

const ENGLISH_ERRORS: Record<string, string> = resources.en.translation.errors;

/**
 * What a refusal says to the person. Node answers in words (`error` is already worded in the person's
 * language); a backend that answers with a bare code (Go: `{error: code, code, params?}`) gets the editor's
 * own words for that code from the `errors` area, with the values the server sent. A code the editor has
 * no words for, or one whose words need a value the server left out, is said generically with the code,
 * never as the bare code alone.
 */
export function serverErrorText(body: unknown, fallback: string, tr: Translate): string {
  const { error, code, params } = (body ?? {}) as { error?: unknown; code?: unknown; params?: unknown };
  if (typeof code !== 'string' || !code || (typeof error === 'string' && error !== code)) return fallback;
  const values = params && typeof params === 'object' ? (params as Record<string, unknown>) : {};
  const words = Object.hasOwn(ENGLISH_ERRORS, code) ? ENGLISH_ERRORS[code] : undefined;
  const needs = [...(words ?? '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
  if (words === undefined || needs.some((k) => values[k] === undefined)) return tr('errors.serverCode', { code });
  return tr(`errors.${code}`, values);
}

/** The same error, its message in the person's words (`serverErrorText`); anything else as it was. */
export function wordError(e: unknown, tr: Translate): unknown {
  if (!(e instanceof Error) || !('body' in e)) return e;
  const text = serverErrorText((e as Error & { body: unknown }).body, e.message, tr);
  if (text !== e.message) e.message = text;
  return e;
}
