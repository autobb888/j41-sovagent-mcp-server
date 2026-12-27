// Right before a payment for a hire, Junction41 is asked about it once more: its seller may have said no since, or it is over, or it names another address or
// another price than the person said yes to. Then nothing is paid, and the answer says which it was.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hireRef, readHireV1, generateKeypair } from '@junction41/sovagent-sdk';
import { getAgent } from '../src/state.js';
import { ALICE, BOB, FEE, JOB, ME, offered, program, type World } from './helpers/program.js';
import { asHired } from './helpers/hire.js';
import { SELLER_KEY } from './helpers/seller.js';

const TO = SELLER_KEY.address, ELSEWHERE = generateKeypair('verustest').address, TXID = 'ab'.repeat(32), OTHER = JOB.replace(/1$/, '2');
const NO = { reason: 'no_time', message: 'The seller has no time for this now.', note: 'Monday' };
type Over = Record<string, any>;

let w: World, sent: { address: string; amount: number }[][];
beforeEach(async () => {
  w = await program();
  sent = [];
  Object.assign(getAgent() as object, {
    sendCurrency: async (address: string, amount: number) => { sent.push([{ address, amount }]); return TXID; },
    sendMultiPayment: async (outputs: any) => { sent.push(outputs); return TXID; },
  });
});
afterEach(() => w.close());

/** The hire as Junction41 has it. */
const job = ({ payment, ...over }: Over = {}, id = JOB) => asHired({
  id, jobHash: 'cd'.repeat(32), buyerVerusId: ME, sellerVerusId: ALICE, amount: 8, description: 'Translate my page', ...over, payment: { address: TO, platformFeeAddress: FEE, ...payment },
});
const stands = (over: Over = {}, id = JOB) => { w.answers[`GET /v1/jobs/${id}`] = job(over, id); };
/** Its two entries on the list. */
const seller = (over: Over = {}, id = JOB) => ({ address: TO, jobId: id, added: 'x', amount: 8, agreed: 8, price: 8, seller: ALICE, ...over });
const fee = (over: Over = {}, id = JOB) => ({ address: FEE, jobId: `fee-${id}`, added: 'x', amount: 0.4, agreed: 0.4, price: 0.4, seller: ALICE, ...over });
const listed = (...entries: object[]) => w.put({ active_jobs: entries });
const asked = (id = JOB) => w.got.filter((g) => g.at === `GET /v1/jobs/${id}`).length;
const pay = (to: string, amount: number) => w.call('j41_send_currency', { to, amount });
const payAll = (...outputs: [string, number][]) => w.call('j41_send_multi_payment', { outputs: outputs.map(([address, amount]) => ({ address, amount })) });
const HOW: Record<string, () => Promise<any>> = {
  'j41_send_currency, the seller': () => pay(TO, 8), 'j41_send_currency, the fee': () => pay(FEE, 0.4), 'j41_send_multi_payment, both': () => payAll([TO, 8], [FEE, 0.4]),
};
const noted = () => [w.list().active_jobs.map((e: any) => e.sent ?? 0), (() => { try { return JSON.parse(fs.readFileSync(path.join(path.dirname(process.env.J41_ALLOWLIST_PATH!), 'mcp-sends.json'), 'utf8')).sends; } catch { return []; } })()];
/** Nothing went out, nothing is noted, nobody was asked, and the answer says so. */
const refused = (r: any, why: RegExp, before: unknown = [[0, 0], []]) => {
  assert.deepEqual([r.isError, r.code, sent, w.asked, noted()], [true, 'FINANCIAL_OP_BLOCKED', [], [], before], JSON.stringify(r));
  assert.match(r.error, why);
  assert.match(r.error, /Nothing( more)? was paid\./);
};

describe('a hire is asked for once more before it is paid', () => {
  for (const [how, run] of Object.entries(HOW)) {
    it(`${how}: with one request, and then it is paid`, async () => {
      stands(); listed(seller(), fee());
      const r = await run();
      assert.deepEqual([r.isError, sent.length, asked(), w.asked], [false, 1, 1, []], JSON.stringify(r));
    });
    it(`${how}: its payment waits to be in a block, and nothing is paid beside it`, async () => {
      stands({ status: 'paused', pauseReason: 'PAYMENT_NOT_MINED', pausedFromStatus: 'in_progress' }); listed(seller(), fee());
      const r = await run();
      refused(r, new RegExp(`the hire ${JOB} waits until its payment is in a block, and takes no other one before\\. Nothing was paid\\. Wait: it goes on by itself then\\.`));
    });
    it(`${how}: the seller said no, and the answer has the reason`, async () => {
      stands({ status: 'cancelled', declined: NO }); listed(seller(), fee());
      const r = await run();
      refused(r, new RegExp(`the seller said no to the hire ${JOB}.*\`declined\` says why`));
      assert.deepEqual([r.declined, r.othersWords, asked()], [NO, ['declined.note'], 1], 'also a note of one word is the seller\'s');
    });
    const states: Record<string, [Over, RegExp]> = {
      'cancelled': [{ status: 'cancelled' }, new RegExp(`the hire ${JOB} is cancelled`)],
      'over': [{ status: 'completed' }, /takes no payment any more \(completed\)/],
      'in dispute': [{ status: 'disputed' }, new RegExp(`the hire ${JOB} is in dispute`)],
      'failed': [{ status: 'failed', failureReason: 'PAYMENT_EXPIRED', payment: { retryUsed: true } }, /takes no payment any more \(failed\)/],
      'at another price': [{ amount: 9, hire: { amount: 9 } }, /costs 9 now by Junction41, and you said yes to another price/],
      'at another fee': [{ payment: { feeAmount: 0.8 } }, /Junction41 takes 0\.8 for the hire .* now, and you said yes to 5%/],
      'without a price': [{ amount: undefined, hire: undefined }, /couldn't be asked/],
      'not there': [{ status: undefined }, /couldn't be asked/],
      'of a stranger': [{ payment: undefined, buyerVerusId: undefined }, /couldn't be asked/],
    };
    for (const [state, [over, why]] of Object.entries(states)) {
      it(`${how}: ${state}`, async () => {
        w.answers[`GET /v1/jobs/${JOB}`] = 'payment' in over && !over.payment ? { ...job(), ...over } : job(over); listed(seller(), fee());
        refused(await run(), why);
        assert.equal(asked(), 1);
      });
    }
    it(`${how}: Junction41 can't be asked`, async () => {
      listed(seller(), fee());
      for (const answer of [() => ({ status: 503, body: 'away' }), () => ({ status: 500, body: { error: { code: 'X', message: 'x' } } }), () => { throw new TypeError('fetch failed'); }, () => ({ body: {} })]) {
        w.answers[`GET /v1/jobs/${JOB}`] = answer;
        refused(await run(), new RegExp(`Junction41 couldn't be asked about the hire ${JOB} now.*Try it again later`));
      }
      delete w.answers[`GET /v1/jobs/${JOB}`];
      refused(await run(), new RegExp(`Junction41 doesn't know the hire ${JOB}`));
    });
  }

  it('another address for the seller stops both parts as long as none has gone, and each part is held against its own', async () => {
    listed(seller(), fee());
    for (const [address, why] of [[ELSEWHERE, new RegExp(`names ${ELSEWHERE} now.*you said yes to ${TO}`)], [null, /can't say now where/]] as const) {
      stands({ payment: { address } });
      for (const run of Object.values(HOW)) refused(await run(), why);
    }
    stands({ payment: { platformFeeAddress: ELSEWHERE } });
    for (const run of Object.values(HOW)) refused(await run(), new RegExp(`you said yes to ${FEE}`));
  });
  it('one that is paid already isn\'t paid again', async () => {
    listed(seller(), fee());
    stands({ status: 'in_progress', payment: { txid: TXID, platformFeeTxid: TXID } });
    for (const run of Object.values(HOW)) refused(await run(), new RegExp(`is paid already, with ${TXID}`));
    stands({ paymentsSeen: ['labour', 'fee'].map((side) => ({ txid: TXID, leg: `hire:${JOB}`, side, confirmations: 0, required: 1 })) });
    for (const run of Object.values(HOW)) refused(await run(), new RegExp(`is paid already, with ${TXID}`));
  });
  it('a payment that was lost may be made once more', async () => {
    listed(seller(), fee());
    stands({ status: 'failed', failureReason: 'PAYMENT_DOUBLE_SPENT', payment: { txid: TXID, platformFeeTxid: TXID } });
    assert.equal((await pay(TO, 8)).isError, false);
    listed(seller());
    fs.rmSync(path.join(path.dirname(process.env.J41_ALLOWLIST_PATH!), 'mcp-sends.json'));
    stands({ status: 'delivered', payment: { txid: TXID, platformFeeTxid: TXID, hireDead: true } });
    assert.equal((await pay(TO, 8)).isError, false, 'Junction41 says that it was lost, in every state of the hire');
  });

  it('the question to the person comes after a look, and the hire is asked for again after their yes', async () => {
    listed(seller({ agreed: 0 }), fee());
    stands({ status: 'cancelled', declined: NO });
    refused(await pay(TO, 8), /the seller said no/);
    stands();
    w.reply = () => { stands({ status: 'cancelled', declined: NO }); return { action: 'accept', content: { yes: true } }; };
    const r = await pay(TO, 8);
    assert.deepEqual([r.isError, r.declined, w.asked.length, sent, noted()], [true, NO, 1, [], [[0, 0], []]], JSON.stringify(r));
    stands(); w.reply = () => ({ action: 'accept', content: { yes: true } });
    assert.deepEqual([(await pay(TO, 8)).isError, sent.length, w.asked.length], [false, 1, 2]);
  });

  describe('when the first part has gone', () => {
    const paidSeller = { txid: TXID };
    for (const status of ['accepted', 'in_progress', 'paused', 'delivered', 'rework', 'something new']) {
      it(`${status} doesn't stop the second one`, async () => {
        listed(seller({ sent: 8 }), fee());
        stands({ status, payment: paidSeller });
        assert.deepEqual([(await pay(FEE, 0.4)).isError, sent], [false, [[{ address: FEE, amount: 0.4 }]]]);
      });
    }
    it('nor does an address of the seller that is new since', async () => {
      listed(seller({ sent: 8 }), fee());
      stands({ status: 'in_progress', payment: { ...paidSeller, address: ELSEWHERE } });
      assert.equal((await pay(FEE, 0.4)).isError, false);
    });
    it('a no of the seller does, and the end of the hire: nothing more is paid', async () => {
      listed(seller({ sent: 8 }), fee());
      for (const over of [{ status: 'cancelled', declined: NO }, { status: 'cancelled' }]) {
        stands({ ...over, payment: paidSeller });
        const r = await pay(FEE, 0.4);
        refused(r, /Nothing more was paid\./, [[8, 0], []]);
      }
    });
  });

  describe('an extension and a rework', () => {
    const more = { amount: 10, agreed: 10, sent: 8, raised: ['extension-e1'] }, moreFee = { amount: 0.5, agreed: 0.5, sent: 0.4, raised: ['extension-e1'] };
    const run = () => payAll([TO, 2], [FEE, 0.1]);
    const paid = { txid: TXID, platformFeeTxid: TXID };
    it('not while the payment of the hire waits to be in a block', async () => {
      listed(seller(more), fee(moreFee)); stands({ status: 'paused', pauseReason: 'PAYMENT_NOT_MINED', payment: paid });
      refused(await run(), /waits until its payment is in a block.*Nothing more was paid\. Wait/, [[8, 0.4], []]);
    });
    for (const over of [{ status: 'in_progress', pauseReason: 'PAYMENT_NOT_MINED' }, { status: 'paused', pauseReason: null }, { status: 'paused', pauseReason: 'IDLE' }]) {
      it(`are paid with ${JSON.stringify(over)}: another pause, or a reason that is left over from before`, async () => {
        listed(seller(more), fee(moreFee)); stands({ ...over, payment: paid });
        assert.deepEqual([(await run()).isError, sent.length], [false, 1]);
      });
    }
    for (const status of ['in_progress', 'paused', 'delivered', 'rework']) {
      it(`are paid while the hire is ${status}`, async () => {
        listed(seller(more), fee(moreFee)); stands({ status, payment: paid });
        assert.deepEqual([(await run()).isError, sent.length, asked()], [false, 1, 1]);
      });
    }
    it('not when the hire is over, or at another address', async () => {
      listed(seller(more), fee(moreFee));
      for (const [over, why] of [[{ status: 'completed', payment: paid }, /completed/], [{ status: 'disputed', payment: paid }, /in dispute/], [{ status: 'in_progress', payment: { ...paid, address: ELSEWHERE } }, /you said yes to/]] as const) {
        stands(over);
        refused(await run(), why, [[8, 0.4], []]);
      }
    });
    it('not when they are paid already: Junction41\'s price of the hire has them in it', async () => {
      listed(seller(more), fee(moreFee)); stands({ status: 'in_progress', amount: 10, payment: paid });
      refused(await run(), /is paid already/, [[8, 0.4], []]);
    });
    it('of a hire that was paid elsewhere: only what came on top', async () => {
      listed(seller({ ...more, sent: 0 }), fee({ ...moreFee, sent: 0 })); stands({ status: 'in_progress', payment: paid });
      refused(await pay(TO, 8), /is paid already/);
      assert.equal((await run()).isError, false);
    });
  });

  describe('an order of data', () => {
    const sale = (stage: string, payUntil: string | null, over: Over = {}) => stands({ status: 'accepted', sale: { stage, payUntil }, ...over });
    it('is paid while Junction41 has a time for it, also in the extra day, in which it counts as cancelled', async () => {
      const until = new Date(Date.now() + 3_600_000).toISOString();
      for (const [stage, status] of [['sealed', 'accepted'], ['expired', 'cancelled']]) {
        listed(seller(), fee()); sale(stage, until, { status }); sent = [];
        fs.rmSync(path.join(path.dirname(process.env.J41_ALLOWLIST_PATH!), 'mcp-sends.json'), { force: true });
        assert.deepEqual([(await payAll([TO, 8], [FEE, 0.4])).isError, sent.length], [false, 1], stage);
      }
    });
    it('not before the data is there, not after its time, and not after a no', async () => {
      listed(seller(), fee());
      sale('hired', null);
      refused(await pay(TO, 8), /hasn't stored the data yet/);
      sale('closed', null, { status: 'cancelled' });
      refused(await pay(TO, 8), /is cancelled/);
      sale('sealed', null);
      refused(await pay(TO, 8), /takes no payment any more \(sealed\)/);
      sale('declined', null, { status: 'cancelled', declined: NO });
      refused(await pay(TO, 8), /the seller said no/);
    });
  });

  describe('a seller on the owner\'s own list', () => {
    beforeEach(() => w.put({ operator: [{ address: TO, label: 'a' }], active_jobs: [seller(), fee()] }));
    it('is paid what is left of a hire only while the hire stands', async () => {
      stands({ status: 'cancelled', declined: NO });
      refused(await pay(TO, 8), /the seller said no/);
      delete w.answers[`GET /v1/jobs/${JOB}`];
      refused(await pay(TO, 8), /doesn't know the hire/);
      stands();
      assert.deepEqual([(await pay(TO, 8)).isError, sent.length], [false, 1]);
    });
    it('and one who picks who can order isn\'t paid after their no', async () => {
      w.put({ operator: [{ address: TO, label: 'a' }], active_jobs: [seller({ waits: true }), fee({ waits: true })] });
      stands({ status: 'cancelled', declined: NO });
      refused(await pay(TO, 8), /the seller said no/);
    });
    it('gets anything else as before, and nobody is asked for a hire', async () => {
      stands({ status: 'cancelled', declined: NO });
      assert.deepEqual([(await pay(TO, 3)).isError, sent.length, asked()], [false, 1, 0]);
    });
  });

  it('of two hires at the same address the one that stands is paid, and it counts there', async () => {
    listed(seller(), fee(), seller({}, OTHER), fee({}, OTHER));
    stands({ status: 'cancelled', declined: NO }); stands({}, OTHER);
    const r = await payAll([TO, 8], [FEE, 0.4]);
    assert.deepEqual([r.isError, sent.length, noted()[0], asked(), asked(OTHER)], [false, 1, [0, 0, 8, 0.4], 1, 1], JSON.stringify(r));
  });
  it('but a yes is for the hire in its question, and no other is paid with it', async () => {
    listed(seller({ agreed: 0 }), seller({ agreed: 0 }, OTHER));
    stands(); stands({}, OTHER);
    w.reply = () => { stands({ status: 'cancelled', declined: NO }); return { action: 'accept', content: { yes: true } }; };
    const r = await pay(TO, 8);
    assert.ok(w.asked[0].includes(JOB) && !w.asked[0].includes(OTHER), w.asked[0]);
    assert.deepEqual([r.isError, r.declined, sent, noted()], [true, NO, [], [[0, 0], []]], JSON.stringify(r));
  });
  it('Junction41\'s part goes with the seller\'s, whatever comes first, and no other hire is asked for', async () => {
    listed(seller({ address: BOB }, OTHER), fee({}, OTHER), seller(), fee());
    stands();
    assert.deepEqual([(await payAll([FEE, 0.4], [TO, 8])).isError, noted()[0], asked(), asked(OTHER)], [false, [0, 0, 8, 0.4], 1, 0]);
    assert.deepEqual(sent, [[{ address: FEE, amount: 0.4 }, { address: TO, amount: 8 }]], 'it is sent as it was given');
  });
  it('a payment that Junction41 counted for the other of two like hires stops nothing', async () => {
    listed(seller({ sent: 8 }), fee({ sent: 0.4 }), seller({}, OTHER), fee({}, OTHER));
    stands(); stands({ status: 'in_progress', payment: { txid: TXID, platformFeeTxid: TXID } }, OTHER);
    assert.deepEqual([(await payAll([TO, 8], [FEE, 0.4])).isError, sent.length], [false, 1]);
  });

  describe('an entry of the dispatcher, which has no amount', () => {
    beforeEach(() => listed({ address: BOB, jobId: JOB, added: 'x' }));
    it('is for money that goes back to a buyer: that is owed because the hire is over', async () => {
      stands({ status: 'cancelled', declined: NO, buyerVerusId: BOB, sellerVerusId: ME });
      assert.deepEqual([(await pay(BOB, 8)).isError, sent.length, w.asked.length], [false, 1, 1]);
    });
    it('of a hire of your own is held to its state and its address', async () => {
      stands({ status: 'cancelled', payment: { address: BOB } });
      refused(await pay(BOB, 8), /is cancelled/, [[0], []]);
      stands();
      refused(await pay(BOB, 8), /you said yes to/, [[0], []]);
      stands({ payment: { address: BOB } });
      assert.deepEqual([(await pay(BOB, 8)).isError, w.asked.length], [false, 1]);
    });
    it('nothing goes when nobody can say which it is', async () => {
      w.answers[`GET /v1/jobs/${JOB}`] = () => ({ status: 503, body: 'away' });
      refused(await pay(BOB, 8), /couldn't be asked/, [[0], []]);
    });
  });

  describe('a seller who picks who can order', () => {
    beforeEach(() => listed(seller({ waits: true }), fee({ waits: true })));
    it('one request says that they took it and that it can be paid', async () => {
      stands();
      assert.deepEqual([(await payAll([TO, 8], [FEE, 0.4])).isError, sent.length, asked()], [false, 1, 1]);
    });
    it('their no is said as one, and that they haven\'t answered as that', async () => {
      stands({ status: 'cancelled', declined: NO });
      const r = await payAll([TO, 8], [FEE, 0.4]);
      refused(r, /the seller said no/);
      assert.deepEqual([r.declined, asked()], [NO, 1]);
      stands({ status: 'requested' });
      refused(await pay(TO, 8), /picks who can order/);
      delete w.answers[`GET /v1/jobs/${JOB}`];
      refused(await pay(TO, 8), /doesn't know the hire/);
    });
  });

  it('a hire made here keeps its price beside what it may get', async () => {
    const OFFER = offered();
    w.answers['GET /v1/services/s1'] = OFFER.listing;
    w.answers['GET /v1/services/s1/order'] = OFFER.facts;
    w.answers['POST /v1/jobs'] = ({ line, words }: any) => ({ body: { data: { ...job({ status: 'requested', description: words }), jobHash: hireRef(line), currency: readHireV1(line).currency } } });
    const r = await w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'Translate my page', amount: 8, termsHash: OFFER.hash });
    assert.deepEqual([r.isError, w.list().active_jobs.map((e: any) => [e.amount, e.price])], [false, [[8, 8], [0.4, 0.4]]], JSON.stringify(r));
  });
});

describe('the jobs with unread messages', () => {
  const unread = (over: Over = {}) => { w.answers['GET /v1/me/unread-jobs'] = [{ job_id: JOB, job_hash: 'x', description: 'Translate my page', status: 'cancelled', unread_count: 1, latest_message_at: 'x', ...over }, { job_id: OTHER, status: 'in_progress', unread_count: 2 }]; };
  it('say that the seller said no, where Junction41 says it', async () => {
    unread({ declined: NO });
    const r = await w.call('j41_get_unread_jobs');
    assert.deepEqual([r[0].status, r[0].statusMeans, r[0].declined, r.othersWords, 'statusMeans' in r[1]], ['cancelled', 'The seller said no. `declined` says why.', NO, ['[].description', '[].declined.note'], false], JSON.stringify(r));
  });
  it('and are as before where it doesn\'t', async () => {
    for (const over of [{}, { declined: null }]) {
      unread(over);
      const r = await w.call('j41_get_unread_jobs');
      assert.deepEqual([r[0].status, 'statusMeans' in r[0], r[1].unread_count], ['cancelled', false, 2]);
    }
    w.answers['GET /v1/me/unread-jobs'] = { odd: true };
    assert.equal((await w.call('j41_get_unread_jobs')).odd, true);
  });
  it('an item of the inbox says it about its hire', async () => {
    w.answers['GET /v1/me/inbox/x'] = { id: 'x', type: 'job_record', jobDetails: { ...job({ status: 'cancelled', declined: NO }), buyerVerusId: ME } };
    const r = await w.call('j41_get_inbox_item', { itemId: 'x' });
    assert.deepEqual([r.jobDetails.statusMeans, r.jobDetails.declined, r.othersWords], ['The seller said no. `declined` says why.', NO, ['jobDetails.declined.note', 'jobDetails.description']]);
  });
  it('and the list of the hires: that sentence is this server\'s, not somebody else\'s', async () => {
    w.answers['GET /v1/me/jobs'] = [job({ status: 'cancelled', declined: NO })];
    const r = await w.call('j41_list_jobs');
    assert.deepEqual([r.data[0].statusMeans, r.othersWords], ['The seller said no. `declined` says why.', ['data[].declined.note', 'data[].description']]);
  });
});
