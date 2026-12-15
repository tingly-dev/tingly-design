import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { linkTarget, type NoteEntry, type ProjectCard, type ProjectKind } from '@dc/core';
import { api } from '../../api';
import { goTo } from '../../host';
import { External, Linked } from '../icons';
import { ProjectKindIcon } from '@dc/editor-kit/components/ProjectKinds';

/** The original's `linkKind` words, as this editor's kinds; a whiteboard has no kind here. */
const LINK_KIND: Record<string, ProjectKind> = {
  slides: 'slides',
  motion: 'motion',
  doc: 'docs',
  design: 'design',
  dashboard: 'dashboard',
};

/** One list of projects for every card on the canvas, read when the first card is drawn. */
let projects: Promise<ProjectCard[]> | null = null;
const projectList = () => (projects ??= api.projects().catch(() => [] as ProjectCard[]));
/** A new project made from this canvas is listed at once. */
export const forgetProjects = () => void (projects = null);

/** Open what a link card points at: a project of this editor in this window (the host's navigation), an address in a new tab. */
export function openLink(href: string | undefined): void {
  const to = linkTarget(href);
  if (!to) return;
  if (to.type === 'project') goTo(to.name);
  else window.open(to.url, '_blank', 'noopener,noreferrer');
}

/**
 * A link card's face (.design/canvas-sections.md): the work's icon, its title as the project list names
 * it (the card writes no title of its own) and where it is, with Open. A card whose project is gone says so.
 */
export function LinkCardBody({ note }: { note: NoteEntry }) {
  const { t } = useTranslation();
  const to = linkTarget(note.href);
  const [card, setCard] = useState<ProjectCard | null | undefined>(undefined);
  useEffect(() => {
    if (to?.type !== 'project') return;
    let live = true;
    void projectList().then((l) => live && setCard(l.find((p) => p.name === to.name || p.aliases?.includes(to.name)) ?? null));
    return () => void (live = false);
  }, [to?.type === 'project' ? to.name : '']);

  const kind: ProjectKind | undefined = card?.kind ?? LINK_KIND[note.linkKind ?? ''];
  const title =
    to?.type === 'project' ? (card ? card.title || card.name : card === null ? t('canvas.link.missing', { name: to.name }) : to.name) : to ? new URL(to.url).host : t('canvas.link.broken');
  const where = to?.type === 'project' ? (card ? t(`launcher.kind.${card.kind}.name`) : '') : to?.type === 'url' ? to.url : note.href ?? '';
  return (
    <div className={`linkcard-face${!to || card === null ? ' broken' : ''}`}>
      <span className="ico" aria-hidden="true">
        {kind ? <ProjectKindIcon kind={kind} size={28} /> : <Linked />}
      </span>
      <span className="txt">
        <span className="ttl">{title}</span>
        {where && <span className="sub">{where}</span>}
      </span>
      {to && card !== null && (
        <button
          className="btn sm outline"
          title={t('canvas.link.openHint')}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            openLink(note.href);
          }}
        >
          {t('canvas.link.open')} {to.type === 'url' && <External />}
        </button>
      )}
    </div>
  );
}
