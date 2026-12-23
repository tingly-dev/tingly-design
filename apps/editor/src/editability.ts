import { resolveEditability, type Editability, type EditabilityInput } from '@dc/core';
import { host, supports } from './sdk/runtime';
import { route } from './surface';

/**
 * The editability of this window (`.design/editability.md`): what the backend grants and whether this
 * window is a kind preview, plus whatever the caller knows about its own surface (a viewer toggle, an
 * unwritable file, a design system's lock). Every "may this change?" question reads this, not its own
 * spelling.
 */
export function editability(extra: Pick<EditabilityInput, 'viewer' | 'fileWritable' | 'lock'> = {}): Editability {
  return resolveEditability({ canWrite: supports('write'), kindPreview: !host && route.active, ...extra });
}
