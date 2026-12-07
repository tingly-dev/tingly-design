/** Small shared formatters for the editor chrome (sizes now; dates only where they are truly the same). */

/** A byte count in the version dialog and the files pane: `512 B`, `12 KB`, `1.4 MB`. */
export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
