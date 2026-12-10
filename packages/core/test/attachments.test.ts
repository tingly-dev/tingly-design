import { describe, expect, it } from 'vitest';
import { ATTACH_LIMITS, attachmentKind, checkUploads, isKeptPath, isUploadPath } from '../src';

describe('attachments', () => {
  it('knows images, PDFs and text files by name or type, and nothing else', () => {
    expect(attachmentKind('a.PNG')).toEqual({ kind: 'image', mediaType: 'image/png' });
    expect(attachmentKind('image', 'image/webp')).toEqual({ kind: 'image', mediaType: 'image/webp' });
    expect(attachmentKind('logo.svg')?.kind).toBe('text');
    expect(attachmentKind('brief.pdf')?.kind).toBe('pdf');
    expect(attachmentKind('notes', 'text/plain')?.kind).toBe('text');
    expect(attachmentKind('a.zip', 'application/zip')).toBeNull();
    expect(attachmentKind('a.heic', 'image/heic')).toBeNull();
  });

  it('keeps attachments only in uploads/, of a kind that can be attached', () => {
    expect(isUploadPath('uploads/shot-1a2b3c4d.png')).toBe(true);
    expect(isUploadPath('uploads/q3-1a2b3c4d.csv')).toBe(true);
    expect(isUploadPath('uploads/a.zip')).toBe(false);
  });
  it('keeps an imported folder with its own tree under uploads/', () => {
    expect(isKeptPath('uploads/site-1a2b3c4d/index.html')).toBe(true);
    expect(isKeptPath('uploads/site-1a2b3c4d/fonts/Inter Var.woff2')).toBe(true);
    expect(isKeptPath('uploads/官网-1a2b3c4d/图片/头图.png')).toBe(true);
    expect(isKeptPath('uploads/site/../canvas.json')).toBe(false);
    expect(isKeptPath('uploads/site/.env')).toBe(false);
    expect(isKeptPath('uploads/site/app.exe')).toBe(false);
    expect(isKeptPath('assets/x.png')).toBe(false);
    expect(isUploadPath('uploads/../canvas.json')).toBe(false);
    expect(isUploadPath('uploads/sub/a.png')).toBe(false);
    expect(isUploadPath('assets/a.png')).toBe(false);
  });

  it('hands on a good list of kept attachments and refuses anything else', () => {
    const kept = { name: 'shot.png', path: 'uploads/shot-1a2b3c4d.png' };
    expect(checkUploads(undefined)).toBeNull();
    expect(checkUploads([kept])).toBeNull();
    expect(checkUploads(Array(ATTACH_LIMITS.count + 1).fill(kept))).toMatch(/at most/);
    expect(checkUploads([{ ...kept, path: '../../etc/passwd' }])).toMatch(/not an upload/);
    expect(checkUploads([{ name: 'x' }])).toMatch(/bad/);
    expect(checkUploads('x')).toMatch(/list/);
  });

})
