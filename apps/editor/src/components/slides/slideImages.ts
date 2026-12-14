import { useEffect, useMemo, useState } from 'react';
import { attr } from '@dc/core';
import { api, canCallApi } from '../../api';
import { imageData, projectPicture } from '../../projectPicture';
import { parsed } from '../../parseDoc';
import { host, supports } from '../../sdk/runtime';

/** Capture the project and client together: a later host must never service this read. */
export function slideImageReader(project: string | null) {
  if (!project || !host || (!supports('assets') && !canCallApi('entryBytes'))) return;
  const client = api;
  const raw = supports('assets');
  return async (src: string, signal?: AbortSignal): Promise<Response> => {
    const image = projectPicture(src);
    if (!image) throw new Error('image-path');
    if (raw) return fetch(client.rawUrl(project, image.path), { signal, redirect: 'error' });
    const bytes = await client.entryBytes(project, image.path);
    return new Response(bytes, { headers: { 'content-type': image.type } });
  };
}

/** A sandbox has an opaque origin even on a same-origin host. Keep source and
 * element handles intact; give the renderer a display-only map of image data. */
export function useSlideImages(project: string | null, source: string | undefined, revision: number) {
  const paths = useMemo(() => [...new Set(source && host ? parsed(source).elements.flatMap(el => {
    const src = el.tag === 'img' && attr(el, 'src');
    return src && projectPicture(src) ? [src] : [];
  }) : [])].join('\n'), [source]);
  const request = useMemo(() => ({ read: slideImageReader(project), paths: paths ? paths.split('\n') : [] }), [project, paths, revision]);
  const [loaded, setLoaded] = useState<{ request: typeof request; images: Record<string, string> }>();
  useEffect(() => {
    const { read, paths } = request;
    if (!read || !paths.length) return;
    const ctl = new AbortController();
    void Promise.all(paths.map(async src => {
      try { return [src, await imageData(await read(src, ctl.signal))]; }
      catch { return [src, 'data:,']; } // never retry an unauthorized read in the frame
    })).then(entries => {
      if (!ctl.signal.aborted) setLoaded({ request, images: Object.fromEntries(entries) });
    });
    return () => ctl.abort();
  }, [request]);
  return !request.read || !request.paths.length ? undefined : loaded?.request === request ? loaded.images : null;
}
