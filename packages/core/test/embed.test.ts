import { describe, expect, it } from 'vitest';
import { HOST_CAPABILITIES, SURFACES, isHostCapability, isHostMessage, isSurface, parseHello } from '../src';

describe('parseHello', () => {
  it('keeps a positive whole protocol and only known capabilities set to true', () => {
    expect(parseHello({ protocol: 2, capabilities: { saveFile: true, openExternal: true, notify: false, nope: true } })).toEqual({
      protocol: 2,
      capabilities: { saveFile: true, openExternal: true },
    });
  });

  it('reads the whole message, extra fields aside', () => {
    expect(parseHello({ type: 'tingly-design:hello', protocol: 1, capabilities: {} })).toEqual({ protocol: 1, capabilities: {} });
  });

  it('treats a malformed hello as declaring nothing', () => {
    for (const value of [null, undefined, 'hello', 2, [], {}, { protocol: '2' }, { protocol: 0 }, { protocol: -1 }, { protocol: 1.5 }]) {
      expect(parseHello(value), JSON.stringify(value)).toBeNull();
    }
  });

  it('drops false, non-boolean and unknown capabilities', () => {
    expect(parseHello({ protocol: 2, capabilities: { saveFile: 1, openExternal: 'yes', notify: false, unknown: true } })).toEqual({
      protocol: 2,
      capabilities: {},
    });
    expect(parseHello({ protocol: 2, capabilities: ['saveFile'] })).toEqual({ protocol: 2, capabilities: {} });
  });
});

describe('isHostCapability', () => {
  it('names exactly the capabilities in HOST_CAPABILITIES', () => {
    for (const cap of HOST_CAPABILITIES) expect(isHostCapability(cap), cap).toBe(true);
    for (const value of ['save', 'SaveFile', '', 7, null, undefined, {}]) expect(isHostCapability(value), String(value)).toBe(false);
  });
});

describe('isSurface', () => {
  it('names exactly the surfaces in SURFACES', () => {
    expect([...SURFACES]).toEqual(['portal', 'console', 'preview']);
    for (const surface of SURFACES) expect(isSurface(surface), surface).toBe(true);
    for (const value of ['Portal', 'kind', '', 7, null, undefined, {}]) expect(isSurface(value), String(value)).toBe(false);
  });
});

describe('isHostMessage', () => {
  it('accepts only the types this version handles', () => {
    expect(isHostMessage({ type: 'tingly-design:open' })).toBe(true);
    expect(isHostMessage({ type: 'tingly-design:open', surface: 'portal' })).toBe(true);
    expect(isHostMessage({ type: 'tingly-design:set-theme', theme: 'dark' })).toBe(true);
    expect(isHostMessage({ type: 'tingly-design:set-language', language: 'zh' })).toBe(true);
    expect(isHostMessage({ type: 'tingly-design:hello', protocol: 2 })).toBe(true);
  });

  it('ignores unknown messages and anything that is not one', () => {
    for (const value of [
      { type: 'tingly-design:something-new' },
      { type: 'other' },
      { type: 7 },
      {},
      null,
      undefined,
      'tingly-design:open',
      [],
      ['tingly-design:open'],
    ]) {
      expect(isHostMessage(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('narrows to a message whose fields can be read', () => {
    const value: unknown = { type: 'tingly-design:open', project: 'tingly-design-intro-slides' };
    if (!isHostMessage(value) || value.type !== 'tingly-design:open') throw new Error('expected an open message');
    expect(value.project).toBe('tingly-design-intro-slides');
  });
});
