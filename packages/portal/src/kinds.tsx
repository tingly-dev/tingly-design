import { PROJECT_KINDS, getProjectKindInfo } from '@dc/editor-kit/components/ProjectKinds';
import type { ProjectKind } from '@dc/core';

export { ProjectKindIcon as KindIcon } from '@dc/editor-kit/components/ProjectKinds';

/** Launcher order follows the shared vocabulary. Keep the public entries data-only. */
export const KINDS = PROJECT_KINDS.map(kind => ({ kind, tone: getProjectKindInfo(kind).tone }));
export const KIND = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<ProjectKind, (typeof KINDS)[number]>;
