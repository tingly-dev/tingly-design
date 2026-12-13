import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiClient } from '@dc/core';
import { Console, type ConsoleProps } from '../Console';
import { bindClient } from '../api';
import { bindAssets } from '../base';
import { MuiProvider } from '../ui/MuiProvider';
import { ProjectImportResultHost } from '../components/ProjectImportResult';
import { t } from '../i18n';
import { closeProject } from '../store';
import { attachHost } from './runtime';

export interface DesignProviderProps {
  client: ApiClient & { readonly clientId?: string };
  /** Deployment root containing sandbox/, independent of the client's HTTP base. */
  assetBase?: string;
  onNavigate?: (project: string | null) => void;
  features?: { topBar?: boolean; agent?: boolean };
  children: ReactNode;
}
export interface DesignEditorProps { project: string }
const Context = createContext<Omit<DesignProviderProps, 'children'> | null>(null);

export function DesignProvider({ children, ...config }: DesignProviderProps) {
  return <Context.Provider value={config}>{children}</Context.Provider>;
}

export function DesignEditor({ project }: DesignEditorProps) {
  const config = useContext(Context);
  if (!config) throw new Error('DesignEditor requires DesignProvider');
  return <Mount key={project} project={project} {...config} />;
}

function Mount({ project, client, assetBase = '/', onNavigate, features }: DesignEditorProps & Omit<DesignProviderProps, 'children'>) {
  const root = useRef<HTMLDivElement>(null);
  const navigate = useRef(onNavigate);
  useLayoutEffect(() => { navigate.current = onNavigate; });
  const topBar = features?.topBar !== false;
  const agent = features?.agent !== false;
  const [state, setState] = useState<ConsoleProps['healthState'] | null>(null);
  const probe = useRef<{ client: ApiClient; result: ReturnType<ApiClient["health"]> } | null>(null);
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    const session = { root: root.current!, project, navigate: (p: string | null) => navigate.current?.(p), topBar, agent };
    const detach = attachHost(session);
    const restoreAssets = bindAssets(assetBase);
    const restoreClient = bindClient(client);
    let active = true;
    setState(null);
    setError(undefined);
    // StrictMode replays effects on the same mount; share only that mount's probe.
    if (probe.current?.client !== client) probe.current = { client, result: client.health() };
    probe.current.result.then((health) => {
      if (!active) return;
      Object.assign(session, { capabilities: health.backendCapabilities });
      setState({ health, settled: true });
    }, (e: Error) => { if (active) setError(e.message); });
    return () => {
      active = false;
      closeProject();
      restoreClient();
      restoreAssets();
      detach();
    };
  }, [client, assetBase, project, topBar, agent]);
  return (
    <div ref={root} data-design-editor="" style={{ height: '100%', contain: 'layout paint', ...(!topBar && { '--topbar-h': '0px' }) }}>
      <MuiProvider>
        {error && <div role="alert">{t('app.open.failed', { error })}</div>}
        {state && <Console project={project} healthState={state} />}
        <ProjectImportResultHost />
      </MuiProvider>
    </div>
  );
}

/** The SPA already owns routing, appearance, health and the protocol-2 adapter. */
export function SpaEditor(props: ConsoleProps) {
  useEffect(() => closeProject, []);
  return <Console {...props} />;
}
