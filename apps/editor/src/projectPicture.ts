import { attachmentKind, isKeptPath, isUploadPath } from '@dc/core';

// Never act as a general file reader for a frame. Only literal project pictures
// from the editor's own parsed page qualify, not a URL supplied by postMessage.
export function projectPicture(src: string) {
  const path = src.replace(/^\.\//, '');
  if (path.includes('..') || !(isUploadPath(path) || isKeptPath(path) ||
    /^(?:ds\/[\w-]+\/)?assets\/(?:[\w -]+\/)?[\w. -]+$/i.test(path))) return;
  const type = pictureType(path);
  if (type?.startsWith('image/')) return { path, type };
}

export function pictureType(path: string) {
  if (!/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(path)) return;
  return /\.avif$/i.test(path) ? 'image/avif' : attachmentKind(path)?.mediaType;
}

export async function imageData(response: Response): Promise<string> {
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('image');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
