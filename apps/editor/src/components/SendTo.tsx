import { useState } from 'react';
import { linkCardSpot, projectHref, uniqueNoteId, type PageKind } from '@dc/core';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { NAME_RE } from '../projectName';
import { canvasOf, toast, useStore } from '../store';
import { editCanvas, waitForSaves } from '../editEngine';
import { forgetProjects } from './canvas/LinkCard';
import { open } from './launcher/recent';
import { Dialog } from './Dialog';
import { MenuItem } from './Menu';
import { ProjectNameField } from './ProjectNameField';
import { Spinner } from './icons';

const TARGETS: PageKind[] = ['slides', 'motion', 'design'];

const KIND_LABEL: Record<PageKind, 'crossKind.slides' | 'crossKind.motion' | 'crossKind.canvas'> = {
  slides: 'crossKind.slides',
  motion: 'crossKind.motion',
  design: 'crossKind.canvas',
};

/** The summary a new project shows once when it opens (the same slot the deck→motion conversion uses). */
const TOAST_KEY = 'dc.convertToast';

/** "Send to Slides / Motion / Canvas…" for one page, scene or artboard. The current kind is left out. */
export function SendToItems({ page, close }: { page: string; close: () => void }) {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind);
  return (
    <>
      {TARGETS.filter((to) => to !== kind).map((to) => (
        <MenuItem
          key={to}
          label={t('crossKind.item', { kind: t(KIND_LABEL[to]) })}
          onSelect={() => {
            close();
            useStore.setState({ send: { page, to } });
          }}
        />
      ))}
    </>
  );
}

/** "Send to…" as buttons, for a panel with no menu of its own (an artboard's properties). */
export function SendToButtons({ page }: { page: string }) {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind);
  return (
    <div className="sendto-buttons">
      {TARGETS.filter((to) => to !== kind).map((to) => (
        <button key={to} className="btn sm" onClick={() => useStore.setState({ send: { page, to } })}>
          {t('crossKind.item', { kind: t(KIND_LABEL[to]) })}
        </button>
      ))}
    </div>
  );
}

/**
 * The "Send to…" dialog: makes a new project of the chosen kind from one page and opens it.
 * The page is only read; if anything fails the server removes the half-written folder.
 */
export function SendToDialog() {
  const { t } = useTranslation();
  const send = useStore((s) => s.send);
  const project = useStore((s) => s.project);
  if (!send || !project) return null;
  return <SendToForm key={`${send.page}-${send.to}`} page={send.page} to={send.to} project={project} onClose={() => useStore.setState({ send: null })} />;
}

function SendToForm({ page, to, project, onClose }: { page: string; to: PageKind; project: string; onClose: () => void }) {
  const { t } = useTranslation();
  const suffix = to === 'design' ? 'canvas' : to;
  const [name, setName] = useState(`${project}-${suffix}`.slice(0, 64));
  const [busy, setBusy] = useState(false);
  const valid = NAME_RE.test(name.trim());
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const r = await api.convertPage(project, { page, to, name: name.trim() });
      const text = r.losses ? t('crossKind.doneLossy', { name: r.name, count: r.losses }) : t('crossKind.done', { name: r.name });
      try {
        sessionStorage.setItem(TOAST_KEY, text);
      } catch {
        // private mode: the new project still opens, just without the summary toast
      }
      // a canvas keeps a card to the work made from it, under the artboard it came from (.design/canvas-sections.md)
      const s = useStore.getState();
      if (s.kind === 'design' && canvasOf(s).boards[page]) {
        editCanvas((c) => {
          const at = linkCardSpot(c, [page], c.boards[page]?.page);
          c.notes[uniqueNoteId(c, 'link')] = { kind: 'link', ...at, href: projectHref(r.name), linkKind: to, ...(c.boards[page]?.page ? { page: c.boards[page].page } : {}) };
        }, `link card to ${r.name}`);
        forgetProjects();
        await waitForSaves();
      }
      onClose();
      open(r.name);
    } catch (e) {
      setBusy(false);
      toast((e as Error).message || t('crossKind.failed'), 'error');
    }
  };
  return (
    <Dialog label={t('crossKind.dialogTitle')} onClose={onClose} onSubmit={() => void submit()} closable={!busy}>
      <p className="kblurb">{t('crossKind.intro')}</p>
      <ProjectNameField label={t('crossKind.nameLabel')} value={name} onChange={setName} disabled={busy} invalid={!valid && !!name.trim()} />
      <footer>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" type="submit" disabled={!valid || busy}>
          {busy ? (
            <>
              <Spinner /> {t('crossKind.sending')}
            </>
          ) : (
            t('crossKind.start')
          )}
        </button>
      </footer>
    </Dialog>
  );
}
