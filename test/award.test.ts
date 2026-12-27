// The award of a bounty is a hire of each one who is chosen, on the terms of the listing that they applied with. So its terms are read first, the person sees
// them, and Junction41 hears which ones were read: when a seller changes theirs in between, nobody is awarded.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ALICE, BOB, offered, program, type World } from './helpers/program.js';

const PLAIN = { seller: BOB, service: 'Plain', form: 'none', termsHash: null, value: null, payTo: BOB, currency: 'VRSCTEST', sovguardToSeller: null, reads: [], warning: null };
const { facts, hash } = offered();
let w: World;
const award = (applicantIds: string[], listings?: object[]) => w.call('j41_select_bounty_claimants', { bountyId: 'b', applicantIds, listings });
const sent = () => w.posted.filter((p) => p.at === 'POST /v1/bounties/b/select').map((p) => p.body.listings);
const read = (over: object = {}) => ({ applicantId: 'a1', termsHash: hash, ...over });

beforeEach(async () => {
  w = await program();
  w.answers['GET /v1/bounties/b'] = { title: 't', amount: 8, currency: 'VRSCTEST', applications: [{ id: 'a1', applicant_verus_id: ALICE, service_id: 's1' }, { id: 'a2', applicant_verus_id: BOB, service_id: 's2' }] };
  w.answers['GET /v1/services/s1/order'] = facts;
  w.answers['GET /v1/services/s2/order'] = PLAIN;
  w.answers['POST /v1/bounties/b/select'] = { bountyId: 'b', status: 'awarded', jobsCreated: [] };
});
afterEach(() => w.close());

describe('the award of a bounty', () => {
  it('without what the seller promises read first nobody is awarded, also one of the owner\'s list; the answer says it for each', async () => {
    w.put({ operator: [{ address: ALICE, label: 'a' }, { address: BOB, label: 'b' }] });
    const r = await award(['a1', 'a2']);
    assert.deepEqual([r.isError, r.code, w.asked, w.posted], [true, 'TERMS_NOT_SEEN', [], []], JSON.stringify(r));
    assert.match(r.error, /^Nothing was signed or awarded: /);
    assert.deepEqual(r.terms.map((t: any) => [t.applicantId, t.termsHash, t.termsLines.length > 0]), [['a1', hash, true]]);
    assert.deepEqual(r.othersWords ?? [], [], 'the terms are in Junction41\'s words');
  });

  it('with it, the person sees the terms of each, and Junction41 hears what was read', async () => {
    const r = await award(['a1', 'a2'], [read()]);
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.match(w.asked[0], new RegExp(`What holds for the hire of alice\\.VRSCTEST@ \\(${ALICE}\\):\\n- `));
    assert.equal(w.asked[0].includes(`What holds for the hire of ${BOB}`), false, 'a listing without an offer promises nothing here');
    assert.deepEqual(sent(), [[{ applicantId: 'a1', serviceId: 's1', termsHash: hash }, { applicantId: 'a2', serviceId: 's2', termsHash: null }]]);
  });

  it('a listing that changed since it was read, here or on the way', async () => {
    const r = await award(['a1'], [read({ termsHash: 'ab'.repeat(32) })]);
    assert.deepEqual([r.code, r.terms[0].termsHash, w.asked, w.posted], ['OFFER_CHANGED', hash, [], []], JSON.stringify(r));
    w.answers['POST /v1/bounties/b/select'] = () => ({ status: 409, body: { error: { code: 'OFFER_CHANGED', message: 'The listing of alice@ has changed since you read it.', applicant: ALICE, detail: 'cd'.repeat(32) } } });
    const late = await award(['a1'], [read()]);
    assert.deepEqual([late.isError, late.code], [true, 'OFFER_CHANGED']);
  });

  it('a listing that is another seller\'s, or isn\'t there any more', async () => {
    w.answers['GET /v1/services/s1/order'] = { ...facts, seller: BOB };
    assert.equal((await award(['a1'], [read()])).code, 'ORDER_FACTS_WRONG');
    w.answers['GET /v1/services/s1/order'] = () => ({ status: 404, body: { error: { code: 'SERVICE_NOT_FOUND', message: 'The seller\'s VerusID doesn\'t have this listing now.' } } });
    assert.equal((await award(['a1'], [read()])).code, 'SERVICE_NOT_FOUND');
    assert.deepEqual([w.asked, w.posted], [[], []]);
  });

  it('an application without a listing, and an older Junction41: it goes as before, and the server decides', async () => {
    w.answers['GET /v1/services/s1/order'] = () => ({ status: 404, body: { message: 'Route not found', error: 'Not Found', statusCode: 404 } });
    assert.equal((await award(['a1'])).isError, false);
    w.answers['GET /v1/bounties/b'] = { title: 't', amount: 8, currency: 'VRSCTEST', applications: [{ id: 'a1', applicant_verus_id: ALICE }] };
    assert.equal((await award(['a1'])).isError, false);
    assert.deepEqual(sent(), [undefined, undefined]);
  });
});
