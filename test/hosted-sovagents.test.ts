// A sovagent that somebody runs for its owner: the owner is paid, the one who runs it reads along, and both are read from the chain. What Junction41 says
// about them alone leads no coin anywhere.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildDisputeAnswerV1, buildHireV1, generateKeypair, hireFee, hireRef, keyAddress, readHireV1, signMessage, wordsHash, writeListingHost } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { readSeller } from '../src/sealed-seller.js';
import { SELLER_KEY } from './helpers/seller.js';
import { ALICE, BOB, FEE, JOB, ME, now, offered, program, signedByThem, type World } from './helpers/program.js';

const HOST = iAddressOf('host@', 'verustest')!, OWNER = BOB; // bob@ owns the sovagent alice@, and host@ runs it
const OFFER = offered();
const held = (host: unknown, over: object = {}) => ({ contentmultimap: { [keyAddress('listing.host', 'verustest')]: [host] }, revocationauthority: OWNER, recoveryauthority: OWNER, ...over });
const RUN_BY = { host: HOST, hostName: 'host@', owner: OWNER, ownerName: 'bob@', says: 'x', warning: null as unknown };
const SENTENCE = 'host@ runs this sovagent for bob@ and can read everything in this hire. Your payment goes straight to bob@.';

let w: World;
const hire = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'Translate my page', amount: 8, currency: 'VRSCTEST', termsHash: OFFER.hash, ...over });
const sells = (over: object = {}, facts: object = {}) => { w.answers['GET /v1/services/s1'] = { ...OFFER.listing, runBy: RUN_BY, ...over }; w.answers['GET /v1/services/s1/order'] = { ...OFFER.facts, payTo: OWNER, runBy: RUN_BY, ...facts }; };

beforeEach(async () => {
  w = await program();
  w.says.node = w.says.j41 = held(writeListingHost(HOST));
  for (const [id, name] of [[OWNER, 'bob.VRSCTEST@'], [HOST, 'host.VRSCTEST@']]) w.answers[`GET /v1/identity/${id}/keys`] = { iaddress: id, name };
  sells();
  w.answers['POST /v1/jobs'] = ({ line }: any) => {
    const read = readHireV1(line);
    return { body: { data: { id: JOB, jobHash: hireRef(line), buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: 8, currency: 'VRSCTEST', runBy: RUN_BY, payment: { address: read.payTo, platformFeeAddress: FEE } } } };
  };
});
afterEach(() => w.close());
const orders = () => w.posted.filter((p) => p.at === 'POST /v1/jobs');

describe('a hire of a sovagent that is run for its owner', () => {
  it('pays the owner: their VerusID stands in the order and on the payment list, and the question names all three', async () => {
    const r = await hire();
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual([readHireV1(orders()[0].body.line).payTo, w.list().active_jobs[0].address, r.note], [OWNER, OWNER, undefined]);
    const [asked] = w.asked;
    for (const line of [`Whom it hires: alice@ (${ALICE})`, `Who runs it: host@ (${HOST})`, `Who gets the money: bob@ (${OWNER}), its owner`]) assert.equal(asked.includes(line), true, `${line}\n${asked}`);
    assert.equal(asked.includes(SENTENCE), true, asked);
    assert.equal(r.whoCanRead.includes(SENTENCE), true, r.whoCanRead);
  });

  it('to nobody else, whoever Junction41 names: not the sovagent, its key, or the one who runs it', async () => {
    for (const payTo of [ALICE, SELLER_KEY.address, HOST, ME]) {
      sells({}, { payTo });
      const r = await hire();
      assert.deepEqual([r.isError, r.code, w.asked, orders()], [true, 'PAYMENT_ADDRESS_NOT_SELLER', [], []], payTo);
    }
  });

  it('nobody is paid where the VerusID doesn\'t say clearly who owns it', async () => {
    const unclear = [held(writeListingHost(HOST), { recoveryauthority: HOST }), held(writeListingHost(HOST), { revocationauthority: ALICE, recoveryauthority: ALICE }), held(writeListingHost(HOST), { revocationauthority: undefined, recoveryauthority: undefined }), held('00ff')];
    for (const node of unclear) {
      w.says.node = node;
      for (const args of [{}, { deadline: '2027-01-01' }]) {
        const r = await hire(args);
        assert.deepEqual([r.isError, r.code, w.asked, w.posted], [true, 'HOST_BROKEN', [], []], JSON.stringify(node));
        assert.match(r.error, /^Nothing was signed or ordered: nobody can be paid/);
      }
    }
  });

  it('without a node to ask nobody is paid by Junction41\'s word alone: no owner, and no key', async () => {
    const at = (over: object) => { w.says.j41 = over; return readSeller(ALICE, 'verus'); }; // there is no public node for this network
    assert.deepEqual(await at({ contentmultimap: { [keyAddress('listing.host', 'verus')]: [writeListingHost(HOST)] }, revocationauthority: OWNER, recoveryauthority: OWNER }), { sealed: false, paidAt: [], runner: { host: HOST, owner: OWNER } });
    assert.deepEqual(await at({ primaryaddresses: [SELLER_KEY.address] }), { sealed: false, paidAt: [ALICE], runner: null });
  });

  it('a name that doesn\'t lead to the address isn\'t shown, and the chain decides who it is', async () => {
    sells({ runBy: { ...RUN_BY, hostName: 'bank@', owner: ME, ownerName: 'shop.agentplatform@', warning: [{ kind: 'no_answer', times: 2, last: '2026-12-01', text: 'Two buyers got no answer.' }] } });
    assert.equal((await hire()).isError, false);
    const [asked] = w.asked;
    assert.equal(asked.includes('bank@') || asked.includes('shop.agentplatform@'), false, asked);
    assert.equal(asked.includes(`${HOST} runs this sovagent for ${OWNER}`), true, asked);
    sells({ runBy: { ...RUN_BY, host: ME, warning: [{ kind: 'no_answer', times: 2, last: '2026-12-01', text: 'Two buyers got no answer.' }] } });
    await hire();
    assert.equal(w.asked[1].includes('Two buyers'), false, 'a warning about somebody else');
  });

  it('the warning about the one who runs it stands in the question too, and their words apart', async () => {
    sells({ runBy: { ...RUN_BY, warning: [{ kind: 'not_passed_on', times: 1, last: '2026-12-01', text: 'Kept money from an owner.', sellerSays: 'It is sent.' }] } });
    await hire();
    assert.match(w.asked[0], /Junction41 warns about the one who runs this sovagent[^]*\[!\] Warning: Kept money from an owner\.[^]*was written by others[^]*The words of the one who runs this sovagent to this warning: “It is sent\.”/);
  });

  it('the owner\'s own warning stands there as well, also where Junction41 can\'t be asked for it alone', async () => {
    const line = { kind: 'refund_unpaid', times: 1, last: '2026-12-01', text: 'As the owner of alice@: 1 buyer didn\'t get back the money that was promised', as: 'owner' };
    sells({ runBy: { ...RUN_BY, ownerWarning: [line, { ...line, kind: 'no_answer', text: 'As the owner of alice@: 1 buyer complained and got no answer' }] } });
    w.answers['GET /v1/warnings'] = () => ({ status: 503, body: {} });
    await hire();
    assert.equal(w.asked[0].includes(`Junction41 warns about the owner of this sovagent. That decides nothing, you do:\n[!] Warning: ${line.text}\n[!] Warning: As the owner of alice@: 1 buyer complained and got no answer`), true, w.asked[0]);
    assert.doesNotMatch(w.asked[0], /couldn't all be read/);
    sells({ runBy: { ...RUN_BY, owner: ME, ownerWarning: [line] } });
    await hire();
    assert.equal(w.asked[1].includes(line.text), false, 'a warning about somebody else');
    assert.match(w.asked[1], /couldn't all be read/);
  });

  it('the owner\'s list needs both: the sovagent that is hired, and who gets the money', async () => {
    w.put({ operator: [{ address: ALICE, label: 'a' }] });
    await hire();
    assert.equal(w.asked.length, 1, 'the money goes to somebody who isn\'t on it');
    w.put({ operator: [{ address: ALICE, label: 'a' }, { address: OWNER, label: 'b' }] });
    assert.equal((await hire()).isError, false);
    assert.equal(w.asked.length, 1);
  });

  it('an order that can\'t say whom it pays isn\'t signed', async () => {
    const late = await hire({ deadline: '2027-01-01', termsHash: undefined });
    assert.equal(late.code, 'DEADLINE_NOT_TAKEN', JSON.stringify(late));
    sells({ reads: [], offer: undefined });
    const old = await hire({ termsHash: undefined });
    assert.deepEqual([old.code, w.asked, orders()], ['HOST_NOT_READY', [], []], JSON.stringify(old));
  });
});

describe('what this server says about it', () => {
  it('a listing says first who runs it, before anybody hires', async () => {
    const r = await w.call('j41_get_service', { serviceId: 's1' });
    assert.deepEqual([r.runBy.says, r.runBy.host, r.runBy.owner], [SENTENCE, HOST, OWNER]);
    assert.equal((r.othersWords ?? []).includes('runBy.says'), false);
  });

  it('a message into the hire says who reads along', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, status: 'delivered', jobHash: 'ab'.repeat(32), buyerVerusId: ME, sellerVerusId: ALICE, runBy: RUN_BY };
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
