import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApi, createDesignClient } from '@dc/api-client';
import { DesignProvider, DesignEditor, useAgentSession, type AgentSessionApi, type AgentSlots, type ComposerConfig, type DelegateEvent, type DesignProviderProps } from '../src/sdk';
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
/** A protected host per backend (image_cache.py): no raw reads, pictures come as bytes through this client only. */
const protectedClients = new Map<string, ReturnType<typeof createApi>>();
function protectedClient(backend: string) {
  let found = protectedClients.get(backend);
  if (!found) {
    found = createApi({
      call: (path, init) => fetch(`/${backend}/${path}`, init),
      events(_path, data, status) {
        Object.assign(window, { emitAsset: (path: string) => data(JSON.stringify({ type: 'assets', path })) });
        status('open');
        return () => {};
      },
    }, `${location.origin}/${backend}`);
    protectedClients.set(backend, found);
  }
  return found;
}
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
  /** null unmounts; the same project under another backend swaps the client in place */
  mountProtected(backend: string | null, project = 'same') {
    root.render(backend && <DesignProvider client={protectedClient(backend)} assetBase="/static"><DesignEditor project={project} /></DesignProvider>);
  },
  mountBackend(project: string, token?: string, prefix = '') {
    const client = createDesignClient({ baseUrl: location.origin + prefix, token });
    root.render(<DesignProvider client={client}><DesignEditor project={project} /></DesignProvider>);
  },
  // The host takes over the agent's conversation (agent_host.py): every call lands here, events come from `agentEmit`.
  mountAgent(project: string, slots: (keyof AgentSlots)[] = [], withComposer = false) {
    const calls: unknown[][] = [];
    let listen: ((e: DelegateEvent) => void) | null = null;
    const session: AgentSessionApi = {
      delegate: async (p, body) => { calls.push(['delegate', p, (body as { prompt: string }).prompt]); return { id: 'h1' }; },
      delegateMessage: async (_p, id, text) => { calls.push(['message', id, text]); return { ok: true, state: 'queued' }; },
      respondDelegate: async (_p, id, request, decision) => { calls.push(['respond', id, request, decision]); return { ok: true }; },
      stopDelegate: async (_p, id) => { calls.push(['stop', id]); return { ok: true }; },
      transcript: async (p) => { calls.push(['transcript', p]); return [{ id: 'old', agent: 'claude', source: 'editor', prompt: 'Earlier request', state: 'done', startedAt: 1, endedAt: 2, entries: [{ role: 'user', content: 'Earlier request', id: 'turn:old', timestamp: new Date(1).toISOString() }, { role: 'assistant', content: 'Earlier answer', timestamp: new Date(2).toISOString() }], files: [], answer: 'Earlier answer' }]; },
      conversation: async (p) => { calls.push(['conversation', p]); return null; },
      forgetConversation: async (p) => { calls.push(['forget', p]); return { ok: true }; },
      subscribe: (p, on) => { calls.push(['subscribe', p]); listen = on; return () => { calls.push(['unsubscribe', p]); listen = null; }; },
    };
    const own: AgentSlots = {
      RequestCard: ({ request, respond }) => <div className="host-request">{request.tool}<button onClick={() => void respond({ allow: true })}>host allow</button></div>,
      RunCard: null,
      Transcript: () => {
        const view = useAgentSession();
        return <div className="host-transcript">{view.turns.map((t) => <p key={t.id}>{t.prompt}</p>)}<span className="host-pending">{view.pending.length}</span><button onClick={() => void view.send('From the host chat')}>host send</button></div>;
      },
    };
    Object.assign(window, { agentCalls: calls, agentEmit: (e: DelegateEvent) => listen?.(e) });
    // the host's own controls in the request bar: a model chip, Up recalls the last request, no dock and no references
    const composer: ComposerConfig = {
      omit: ['design.dock', 'design.references'],
      features: [
        { id: 'host.model', slot: 'options', Component: ({ ctx }) => <button className="host-model" onClick={ctx.focus}>model · {ctx.kind}</button> },
        { id: 'host.history', onKeyDown: (e, ctx) => { if (e.key !== 'ArrowUp' || ctx.text) return false; e.preventDefault(); ctx.setText('Recalled request'); return true; } },
      ],
    };
    root.render(<DesignProvider client={client} assetBase="/static" agent={{ session, slots: slots.length ? Object.fromEntries(slots.map((k) => [k, own[k]])) : undefined, composer: withComposer ? composer : undefined }}><DesignEditor project={project} /></DesignProvider>);
  },
  startTracking: () => listeners.clear(),
  leaks: () => [...listeners].filter(([name, fns]) => fns.size && /:(keydown|keyup|paste|message|pointerdown|pointerup|pointermove|fullscreenchange)$/.test(name)).map(([name]) => name),
  mount(project: string | null, options: Partial<DesignProviderProps> = {}) {
    root.render(project && <StrictMode><DesignProvider client={client} assetBase="/static" features={{topBar: project === 'two'}} onNavigate={id => Object.assign(window, { navigation: id })} {...options}>
      <DesignEditor project={project} />
    </DesignProvider></StrictMode>);
  },
});
