import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

describe('j41_create_job requires a listing', () => {
  it('serviceId is a required schema field', () => {
    const src = readFileSync(new URL('../src/tools/jobs.ts', import.meta.url), 'utf8');
    const m = src.match(/serviceId: z\.string\(\)[^\n]*Service ID of the listing[^\n]*/);
    assert.ok(m, 'create_job serviceId schema line present');
    assert.ok(!/\.optional\(\)/.test(m![0]), 'serviceId must not be optional');
  });
});
