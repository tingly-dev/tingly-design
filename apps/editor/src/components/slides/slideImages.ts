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
 * element handles intact; give the renderer a display-only map of image data.
 * `revs` is the store's `assetRevs`: a picture is read again only when its own revision moves. */
export function useSlideImages(project: string | null, source: string | undefined, revs: Record<string, number>) {
  const paths = useMemo(() => [...new Set(source && host ? parsed(source).elements.flatMap(el => {
    const src = el.tag === 'img' && attr(el, 'src');
    return src && projectPicture(src) ? [src] : [];
  }) : [])].join('\n'), [source]);
  return useImageMap(project, paths, revs);
}

// A board names pictures in attributes, CSS url()s and template defaults ({{holes}}).
// Only literal project-picture paths qualify (projectPicture checks every match).
const PICTURE = /(?:\.\/)?(?:uploads|assets|ds)\/[^"'()\s<>{}]+?\.(?:png|jpe?g|gif|webp|svg|avif)(?=["'()\s<>]|$)/gi;

/** Canvas: the pictures of an artboard and the boards it imports, keyed by project path. */
export function useBoardImages(project: string | null, sources: (string | undefined)[], revs: Record<string, number>) {
  const text = sources.join('\n');
  const paths = useMemo(() => !host ? '' : [...new Set([...text.matchAll(PICTURE)]
    .map(m => m[0].replace(/^\.\//, '')).filter(p => projectPicture(p)))].join('\n'), [text]);
  return useImageMap(project, paths, revs);
}

/** Pictures already read, by project, path and that path's revision; the newest per path is kept
 * apart, so a frame shows the picture it has while a changed one is read again. */
const readCache = new Map<string, string>();
const newest = new Map<string, string>();
const CACHE_LIMIT = 400;
const at = (project: string, path: string) => `${project}\0${path}`;
const keyOf = (project: string, path: string, rev: number) => `${at(project, path)}\0${rev}`;

function remember(project: string, path: string, rev: number, data: string) {
  readCache.set(keyOf(project, path, rev), data);
  newest.set(at(project, path), data);
  for (const cache of [readCache, newest]) while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

/** undefined: nothing to read (unprotected or no pictures); null: reading a picture never read; else data URLs by
 * path (a picture being read again shows its previous data meanwhile). */
function useImageMap(project: string | null, paths: string, revs: Record<string, number>) {
  const read = useMemo(() => slideImageReader(project), [project]);
  // each path at its own revision: what is read and what is drawn
  const want = paths ? paths.split('\n').map((p) => `${p}\0${revs[p.replace(/^\.\//, '')] ?? 0}`).join('\n') : '';
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (!read || !project || !want) return;
    const todo = wanted(want).filter(({ path, rev }) => !readCache.has(keyOf(project, path, rev)));
    if (!todo.length) return;
    const ctl = new AbortController();
    void Promise.all(todo.map(async ({ path }) => {
      try { return await imageData(await read(path, ctl.signal)); }
      catch { return 'data:,'; } // never retry an unauthorized read in the frame
    })).then((data) => {
      if (ctl.signal.aborted) return;
      todo.forEach(({ path, rev }, i) => remember(project, path, rev, data[i]));
      setDone((n) => n + 1);
    });
    return () => ctl.abort();
  }, [read, project, want]);
  const images = useMemo(() => {
    if (!project || !want) return null;
    const out: Record<string, string> = {};
    for (const { path, rev } of wanted(want)) {
      const data = readCache.get(keyOf(project, path, rev)) ?? newest.get(at(project, path));
      if (data === undefined) return null;
      out[path] = data;
    }
    return out;
  }, [project, want, done]);
  return !read || !want ? undefined : images;
}

const wanted = (want: string) => want.split('\n').map((w) => {
  const [path, rev] = w.split('\0');
  return { path, rev: Number(rev) };
});
