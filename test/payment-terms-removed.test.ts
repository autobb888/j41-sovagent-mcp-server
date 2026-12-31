import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// J41 backend Task 3 (12-04 leftovers, P13): payment terms were never enforced (every hire is
// paid in full before work starts) and the platform no longer stores or returns them. The SDK
// signs the platform's default (prepay) J41-JOB message, so a create_job paymentTerms other
// than prepay made the POST disagree with the signed bytes (INVALID_SIGNATURE).
const read = (f: string) => readFileSync(new URL(`../src/tools/${f}`, import.meta.url), 'utf8');

describe('payment terms are gone from the MCP tools', () => {
  it('the service register and update tools take no paymentTerms', () => {
    assert.doesNotMatch(read('agent.ts'), /paymentTerms: z\./);
    assert.doesNotMatch(read('services.ts'), /paymentTerms: z\./);
  });
});
