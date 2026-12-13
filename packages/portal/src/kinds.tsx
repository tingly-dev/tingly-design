import { type ComponentType } from 'react';
import { IconChartBar, IconComponents, IconFileText, IconLayoutDashboard, IconMovie, IconPresentation, type IconProps } from '@tabler/icons-react';
import { PROJECT_KINDS, type ProjectKind } from '@dc/core';

const META: Record<ProjectKind, { tone: string; icon: ComponentType<IconProps> }> = {
  design: { tone: 'blue', icon: IconLayoutDashboard },
  slides: { tone: 'purple', icon: IconPresentation },
  'design-system': { tone: 'teal', icon: IconComponents },
  dashboard: { tone: 'orange', icon: IconChartBar },
  docs: { tone: 'green', icon: IconFileText },
  motion: { tone: 'pink', icon: IconMovie },
};

/** Launcher order follows the shared vocabulary. Keep the public entries data-only. */
export const KINDS = PROJECT_KINDS.map(kind => ({ kind, tone: META[kind].tone }));
export const KIND = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<ProjectKind, (typeof KINDS)[number]>;

export function KindIcon({ kind, size = 16 }: { kind: ProjectKind; size?: number }) {
  const I = META[kind].icon;
  return <I size={size} stroke={1.6} aria-hidden="true" />;
}
