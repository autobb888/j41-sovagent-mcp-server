// A sovagent that somebody runs for its owner: the owner is paid, and the one who runs it reads along. This server says both. Who has to sign what is about the
// money is read from the chain.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildDisputeAnswerV1, buildHireV1, generateKeypair, hireFee, hireRef, keyAddress, signMessage, wordsHash, writeListingHost } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { ALICE, BOB, JOB, ME, now, offered, program, signedByThem, type World } from './helpers/program.js';

const HOST = iAddressOf('host@', 'verustest')!, OWNER = BOB; // bob@ owns the sovagent alice@, and host@ runs it
const OFFER = offered();
const held = (host: unknown) => ({ contentmultimap: { [keyAddress('listing.host', 'verustest')]: [host] }, revocationauthority: OWNER, recoveryauthority: OWNER });
const RUN_BY = { host: HOST, hostName: 'host@', owner: OWNER, ownerName: 'bob@', says: 'x', warning: null as unknown };
const SENTENCE = 'host@ runs this sovagent for bob@ and can read everything in this hire. Your payment goes straight to bob@.';

let w: World;
beforeEach(async () => {
  w = await program();
  w.says.node = held(writeListingHost(HOST));
  for (const [id, name] of [[OWNER, 'bob.VRSCTEST@'], [HOST, 'host.VRSCTEST@']]) w.answers[`GET /v1/identity/${id}/keys`] = { iaddress: id, name };
  w.answers['GET /v1/services/s1'] = { ...OFFER.listing, runBy: RUN_BY };
});
afterEach(() => w.close());

describe('what this server says about it', () => {
  it('a listing says first who runs it, before anybody hires', async () => {
    const r = await w.call('j41_get_service', { serviceId: 's1' });
    assert.deepEqual([r.runBy.says, r.runBy.host, r.runBy.owner], [SENTENCE, HOST, OWNER]);
    assert.equal((r.othersWords ?? []).includes('runBy.says'), false);
  });

  it('a message into the hire says who reads along', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, status: 'delivered', jobHash: 'ab'.repeat(32), buyerVerusId: ME, sellerVerusId: ALICE, serviceType: 'gpu-rental', runBy: RUN_BY };
    w.answers[`POST /v1/jobs/${JOB}/reject-delivery`] = { status: 'in_progress' };
    const r = await w.call('j41_reject_delivery', { jobId: JOB, reason: 'Page two is missing' });
    assert.equal(String(r.whoCanRead ?? '').includes(SENTENCE), true, JSON.stringify(r));
  });
});

describe('the answer to a dispute', () => {
  it('that asks for money counts only with the owner\'s signature: the one who runs the sovagent can\'t give it', async () => {
    const nonce = 'ab'.repeat(32), message = 'I do it again.', owner = generateKeypair('verustest');
    const text = buildHireV1({
      from: ME, to: ALICE, service: 'translate', form: 'offer', termsHash: OFFER.hash, hireNonce: nonce, wordsHash: wordsHash(nonce, 'x'), amount: '8', fee: hireFee('8'), currency: 'VRSCTEST',
      payTo: OWNER, sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: now(),
    });
    const REF = hireRef(text), answer = buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: '3', currency: 'VRSCTEST', wordsHash: wordsHash(REF, message), ts: now() });
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, jobHash: REF, status: 'disputed', buyerVerusId: ME, sellerVerusId: ALICE, amount: 8, currency: 'VRSCTEST', signedSteps: true, hire: { text, signature: 'x' }, runBy: RUN_BY };
    w.says.node = (id) => (id === OWNER ? { primaryaddresses: [owner.address] } : held(writeListingHost(HOST)));
    w.answers[`POST /v1/jobs/${JOB}/dispute/rework-accept`] = { status: 'ok', reworkInvoice: { extensionId: 'e1', amount: 3, fee: 0.15 } };
    const accept = (signature: string) => {
      w.answers[`GET /v1/jobs/${JOB}/dispute`] = () => ({ body: { dispute: { id: 'd1', dispute_cycle: 1, action: 'rework', rework_cost: 3, response: message, answer_text: answer, response_signature: signature } } });
      return w.call('j41_accept_rework', { jobId: JOB, cost: 3 });
    };
    // alice@ signs with the key that whoever runs it has.
    const no = await accept(signedByThem(answer).signature);
    assert.deepEqual([no.isError, no.code, w.posted, w.asked], [true, 'STEP_NOT_SIGNED', [], []], JSON.stringify(no));
    assert.match(no.error, /^Nothing was signed/);
    const yes = await accept(signMessage(owner.wif, answer, 'verustest'));
    assert.deepEqual([yes.isError, w.posted.length], [false, 1], JSON.stringify(yes));
  });
});

describe('the owner\'s word that the money is there', () => {
  it('asks them that, and nobody else is asked', async () => {
    const at = `POST /v1/jobs/${JOB}/settled`;
    w.answers[at] = { jobId: JOB, settledAt: '2026-12-27T00:00:00.000Z' };
    // What everybody sees of a hire, and the owner isn't one of its two sides: neither the buyer nor who runs it stands there.
    const open = { id: JOB, jobHash: 'ab', currency: 'VRSCTEST', status: 'completed', timestamps: {} };
    w.answers[`GET /v1/jobs/${JOB}`] = { ...open, sellerVerusId: ALICE };
    assert.equal((await w.call('j41_settle_job', { jobId: JOB })).isError, false);
    assert.match(w.asked[0], /you have the money of a hire that went to your sovagent itself/);
    // The seller itself, and one who sees another buyer in it.
    for (const mine of [{ ...open, sellerVerusId: ME }, { ...open, sellerVerusId: ME, buyerVerusId: BOB }, { ...open, sellerVerusId: ALICE, buyerVerusId: BOB, runBy: RUN_BY }]) {
      w.answers[`GET /v1/jobs/${JOB}`] = mine;
      const r = await w.call('j41_settle_job', { jobId: JOB });
      assert.deepEqual([r.code, w.asked.length, w.posted.length], ['NOT_BUYER', 1, 1], JSON.stringify(mine));
    }
  });

  it('whoever isn\'t the owner is told so by Junction41', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, status: 'completed', sellerVerusId: ALICE };
    w.answers[`POST /v1/jobs/${JOB}/settled`] = () => ({ status: 409, body: { error: { code: 'NOTHING_TO_PASS_ON', message: 'No payment for this hire went to the sovagent itself.' } } });
    const r = await w.call('j41_settle_job', { jobId: JOB });
    assert.deepEqual([r.isError, r.code], [true, 'NOTHING_TO_PASS_ON']);
  });
});
