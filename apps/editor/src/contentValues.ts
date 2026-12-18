import { useMemo } from 'react';
import { CONTENT_FILE, contentValues, parseContent, stringifyContent } from '@dc/core';
import { edit } from './editEngine';
import { supports } from './sdk/runtime';
import { display, useStore, type State } from './store';

/**
 * An adopted work's words and values by key, in its source language, for the frames that draw it
 * (`.design/content-i18n.md` §13). Undefined for a single-language work, which has no content.json:
 * its pages are drawn as written and nothing about content.json reaches a frame.
 */
export function contentValuesOf(s: State): Record<string, unknown> | undefined {
  const text = display(s, CONTENT_FILE);
  return text === undefined ? undefined : contentValues(parseContent(text));
}

/** The same, kept as one object while content.json does not change, so frames redraw only when it does. */
export function useContentValues(): Record<string, unknown> | undefined {
  const text = useStore((s) => display(s, CONTENT_FILE));
  return useMemo(() => (text === undefined ? undefined : contentValues(parseContent(text))), [text]);
}

/** content.json's text, for a player that takes the work's files (the motion player). */
export function useContentText(): string | undefined {
  return useStore((s) => display(s, CONTENT_FILE));
}

/** Can this editor write an adopted work's content.json: the backend keeps the file and takes writes. */
export function canWriteContent(): boolean {
  return supports('content') && supports('write');
}

/** The key an element's words come from in an adopted work, if any. */
export function boundKey(el: { attrs: { name: string; value: string }[] } | undefined): string | null {
  return el?.attrs.find((a) => a.name === 'data-t')?.value ?? null;
}

/**
 * Words retyped on the stage of an element bound to a key: they go to content.json (the source
 * language's field), not into the page, which only names the key. One undo step like any edit.
 */
export function retypeKey(key: string, text: string): void {
  if (!canWriteContent()) return;
  const html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\r?\n/g, '<br>');
  edit(
    CONTENT_FILE,
    (cur) => {
      const doc = parseContent(cur);
      const e = { ...(doc.keys[key] ?? {}) };
      if ('value' in e && !(doc.source in e)) e.value = html;
      else e[doc.source] = html;
      doc.keys[key] = e;
      return stringifyContent(doc);
    },
    { actor: 'human', summary: `${key} → ${JSON.stringify(html)}` },
  );
}
