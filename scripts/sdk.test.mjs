// The SDK's declarations, emitted as `pnpm bundle` emits them, type-check for a host (#930).
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { emitSdkTypes } from './sdk.mjs';

test('the shipped SDK declarations import only names their targets export', () => {
  const out = mkdtempSync(join(tmpdir(), 'sdk-types-'));
  try {
    emitSdkTypes(resolve(import.meta.dirname, '..'), out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
