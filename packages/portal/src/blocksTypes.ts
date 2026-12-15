import type { ComponentType, ReactNode } from 'react';
import type { ProjectCard } from '@dc/core';

/** The parts a project's ⋯ menu is drawn with: the editor's MUI menu in the launcher, a dependency-free one in the SDK. */
export interface MenuKit {
  Menu: ComponentType<{ x: number; y: number; onClose: () => void; children: ReactNode; label: string; align?: 'left' | 'right' }>;
  MenuItem: ComponentType<{ label?: ReactNode; icon?: ReactNode; onSelect?: () => void; disabled?: boolean; danger?: boolean; checked?: boolean }>;
  MenuDivider: ComponentType;
}

/** What a card or row needs from whoever shows it; nothing here is a global store. */
export interface ProjectHost {
  open: (name: string) => void;
  /** a preview is drawn only when the surface supplies one */
  renderPreview?: (project: ProjectCard, width: number) => ReactNode;
  /** whether this project's ⋯ has anything in it */
  hasMenu: (project: ProjectCard) => boolean;
}
