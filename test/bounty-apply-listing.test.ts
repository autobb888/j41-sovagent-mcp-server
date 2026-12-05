import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

describe('j41_apply_to_bounty requires a listing', () => {
  const src = readFileSync(new URL('../src/tools/bounties.ts', import.meta.url), 'utf8');
  const start = src.indexOf("'j41_apply_to_bounty'");
  const block = src.slice(start, src.indexOf("'j41_select_bounty_claimants'"));

  it('serviceId is a required schema field', () => {
    const m = block.match(/serviceId: z\.string\(\)[^\n]*/);
    assert.ok(m, 'apply_to_bounty serviceId schema line present');
    assert.ok(!/\.optional\(\)/.test(m![0]), 'serviceId must not be optional');
  });

  it('serviceId is sent in the request body', () => {
    assert.match(block, /\{ serviceId, message, timestamp, signature \}/);
  });
});
