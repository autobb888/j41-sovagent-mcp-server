// The steps inside a hire that began with the new order: each is signed over a text of its own, and a yes counts only for what the other side signed. A hire
// from before goes on with its texts of before.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDisputeAnswerV1, buildMoreV1, buildDisputeRespondMessage, buildReworkAcceptMessage, hireFee, readDisputeAnswerV1, readMoreV1, readMoreYesV1, readReworkYesV1, refundOf, stepHash, verifyMessage, wordsHash,
} from '@junction41/sovagent-sdk';
import { ALICE, FEE, JOB, ME, ME_KEY, now, program, signedByThem, type World } from './helpers/program.js';
import { SELLER_KEY } from './helpers/seller.js';

let w: World;
const REF = 'cd'.repeat(32), AT = `/v1/jobs/${JOB}`;
/** I bought (`buyer`) or I sell. */
const job = (as: 'buyer' | 'seller', over: object = {}) => ({
  id: JOB, jobHash: REF, buyerVerusId: as === 'buyer' ? ME : ALICE, sellerVerusId: as === 'buyer' ? ALICE : ME, status: 'in_progress', amount: 8, currency: 'VRSCTEST', description: 'Translate my page', signedSteps: true, ...over,
});
const RENTED = { serviceType: 'gpu-rental' }; // words go only into what isn't a sovagent's work
const lastPost = () => w.posted.at(-1)!;
const isMine = ({ text, signature }: any) => assert.equal(verifyMessage(text, ME_KEY.address, signature, 'verustest'), true);
const more = (over: object = {}, reason: string | null = 'There is a second page') => buildMoreV1({
  ref: REF, what: 'time', amount: '2', fee: hireFee('2'), currency: 'VRSCTEST', minutes: 60, wordsHash: reason && wordsHash(REF, reason), ts: now(), ...over,
});
const asked = (text = more(), over: object = {}) => ({ id: 'r1', jobId: JOB, requester: ALICE, amount: 2, reason: 'There is a second page', status: 'pending', signed: signedByThem(text), ...over });

beforeEach(async () => { w = await program(); });
afterEach(() => w.close());

describe('asking for more', () => {
  for (const [what, at] of [['time', 'extensions'], ['budget', 'budget-request']] as const) {
    it(`${what}: the text names the hire, the amount, the fee and the reason, and the person says yes first`, async () => {
      w.answers[`GET ${AT}`] = job('buyer', RENTED);
      w.answers[`GET ${AT}/extension-invoice`] = { minutes: 60 };
      w.answers[`POST ${AT}/${at}`] = { id: 'r1', status: 'pending' };
      const r = await w.call('j41_request_extension', { jobId: JOB, what, amount: 2, reason: 'One more page' });
      assert.equal(r.isError, false, JSON.stringify(r));
      assert.equal(w.asked.length, 1);
      const { text, signature, reason } = lastPost().body;
      isMine({ text, signature });
      const read = readMoreV1(text);
      assert.deepEqual([read.ref, read.what, read.amount, read.fee, read.minutes, read.wordsHash, reason], [REF, what, '2', '0.1', 60, wordsHash(REF, 'One more page'), 'One more page']);
      assert.match(r.whoCanRead, /Junction41 can read/);
    });
  }

  it('in a hire from before nothing of it is signed', async () => {
    w.answers[`GET ${AT}`] = job('buyer', { signedSteps: false, ...RENTED });
    w.answers[`POST ${AT}/extensions`] = w.answers[`POST ${AT}/budget-request`] = { id: 'r1', status: 'pending' };
    for (const what of ['time', 'budget']) {
      assert.equal((await w.call('j41_request_extension', { jobId: JOB, what, amount: 2, reason: 'One more page' })).isError, false);
      assert.deepEqual([lastPost().body.text, lastPost().body.amount], [undefined, 2]);
    }
  });
});

describe('saying yes to more', () => {
  const approve = (over: object = {}) => w.call('j41_approve_extension', { jobId: JOB, extensionId: 'r1', amount: 2, ...over });

  for (const what of ['time', 'budget'] as const) {
    it(`${what}: the yes names the text of the other side`, async () => {
      const text = more({ what });
      w.answers[`GET ${AT}`] = job('buyer');
      w.answers[what === 'time' ? `GET ${AT}/extensions` : `GET ${AT}/budget-requests`] = [asked(text)];
      w.answers[what === 'time' ? `POST ${AT}/extensions/r1/approve` : `POST ${AT}/budget-request/r1/approve`] = { id: 'r1', status: 'approved' };
      const r = await approve({ what });
      assert.equal(r.isError, false, JSON.stringify(r));
      assert.equal(w.asked.length, 1);
      isMine(lastPost().body);
      const yes = readMoreYesV1(lastPost().body.text);
      assert.deepEqual([yes.ref, yes.line, yes.amount], [REF, stepHash(text), '2']);
    });
  }

  for (const [why, request] of [
    ['another amount than they signed', asked(more({ amount: '1', fee: hireFee('1') }))],
    ['another reason than they signed', asked(more(), { reason: 'A gift' })],
    ['signed for budget, listed as time', asked(more({ what: 'budget' }))],
    ['signed for another hire', asked(more({ ref: 'ef'.repeat(32) }))],
    ['a fee that isn\'t 5 %', asked(more({ fee: '1' }))],
    ['not signed', asked(more(), { signed: null })],
    ['signed by somebody else', asked(more(), { signed: { text: more(), signature: signedByThem('something').signature } })],
  ] as [string, any][]) {
    it(`${why}: nothing is signed, and nobody is asked`, async () => {
      w.answers[`GET ${AT}`] = job('buyer');
      w.answers[`GET ${AT}/extensions`] = [request];
      const r = await approve();
      assert.equal(r.isError, true);
      assert.ok(['STEP_NOT_SIGNED', 'HIRE_LINE'].includes(r.code), JSON.stringify(r));
      assert.match(r.error, /^Nothing was signed/);
      assert.equal(r.whatToDo, undefined, 'what Junction41 tells a program that forgot to sign would be wrong here');
      assert.deepEqual([w.posted, w.asked], [[], []]);
    });
  }

  it('their keys are asked of a Verus node', async () => {
    w.answers[`GET ${AT}`] = job('buyer');
    w.answers[`GET ${AT}/extensions`] = [asked()];
    w.answers[`GET /v1/identity/${ALICE}/keys`] = { iaddress: ALICE, primaryAddresses: [SELLER_KEY.address], minimumSignatures: 1 };
    w.says.node = { primaryaddresses: [FEE] };
    assert.equal((await approve()).code, 'STEP_NOT_SIGNED');
    assert.deepEqual(w.posted, []);
  });

  it('a node that can\'t be asked, is on another chain or names somebody else: nothing is signed, and its address and its password aren\'t shown', async () => {
    w.answers[`GET ${AT}`] = job('buyer');
    w.answers[`GET ${AT}/extensions`] = [asked()];
    const refused = async (why: RegExp) => {
      const r = await approve();
      assert.deepEqual([r.isError, w.posted, w.asked], [true, [], []], JSON.stringify(r));
      assert.match(r.error, why);
      assert.doesNotMatch(JSON.stringify(r), /hunter22|node\.example/);
    };
    for (const [says, why] of [[{ down: true }, /doesn't answer/], [{ info: { name: 'VRSC', testnet: false } }, /isn't on VRSCTEST/], [{ info: { chainid: ALICE } }, /isn't on VRSCTEST/], [{ node: { identityaddress: ME } }, /another identity/], [{ status: 'revoked' }, /is revoked/], [{ node: { flags: 0x8000 } }, /is revoked/]] as const) {
      w.says = says as World['says'];
      await refused(why);
    }
    w.says = {};
    try {
      for (const [url, why] of [['http://node.example/', /https/], ['nonsense', /isn't an address/], ['https://me:hunter22@node.example/', /J41_CHAIN_RPC_USER/]] as const) {
        process.env.J41_CHAIN_RPC_URL = url;
        await refused(why);
      }
      delete process.env.J41_CHAIN_RPC_URL;
      process.env.J41_CHAIN_RPC_PASSWORD = 'hunter22';
      await refused(/need J41_CHAIN_RPC_URL/);
    } finally { for (const k of ['URL', 'PASSWORD']) delete process.env[`J41_CHAIN_RPC_${k}`]; }
    assert.equal((await approve()).code, 'NOT_FOUND', 'then only what Junction41 says to it is missing');
  });

  it('a no goes to the request that it is for', async () => {
    w.answers[`POST ${AT}/extensions/r1/reject`] = w.answers[`POST ${AT}/budget-request/r1/decline`] = { id: 'r1', status: 'rejected' };
    await w.call('j41_reject_extension', { jobId: JOB, extensionId: 'r1' });
    await w.call('j41_reject_extension', { jobId: JOB, extensionId: 'r1', what: 'budget' });
    assert.deepEqual(w.posted.map((p) => p.at), [`POST ${AT}/extensions/r1/reject`, `POST ${AT}/budget-request/r1/decline`]);
  });

  it('the list has both', async () => {
    w.answers[`GET ${AT}/extensions`] = [asked()];
    w.answers[`GET ${AT}/budget-requests`] = [{ ...asked(), id: 'r2' }];
    const list = async (what?: string) => Object.values(await w.call('j41_list_extensions', { jobId: JOB, ...(what && { what }) })).filter((v: any) => v?.id).map((v: any) => v.id);
    assert.deepEqual([await list(), await list('budget')], [['r1'], ['r2']]);
  });
});

describe('a dispute', () => {
  const answerIt = (over: object) => (w.answers[`GET ${AT}/dispute`] = () => ({ body: { dispute: { promisedRefundPercent: 50 } } })) && w.call('j41_respond_to_dispute', { jobId: JOB, message: 'I am sorry', ...over });
  it('the seller\'s answer: what comes back or what the work again costs stands in the signed text', async () => {
    w.answers[`GET ${AT}`] = job('seller', { status: 'disputed' });
    w.answers[`POST ${AT}/dispute/respond`] = () => ({ body: { status: 'ok', dispute: {} } });
    for (const [args, percent, amount] of [[{ action: 'refund', refundPercent: 50 }, 50, refundOf(8, 50)], [{ action: 'rework', reworkCost: 3 }, null, '3'], [{ action: 'rework' }, null, '0'], [{ action: 'rejected' }, null, null]] as const) {
      const r = await answerIt(args);
      assert.equal(r.isError, false, JSON.stringify(r));
      isMine(lastPost().body);
      const read = readDisputeAnswerV1(lastPost().body.text);
      assert.deepEqual([read.ref, read.action, read.percent, read.amount, read.wordsHash, lastPost().body.message], [REF, args.action, percent, amount, wordsHash(REF, 'I am sorry'), 'I am sorry']);
    }
  });

  it('in a hire from before: the text of before', async () => {
    w.answers[`GET ${AT}`] = job('seller', { signedSteps: false });
    w.answers[`POST ${AT}/dispute/respond`] = () => ({ body: { status: 'ok' } });
    await answerIt({ action: 'refund', refundPercent: 50 });
    const { timestamp, signature, text } = lastPost().body;
    assert.equal(text, undefined);
    assert.equal(verifyMessage(buildDisputeRespondMessage({ jobHash: REF, action: 'refund', timestamp }), ME_KEY.address, signature, 'verustest'), true);
  });

  const offer = (over: object = {}, message = 'I will do it again') => {
    const step = signedByThem(buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: '3', currency: 'VRSCTEST', wordsHash: wordsHash(REF, message), ts: now(), ...over }));
    return { id: 'd1', dispute_cycle: 1, action: 'rework', rework_cost: 3, response: message, answer_text: step.text, response_signature: step.signature };
  };
  const accept = (dispute: object, cost = 3) => {
    w.answers[`GET ${AT}`] = job('buyer', { status: 'disputed' });
    w.answers[`GET ${AT}/dispute`] = () => ({ body: { dispute } });
    w.answers[`POST ${AT}/dispute/rework-accept`] = () => ({ body: { status: 'ok', reworkInvoice: { extensionId: 'e1', amount: 3, fee: 0.15 } } });
    return w.call('j41_accept_rework', { jobId: JOB, cost });
  };

  it('the buyer\'s yes to a rework names the seller\'s signed answer and its price', async () => {
    const dispute = offer();
    const r = await accept(dispute);
    assert.deepEqual([r.isError, r.reworkInvoice?.extensionId], [false, 'e1'], JSON.stringify(r));
    assert.equal(w.asked.length, 1);
    isMine(lastPost().body);
    const yes = readReworkYesV1(lastPost().body.text);
    assert.deepEqual([yes.ref, yes.line, yes.amount], [REF, stepHash(dispute.answer_text), '3']);
  });

  for (const [why, dispute, cost] of [
    ['another price than the seller signed', { ...offer(), rework_cost: 5 }, 5],
    ['a refund that is shown as a rework', { ...offer({ action: 'refund', percent: 50, amount: '4' }), rework_cost: 4 }, 4],
    ['other words', { ...offer(), response: 'Pay me' }, 3],
    ['somebody else\'s signature', { ...offer(), response_signature: signedByThem('something').signature }, 3],
    ['no signature', { ...offer(), response_signature: null }, 3],
  ] as [string, object, number][]) {
    it(`${why}: nothing is signed, and nobody is asked`, async () => {
      const r = await accept(dispute, cost);
      assert.deepEqual([r.isError, r.code], [true, 'STEP_NOT_SIGNED'], JSON.stringify(r));
      assert.deepEqual([w.posted, w.asked], [[], []]);
    });
  }

  it('an answer without a text of the new form (from a phone, or a hire from before): the yes of before', async () => {
    const r = await accept({ id: 'd1', dispute_cycle: 1, action: 'rework', rework_cost: 3, response: 'I will do it again' });
    assert.equal(r.isError, false, JSON.stringify(r));
    const { timestamp, signature, text } = lastPost().body;
    assert.equal(text, undefined);
    assert.equal(verifyMessage(buildReworkAcceptMessage({ jobHash: REF, timestamp }), ME_KEY.address, signature, 'verustest'), true);
  });

  it('a no to a rework is a tool of its own, and signs nothing', async () => {
    w.answers[`POST ${AT}/dispute/rework-decline`] = () => ({ body: { status: 'disputed' } });
    const r = await w.call('j41_decline_rework', { jobId: JOB });
    assert.deepEqual([r.isError, r.status, lastPost().body], [false, 'disputed', {}]);
  });
});
