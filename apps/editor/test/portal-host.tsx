// Copied to the offline tarball consumer by scripts/check-sdk.mjs: a React host that uses only the portal blocks.
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createDesignClient } from 'tingly-design/client';
import { projectActions, type Health } from 'tingly-design/contract';
import {
  NewProjectMenu, ProjectList, ProjectTrash, createArchiveHelper, isPreviewComplete,
  type PortalChange, type PortalError, type ProjectListProps,
} from 'tingly-design/react/portal';
import { ProjectPreview, loadProjectPreview, type ProjectPreviewData } from 'tingly-design/react/preview';

const client = createDesignClient({ baseUrl: '/design' });
type Card = Awaited<ReturnType<typeof client.projects>>[number];
type Trashed = Awaited<ReturnType<typeof client.trash>>;
const log: unknown[] = [];

function Preview({ card }: { card: Card }) {
  const [data, setData] = useState<ProjectPreviewData | undefined>(isPreviewComplete(card) ? card.preview : undefined);
  useEffect(() => {
    if (isPreviewComplete(card)) return;
    void loadProjectPreview(client, card).then(setData);
  }, [card]);
  return <div data-preview={card.name} data-complete={String(isPreviewComplete(card))} style={{ width: 256, height: 160 }}>
    <ProjectPreview kind={card.kind} preview={data} fallback="no preview" />
  </div>;
}

function Host({ locale, view, previews, grants, newVariant = 'cards' }: { locale: string; view: 'list' | 'grid'; previews: ProjectListProps['previews']; grants: 'server' | 'none'; newVariant?: 'menu' | 'cards' | 'chips' }) {
  const [health, setHealth] = useState<Health>();
  const [cards, setCards] = useState<Card[]>([]);
  const [trash, setTrash] = useState<Trashed>([]);
  const load = useCallback(async () => {
    const h = await client.health();
    setHealth(h);
    setCards(await client.projects());
    setTrash(await client.trash().catch(() => []));
  }, []);
  useEffect(() => { void load(); Object.assign(window, { reload: load }); }, [load]);
  if (!health) return <p>loading</p>;
  // a server that advertises nothing (this repo's Node server) is the host's call; here it is told everything but the export routes
  const caps = grants === 'none' ? {} : health.backendCapabilities ?? { projects: true, write: true, createProject: true, renameProject: true, trashProject: true, trash: true, restoreTrashed: true, duplicateProject: true, archive: true, archiveFull: true, importArchive: true, importClaudeDesign: true };
  const actions = projectActions(client, { ...health, backendCapabilities: caps });
  const changed = (c: PortalChange | { type: 'restored'; id: string; name: string }) => { log.push(c); void load(); };
  const failed = (e: PortalError) => log.push({ error: { action: e.action, status: e.status, message: e.error.message } });
  const archive = createArchiveHelper(client, { capabilities: caps, newName: () => crypto.randomUUID() });
  Object.assign(window, { archive, log });
  return <main style={{ maxWidth: 640 }}>
    <h1>Host page</h1>
    <button id="host" className="hostbtn">Host button</button>
    <section id="list">
      <ProjectList projects={cards} view={view} locale={locale} previews={previews} actions={actions} newName={() => crypto.randomUUID()}
        renderPreview={(card) => <Preview card={card} />} onOpen={(c) => log.push({ open: c.name })} onChanged={changed} onError={failed}
        tokens={{ primary: '#7b1fa2', z: '2500' }}
        extraActions={(card) => [{ id: 'zip', label: 'Download ZIP', onSelect: () => log.push({ extra: 'zip', name: card.name }) }]} />
    </section>
    <section id="trash">
      <ProjectTrash items={trash} locale={locale} actions={actions} onChanged={changed} onError={failed} />
    </section>
    <section id="new">
      <NewProjectMenu capabilities={caps} locale={locale} variant={newVariant} onSelect={(kind) => log.push({ create: kind })} />
    </section>
    <output id="can">{JSON.stringify(archive.can)}</output>
  </main>;
}

Object.assign(window, {
  client, loadProjectPreview,
  boot(config: Parameters<typeof Host>[0]) { createRoot(document.querySelector('#slot')!).render(<Host {...config} />); },
});
