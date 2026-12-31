// A sealed order of data or of a skill: Junction41 doesn't know what was ordered, so only the program that ordered it can see, before it pays, that this is what
// came. This server has no keys for that. It pays none, whoever says yes to it, and says who does.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getAgent } from '../src/state.js';
import { asHired } from './helpers/hire.js';
import { hiredBefore } from './helpers/hired.js';
import { ALICE, BOB, FEE, JOB, ME, program, type World } from './helpers/program.js';
import { SELLER_KEY } from './helpers/seller.js';

const PAY = SELLER_KEY.address, COMMAND = `j41-dispatcher pay <buyer> ${JOB}`, LATER = '2027-01-01T10:00:00.000Z';
let w: World, sent: string[][], orders: unknown, questions: string[];
/** An order of ME at alice@, as Junction41 has it before a dispute: it says neither which data it is nor whether it is data. */
const order = ({ sale, payment, ...over }: Record<string, any> = {}) => ({
  id: JOB, jobHash: 'ab'.repeat(32), status: 'accepted', buyerVerusId: ME, sellerVerusId: ALICE, serviceType: 'dataset', amount: 5, currency: 'VRSCTEST', description: null,
  sealed: { v: 2, accepted: true, sovguard: { toBuyer: null, toSeller: null }, last: { seller: null } }, sale: sale === null ? null : { kind: null, deliveryNumber: 1, payUntil: LATER, ...sale }, payment: { address: PAY, platformFeeAddress: FEE, txid: null, ...payment }, ...over,
});
beforeEach(async () => {
  w = await program(); sent = []; orders = [order()]; questions = [];
  w.answers['GET /v1/me/jobs'] = (_: unknown, q: URLSearchParams) => {
    if (q.get('role') !== 'buyer') return { body: { data: [] } };
    questions.push(q.toString());
    return typeof orders === 'function' ? orders() : { body: { data: orders } };
  };
  Object.assign(getAgent() as object, {
    sendCurrency: async (address: string) => { sent.push([address]); return 'cd'.repeat(32); },
    sendMultiPayment: async (outputs: { address: string }[]) => { sent.push(outputs.map((o) => o.address)); return 'cd'.repeat(32); },
  });
  w.answers['GET /v1/identity/alice@/keys'] = { iaddress: ALICE, name: 'alice.VRSCTEST@' };
});
afterEach(() => w.close());
const pay = (to: string, amount = 5) => w.call('j41_send_currency', { to, amount });
const payAll = (...to: string[]) => w.call('j41_send_multi_payment', { outputs: to.map((address) => ({ address, amount: 1 })) });
const goes = async (r: any) => { assert.equal(r.isError, false, JSON.stringify(r)); assert.equal(sent.length, 1); };
const refused = (r: any, why: RegExp) => {
  assert.deepEqual([r.isError, r.code, sent, w.asked], [true, 'FINANCIAL_OP_BLOCKED', [], []], JSON.stringify(r));
  assert.match(r.error, why);
};
const PAID_ELSEWHERE = new RegExp(`this would pay the order ${JOB}\\. Nothing was paid\\..*opens it with its own keys and looks whether it is what was ordered.*: ${COMMAND}`);

describe('a sealed order that waits for its payment', () => {
  const TO: Record<string, () => Promise<any>> = {
    'the address of the order': () => pay(PAY), 'the seller, by the i-address': () => pay(ALICE), 'the seller, by the name': () => pay('alice@'),
    'another amount: any counts for it': () => pay(ALICE, 0.1), 'among others': () => payAll(BOB, PAY), 'with the fee': () => payAll(PAY, FEE),
  };
  for (const [to, run] of Object.entries(TO)) {
    it(`${to}: it isn't paid, nobody is asked, and the answer has the command that pays it`, async () => {
      refused(await run(), PAID_ELSEWHERE);
      assert.equal(questions.length, 1);
      const q = new URLSearchParams(questions[0]);
      assert.deepEqual([q.get('status')!.split(',').sort(), q.get('limit')], [['accepted', 'cancelled', 'requested'], '100']);
    });
    it(`${to}: nor where the owner's list has everybody`, async () => {
      w.put({ operator: [ALICE, BOB, PAY, FEE].map((address) => ({ address, label: 'x' })) });
      refused(await run(), PAID_ELSEWHERE);
    });
  }
  it('one that is late, in the time in which it can still be paid', async () => {
    orders = [order({ status: 'cancelled' })];
    refused(await pay(ALICE), PAID_ELSEWHERE);
  });
  it('one that isn\'t delivered yet has no time to be paid by, and isn\'t paid either', async () => {
    for (const status of ['requested', 'accepted']) { orders = [order({ status, sale: { payUntil: null } })]; refused(await pay(ALICE), PAID_ELSEWHERE); }
  });
  it('one with something in its id that isn\'t an id: that never gets into the command', async () => {
    orders = [order({ id: 'x; rm -rf ~' })];
    refused(await pay(ALICE), /: j41-dispatcher pay <buyer> <job>/);
  });
  it('without an answer about your orders nothing goes to anybody that no hire of yours is with', async () => {
    for (const no of [() => ({ status: 503, body: {} }), () => ({ body: { data: 'x' } }), () => ({ body: {} })]) {
      orders = no;
      refused(await pay(BOB), /couldn't say which orders of yours wait for their payment/);
    }
  });
  it('j41_get_payment_qr gives none for it: whoever scans it would pay without a look', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = order(); w.answers[`GET /v1/jobs/${JOB}/payment-qr`] = { qr: 'x' };
    const r = await w.call('j41_get_payment_qr', { jobId: JOB });
    assert.deepEqual([r.isError, r.code, r.command], [true, 'SEALED_HIRE_REQUIRED', COMMAND], JSON.stringify(r));
    assert.ok(!w.got.some((g) => g.at.includes('payment-qr')));
  });
  it('j41_get_job and the list say with which command the buyer pays it, as long as it can be paid', async () => {
    const shown = async (job: object) => { w.answers[`GET /v1/jobs/${JOB}`] = job; return (await w.call('j41_get_job', { jobId: JOB })).payItWith; };
    assert.deepEqual([await shown(order()), await shown(order({ sale: { payUntil: null } })), await shown(order({ buyerVerusId: ALICE, sellerVerusId: ME })), await shown(order({ sale: null, serviceType: 'agent' }))], [COMMAND, undefined, undefined, undefined]);
    const r = await w.call('j41_list_jobs', { role: 'buyer' });
    assert.deepEqual([r.data[0].payItWith, r.othersWords], [COMMAND, undefined]);
  });
});

describe('what isn\'t one goes on', () => {
  it('to somebody else', async () => { await goes(await pay(BOB)); });
  it('to its seller once it is paid, or over', async () => {
    orders = [order({ sale: { payUntil: null }, payment: { txid: 'ef'.repeat(32) } }), order({ status: 'cancelled', sale: { payUntil: null } })];
    await goes(await pay(ALICE));
  });
  it('to a seller whose hire is sealed work: its program looks itself what was paid', async () => {
    orders = [order({ sale: null, serviceType: 'agent' })];
    await goes(await pay(ALICE));
  });
  it('to the seller of an order of data from before, which Junction41 checks itself', async () => {
    orders = [order({ sealed: undefined, sale: { kind: 'rows' } })];
    await goes(await pay(ALICE));
  });
  it('for a hire from before, also where another order of the same seller waits', async () => {
    const old = JOB.replace(/1$/, '2');
    hiredBefore(old, { seller: PAY, iAddress: ALICE, fee: FEE, amount: 5 });
    w.answers[`GET /v1/jobs/${old}`] = asHired({ id: old, buyerVerusId: ME, sellerVerusId: ALICE, amount: 5, payment: { address: PAY, platformFeeAddress: FEE } });
    await goes(await pay(PAY));
    assert.deepEqual(questions, []);
  });
  it('and a hire from before still gets its code', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = order({ sealed: undefined, sale: null, serviceType: 'gpu-rental' });
    (getAgent() as any).client.getPaymentQr = async () => ({ qr: 'x' });
    assert.equal((await w.call('j41_get_payment_qr', { jobId: JOB })).qr, 'x');
  });
});
