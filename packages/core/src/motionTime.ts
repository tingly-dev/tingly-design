/**
 * Parsing a duration written in a motion file (`data-in="400ms"`, `1.5s`). It lives apart from
 * `motion.ts` because `boardEmbed.ts` reads a scene's timing attributes too, and importing the
 * whole motion module from it would make the two import each other.
 */
export function parseTime(v: string | undefined): number | null {
  if (v == null) return null;
  const m = /^(-?\d+(?:\.\d+)?|-?\.\d+)(ms|s)?$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Math.round(m[2] === 'ms' ? n : n * 1000);
}
