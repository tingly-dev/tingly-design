import type { ComponentType } from 'react';
import { IconChartBar, IconFileText, IconMovie, IconPalette, IconPresentation } from '@tabler/icons-react';
import type { ProjectKind } from '@dc/core/kinds';
import { kind as en } from '@dc/i18n/launcher/en';
import { kind as zh } from '@dc/i18n/launcher/zh';
import { kind as ru } from '@dc/i18n/launcher/ru';

export { PROJECT_KINDS, type ProjectKind } from '@dc/core/kinds';

type IconProps = { size: number; className?: string; 'aria-hidden': true };

// A canvas on an easel, distinct from both the slide screen and the dashboard chart.
function CanvasEasel({ size, className, ...props }: IconProps) {
  return <svg {...props} className={className ? `canvas-easel ${className}` : 'canvas-easel'} width={size} height={size}
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="5" width="16" height="11" rx="1" />
    <path d="M12 2v3M3 16h18M9 16l-3 6m9-6 3 6" />
  </svg>;
}

const META = {
  design: { tone: 'blue', icon: CanvasEasel },
  slides: { tone: 'purple', icon: IconPresentation },
  'design-system': { tone: 'teal', icon: IconPalette },
  dashboard: { tone: 'orange', icon: IconChartBar },
  docs: { tone: 'green', icon: IconFileText },
  motion: { tone: 'pink', icon: IconMovie },
} as const satisfies Record<ProjectKind, { tone: string; icon: ComponentType<IconProps> }>;

/** Per-call overrides: a host's wording never changes other surfaces or the global language. */
export function getProjectKindInfo(kind: ProjectKind, options: { locale?: string; label?: string; description?: string } = {}) {
  const locale = options.locale ?? '';
  const copy = (/^zh(?:[-_]|$)/i.test(locale) ? zh : /^ru(?:[-_]|$)/i.test(locale) ? ru : en)[kind];
  return { kind, tone: META[kind].tone, label: options.label ?? copy.name, description: options.description ?? copy.blurb };
}

/** Decorative: the host labels the surrounding button or row. */
export function ProjectKindIcon({ kind, size = 16, className, icon: Custom }: {
  kind: ProjectKind; size?: number; className?: string; icon?: ComponentType<IconProps>;
}) {
  const Icon = Custom ?? META[kind].icon;
  return <Icon size={size} className={className} aria-hidden />;
}
