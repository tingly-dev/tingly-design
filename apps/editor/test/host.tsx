import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApi } from '@dc/api-client';
import { DesignProvider, DesignEditor } from '../src/sdk';
import '../src/styles.css';

const root = createRoot(document.querySelector('#mount')!);
const streams = new Set<string>();
const client = createApi({
  call: (path, init) => fetch('/service/' + path, init),
  events(path, data, status) {
    if (streams.size) throw Error('overlapping streams');
    streams.add(path);
    status('open');
    return () => streams.delete(path);
  },
}, location.origin + '/service');
Object.assign(window, {
  streams,
  mount(project: string | null) {
    root.render(project && <StrictMode><DesignProvider client={client} assetBase="/static" features={{topBar: false}}>
      <DesignEditor project={project} />
    </DesignProvider></StrictMode>);
  },
});
