import type { ProjectPreview } from '@dc/core';

export function BoardMap({ boards, compact }: { compact?: boolean; boards: { x: number; y: number; w: number; h: number; title: string }[] }) {
  const x0 = Math.min(...boards.map((b) => b.x));
  const y0 = Math.min(...boards.map((b) => b.y));
  const x1 = Math.max(...boards.map((b) => b.x + b.w));
  const y1 = Math.max(...boards.map((b) => b.y + b.h));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.06;
  return (
    <svg className={compact ? undefined : "lp-mini"} style={compact ? { width: "90%", height: "90%", fill: "currentColor", opacity: 0.45 } : undefined} viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {boards.map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={(x1 - x0) / 120} />
      ))}
    </svg>
  );
}

export function DatasetLine({ compact }: { compact?: boolean }) {
  return (
    <svg style={compact ? { width: '100%', height: 36, fill: 'none', stroke: 'currentColor' } : undefined} viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 30 L12 26 L24 28 L36 20 L48 22 L60 14 L72 17 L84 9 L96 12 L108 5 L120 7" />
    </svg>
  );
}

export function Outline({ p, compact }: { compact?: boolean; p: Extract<ProjectPreview, { kind: 'docs' }> }) {
  return (
    <ul style={compact ? { listStyle: 'none', padding: 0, margin: 0, fontWeight: 600 } : undefined}>
      {p.tabs.map((tab, i) => (
        <li key={i} style={{ paddingLeft: tab.depth * 10 }}>
          {tab.title}
        </li>
      ))}
    </ul>
  );
}
