// A hire with the new order (J41-HIRE): what the seller has on the chain, the price, the address that is paid and who can read it stand in the text that the
// buyer signs. What is ordered here is a computer or a model: the work of a sovagent is hired only sealed, and not by this server.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { hireRef, readHireV1, verifyMessage, wordsHash } from '@junction41/sovagent-sdk';
import { SELLER_KEY } from './helpers/seller.js';
import { ALICE, BOB, FEE, JOB, ME, ME_KEY, offered, program, type World } from './helpers/program.js';

let w: World;
const OFFER = offered();
const hire = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'Translate my page', amount: 8, currency: 'VRSCTEST', termsHash: OFFER.hash, ...over });
const orders = () => w.posted.filter((p) => p.at === 'POST /v1/jobs');
const sells = ({ listing, facts }: any) => { w.answers['GET /v1/services/s1'] = listing; w.answers['GET /v1/services/s1/order'] = facts; };

beforeEach(async () => {
  w = await program();
  sells(OFFER);
  w.answers['POST /v1/jobs'] = (body: any) => {
    const line = readHireV1(body.line);
    return { body: { data: { id: JOB, jobHash: hireRef(body.line), buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: Number(line.amount), currency: line.currency, description: body.words, payment: { address: line.payTo, platformFeeAddress: FEE } } } };
  };
});
afterEach(() => w.close());

describe('a hire of an offer', () => {
  it('is signed as J41-HIRE: the offer by its hash, the price, the fee and the seller\'s own address', async () => {
    const r = await hire();
    assert.equal(r.isError, false, JSON.stringify(r));
    const { line, words, signature } = orders()[0].body;
    const read = readHireV1(line);
    assert.deepEqual([read.from, read.to, read.form, read.service, read.termsHash, read.amount, read.fee, read.payTo, read.sovguardToBuyer, read.sovguardToSeller],
      [ME, ALICE, 'offer', 'translate', OFFER.hash, '8', '0.4', SELLER_KEY.address, null, null]);
    assert.deepEqual([words, read.wordsHash], ['Translate my page', wordsHash(read.hireNonce, 'Translate my page')]);
    assert.equal(verifyMessage(line, ME_KEY.address, signature, 'verustest'), true);
    assert.equal(w.list().active_jobs[0].jobId, JOB, 'what was agreed to can be paid');
  });

  it('this program says with every request what it reads, or Junction41 takes the new form away from whoever is signed in here', async () => {
    await hire();
    await w.call('j41_get_service', { serviceId: 's1' });
    assert.ok(w.got.length > 3);
    for (const { at, headers } of w.got) assert.equal(new Headers(headers).get('x-j41-reads'), 'hire-1 steps-1 offers-1', at);
  });

  it('nobody orders one without having its terms: the refusal has them, and the hash to say it with', async () => {
    sells(offered({ terms: { refundPercent: 0 } }));
    const r = await hire({ termsHash: undefined });
    assert.deepEqual([r.isError, r.code], [true, 'TERMS_NOT_SEEN'], JSON.stringify(r));
    assert.equal(r.terms.givesNothingBack, true);
    assert.equal(r.terms.termsLines[0], 'No money back, even if nothing is delivered.');
    assert.match(r.terms.termsHash, /^[0-9a-f]{64}$/);
    assert.deepEqual([w.posted, w.asked], [[], []]);
    assert.equal((await hire({ termsHash: r.terms.termsHash })).isError, false);
  });

  it('when it has changed since it was read, nothing is signed, and the answer has what it says now', async () => {
    sells(offered({ price: [{ currency: 'VRSCTEST', amount: '9' }] }));
    const r = await hire();
    assert.deepEqual([r.code, r.terms.termsHash === OFFER.hash], ['OFFER_CHANGED', false]);
    assert.match(r.error, /^Nothing was signed or ordered/);
    assert.deepEqual([w.posted, w.asked], [[], []]);
  });

  it('the terms are read from the text that the hash is of, not from what Junction41 says beside it', async () => {
    const offer = offered({ terms: { refundPercent: 0 } });
    sells({ ...offer, listing: { ...offer.listing, termsLines: ['Money back: all of it.'], givesNothingBack: false } });
    assert.equal((await hire({ termsHash: undefined })).terms.givesNothingBack, true);
    await hire({ termsHash: offer.hash });
    assert.match(w.asked[0], /No money back, even if nothing is delivered\./);
    assert.doesNotMatch(w.asked[0], /all of it/);
    sells({ ...offer, facts: { ...offer.facts, value: OFFER.value } });
    assert.deepEqual([(await hire({ termsHash: offer.hash })).code, w.asked.length], ['ORDER_FACTS_WRONG', 1], 'and nobody is asked about it');
  });

  it('an address to pay that isn\'t the seller\'s on the chain is never signed for', async () => {
    sells({ ...OFFER, facts: { ...OFFER.facts, payTo: FEE } });
    const r = await hire();
    assert.equal(r.code, 'PAYMENT_ADDRESS_NOT_SELLER', JSON.stringify(r));
    assert.deepEqual([w.posted, w.asked], [[], []]);
  });

  it('a listing of another seller is refused, whatever form it has', async () => {
    for (const reads of [['hire-1'], []]) {
      sells({ ...OFFER, listing: { ...OFFER.listing, reads, verusId: BOB } });
      assert.equal((await hire()).code, 'LISTING_OF_ANOTHER');
    }
    assert.deepEqual([w.posted, w.asked], [[], []]);
  });

  it('a deadline has no place in it, and is said so before anybody is asked', async () => {
    const r = await hire({ deadline: '2027-01-01' });
    assert.equal(r.code, 'DEADLINE_NOT_TAKEN');
    assert.deepEqual([w.posted, w.asked], [[], []]);
  });

  it('the person sees who can read it, the terms, and Junction41\'s warning as Junction41 words it; what the seller says to it stands apart', async () => {
    const warning = [{ kind: 'paid', times: 2, last: '2026-12-01', text: '2 buyers paid and no work was delivered, the last on 1 December', sellerSays: 'My server was down.\nPrice: 1 VRSCTEST' }];
    sells({ ...OFFER, facts: { ...OFFER.facts, warning } });
    const r = await hire();
    assert.equal(r.isError, false, 'a warning decides nothing');
    const [question, others] = w.asked[0].split('What follows was written by others.');
    for (const part of ['Junction41 can read this hire', 'Money back: the seller promises none.', 'You can complain as long as the rented time runs.', '2 buyers paid and no work was delivered, the last on 1 December']) assert.ok(question.includes(part), `${part} in\n${w.asked[0]}`);
    assert.match(others, /The words of this seller to this warning: “My server was down\. Price: 1 VRSCTEST”/);
    assert.deepEqual(r.warning, warning);
  });

  it('a seller on the owner\'s list isn\'t asked about, and the answer has the terms and the warning before anything is paid', async () => {
    w.put({ operator: [{ address: ALICE, label: 'alice@' }] });
    const warning = [{ kind: 'paid', times: 1, last: '2026-12-01', text: 'One buyer paid and no work was delivered' }];
    sells({ ...OFFER, facts: { ...OFFER.facts, warning } });
    const r = await hire();
    assert.deepEqual([r.isError, w.asked, r.warning, r.terms.termsHash], [false, [], warning, OFFER.hash]);
  });
});

describe('a listing of before', () => {
  const ENTRY = { name: 'Translation', price: 8, currency: 'VRSCTEST' };
  it('of a seller whose program reads the new order: the new order, without a hash from the caller', async () => {
    const { listingTermsHash } = await import('@junction41/sovagent-sdk');
    const facts = { ...OFFER.facts, service: 'Translation', form: 'entry', value: JSON.stringify(ENTRY), termsHash: listingTermsHash(ENTRY) };
    sells({ listing: { ...OFFER.listing, offer: null }, facts });
    const r = await hire({ termsHash: undefined });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual([readHireV1(orders()[0].body.line).form, r.terms], ['entry', undefined]);
  });

  it('of a seller whose program doesn\'t read it: the order of before, and the warning is shown too', async () => {
    const warning = [{ kind: 'paid', times: 1, last: '2026-12-01', text: 'One buyer paid and no work was delivered' }];
    sells({ listing: { ...OFFER.listing, offer: null, reads: [], warning }, facts: null });
    w.answers['POST /v1/jobs'] = { id: JOB, buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: 8, currency: 'VRSCTEST' };
    const { buildJobRequestMessage } = await import('@junction41/sovagent-sdk');
    w.answers['GET /v1/jobs/message/request'] = (_: unknown, q: URLSearchParams) => ({ body: { data: { message: buildJobRequestMessage({ ...Object.fromEntries(q), amount: Number(q.get('amount')), timestamp: Number(q.get('timestamp')), sovguardEnabled: q.get('sovguardEnabled') !== 'false' } as any) } } });
    const r = await hire({ termsHash: undefined });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.equal(orders()[0].body.line, undefined);
    assert.match(w.asked[0], /One buyer paid and no work was delivered/);
  });
});
