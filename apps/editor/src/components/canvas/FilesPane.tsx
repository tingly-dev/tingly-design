import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { uniqueNoteId } from '@dc/core';
import { api, canCallApi } from '../../api';
import { canReadEntries } from '../../sdk/actions';
import { display, toast, useStore } from '../../store';
import { editCanvas } from '../../editEngine';
import { RowMenu } from '../RowMenu';
import { MenuItem } from '../Menu';
import { EmptyState, SidebarSection } from '../../ui/sidebar';
import { FilePdf, FileText, FileZip } from '../icons';
import { download } from '../../local';
import { fmtSize } from '../../format';
import { toCanvas } from './view';

/** A file of the project folder, as the files pane lists it. */
interface Entry {
  path: string;
  size: number;
  mtime: number;
}

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'];
export const TEXT_EXTS = ['md', 'txt', 'json', 'csv', 'tsv', 'css', 'js', 'mjs', 'html', 'svg', 'xml', 'yml', 'yaml'];
const direct = (path: string) => /^(uploads|assets|data|fonts|ds)\//.test(path);
const canPutOnCanvas = (path: string) => canCallApi('put') && (direct(path) || canCallApi('upload'));
const IMAGE_MAX = 800;
export const TEXT_LIMIT = 200_000;

export const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

/** An image's real size; an unreadable one draws at the default note size. */
function sizeOfUrl(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
    img.onerror = () => resolve({ w: 400, h: 300 });
    img.src = url;
  });
}

/**
 * The project folder as it is on disk — what the person brought in, what a tool just wrote,
 * beside the editor's own files: the tree of the Files tab (`FilesTab`, .design/side-tabs.md), which
 * opens a file in place through `onOpen`. List, download and copy path are kind-neutral, "put on
 * canvas" is the canvas step (`place`). A design system marks the files its page writes as generated.
 * A backend that cannot list the folder shows the files the editor holds.
 */
export function FilesPane({ place = true, generated, onOpen }: { place?: boolean; generated?: (path: string) => boolean; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  const canPlace = (path: string) => place && canPutOnCanvas(path);
  const project = useStore((s) => s.project);
  // the editor already merges every folder event (an edit, an upload, an outside write) into this number
  const assetRev = useStore((s) => s.assetRev);
  const [listed, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const listable = canReadEntries();
  const held = useStore((s) => (listable ? '' : Object.keys(s.files).sort().join('\n')));
  const entries: Entry[] | null = listable ? listed : held.split('\n').filter(Boolean).map((path) => ({ path, size: display(useStore.getState(), path)?.length ?? 0, mtime: 0 }));

  useEffect(() => {
    if (!listable) return;
    let alive = true;
    api.entries(project!)
      .then((r) => {
        if (!alive) return;
        setEntries(r.entries);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [project, assetRev, listable]);

  const putOnCanvas = async (e: Entry) => {
    const s = useStore.getState();
    const name = e.path.split('/').pop()!;
    let src = e.path;
    // a note's src is served by /raw/, which reaches the editor's folders: anything
    // else is copied into uploads/ first (named by content, so the same file is kept once)
    if (!direct(e.path)) {
      const bytes = await api.entryBytes(s.project!, e.path);
      const up = await api.upload(s.project!, new File([bytes], name, { type: 'application/octet-stream' }), 'uploads');
      src = up.path;
    }
    const { w, h } = await sizeOfUrl(api.entryUrl(s.project!, e.path));
    const k = Math.min(1, IMAGE_MAX / w, IMAGE_MAX / h);
    const iw = Math.round(w * k);
    const ih = Math.round(h * k);
    const { viewport, page } = s;
    const at = toCanvas(viewport.w / 2, viewport.h / 2);
    const ids: string[] = [];
    editCanvas((c) => {
      const id = uniqueNoteId(c, 'img');
      c.notes[id] = { kind: 'image', x: Math.round(at.x - iw / 2), y: Math.round(at.y - ih / 2), w: iw, h: ih, src, alt: name.replace(/\.[^.]+$/, ''), ...(page ? { page } : {}) };
      ids.push(id);
    }, `placed ${e.path}`);
    useStore.setState({ selection: { kind: 'note', id: ids[0] } });
    toast(t('files.placed', { name }));
  };

  const copyPath = async (e: Entry) => {
    await navigator.clipboard.writeText(e.path);
    toast(t('files.copied', { path: e.path }));
  };

  const downloadEntry = async (e: Entry) => {
    const buf = await api.entryBytes(useStore.getState().project!, e.path);
    download(e.path.split('/').pop()!, new Blob([buf]));
  };

  // one section per folder, in path order; the root's files come first, with no heading
  const byFolder = new Map<string, React.ReactNode[]>();
  for (const e of entries ?? []) {
    const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
    const rows = byFolder.get(dir) ?? [];
    byFolder.set(dir, rows);
    const name = e.path.split('/').pop()!;
    rows.push(
      <div className="frow" key={e.path}>
        <button className="fname" onClick={() => onOpen(e.path)} title={e.path}>
          {IMAGE_EXTS.includes(ext(e.path)) ? (
            <img className="fthumb" src={api.entryUrl(project!, e.path)} alt="" loading="lazy" />
          ) : ext(e.path) === 'pdf' ? (
            <FilePdf />
          ) : ['zip', 'pptx', 'docx'].includes(ext(e.path)) ? (
            <FileZip />
          ) : (
            <FileText />
          )}
          <span className="fnn">{name}</span>
          {generated?.(e.path) && <span className="fgen">{t('files.generated')}</span>}
        </button>
        <span className="fsize">{fmtSize(e.size)}</span>
        <RowMenu label={e.path}>
          {(close) => (
            <>
              {IMAGE_EXTS.includes(ext(e.path)) && canPlace(e.path) && (
                <MenuItem
                  label={t('files.menu.putOnCanvas')}
                  onSelect={() => {
                    close();
                    void putOnCanvas(e);
                  }}
                />
              )}
              <MenuItem
                label={t('files.preview.openNew')}
                onSelect={() => {
                  close();
                  window.open(api.entryUrl(project!, e.path), '_blank', 'noopener');
                }}
              />
              <MenuItem
                label={t('files.menu.download')}
                onSelect={() => {
                  close();
                  void downloadEntry(e);
                }}
              />
              <MenuItem
                label={t('files.menu.copyPath')}
                onSelect={() => {
                  close();
                  void copyPath(e);
                }}
              />
            </>
          )}
        </RowMenu>
      </div>,
    );
  }

  return (
    <div className="filespane">
      <div className="fbody">
        {failed ? (
          <EmptyState className="fempty" description={t('files.loadFailed')} />
        ) : entries && !entries.length ? (
          <EmptyState className="fempty" description={t('files.empty')} />
        ) : (
          [...byFolder].sort(([a], [b]) => a.localeCompare(b)).map(([dir, rows]) => (
            <SidebarSection key={dir ? `dir:${dir}` : 'root'} title={dir ? `${dir}/` : undefined}>
              {rows}
            </SidebarSection>
          ))
        )}
      </div>
    </div>
  );
}
