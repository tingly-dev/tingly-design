import { parseDc, type DcDoc } from '@dc/core';

/**
 * Parsed artboard source, cached by content (selectors run on every pan and zoom). In its own
 * module so `pointers.ts` can read a document without importing the store, which imports pointers.
 */
const docCache = new Map<string, DcDoc>();

export function parsed(src: string): DcDoc {
  let d = docCache.get(src);
  if (!d) {
    d = parseDc(src);
    if (docCache.size > 32) docCache.delete(docCache.keys().next().value!);
    docCache.set(src, d);
  }
  return d;
}
