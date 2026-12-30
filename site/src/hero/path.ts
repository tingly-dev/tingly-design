// The point a fraction `t` of the way along a polyline (the design hero's
// message travels its route). Ported from Tingly Box's homepage
// (homepage/src/hero/layout.ts, ef996d0ba).
export type Point = [number, number];

function length(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return total;
}

export function along(points: Point[], t: number): Point {
  let left = Math.max(0, Math.min(1, t)) * length(points);
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (left <= seg || i === points.length - 1) {
      const k = seg === 0 ? 0 : Math.min(1, left / seg);
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
    left -= seg;
  }
  return points[points.length - 1];
}
