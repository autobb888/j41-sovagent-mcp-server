import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApplyBountyMessage, buildBountyAwardMessage, buildPostBountyMessage } from '../src/tools/bounty-messages.js';

describe('wave 2: bounty signing messages match the backend golden', () => {
  it('J41-BOUNTY-APPLY golden', () => {
    assert.equal(
      buildApplyBountyMessage('b-golden', 'svc-golden', 'iGoldenApplicant', 1700000000),
      'J41-BOUNTY-APPLY|Bounty:b-golden|Service:svc-golden|Applicant:iGoldenApplicant|Ts:1700000000|I apply to claim this bounty with this listing.',
    );
  });
  it('J41-BOUNTY-AWARD golden sorts the applicant i-addresses', () => {
    assert.equal(
      buildBountyAwardMessage('b-golden', ['iZed', 'iAlpha'], 1700000000),
      'J41-BOUNTY-AWARD|Bounty:b-golden|Applicants:iAlpha,iZed|Ts:1700000000|I award this bounty to the listed applicants.',
    );
  });
  it('J41-BOUNTY post canonicalizes the amount', () => {
    assert.equal(
      buildPostBountyMessage('Find bugs', '100', 'VRSCTEST', 1700000000),
      'J41-BOUNTY|Post:Find bugs|Amount:100.0000|Currency:VRSCTEST|Ts:1700000000|I commit to funding this bounty.',
    );
  });
  it('the bounty tools sign with these builders, never an inline legacy string', () => {
    const src = readFileSync(new URL('../src/tools/bounties.ts', import.meta.url), 'utf8');
    assert.match(src, /buildApplyBountyMessage\(bountyId, serviceId, applicant, timestamp\)/);
    assert.match(src, /buildBountyAwardMessage\(bountyId, verusIds as string\[\], timestamp\)/);
    assert.match(src, /buildPostBountyMessage\(title, amount, currency, timestamp\)/);
    assert.doesNotMatch(src, /J41-BOUNTY-SELECT|`J41-BOUNTY/);
  });
});
