/**
 * The wire between the two windows of a two-screen presentation (`.design/present.md`):
 * the editor window is the audience screen, a second window is the presenter console,
 * and a BroadcastChannel named by the project carries the slide the audience shows and
 * the console's commands. One project presents at a time, so the name is enough.
 */

export const presentChannel = (project: string): string => `dc.present.${project}`;

export type PresentCmd = 'next' | 'prev' | 'first' | 'last' | 'blank' | 'exit' | 'goto';

/** What the audience window tells the presenter console, and back. */
type PresentMsg =
  /** the editor (audience) window's current slide; the console draws it */
  | { dc: 'present'; type: 'state'; index: number; step: number; total: number; blank: boolean }
  /** the console just opened: the editor re-sends the current state */
  | { dc: 'present'; type: 'hello' }
  /** a console button or key: the editor window applies it (it is the source of truth) */
  | { dc: 'present'; type: 'cmd'; cmd: PresentCmd; n?: number }
  /** Esc in either window ends the presentation and closes the other */
  | { dc: 'present'; type: 'exit' };

export function isPresentMsg(m: unknown): m is PresentMsg {
  return !!m && typeof m === 'object' && (m as { dc?: unknown }).dc === 'present';
}
