// A host's render page for the Go server's linked-page renderer (Options.Pages, .design/go-linked-pages.md):
// the React SDK's editor on `?p=` in `?lang=`, with `features.headless` putting the Import / Export menu's
// script API on `window.tinglyDesign`. backend_linked.py points the reference renderer here with LINKED_EDITOR=sdk.
import { createRoot } from 'react-dom/client';
import { createDesignClient } from '@dc/api-client';
import { DesignProvider, DesignEditor } from '../src/sdk';
import '../src/styles.css';

const query = new URLSearchParams(location.search);
const project = query.get('p');
const client = createDesignClient({ baseUrl: location.origin });
createRoot(document.querySelector('#mount')!).render(project && <DesignProvider client={client} language={query.get('lang') ?? undefined} features={{ headless: true, agent: false, git: false }}>
  <DesignEditor project={project} />
</DesignProvider>);
