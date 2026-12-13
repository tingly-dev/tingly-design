import React, { useSyncExternalStore } from 'react';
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
          <DesignProvider client={client} assetBase="/design" features={{ topBar: false, agent: false }}>
            <DesignEditor project={id} />
          </DesignProvider>
        ) : (
          <article><h1>Content</h1><a href="#cover">Edit cover</a> · <a href="#poster">Edit poster</a></article>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById('studio')).render(<Studio />);
