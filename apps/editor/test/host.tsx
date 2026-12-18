import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApi, createDesignClient } from '@dc/api-client';
import { DesignProvider, DesignEditor, type DesignProviderProps } from '../src/sdk';
import '../src/styles.css';

const root = createRoot(document.querySelector('#mount')!);
// Track the editor's global keys, frame messages, paste, fullscreen and drag listeners.
const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
for (const target of [window, document] as EventTarget[]) {
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  const track = (type: string) => {
    const key = `${target === window ? 'window' : 'document'}:${type}`;
    if (!listeners.has(key)) listeners.set(key, new Set());
    return listeners.get(key)!;
  };
  target.addEventListener = (type, fn, options) => { if (fn) track(type).add(fn); add(type, fn, options); };
  target.removeEventListener = (type, fn, options) => { if (fn) track(type).delete(fn); remove(type, fn, options); };
}
const streams = new Set<string>();
const client = createApi({
  call: (path, init) => fetch('/service/' + path, init),
  events(path, data, status) {
    if (streams.size) throw Error('overlapping streams');
    streams.add(path);
    Object.assign(window, { emitFile: (content: string) => data(JSON.stringify({ type: 'file', path: 'A.dc.html', content, version: '2', actor: 'external' })) });
    status('open');
    return () => streams.delete(path);
  },
}, location.origin + '/service');
Object.assign(window, {
  async importZip(lang: string) {
    const { createProjectArchive } = await import('@dc/editor-kit/projectArchive');
    const { setLanguage } = await import('../src/i18n');
    const { useToastStore } = await import('../src/toasts');
    const { api } = await import('../src/api');
    setLanguage(lang);
    const name = await createProjectArchive(api, async () => false).importProjectFile(new File(['raw'], 'a b.zip'));
    return [name, ...useToastStore.getState().toasts.map(t => t.text)];
  },
  streams,
  mountBackend(project: string, token?: string, prefix = '') {
    const client = createDesignClient({ baseUrl: location.origin + prefix, token });
    root.render(<DesignProvider client={client}><DesignEditor project={project} /></DesignProvider>);
  },
  startTracking: () => listeners.clear(),
  leaks: () => [...listeners].filter(([name, fns]) => fns.size && /:(keydown|keyup|paste|message|pointerdown|pointerup|pointermove|fullscreenchange)$/.test(name)).map(([name]) => name),
  mount(project: string | null, options: Partial<DesignProviderProps> = {}) {
    root.render(project && <StrictMode><DesignProvider client={client} assetBase="/static" features={{topBar: project === 'two'}} onNavigate={id => Object.assign(window, { navigation: id })} {...options}>
      <DesignEditor project={project} />
    </DesignProvider></StrictMode>);
  },
});
