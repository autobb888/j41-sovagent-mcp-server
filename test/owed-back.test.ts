// What a seller owes back for a payment that came for nothing, such as one for a hire that they said no to: the list of it, with what Junction41 has seen already,
// where it goes, and the transaction that paid it. This server sends none of it: the person pays from their wallet.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ALICE, FEE, JOB, ME, program, type World } from './helpers/program.js';

const LIST = 'GET /v1/me/stranded-refunds', NAME = 'POST /v1/me/stranded-refunds/refund-txid', TOOL = 'j41_submit_refund_txid';
const BOUGHT = 'ab'.repeat(32), TX = 'cd'.repeat(32), OTHER = 'ef'.repeat(32), LEG = `hire:${JOB}`;
/** A leg as Junction41 gives it. */
const leg = (over: object = {}) => ({
  legId: LEG, kind: 'hire', why: 'declined', jobId: JOB, contractId: null, buyerVerusId: ALICE, payAddress: FEE, amount: 8, currency: 'VRSCTEST', txid: BOUGHT, createdAt: '2026-12-27T10:00:00.000Z', claimId: null, ...over,
});
let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());
/** Pages of the list, by the cursor that asks for each. */
const owes = (...pages: object[][]) => {
  w.answers[LIST] = (_: unknown, query: URLSearchParams) => {
    const no = Number(query.get('after') ?? 0);
    return { body: { data: pages[no] ?? [], meta: { nextCursor: no + 1 < pages.length ? String(no + 1) : null } } };
  };
};
const call = (args: object = {}) => w.call(TOOL, args);
const asksFor = () => w.got.filter((g) => `${g.at}` === LIST).length;
const PAY = `Your person pays 8 VRSCTEST to ${ALICE} from their wallet, out of an address of your VerusID: a payment from anywhere else doesn't count. Once the chain has confirmed it, name its transaction here. This server sends nothing for it.`;

describe('what is owed back', () => {
  it('each with whom it goes to, how much, and who pays it', async () => {
    owes([leg()]);
    const r = await call();
    const { txid: _, ...rest } = leg();
    assert.deepEqual([r.isError, r.owed, r.nextCursor], [false, [{ whatToDo: PAY, payTo: ALICE, ...rest, paidWith: BOUGHT }], null], JSON.stringify(r));
    assert.deepEqual([w.asked, w.posted, r.othersWords], [[], [], undefined], 'only a look, and nobody else\'s words');
  });
  it('an empty list doesn\'t say that nothing is owed', async () => {
    owes([]);
    const r = await call();
    assert.deepEqual([r.owed, r.nextCursor], [[], null]);
    assert.match(r.note, /only once the chain has confirmed it.*Don't pay it back before.*j41_get_dispute/);
  });
  it('page by page, and of one hire all that is owed', async () => {
    const again = leg({ legId: `${LEG}:again:${OTHER}`, why: 'paid_twice', txid: OTHER });
    owes([leg({ legId: 'ext:1', kind: 'extension', why: null, jobId: 'other' }), leg()], [leg({ legId: 'react:2', kind: 'reactivation', why: null, jobId: 'other' })], [again]);
    const first = await call();
    assert.deepEqual([first.owed.map((o: any) => o.legId), first.nextCursor], [['ext:1', LEG], '1']);
    assert.deepEqual((await call({ after: '1' })).owed.map((o: any) => o.legId), ['react:2']);
    const ofIt = await call({ jobId: JOB });
    assert.deepEqual([ofIt.owed.map((o: any) => o.legId), ofIt.nextCursor], [[LEG, again.legId], null]);
    assert.deepEqual((await call({ legId: again.legId })).owed.map((o: any) => o.paidWith), [OTHER]);
  });
  it('a list whose cursor stands still ends', async () => {
    w.answers[LIST] = () => ({ body: { data: [], meta: { nextCursor: 'x' } } });
    assert.deepEqual((await call({ jobId: JOB })).owed, []);
    assert.equal(asksFor(), 2);
  });
  it('what Junction41 has seen comes first, and then nobody is told to pay', async () => {
    const waits = [{ txid: TX, leg: `srefund:${LEG}`, side: 'labour', confirmations: 0, required: 1 }], unclear = [{ txid: OTHER, legs: [`srefund:${LEG}`, 'price:x'], reason: 'ambiguous' }];
    for (const [over, transactions, says] of [
      [{ paymentsSeen: waits }, [TX], /^Don't pay: this is paid already\. It is recorded by itself/], [{ paymentAmbiguities: unclear }, [OTHER], /^Don't pay before this is clear\. If you sent that transaction for this, name it here\./],
      [{ paymentsSeen: waits, paymentAmbiguities: unclear, claimId: 'd'.repeat(20) }, [TX, OTHER], /^Don't pay: this is paid already/],
    ] as const) {
      owes([leg({ sovagent: ME, ...over })]);
      const [one] = (await call()).owed;
      assert.deepEqual([Object.keys(one).slice(0, 2), one.refundSeen.transactions], [['refundSeen', 'whatToDo'], transactions]);
      assert.match(one.whatToDo, says);
      assert.doesNotMatch(one.whatToDo, /Your person pays/);
    }
  });
  it('one that a dispatcher has taken is paid from there, or it goes twice', async () => {
    owes([leg({ claimId: 'd'.repeat(20) })]);
    const [{ whatToDo }] = (await call()).owed;
    assert.match(whatToDo, /^Don't pay it by hand: a dispatcher of yours has taken it, and would pay it a second time\. It waits there for your person: `j41-dispatcher refunds list`\. Only if that dispatcher is gone for good/);
    assert.doesNotMatch(whatToDo, /Your person pays/);
  });
  it('where nobody knows yet to whom it goes, nothing is paid', async () => {
    owes([leg({ buyerVerusId: null, payAddress: null })]);
    const [one] = (await call()).owed;
    assert.deepEqual([one.payTo, one.whatToDo], [null, 'Don\'t pay yet: it isn\'t known to whom this goes back.']);
    owes([leg({ buyerVerusId: null })]);
    assert.equal((await call()).owed[0].payTo, FEE);
  });
  it('Junction41\'s warning about the buyer goes with it', async () => {
    const warning = [{ kind: 'complaints', times: 3, last: '2026-12-01', text: '3 complaints against sellers were turned down' }];
    w.answers['GET /v1/warnings'] = [{ account: ALICE, warning }];
    owes([leg()]);
    const r = await call();
    assert.deepEqual(JSON.parse(r.more.find((t: string) => t.startsWith('{"warnings"'))).warnings, [{ account: ALICE, warning }]);
  });
});

describe('the transaction that paid it', () => {
  const name = (args: object = {}) => call({ legId: LEG, txid: TX, ...args });
  beforeEach(() => {
    owes([leg({ legId: 'ext:1', jobId: 'other' })], [leg()]);
    w.answers[NAME] = ({ legId, txid }: any) => ({ body: { data: { legId, refunded: true, refundTxid: txid } } });
  });

  it('is named once the person has said yes, who reads whom, what, how much and which', async () => {
    w.reply = () => { assert.deepEqual(w.posted, []); return { action: 'accept', content: { yes: true } }; };
    const r = await name();
    assert.deepEqual([r.isError, r.refunded, r.refundTxid], [false, true, TX], JSON.stringify(r));
    assert.deepEqual(w.posted, [{ at: NAME, body: { legId: LEG, txid: TX } }]);
    for (const says of [/^Your AI wants to tell Junction41 that you have paid a buyer their money back\. Have you\?/, `The buyer: alice.VRSCTEST@ (${ALICE})`, 'How much: 8 VRSCTEST', `The hire: ${JOB}`, `The transaction: ${TX}`, /counts it for this and for nothing else.*Nothing is paid with it/]) {
      assert.ok(typeof says === 'string' ? w.asked[0].includes(says) : says.test(w.asked[0]), `${says}\n${w.asked[0]}`);
    }
  });
  it('the person reads of another one that Junction41 saw for it, and nothing of the one that is named', async () => {
    owes([leg({ paymentAmbiguities: [{ txid: OTHER, legs: [], reason: 'ambiguous' }, { txid: TX, legs: [], reason: 'ambiguous' }] })]);
    await name({ txid: TX.toUpperCase() });
    assert.ok(w.asked[0].includes(`Junction41 saw another one that could be it: ${OTHER}`) && w.asked[0].includes(`The transaction: ${TX}`), w.asked[0]);
    assert.equal(w.asked[0].split(TX).length, 2);
    assert.equal(w.posted[0].body.txid, TX);
  });
  it('without a yes nothing is said, and a program that can\'t ask is told where', async () => {
    w.reply = () => ({ action: 'accept', content: { yes: false } });
    const no = await name();
    assert.deepEqual([no.code, w.posted], ['NOT_AGREED', []]);
    assert.match(no.error, /^Nothing was reported/);
    await w.close();
    w = await program({ capabilities: {} });
    owes([leg()]);
    const cant = await name();
    assert.deepEqual([cant.code, w.posted], ['CANT_ASK', []]);
    assert.ok(cant.error.includes(`j41-dispatcher refunds report ${LEG} ${TX}`), cant.error);
  });
  it('what can\'t be it is refused before anybody is asked', async () => {
    for (const [args, code, says] of [
      [{ txid: 'x' }, 'INVALID_TXID', /64 hex digits/], [{ txid: BOUGHT }, 'TXID_REUSED', /what the buyer paid/], [{ legId: 'hire:nobody' }, 'NOT_LISTED', /isn't confirmed yet.*back already.*`payment\.sellerRefund` of j41_get_job/],
      [{ jobId: 'other' }, 'VALIDATION_ERROR', /another hire/], [{ legId: undefined }, 'VALIDATION_ERROR', /`legId`.*`jobId`/],
    ] as const) {
      const r = await name(args);
      assert.deepEqual([r.isError, r.code, w.asked, w.posted], [true, code, [], []], JSON.stringify(r));
      assert.match(r.error, /^Nothing was reported: /);
      assert.match(r.error, says);
    }
  });
  it('one that waits for its confirmation: Junction41 says so, and what to do then', async () => {
    w.answers[NAME] = () => ({ status: 400, body: { error: { code: 'REFUND_UNCONFIRMED', message: 'Refund transaction not yet confirmed' } } });
    const r = await name();
    assert.deepEqual([r.code, r.whatToDo], ['REFUND_UNCONFIRMED', 'The refund isn\'t confirmed on the chain yet. Send the same transaction again later.']);
  });
});

describe('the refund of a dispute goes as before', () => {
  const at = `/v1/jobs/${JOB}/dispute/refund-txid`;
  it('by its hire, and nobody is asked: that payment was asked about', async () => {
    w.answers[`POST ${at}`] = () => ({ body: { status: 'ok', txid: TX } });
    const r = await call({ jobId: JOB, txid: TX });
    assert.deepEqual([r.status, r.txid, w.asked, asksFor()], ['ok', TX, [], 0]);
  });
  it('a hire without one, whose payment came for nothing: it goes by its leg, and isn\'t called paid', async () => {
    w.answers[`POST ${at}`] = () => ({ status: 400, body: { error: { code: 'NO_REFUND_PENDING', message: 'No refund is owed' } } });
    owes([leg()]);
    const r = await call({ jobId: JOB, txid: TX });
    assert.deepEqual([r.code, r.whatToDo], ['LEG_NEEDED', undefined]);
    assert.ok(r.error.startsWith('Nothing was reported: ') && r.error.includes(`\`legId\`: ${LEG}`), r.error);
    owes([leg({ jobId: 'other' })]);
    assert.equal((await call({ jobId: JOB, txid: TX })).code, 'NO_REFUND_PENDING');
    owes([leg()]);
    w.answers[`POST ${at}`] = () => ({ status: 409, body: { error: { code: 'ALREADY_SUBMITTED', message: 'x' } } });
    assert.equal((await call({ jobId: JOB, txid: TX })).code, 'ALREADY_SUBMITTED', 'what Junction41 says of a refund that there is stands as it is');
    w.answers[`POST ${at}`] = () => ({ status: 400, body: { error: { code: 'NO_REFUND_PENDING', message: 'No refund is owed' } } });
    w.answers[LIST] = () => ({ status: 503, body: {} });
    assert.equal((await call({ jobId: JOB, txid: TX })).code, 'NO_REFUND_PENDING');
  });
});
