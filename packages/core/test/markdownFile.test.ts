import { describe, expect, it } from 'vitest';
import { assetTypeOf, isMarkdownPath, joinFrontMatter, relativeAssetPath, splitFrontMatter } from '../src/markdownFile';

describe('a Markdown file opened on its own', () => {
  it('knows a Markdown file by its extension', () => {
    expect(isMarkdownPath('README.md')).toBe(true);
    expect(isMarkdownPath('/a/b/Notes.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('x.mdown')).toBe(true);
    expect(isMarkdownPath('x.txt')).toBe(false);
    expect(isMarkdownPath('md')).toBe(false);
    expect(isMarkdownPath('folder.md/')).toBe(false);
  });

  it('keeps front matter out of the editor and puts it back unchanged', () => {
    const text = '---\ntitle: Hello\ntags: [a, b]\n---\n# Body\n\ntext\n';
    const { front, body } = splitFrontMatter(text);
    expect(front).toBe('---\ntitle: Hello\ntags: [a, b]\n---\n');
    expect(body).toBe('# Body\n\ntext\n');
    expect(joinFrontMatter(front, body)).toBe(text);
  });

  it('leaves a file without front matter alone', () => {
    for (const text of ['# Title\n', '', '---\n', 'text\n---\nmore\n---\n', '----\na: 1\n----\n']) {
      expect(splitFrontMatter(text)).toEqual({ front: '', body: text });
    }
  });

  it('reads front matter written with Windows line ends', () => {
    const { front, body } = splitFrontMatter('---\r\na: 1\r\n---\r\nbody');
    expect(front).toBe('---\r\na: 1\r\n---\r\n');
    expect(body).toBe('body');
  });

  it('turns a picture written relative to the file into a path inside its folder', () => {
    expect(relativeAssetPath('img/a.png')).toBe('img/a.png');
    expect(relativeAssetPath('./img/a.png')).toBe('img/a.png');
    expect(relativeAssetPath('img/../b.png')).toBe('b.png');
    expect(relativeAssetPath('img/a%20b.png')).toBe('img/a b.png');
    expect(relativeAssetPath('img/a.png?raw=1#x')).toBe('img/a.png');
  });

  it('refuses what is not a relative path inside the folder', () => {
    for (const src of [
      '../secret.png',
      'img/../../secret.png',
      '/etc/passwd',
      '\\\\server\\share\\x.png',
      'C:/Windows/x.png',
      'c:\\x.png',
      'https://example.com/x.png',
      'data:image/png;base64,AAAA',
      'blob:abc',
      'file:///etc/passwd',
      '#anchor',
      '',
      '.',
      'img/%2e%2e/%2e%2e/x.png',
      'a\0b.png',
      'img\\..\\..\\x.png',
      '%',
    ]) {
      expect(relativeAssetPath(src), src).toBeNull();
    }
  });

  it('serves only pictures and their kin, with their type', () => {
    expect(assetTypeOf('a.PNG')).toBe('image/png');
    expect(assetTypeOf('a.svg')).toBe('image/svg+xml');
    expect(assetTypeOf('a.jpeg')).toBe('image/jpeg');
    expect(assetTypeOf('a.gif')).toBe('image/gif');
    expect(assetTypeOf('a.webp')).toBe('image/webp');
    expect(assetTypeOf('notes.md')).toBeNull();
    expect(assetTypeOf('.env')).toBeNull();
    expect(assetTypeOf('id_rsa')).toBeNull();
    expect(assetTypeOf('a.html')).toBeNull();
  });
});
