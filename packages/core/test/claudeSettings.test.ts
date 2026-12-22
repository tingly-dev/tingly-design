import { describe, expect, it } from 'vitest';
import { userClaudeCarry } from '../src/claudeSettings';

const file = JSON.stringify({
  model: 'some-model',
  apiKeyHelper: 'helper',
  env: { ANTHROPIC_BASE_URL: 'http://gw', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: 1, HTTPS_PROXY: 'http://proxy', ANTHROPIC_DEFAULT_OPUS_MODEL: 'o' },
  permissions: { allow: ['Write'], defaultMode: 'bypassPermissions', additionalDirectories: ['/'] },
  hooks: { PreToolUse: [] },
});

describe('what a run takes from the person\'s Claude Code settings', () => {
  it('hands back the connection and nothing that grants', () => {
    expect(userClaudeCarry(file, false)).toEqual({
      env: { ANTHROPIC_BASE_URL: 'http://gw', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1', HTTPS_PROXY: 'http://proxy', ANTHROPIC_DEFAULT_OPUS_MODEL: 'o' },
      model: 'some-model',
      settings: { apiKeyHelper: 'helper' },
    });
  });
  it('leaves the file\'s address and credentials out when the run brings its own', () => {
    expect(userClaudeCarry(file, true)).toEqual({ env: { HTTPS_PROXY: 'http://proxy', ANTHROPIC_DEFAULT_OPUS_MODEL: 'o' }, model: 'some-model', settings: null });
  });
  it('takes nothing from a file it cannot read', () => {
    for (const text of ['', '{', 'null', '3']) expect(userClaudeCarry(text, false)).toEqual({ env: {}, model: '', settings: null });
  });
});
