/** What this browser remembers about the launcher; opening a project is the caller's job (`.design/portal-package.md`). */

const RECENT_KEY = 'dc:recent-projects';

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Put a project at the front of "recent", capped at 20; storage can be missing or refuse writes. */
export function rememberOpen(name: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([name, ...readRecent().filter((n) => n !== name)].slice(0, 20)));
  } catch {
    // private mode: nothing to remember
  }
}
