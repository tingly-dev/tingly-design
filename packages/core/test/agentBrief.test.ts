import { describe, expect, it } from 'vitest';
import { agentBrief, agentPromptText, agentSystemText, agentTools, interjectNote, pageLinkNote } from '../src/agentBrief';

const base = { kind: 'slides' as const, project: 'deck', dir: '/p/deck', absProject: '/p/deck', skillFile: '/skills/slides/SKILL.md', replyLanguage: 'Answer in English.', ask: { prompt: 'Bigger title' } };

describe('agentTools', () => {
  const scope = { read: ['/skills'], write: ['/p/deck'] };
  it('lists what a full Node run may use, in --allowedTools order: an edit rule for the project, never a bare file tool', () => {
    expect(agentTools('motion', { kindTools: true, newProject: true, images: true, cli: 'node tingly-design.mjs' }, scope)).toEqual([
      'Edit(//p/deck/**)',
      'Bash(node scripts/new-project.mjs:*)', 'Bash(node scripts/image-gen.mjs:*)',
      'Bash(node tingly-design.mjs check:*)', 'Bash(node tingly-design.mjs export:*)', 'Bash(node tingly-design.mjs motion:*)', 'Bash(node tingly-design.mjs effects:*)',
    ]);
    expect(agentTools('dashboard', { kindTools: true, newProject: false, images: false, cli: null }, scope)).toEqual(['Edit(//p/deck/**)', 'Bash(node scripts/dash-query.mjs:*)']);
  });
  it('gives a backend with nothing but files only the edit rule', () => {
    expect(agentTools('dashboard', { kindTools: false, newProject: false, images: false, cli: null }, scope)).toEqual(['Edit(//p/deck/**)']);
  });
});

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
    expect(b.systemPrompt).toBe(agentSystemText('slides', '/skills/slides/SKILL.md', '', null, '/p/deck'));
    expect(b.systemPrompt).toContain('/skills/slides/SKILL.md');
    expect(b.systemPrompt).toContain('This build has no command line to check with');
    expect(b.allowedTools).toEqual(['Edit(//p/deck/**)']);
    expect(b.tools).toEqual(['Read', 'Edit', 'Write', 'Glob', 'Grep']);
    expect(b.permissionMode).toBe('default');
    expect(b.scope).toEqual({ read: [], write: ['/p/deck'], deny: [] });
  });
  it('adds the image note and the check command when the backend has them', () => {
    const b = agentBrief({ ...base, kind: 'motion', kindTools: true, newProject: true, images: true, cli: 'node tingly-design.mjs' });
    expect(b.systemPrompt).toContain('node scripts/image-gen.mjs deck');
    expect(b.systemPrompt).toContain('node tingly-design.mjs check "/p/deck" --json');
    expect(b.systemPrompt).toContain('node tingly-design.mjs motion outline "/p/deck"');
    expect(b.systemPrompt).toContain('node tingly-design.mjs motion look "/p/deck"');
    expect(b.systemPrompt).toContain('node tingly-design.mjs effects list "/p/deck"');
  });
  it('wraps a message sent into a running turn', () => {
    expect(interjectNote('also blue')).toMatch(/while you were still working[\s\S]*\n\nalso blue$/);
  });
});
