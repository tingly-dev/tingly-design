import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useState, type ComponentType } from 'react';
import { createInstance } from 'i18next';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { I18N_OPTIONS } from '@dc/i18n';
import { backendSupports, type ApiClient } from '@dc/core';
import { CreateForm } from '../components/launcher/CreateForm';
import { Dialog } from '../components/Dialog';
import { MuiProvider } from '../ui/MuiProvider';
import type { TemplatesProps } from '../components/launcher/TemplatePicker';

// The template gallery (its static previews, the template builders and the Markdown of a doc's page) is a
// chunk of its own, fetched only for a backend that takes `template`; a host without it pays nothing.
const loadTemplates = () => import('./createTemplates');
const LazyTemplates = lazy(loadTemplates);
const Templates: ComponentType<TemplatesProps> = props => <Suspense fallback={null}><LazyTemplates {...props} /></Suspense>;

export interface DesignCreateProjectDialogProps {
  client: ApiClient;
  initialKind?: Parameters<ApiClient['createProject']>[2];
  language?: 'en' | 'zh';
  /** Stable host-assigned folder (e.g. a UUID). Omitting it enables the native name field. */
  projectName?: string;
  onCancel(): void;
  onCreated(name: string): void;
}

/** A managed, standalone dialog. Never lease the editor runtime or navigate for the host. */
export function DesignCreateProjectDialog({ language = 'en', ...props }: DesignCreateProjectDialogProps) {
  const [container, setContainer] = useState<HTMLDivElement>();
  const i18n = useMemo(() => {
    const instance = createInstance();
    void instance.init({ ...I18N_OPTIONS, lng: language });
    return instance;
  }, [language]);
  useLayoutEffect(() => {
    const node = document.createElement('div');
    node.dataset.designPortals = '';
    node.style.display = 'contents';
    document.body.append(node);
    setContainer(node);
    return () => node.remove();
  }, []);
  if (!container) return null;
  return <I18nextProvider i18n={i18n}>
    <MuiProvider embedded container={container}>
      <ManagedDialog {...props} />
    </MuiProvider>
  </I18nextProvider>;
}

async function prepare(client: ApiClient, fixed: boolean) {
  const { backendCapabilities: caps } = await client.health();
  if (!backendSupports(caps, 'createProject') || !backendSupports(caps, 'write')) return null;
  const cards = !fixed && backendSupports(caps, 'projects') ? await client.projects() : [];
  return { taken: new Set(cards.map(card => card.name)), allowData: backendSupports(caps, 'upload'),
    templates: backendSupports(caps, 'templates') && await loadTemplates().then(() => true, () => false) ? Templates : undefined };
}

function ManagedDialog({ client, initialKind = 'design', projectName, onCancel, onCreated }: DesignCreateProjectDialogProps) {
  const { t } = useTranslation();
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<{ client: ApiClient; fixed: boolean; options?: Awaited<ReturnType<typeof prepare>>; error?: string }>();
  const fixed = projectName !== undefined;
  useEffect(() => {
    let active = true;
    setState(undefined);
    prepare(client, fixed).then(
      options => { if (active) setState({ client, fixed, options }); },
      error => { if (active) setState({ client, fixed, error: String(error) }); },
    );
    return () => { active = false; };
  }, [client, fixed, attempt]);
  const ready = state?.client === client && state.fixed === fixed ? state : undefined;
  if (ready?.options) return <CreateForm initial={initialKind} {...ready.options} native={false} client={client} projectName={projectName}
    linksOn={false} projectsPath="" projectsInRepo={false} onClose={onCancel} onCreated={onCreated} />;
  return <Dialog label={t('launcher.new.title')} onClose={onCancel}>
    {!ready ? <div role="status">{t('launcher.loading')}</div> : <div role="alert">{ready.error || t('launcher.new.unavailable')}</div>}
    <footer>
      <button className="btn" onClick={onCancel}>{t('common.cancel')}</button>
      {ready?.error && <button className="btn primary" onClick={() => retry(attempt + 1)}>{t('common.retry')}</button>}
    </footer>
  </Dialog>;
}
