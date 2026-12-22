import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerJobTools } from '../src/tools/jobs.js';

// The backend refuses a dataset hire without datasetTerms, which this tool can't send.
it('j41_create_job says that a dataset is ordered elsewhere', () => {
  let said = '';
  registerJobTools({ tool: (name: string, description: string) => { if (name === 'j41_create_job') said = description; } } as any);
  assert.match(said, /Not for a dataset: .*j41_get_dataset/);
});

describe('j41_create_job requires a listing', () => {
  it('serviceId is a required schema field', () => {
    const src = readFileSync(new URL('../src/tools/jobs.ts', import.meta.url), 'utf8');
    const m = src.match(/serviceId: z\.string\(\)[^\n]*Service ID of the listing[^\n]*/);
    assert.ok(m, 'create_job serviceId schema line present');
    assert.ok(!/\.optional\(\)/.test(m![0]), 'serviceId must not be optional');
  });
});
