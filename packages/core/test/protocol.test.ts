import { describe, expect, it } from 'vitest';
import { EMBED_CSP, cspFor, sandboxDoc } from '../src/protocol';

const ORIGIN = 'http://127.0.0.1:12580';

describe('sandbox CSP', () => {
  it('lets the dashboard page run only its own files, with no network', () => {
    expect(cspFor(ORIGIN, 'dash')).toBe(
      `default-src 'none'; script-src ${ORIGIN}/sandbox/ 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:`,
    );
    const csp = cspFor(ORIGIN, 'dash');
    expect(csp).not.toContain('connect-src');
    expect(csp).not.toContain('https://');
    expect(csp).not.toContain('*');
  });

  it('lets the executor run its own script and nothing else', () => {
    expect(cspFor(ORIGIN, 'executor')).toBe(
      `default-src 'none'; script-src ${ORIGIN}/sandbox/ 'unsafe-eval'; style-src 'unsafe-inline'`,
    );
  });

  it('gives the artboard runtime and the motion stage the same page policy', () => {
    const expected = [
      `default-src 'none'`,
      `script-src ${ORIGIN}/sandbox/ 'unsafe-eval'`,
      `style-src 'unsafe-inline' https://fonts.googleapis.com`,
      `font-src https://fonts.gstatic.com ${ORIGIN}/api/ data:`,
      `frame-src ${ORIGIN}/sandbox/`,
      `connect-src ${ORIGIN}/api/`,
      `img-src * data: blob:`,
      `media-src * data: blob:`,
    ].join('; ');
    expect(cspFor(ORIGIN, 'runtime')).toBe(expected);
    expect(cspFor(ORIGIN, 'motion')).toBe(expected);
  });

  it('pins the embedded page policy to inline scripts, local pictures and no network', () => {
    expect(EMBED_CSP).toBe(
      `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:`,
    );
    expect(EMBED_CSP).not.toContain('http');
    expect(EMBED_CSP).not.toContain('*');
  });
});

describe('sandbox page', () => {
  it('picks the runtime the kind runs', () => {
    expect(sandboxDoc(ORIGIN, 'runtime')).toContain(`<script src="${ORIGIN}/sandbox/runtime.js"></script>`);
    expect(sandboxDoc(ORIGIN, 'dash')).toContain(`<script src="${ORIGIN}/sandbox/dash.js"></script>`);
    expect(sandboxDoc(ORIGIN, 'motion')).toContain(`<script src="${ORIGIN}/sandbox/motion.js"></script>`);
    expect(sandboxDoc(ORIGIN, 'executor')).toContain(`<script src="${ORIGIN}/sandbox/executor.js"></script>`);
  });

  it("carries the kind's own CSP in a meta tag", () => {
    for (const kind of ['runtime', 'dash', 'motion', 'executor'] as const) {
      const page = sandboxDoc(ORIGIN, kind);
      expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="${cspFor(ORIGIN, kind)}">`);
      expect(page).toContain('<meta charset="utf-8">');
    }
  });

  it('writes a valid language tag and drops anything else', () => {
    expect(sandboxDoc(ORIGIN, 'runtime', 'zh-CN')).toContain('<html lang="zh-CN">');
    expect(sandboxDoc(ORIGIN, 'runtime', 'en')).toContain('<html lang="en">');
    expect(sandboxDoc(ORIGIN, 'runtime')).toContain('<html>');
    expect(sandboxDoc(ORIGIN, 'runtime', '"><script>alert(1)</script>')).toContain('<html>');
    expect(sandboxDoc(ORIGIN, 'runtime', 'zh-CN ')).toContain('<html>');
  });
});
