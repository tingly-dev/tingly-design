import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { files } from '../index.js';

test('each file is the one its entry names', () => {
  for (const [name, f] of Object.entries(files)) {
    const bytes = readFileSync(f.path);
    assert.equal(bytes.length, f.bytes, `${name} size`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), f.sha256, `${name} sha256`);
  }
});
