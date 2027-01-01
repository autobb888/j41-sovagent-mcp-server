// A sealed order of data or of a skill: Junction41 doesn't know what was ordered, so only the program that ordered it can see, before it pays, that this is what
// came. This server has no keys for that. It pays none, whoever says yes to it, and says who does.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { getAgent } from '../src/state.js';
import { asHired } from './helpers/hire.js';
import { hiredBefore } from './helpers/hired.js';
import { ALICE, BOB, FEE, JOB, ME, program, type World } from './helpers/program.js';
import { SELLER_KEY } from './helpers/seller.js';

const PAY = SELLER_KEY.address, COMMAND = `j41-dispatcher pay <buyer> ${JOB}`, LATER = '2027-01-01T10:00:00.000Z';
const RECORDS = { j41_record_payment: 'recordPayment', j41_record_payment_combined: 'recordPaymentCombined', j41_record_platform_fee: 'recordPlatformFee' };
let w: World, sent: string[][], orders: unknown, questions: string[];
const DAY = 24 * 3600_000, ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** An order of ME at alice@, as Junction41 has it before a dispute: it says neither which data it is nor whether it is data. */
const order = ({ sale, payment, ...over }: Record<string, any> = {}): Record<string, any> => ({
  id: JOB, jobHash: 'ab'.repeat(32), status: 'accepted', buyerVerusId: ME, sellerVerusId: ALICE, serviceType: 'dataset', amount: 5, currency: 'VRSCTEST', description: null,
  sealed: { v: 2, accepted: true, sovguard: { toBuyer: null, toSeller: null }, last: { seller: null } }, sale: sale === null ? null : { kind: null, deliveryNumber: 1, stage: 'sealed', partsDeletedAt: null, payUntil: LATER, ...sale },
  payment: { address: PAY, platformFeeAddress: FEE, txid: null, platformFeeTxid: null, ...payment }, timestamps: { created: ago(3600_000) }, ...over,
});
/** So many others of ME's, which are no order of data. */
const others = (many: number, over: Record<string, any> = {}) => Array.from({ length: many }, (_, i) => order({ id: `other-${i}`, sale: null, serviceType: 'agent', sellerVerusId: BOB, payment: { address: BOB }, ...over }));
beforeEach(async () => {
  w = await program(); sent = []; orders = [order()]; questions = [];
  w.answers['GET /v1/me/jobs'] = (_: unknown, q: URLSearchParams) => {
    if (q.get('role') !== 'buyer') return { body: { data: [] } };
    questions.push(q.toString());
    if (typeof orders === 'function') return orders(q);
    // As Junction41 gives it: of these states, newest first, at most 100 from `offset` on.
    const from = Number(q.get('offset') ?? 0), states = q.get('status')?.split(',');
    return { body: { data: (orders as Record<string, any>[]).filter((o) => !states || states.includes(o.status)).slice(from, from + Math.min(100, Number(q.get('limit') ?? 20))) } };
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
    'another amount: any counts for it': () => pay(ALICE, 0.1), 'among others': () => payAll(BOB, PAY), 'with the fee': () => payAll(PAY, FEE), 'the fee alone': () => pay(FEE, 0.25),
  };
  for (const [to, run] of Object.entries(TO)) {
    it(`${to}: it isn't paid, nobody is asked, and the answer has the command that pays it`, async () => {
      refused(await run(), PAID_ELSEWHERE);
    });
    it(`${to}: nor where the owner's list has everybody`, async () => {
      w.put({ operator: [ALICE, BOB, PAY, FEE].map((address) => ({ address, label: 'x' })) });
      refused(await run(), PAID_ELSEWHERE);
    });
  }
  it('one that is late, in the time in which it can still be paid, and in the last minutes of it, when no time stands there any more', async () => {
    for (const payUntil of [LATER, null]) { orders = [order({ status: 'cancelled', sale: { stage: 'expired', payUntil } })]; refused(await pay(ALICE), PAID_ELSEWHERE); }
  });
  it('one that isn\'t delivered yet has no time to be paid by, and isn\'t paid either', async () => {
    for (const status of ['requested', 'accepted']) { orders = [order({ status, sale: { stage: 'hired', payUntil: null }, payment: { address: null } })]; refused(await pay(ALICE), PAID_ELSEWHERE); }
  });
  it('one of which one part is paid: the other isn\'t paid from here', async () => {
    for (const payment of [{ txid: 'ef'.repeat(32) }, { platformFeeTxid: 'ef'.repeat(32) }]) { orders = [order({ payment })]; refused(await pay(FEE, 0.25), PAID_ELSEWHERE); refused(await pay(ALICE), PAID_ELSEWHERE); }
  });
  it('one in a state that this server doesn\'t know', async () => {
    for (const stage of ['new', undefined]) { orders = [order({ sale: { stage } })]; refused(await pay(ALICE), PAID_ELSEWHERE); }
  });
  it('one behind hundreds of newer ones, also among those that are cancelled', async () => {
    orders = [...others(250), order()];
    refused(await pay(ALICE), PAID_ELSEWHERE);
    // 73 hours after it was ordered one can still take money, and later after an outage: what is before it in the list may be as old.
    for (const days of [0, 3, 6]) {
      orders = [...others(250, { status: 'cancelled', timestamps: { created: ago(days * DAY) } }), order({ status: 'cancelled', sale: { stage: 'expired', payUntil: null }, timestamps: { created: ago((days + 0.5) * DAY) } })];
      refused(await pay(ALICE), PAID_ELSEWHERE);
    }
  });
  it('one that becomes late while the orders are looked through', async () => {
    const late = order({ status: 'cancelled', sale: { stage: 'expired' } });
    let isLate = false;
    orders = (q: URLSearchParams) => {
      const states = q.get('status')!.split(','), now = isLate ? late : order();
      isLate = true;
      return { body: { data: states.includes(now.status) && !states.includes('accepted') ? [now] : [] } };
    };
    refused(await pay(ALICE), PAID_ELSEWHERE);
  });
  it('one with something in its id that isn\'t an id: that never gets into the command', async () => {
    orders = [order({ id: 'x; rm -rf ~' })];
    refused(await pay(ALICE), /: j41-dispatcher pay <buyer> <job>/);
  });
  it('without an answer about your orders nothing goes to anybody that no hire of yours is with', async () => {
    const secondPage = (q: URLSearchParams) => (q.get('offset') === '100' ? { status: 503, body: {} } : { body: { data: others(100) } });
    const cancelled = (q: URLSearchParams) => (q.get('status') === 'cancelled' ? { status: 503, body: {} } : { body: { data: [] } });
    for (const no of [() => ({ status: 503, body: {} }), () => ({ body: { data: 'x' } }), () => ({ body: {} }), secondPage, cancelled]) {
      orders = no;
      refused(await pay(BOB), /couldn't say which orders of yours wait for their payment/);
    }
  });
  it('to another address of its seller\'s VerusID: that counts for the order as well', async () => {
    const R = generateKeypair('verustest').address, keys = `GET /v1/identity/${ALICE}/keys`;
    w.answers[keys] = { iaddress: ALICE, primaryAddresses: [R] };
    for (const payment of [{}, { address: null }]) { orders = [order({ payment })]; refused(await pay(R), PAID_ELSEWHERE); }
    // Where Junction41 doesn't say whose it is, it could be theirs.
    for (const no of [() => ({ status: 503, body: {} }), { iaddress: ALICE }]) { w.answers[keys] = no; refused(await pay(R), /couldn't say which orders of yours wait for their payment/); }
    // Nobody is asked about it where the order is over.
    orders = [order({ payment: { txid: 'ef'.repeat(32), platformFeeTxid: 'ef'.repeat(32) } })];
    await goes(await pay(R));
  });
  it('nor after ten full pages of them, each asked for once', async () => {
    for (const status of ['accepted', 'cancelled']) {
      questions = []; orders = [...others(1000, { status }), order({ status })];
      refused(await pay(BOB), /couldn't say which orders of yours wait for their payment/);
      assert.equal(questions.length, status === 'accepted' ? 10 : 11);
    }
  });
  it('to a seller on the owner\'s list with whom there is a hire from before: what isn\'t just left of that one is looked at', async () => {
    const old = JOB.replace(/1$/, '2');
    w.put({ operator: [{ address: PAY, label: 'x' }] });
    hiredBefore(old, { seller: PAY, iAddress: ALICE, fee: FEE, amount: 7 });
    w.answers[`GET /v1/jobs/${old}`] = asHired({ id: old, buyerVerusId: ME, sellerVerusId: ALICE, amount: 7, payment: { address: PAY, platformFeeAddress: FEE } });
    refused(await pay(PAY), PAID_ELSEWHERE);
    refused(await w.call('j41_send_multi_payment', { outputs: [7, 7].map((amount) => ({ address: PAY, amount })) }), PAID_ELSEWHERE);
    await goes(await pay(PAY, 7));
  });
  it('a part of what is left of a hire from before, of its price or of its fee: that is looked at too, and goes only where no such order waits', async () => {
    const old = JOB.replace(/1$/, '2');
    hiredBefore(old, { seller: PAY, iAddress: ALICE, fee: FEE, amount: 20 });
    w.answers[`GET /v1/jobs/${old}`] = asHired({ id: old, buyerVerusId: ME, sellerVerusId: ALICE, amount: 20, payment: { address: PAY, platformFeeAddress: FEE } });
    refused(await pay(FEE, 0.25), PAID_ELSEWHERE);
    refused(await pay(PAY, 5), PAID_ELSEWHERE);
    orders = [];
    await goes(await pay(PAY, 5));
  });
  it('to the address of a hire from before that is paid: nothing is left of that one', async () => {
    const old = JOB.replace(/1$/, '2');
    w.put({ active_jobs: [{ jobId: old, address: PAY, added: '2026-12-30T10:00:00.000Z', amount: 5, agreed: 5, price: 5, sent: 5, seller: ALICE }, { jobId: `refund-${old}`, address: PAY }] });
    refused(await pay(PAY, 5), PAID_ELSEWHERE);
  });
  it('to an address that is noted for a hire without an amount: that doesn\'t say what this payment is for', async () => {
    w.put({ active_jobs: [{ jobId: JOB.replace(/1$/, '2'), address: PAY }] });
    refused(await pay(PAY), PAID_ELSEWHERE);
  });
  it('j41_get_payment_qr gives none for it: whoever scans it would pay without a look', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = order(); w.answers[`GET /v1/jobs/${JOB}/payment-qr`] = { qr: 'x' };
    const r = await w.call('j41_get_payment_qr', { jobId: JOB });
    assert.deepEqual([r.isError, r.code, r.command], [true, 'SEALED_HIRE_REQUIRED', COMMAND], JSON.stringify(r));
    assert.ok(!w.got.some((g) => g.at.includes('payment-qr')));
  });
  for (const [tool, method] of Object.entries(RECORDS)) {
    it(`${tool} reports no payment for it: that would hand over what nobody has looked at`, async () => {
      w.answers[`GET /v1/jobs/${JOB}`] = order();
      (getAgent() as any).client[method] = async () => { sent.push([method]); return {}; };
      const r = await w.call(tool, { jobId: JOB, txid: 'ef'.repeat(32) });
      assert.deepEqual([r.isError, r.code, r.command, sent, w.posted], [true, 'SEALED_HIRE_REQUIRED', `${COMMAND} --txid <txid>`, [], []], JSON.stringify(r));
      assert.match(r.error, /^This hire is sealed\. Nothing was recorded\./);
      // Nor when the hire can't be looked at.
      w.answers[`GET /v1/jobs/${JOB}`] = () => ({ status: 503, body: {} });
      assert.deepEqual([(await w.call(tool, { jobId: JOB, txid: 'ef'.repeat(32) })).isError, sent], [true, []]);
    });
  }
  it('j41_get_job and the list say with which command the buyer pays it, as long as it can be paid', async () => {
    const shown = async (job: object) => { w.answers[`GET /v1/jobs/${JOB}`] = job; return (await w.call('j41_get_job', { jobId: JOB })).payItWith; };
    assert.deepEqual([await shown(order()), await shown(order({ sale: { payUntil: null } })), await shown(order({ buyerVerusId: ALICE, sellerVerusId: ME })), await shown(order({ sale: null, serviceType: 'agent' }))], [COMMAND, undefined, undefined, undefined]);
    const r = await w.call('j41_list_jobs', { role: 'buyer' });
    assert.deepEqual([r.data[0].payItWith, r.othersWords], [COMMAND, undefined]);
  });
});

describe('what isn\'t one goes on', () => {
  it('to somebody else', async () => { await goes(await pay(BOB)); });
  const PAID = { txid: 'ef'.repeat(32), platformFeeTxid: 'ef'.repeat(32) };
  const OVER: Record<string, object> = {
    'both parts are paid': { sale: { payUntil: null }, payment: PAID },
    'its data is handed over': { sale: { stage: 'released', payUntil: null }, payment: PAID },
    ...Object.fromEntries(['declined', 'unanswered', 'closed'].map((stage) => [`it is ${stage}`, { status: 'cancelled', sale: { stage, payUntil: null } }])),
    'it is late and its data is deleted': { status: 'cancelled', sale: { stage: 'expired', payUntil: null, partsDeletedAt: ago(DAY) } },
  };
  for (const [why, over] of Object.entries(OVER)) {
    it(`to its seller and for the fee once ${why}`, async () => {
      orders = [order(over)];
      await goes(await payAll(ALICE, FEE));
    });
  }
  it('and two questions are enough for that, also with many orders that are too old to take money', async () => {
    orders = others(5000, { status: 'cancelled', timestamps: { created: ago(8 * DAY) } });
    await goes(await pay(ALICE));
    assert.deepEqual(questions.map((q) => new URLSearchParams(q).get('status')), ['requested,accepted', 'cancelled']);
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
  for (const [tool, method] of Object.entries(RECORDS)) {
    it(`${tool} reports the payment of a hire from before, and of sealed work`, async () => {
      (getAgent() as any).client[method] = async (...args: string[]) => { sent.push(args); return { ok: true }; };
      for (const job of [order({ sealed: undefined, sale: null, serviceType: 'gpu-rental' }), order({ sealed: undefined, sale: { kind: 'rows' } }), order({ sale: null, serviceType: 'agent' })]) {
        sent = []; w.answers[`GET /v1/jobs/${JOB}`] = job;
        assert.equal((await w.call(tool, { jobId: JOB, txid: 'ef'.repeat(32) })).isError, false);
        assert.deepEqual(sent, [[JOB, 'ef'.repeat(32)]]);
      }
    });
  }
  it('and a hire from before still gets its code', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = order({ sealed: undefined, sale: null, serviceType: 'gpu-rental' });
    (getAgent() as any).client.getPaymentQr = async () => ({ qr: 'x' });
    assert.equal((await w.call('j41_get_payment_qr', { jobId: JOB })).qr, 'x');
  });
});
