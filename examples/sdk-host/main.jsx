import React, { useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createDesignClient } from 'tingly-design/client';
import { DesignProvider, DesignEditor } from 'tingly-design/react';
import 'tingly-design/styles.css';
import './studio.css';

const client = createDesignClient({ baseUrl: '/design' });
const projects = ['cover', 'poster'];
const route = () => location.hash.slice(1);
function subscribe(onChange) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

const params = new URLSearchParams(location.search);
const workspace = params.get('workspace');
const navigate = project => { location.hash = projects.includes(project) ? project : 'content'; };

function Workspace({ id }) {
  const [panel, setPanel] = useState(null);
  const [visits, setVisits] = useState(0);
  // Deliberately capture host state: updated callbacks should not reload the editor.
  const open = title => async ({ project, readOnly }) => {
    setVisits(visits + 1);
    setPanel({ title, project, readOnly });
    if (title === 'Git' && params.has('deny')) throw new Error('Studio denied Git access');
  };
  const actions = workspace === 'host' || workspace === 'disabled' ? {
    onOpenProject: open('Choose project'),
    onOpenFolder: open('Studio folder'),
    onOpenGit: open('Git'),
    onOpenChat: open('Conversation'),
  } : workspace === 'folder' ? { onOpenFolder: open('Studio folder') } : {};
  const features = !workspace ? { topBar: false, agent: false, git: false }
    : workspace === 'disabled' ? { topBar: true, agent: false, git: false }
    : ['folder', 'versions'].includes(workspace) ? { topBar: true, agent: false }
    : { topBar: true };
  return (
    <>
      <DesignProvider client={client} assetBase="/design" features={features} onNavigate={['folder', 'versions'].includes(workspace) ? undefined : navigate} {...actions}>
        <DesignEditor project={id} />
      </DesignProvider>
      {panel && (
        <dialog ref={el => { if (el && !el.open) el.showModal(); }} onClose={() => setPanel(null)}
          aria-labelledby="studio-title">
          <small>Studio · {panel.project} · {panel.readOnly ? 'Read only' : 'Editable'} · #{visits}</small>
          <h2 id="studio-title">{panel.title}</h2>
          {panel.title === 'Choose project' || panel.title === 'Studio folder' ? (
            <p>{projects.map(name => <a key={name} href={`#${name}`} onClick={() => setPanel(null)}>{name}</a>)}</p>
          ) : (
            <p>{panel.title === 'Git' && params.has('deny') ? 'Access denied by Studio.'
              : 'Studio handles this action. Demo only: no commit or message was sent.'}</p>
          )}
          <form method="dialog"><button>Close</button></form>
        </dialog>
      )}
    </>
  );
}

function Studio() {
  const id = useSyncExternalStore(subscribe, route);
  return (
    <>
      <nav aria-label="Studio">
        <strong>Studio</strong>
        {['content', ...projects].map(key => (
          <a key={key} href={`#${key}`} aria-current={key === id ? 'page' : undefined}>{key}</a>
        ))}
      </nav>
      <main>
        {projects.includes(id) ? (
          <Workspace key={id} id={id} />
        ) : (
          <article><h1>Content</h1><a href="#cover">Edit cover</a> · <a href="#poster">Edit poster</a></article>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById('studio')).render(<Studio />);
