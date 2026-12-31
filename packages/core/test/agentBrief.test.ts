import { describe, expect, it } from 'vitest';
import { agentBrief, agentPromptText, agentSystemText, interjectNote, pageLinkNote } from '../src/agentBrief';

const base = { kind: 'slides' as const, project: 'deck', dir: '/p/deck', absProject: '/p/deck', skillFile: '/skills/slides/SKILL.md', replyLanguage: 'Answer in English.', ask: { prompt: 'Bigger title' } };

describe('agentBrief', () => {
  it('puts the backend notes before the new-project and page-link notes, and the request last', () => {
    const b = agentBrief({ ...base, notes: ['Reference folders. x', ''], kindTools: true, newProject: true, images: false, cli: null });
    const parts = b.prompt.split('\n\n');
    expect(parts[0]).toBe('Deck folder: /p/deck/');
    expect(parts[1]).toBe('Reference folders. x');
    expect(parts[2]).toMatch(/^New projects\. .*node scripts\/new-project\.mjs deck /);
    expect(parts[3]).toBe(pageLinkNote('deck', 'slides'));
    expect(parts.at(-2)).toBe('Answer in English.');
    expect(parts.at(-1)).toBe('Request: Bigger title');
    expect(b.prompt).toBe(agentPromptText(base.ask, 'slides', '/p/deck', 'Answer in English.', ['Reference folders. x', '', parts[2], parts[3]]));
  });
  it('says what a backend without a command line, scripts or pictures has', () => {
    const b = agentBrief({ ...base, kindTools: false, newProject: false, images: false, cli: null });
    expect(b.prompt).not.toContain('New projects.');
    expect(b.systemPrompt).toBe(agentSystemText('slides', '/skills/slides/SKILL.md', '', { kindTools: false, newProject: false, images: false, cli: null }, '/p/deck'));
    expect(b.systemPrompt).toContain('/skills/slides/SKILL.md');
    expect(b.systemPrompt).toContain('This build has no tingly-design command line');
    expect(b.systemPrompt).toContain('not available in this run: node scripts/new-project.mjs');
    // as in a Tingly Box thread: the permission mode is the limit, auto unless the request names another
    expect(b).toEqual({ prompt: b.prompt, systemPrompt: b.systemPrompt, permissionMode: 'auto' });
  });
  it('adds the image note and the check command when the backend has them', () => {
    const b = agentBrief({ ...base, kind: 'motion', kindTools: true, newProject: true, images: true, cli: 'node tingly-design.mjs' });
    expect(b.systemPrompt).toContain('node scripts/image-gen.mjs deck');
    expect(b.systemPrompt).toContain('node tingly-design.mjs check "/p/deck" --json');
    expect(b.systemPrompt).toContain('node tingly-design.mjs motion outline "/p/deck"');
    expect(b.systemPrompt).toContain('node tingly-design.mjs motion look "/p/deck"');
    expect(b.systemPrompt).toContain('node tingly-design.mjs effects list "/p/deck"');
  });
  it('never tells a dashboard run about a query script it lacks', () => {
    const go = agentBrief({ ...base, kind: 'dashboard', kindTools: false, newProject: false, images: false, cli: null }).systemPrompt;
    expect(go).not.toContain('To query a SQLite database: node scripts/dash-query.mjs');
    expect(go).toMatch(/not available in this run: .*node scripts\/dash-query\.mjs \(query a SQLite file read only with another tool/);
    const node = agentBrief({ ...base, kind: 'dashboard', kindTools: true, newProject: true, images: false, cli: 'node tingly-design.mjs' }).systemPrompt;
    expect(node).toContain('To query a SQLite database: node scripts/dash-query.mjs <dashboard folder>/data/<db> "<SQL>" (read only).');
    expect(node).not.toContain('not available in this run');
  });
  it('advises on tools instead of forbidding them', () => {
    for (const kind of ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'] as const) {
      const sys = agentBrief({ ...base, kind, kindTools: true, newProject: true, images: false, cli: 'node tingly-design.mjs' }).systemPrompt;
      expect(sys, kind).not.toMatch(/Do not run builds|only shell you may run/);
      expect(sys, kind).toContain('Use the shell, the web and your other tools as the work needs.');
    }
  });
  it('wraps a message sent into a running turn', () => {
    expect(interjectNote('also blue')).toMatch(/while you were still working[\s\S]*\n\nalso blue$/);
  });
});

describe('the permission mode a request asks for', () => {
  const brief = (permissionMode?: string) => agentBrief({ ...base, ask: { ...base.ask, ...(permissionMode !== undefined ? { permissionMode } : {}) }, kindTools: false, newProject: false, images: false, cli: null });
  it('is passed on when Claude Code takes it, and is auto otherwise, as in Tingly Box', () => {
    expect(brief('bypassPermissions').permissionMode).toBe('bypassPermissions');
    expect(brief('default').permissionMode).toBe('default');
    for (const m of [undefined, '', 'manual-ish', 'BYPASS']) expect(brief(m).permissionMode).toBe('auto');
  });
  it('does not reach the words of the request', () => {
    expect(brief('bypassPermissions').prompt).not.toContain('bypassPermissions');
  });
});
