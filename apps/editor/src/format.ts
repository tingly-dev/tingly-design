/** Small shared formatters for the editor chrome (sizes and the dates that are truly the same everywhere). */

/** A byte count in the version dialog and the files pane: `512 B`, `12 KB`, `1.4 MB`. */
export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** A full date and time in the version dialog: `Dec 7, 2026, 10:04 AM`. */
export function fmtDateTime(at: string | number, locale: string): string {
  return new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A date without the time, where a copy or a freeze was made: `Dec 7, 2026`. */
export function fmtDate(at: string | number, locale: string): string {
  return new Date(at).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** A compact date and time in comments and journal rows: `12/7, 10:04`. */
export function fmtShortDateTime(at: string | number | Date, locale: string): string {
  return new Date(at).toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

