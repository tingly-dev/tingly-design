import { describe, expect, it } from 'vitest';
import { connectionSettings } from '../src/claudeSettings';

describe('the connection a run is given', () => {
  it('is left to the person when they sign in themselves', () => {
    expect(connectionSettings({ env: {}, own: false })).toBeNull();
  });
  it('sets the chosen address and key, and empties every other connection variable', () => {
    expect(connectionSettings({ env: { ANTHROPIC_BASE_URL: 'http://gw', ANTHROPIC_AUTH_TOKEN: 't' }, own: true })).toEqual({
      env: { ANTHROPIC_BASE_URL: 'http://gw', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_API_KEY: '', CLAUDE_CODE_USE_BEDROCK: '', CLAUDE_CODE_USE_VERTEX: '', CLAUDE_CODE_USE_FOUNDRY: '' },
    });
  });
});
