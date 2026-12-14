// Copied to the offline tarball consumer by scripts/check-sdk.mjs.
import { createRoot } from 'react-dom/client';
import { ProjectPreview, projectPreviewFromFiles } from 'tingly-design/react/preview';
import type { DesignClient } from 'tingly-design/client';

type Card = Awaited<ReturnType<DesignClient['projects']>>[number];
const root = createRoot(document.querySelector('main')!);
const render = (cards: Card[]) => root.render(cards.map(({ name, kind, preview }) =>
  <article key={name}><ProjectPreview kind={kind} preview={preview} fallback="empty" /></article>));
Object.assign(window, { render, projectPreviewFromFiles });
