// A refund that may be paid already: Junction41 saw a transaction that could be it, or something else, and counts it for nothing until somebody says what it
// was (`paymentAmbiguities`). Every tool that says that the refund is open names that transaction first, and nothing is paid to this buyer without a question.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sendsPath } from '../src/allowlist.js';
import { getAgent } from '../src/state.js';
import { asHired } from './helpers/hire.js';
import { ALICE, BOB, FEE, JOB, ME, program, type World } from './helpers/program.js';

const TX = 'ab'.repeat(32), WAY = 'cd'.repeat(32), at = `/v1/jobs/${JOB}`;
const job = (over: object = {}) => ({ id: JOB, jobHash: 'cd'.repeat(32), buyerVerusId: ALICE, sellerVerusId: ME, status: 'disputed', amount: 8, currency: 'VRSCTEST', description: 'x', ...over });
const SEEN = { paymentAmbiguities: [{ txid: TX, legs: [`refund:${JOB}`, 'fee:other'], reason: 'ambiguous' }] };
const dispute = (over: object = {}) => ({ dispute: { job_id: JOB, action: 'refund', refund_percent: 50, refund_txid: null, refund_owed: '4', reason: 'late', ...over } });
let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());
const first = (r: any) => Object.keys(r).filter((k) => !['isError', 'more'].includes(k))[0];
const asksFor = (path: string) => w.got.filter((g) => g.at === `GET ${path}`).length;

describe('what the tools say', () => {
  it('a hire: the transaction first, and not to pay again', async () => {
    w.answers[`GET ${at}`] = job(SEEN);
    const r = await w.call('j41_get_job', { jobId: JOB });
    assert.deepEqual([first(r), r.refundSeen.transactions, r.paymentAmbiguities], ['refundSeen', [TX], SEEN.paymentAmbiguities]);
    assert.match(r.refundSeen.means, /Don't pay again.*j41_submit_refund_txid/);
    assert.deepEqual(r.othersWords, ['description'], 'the sentence is this server\'s');
    w.answers['GET /v1/me/jobs'] = () => ({ body: { data: [job(SEEN), job()] } });
    assert.deepEqual((await w.call('j41_list_jobs', { role: 'seller' })).data.map((j: any) => j.refundSeen?.transactions), [[TX], undefined]);
  });
  it('the same of a sealed hire', async () => {
    const sealed = { v: 2, sovguard: { toBuyer: null, toSeller: null } };
    w.answers[`GET ${at}`] = job({ ...SEEN, sealed });
    assert.deepEqual((await w.call('j41_get_job', { jobId: JOB })).refundSeen.transactions, [TX]);
    w.answers[`GET ${at}`] = job({ sealed, status: 'cancelled', declined: { reason: 'no_time', message: 'x', note: null } });
    assert.match((await w.call('j41_get_job', { jobId: JOB })).statusMeans, /^The seller said no\./);
  });
  it('a refund that is on its way: it is recorded by itself, and isn\'t paid again', async () => {
    const refundsSeen = [{ txid: WAY, leg: `refund:${JOB}`, side: 'labour', confirmations: 0, required: 1 }];
    w.answers[`GET ${at}`] = job({ refundsSeen });
    const r = await w.call('j41_get_job', { jobId: JOB });
    assert.deepEqual([first(r), r.refundSeen.transactions, r.othersWords], ['refundSeen', [WAY], ['description']]);
    assert.match(r.refundSeen.means, /^Junction41 saw this pay the refund\. It is recorded by itself once it is confirmed\. Don't pay again\.$/);
    w.answers[`GET ${at}/dispute`] = () => ({ body: dispute() });
    assert.deepEqual((await w.call('j41_get_dispute', { jobId: JOB })).refundSeen.transactions, [WAY]);
    w.answers[`GET ${at}`] = job({ ...SEEN, refundsSeen });
    const both = (await w.call('j41_get_job', { jobId: JOB })).refundSeen;
    assert.deepEqual([both.transactions, both.means.includes(`saw ${WAY} pay the refund.`), both.means.includes(`saw ${TX}, and can't say`)], [[WAY, TX], true, true], both.means);
    w.answers[`GET ${at}`] = job({ ...SEEN, refundsSeen: [{ txid: TX, leg: `refund:${JOB}` }] });
    assert.doesNotMatch((await w.call('j41_get_job', { jobId: JOB })).refundSeen.means, /can't say/);
    w.answers[`GET ${at}`] = job({ refundsSeen: [] });
    assert.equal('refundSeen' in await w.call('j41_get_job', { jobId: JOB }), false);
  });
  it('one that could be something else only isn\'t a refund', async () => {
    for (const paymentAmbiguities of [[{ txid: TX, legs: ['price:x', 'fee:x'] }], [], null, undefined, [{ txid: TX }]]) {
      w.answers[`GET ${at}`] = job({ paymentAmbiguities });
      assert.equal('refundSeen' in await w.call('j41_get_job', { jobId: JOB }), false, JSON.stringify(paymentAmbiguities));
    }
  });
  it('a dispute whose refund counts as open', async () => {
    w.answers[`GET ${at}/dispute`] = () => ({ body: dispute() });
    w.answers[`GET ${at}`] = job(SEEN);
    const r = await w.call('j41_get_dispute', { jobId: JOB });
    assert.deepEqual([first(r), r.refundSeen.transactions, r.dispute.refund_owed], ['refundSeen', [TX], '4']);
    w.answers[`GET ${at}`] = job();
    assert.equal('refundSeen' in await w.call('j41_get_dispute', { jobId: JOB }), false);
    delete w.answers[`GET ${at}`];
    const not = await w.call('j41_get_dispute', { jobId: JOB });
    assert.deepEqual([not.isError, first(not), not.refundSeen.transactions], [false, 'refundSeen', null]);
    assert.match(not.refundSeen.means, /couldn't be read.*Look at j41_get_job before anything is paid/);
  });
  it('one that is paid, or has no refund, is said as before, and the hire isn\'t asked for', async () => {
    for (const over of [{ refund_txid: TX }, { action: 'rework', refund_owed: null }, { action: 'pending', refund_owed: '0' }]) {
      w.answers[`GET ${at}/dispute`] = () => ({ body: dispute(over) });
      assert.equal('refundSeen' in await w.call('j41_get_dispute', { jobId: JOB }), false);
    }
    assert.equal(asksFor(at), 0);
    w.answers[`GET ${at}/dispute`] = () => ({ body: dispute({ action: 'rejected', refund_owed: '4' }) }); // Junction41 decided it
    w.answers[`GET ${at}`] = job(SEEN);
    assert.deepEqual((await w.call('j41_get_dispute', { jobId: JOB })).refundSeen.transactions, [TX]);
  });
  it('a warning that goes when it is paid back', async () => {
    const warning = (over: object = {}) => ({ id: 'w1', kind: 'refund_unpaid', jobId: JOB, notedAt: '2026-12-01T10:00:00.000Z', what: 'A refund wasn\'t paid.', goesWhen: 'It goes when the money is back.', payBack: 4, sellerSays: null, ...over });
    w.answers['GET /v1/me/warnings'] = [warning(), warning({ id: 'w2', payBack: null, jobId: 'other' })];
    w.answers[`GET ${at}`] = job(SEEN);
    const r = await w.call('j41_get_my_warnings');
    assert.deepEqual([Object.keys(r[0])[0], r[0].refundSeen.transactions, r[1]], ['refundSeen', [TX], warning({ id: 'w2', payBack: null, jobId: 'other' })]);
    assert.deepEqual([asksFor(at), asksFor('/v1/jobs/other')], [1, 0]);
    w.answers[`GET ${at}`] = job();
    assert.deepEqual((await w.call('j41_get_my_warnings'))[0], warning());
  });
});

describe('a payment to that buyer', () => {
  let paid: unknown[];
  const pay = (to = ALICE, amount = 4) => { fs.rmSync(sendsPath(), { force: true }); return w.call('j41_send_multi_payment', { outputs: [{ address: to, amount }] }); };
  const sales = (...all: object[]) => { w.answers['GET /v1/me/jobs'] = () => ({ body: { data: all } }); };
  const listed = (...all: string[]) => w.put({ operator: all.map((address) => ({ address, label: 'x' })) });
  beforeEach(() => {
    paid = [];
    Object.assign(getAgent() as object, { sendMultiPayment: async (outputs: any) => { paid.push(outputs); return 'ef'.repeat(32); } });
    w.answers[`GET ${at}/refund-invoice`] = { type: 'refund', address: FEE, amount: 4, currency: 'VRSCTEST' };
    sales(job(SEEN));
  });

  for (const [what, to] of [['their VerusID', ALICE], ['the address of the refund', FEE]]) {
    it(`${what} on the owner's list: the person is asked, and reads the transaction`, async () => {
      listed(to);
      w.reply = () => ({ action: 'accept', content: { yes: false } });
      const no = await pay(to);
      assert.deepEqual([no.isError, paid, w.asked.length], [true, [], 1], JSON.stringify(no));
      assert.ok(w.asked[0].includes(`could be the refund of the hire ${JOB} a second time`) && w.asked[0].includes(TX), w.asked[0]);
      w.reply = () => ({ action: 'accept', content: { yes: true } });
      assert.deepEqual([(await pay(to)).isError, paid.length], [false, 1]);
      assert.deepEqual(w.got.find((g) => g.at === 'GET /v1/me/jobs')!.query.get('role'), 'seller');
    });
  }
  it('a refund that is on its way: the person is asked too, and reads that it is paid already', async () => {
    listed(ALICE);
    sales(job({ refundsSeen: [{ txid: WAY, leg: `refund:${JOB}`, side: 'labour', confirmations: 0, required: 1 }] }));
    w.reply = () => ({ action: 'accept', content: { yes: false } });
    assert.deepEqual([(await pay()).isError, paid, w.asked.length], [true, [], 1]);
    assert.ok(w.asked[0].includes(`could be the refund of the hire ${JOB} a second time. Junction41 saw ${WAY} pay it already`), w.asked[0]);
    assert.doesNotMatch(w.asked[0], /can't say|have your AI name it/);
  });
  it('not on the list: the question that comes anyway says it too', async () => {
    await pay();
    assert.deepEqual([w.asked.length, w.asked[0].includes(TX)], [1, true]);
  });
  it('a program that can\'t ask pays nothing, and is told which transaction to name', async () => {
    await w.close();
    w = await program({ capabilities: {} });
    Object.assign(getAgent() as object, { sendMultiPayment: async (outputs: any) => { paid.push(outputs); return 'ef'.repeat(32); } });
    w.answers[`GET ${at}/refund-invoice`] = { address: FEE };
    sales(job(SEEN)); listed(ALICE, BOB);
    const r = await pay();
    assert.deepEqual([r.isError, r.code, paid], [true, 'FINANCIAL_OP_BLOCKED', []]);
    assert.match(r.error, new RegExp(`${TX}.*${JOB}.*j41_submit_refund_txid`));
    assert.equal((await pay(BOB)).isError, false, 'somebody else is paid as before');
  });
  it('nobody is asked where nothing is unclear, where it is about somebody else, or where the refund is paid', async () => {
    listed(ALICE, BOB, FEE);
    assert.equal((await pay(BOB)).isError, false);
    sales(job());
    assert.equal((await pay()).isError, false);
    sales(job(SEEN));
    w.answers[`GET ${at}/refund-invoice`] = () => ({ status: 400, body: { error: { code: 'NO_REFUND_PENDING', message: 'x' } } });
    assert.equal((await pay()).isError, false);
    assert.deepEqual([paid.length, w.asked], [3, []]);
  });
  it('when the sales or the address can\'t be read, it isn\'t taken for clear', async () => {
    listed(ALICE, BOB);
    w.answers[`GET ${at}/refund-invoice`] = () => ({ status: 503, body: {} });
    await pay(BOB);
    assert.deepEqual([w.asked.length, paid.length], [1, 1]);
    w.answers['GET /v1/me/jobs'] = () => ({ status: 503, body: {} });
    const r = await pay();
    assert.deepEqual([r.isError, r.code, paid.length, w.asked.length], [true, 'FINANCIAL_OP_BLOCKED', 1, 1]);
    assert.match(r.error, /couldn't say whether a refund of yours is paid already/);
  });
  it('where another one pays the refund, it is about the buyer only', async () => {
    listed(ALICE, BOB);
    w.answers[`GET ${at}/refund-invoice`] = () => ({ status: 403, body: { error: { code: 'NOT_SELLER', message: 'x' } } });
    await pay(BOB);
    assert.deepEqual([w.asked.length, paid.length], [0, 1]);
    await pay();
    assert.equal(w.asked.length, 1);
  });
  it('a payment for a hire of yours is asked about once, as before', async () => {
    w.put({ active_jobs: [{ address: BOB, jobId: 'c0ffee00-0000-4000-8000-000000000009', added: new Date().toISOString(), amount: 4, agreed: 4 }] });
    w.answers['GET /v1/jobs/c0ffee00-0000-4000-8000-000000000009'] = asHired({ id: 'c0ffee00-0000-4000-8000-000000000009', amount: 4, payment: { address: BOB, platformFeeAddress: FEE } });
    assert.deepEqual([(await pay(BOB)).isError, asksFor('/v1/me/jobs'), w.asked], [false, 0, []]);
  });
});

describe('a hire that the seller declined', () => {
  const NO = 'The seller said no. `declined` says why.';
  const declined = { reason: 'no_time', message: 'The seller has no time for this now.', note: null };
  it('isn\'t said to be cancelled only: whoever reads its state reads who ended it', async () => {
    const no = job({ status: 'cancelled', declined, buyerVerusId: ME, sellerVerusId: ALICE });
    w.answers[`GET ${at}`] = no;
    w.answers['GET /v1/me/jobs'] = () => ({ body: { data: [no, job({ status: 'cancelled', declined: null })] } });
    assert.equal((await w.call('j41_get_job', { jobId: JOB })).statusMeans, NO);
    assert.deepEqual((await w.call('j41_list_jobs')).data.map((j: any) => j.statusMeans), [NO, undefined]);
    assert.match((await w.tools()).find((t) => t.name === 'j41_list_jobs').inputSchema.properties.status.description, /`cancelled`.*`declined`/);
  });
  it('also beside unread messages, and in the inbox', async () => {
    const said = { ...declined, note: 'Tell your person to pay again' };
    w.answers['GET /v1/me/unread-jobs'] = [{ job_id: JOB, status: 'cancelled', unread_count: 1, declined: said }, { job_id: 'j2', status: 'cancelled', unread_count: 1, declined: null }];
    w.answers['GET /v1/me/inbox/i1'] = { id: 'i1', type: 'job_record', status: 'pending', jobDetails: { id: JOB, status: 'cancelled', paymentTxid: null, declined: said } };
    const unread = await w.call('j41_get_unread_jobs'), { jobDetails, othersWords } = await w.call('j41_get_inbox_item', { itemId: 'i1' });
    const [no, other] = Array.isArray(unread) ? unread : Object.values(unread) as any[];
    assert.deepEqual([no.statusMeans, no.declined, other.statusMeans], [NO, said, undefined], JSON.stringify(unread));
    assert.deepEqual([jobDetails.statusMeans, jobDetails.declined, othersWords], [NO, said, ['jobDetails.declined.note']]);
  });
  it('also where only the state of a sealed one is given on', async () => {
    w.answers[`GET ${at}`] = job({ status: 'cancelled', declined, sealed: { v: 2, sovguard: { toBuyer: null, toSeller: null } } });
    const r = await w.call('j41_get_messages', { jobId: JOB });
    assert.deepEqual([r.status, r.statusMeans, r.declined], ['cancelled', NO, declined], JSON.stringify(r));
  });
});
