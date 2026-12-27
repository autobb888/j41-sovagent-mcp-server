// A seller says no to a hire that nobody has paid, and a seller who picks who can order: the buyer reads that before the order, and pays after the yes.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { hireRef, readHireV1 } from '@junction41/sovagent-sdk';
import { getActiveJob, getAgent, setActiveJob } from '../src/state.js';
import { ALICE, FEE, JOB, ME, offered, program, type World } from './helpers/program.js';
import { SELLER_KEY } from './helpers/seller.js';

const rules = (name: string) => createRequire(import.meta.url)(`@junction41/sovagent-sdk/rules/${name}.json`);
const PICKS: string = rules('door').terms.sellerPicks;
let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());

const at = `/v1/jobs/${JOB}`;
const SAID = { no_time: 'The seller has no time for this now. Try again later, or look for another seller.' };
const job = (over: object = {}) => ({ id: JOB, jobHash: 'ab'.repeat(32), buyerVerusId: ALICE, sellerVerusId: ME, status: 'requested', amount: 8, currency: 'VRSCTEST', description: 'Translate my page', ...over });
const SEALED = { sealed: { v: 2, sovguard: { toBuyer: null, toSeller: null } }, description: undefined };

describe('the seller says no', () => {
  const no = (args: object = {}) => w.call('j41_decline_job', { jobId: JOB, reason: 'no_time', ...args });
  const sent = () => w.posted.map((p) => [p.at, p.body]);
  /** Junction41 as it answers a no: `declined` has the reason, its sentence for the buyer, and the note. */
  const has = (one: any) => {
    w.answers[`GET ${at}`] = one;
    w.answers[`POST ${at}/decline`] = ({ reason, note }: any) => ({ status: 200, body: { data: { ...one, status: 'cancelled', declined: { reason, message: SAID.no_time, note: note ?? null }, ...(one.sale && { sale: { ...one.sale, stage: 'declined' } }) } } });
  };

  it('with a reason and a note: nobody is asked, and the answer says what the buyer reads', async () => {
    has(job());
    const r = await no({ note: 'I am back on Monday.' });
    assert.deepEqual([r.isError, r.status, r.buyerReads, w.asked], [false, 'cancelled', `${SAID.no_time} I am back on Monday.`, []], JSON.stringify(r));
    assert.deepEqual(sent(), [[`POST ${at}/decline`, { reason: 'no_time', note: 'I am back on Monday.' }]]);
    assert.deepEqual(r.othersWords, ['description'], 'the note is this side\'s own');
    has(job({ status: 'accepted' }));
    setActiveJob({ jobId: JOB, jobHash: null, amount: 8, currency: 'VRSCTEST', buyerVerusId: ALICE, acceptedAt: 0 });
    assert.equal((await no({ reason: 'not_mine' })).buyerReads, SAID.no_time);
    assert.equal(getActiveJob(), null, 'no payment counts for it any more');
    assert.deepEqual(sent()[1][1], { reason: 'not_mine' });
  });
  it('takes the four reasons and a note of 200 characters, and nothing else', async () => {
    has(job());
    for (const reason of ['invite_only', 'no_time', 'not_mine', 'other']) assert.equal((await no({ reason, note: 'x'.repeat(200) })).isError, false, reason);
    const { reason, note } = (await w.tools()).find((t) => t.name === 'j41_decline_job').inputSchema.properties;
    assert.deepEqual([reason.enum, note.maxLength], [['invite_only', 'no_time', 'not_mine', 'other'], 200]);
  });
  it('an order of data is declined as one: a sale that isn\'t over after it is no answer', async () => {
    has(job({ serviceType: 'dataset', sale: { kind: 'rows', stage: 'hired' } }));
    assert.equal((await no()).isError, false);
    const { sale } = job({ sale: { kind: 'rows', stage: 'hired' } }) as any;
    w.answers[`POST ${at}/decline`] = job({ status: 'cancelled', sale });
    assert.deepEqual([(await no()).isError, w.posted.length], [true, 2]);
  });
  it('a sealed hire takes no note, because Junction41 could read it; the reason alone goes', async () => {
    has(job(SEALED));
    const r = await no({ note: 'Not on Mondays' });
    assert.deepEqual([r.code, r.command, w.posted], ['SEALED_HIRE_REQUIRED', `j41-dispatcher decline <sovagent> ${JOB} --reason <reason>`, []], JSON.stringify(r));
    assert.match(r.error, /Junction41 could read the note\. Leave `note` out/);
    assert.deepEqual([(await no()).isError, sent()], [false, [[`POST ${at}/decline`, { reason: 'no_time' }]]]);
  });
  it('a note goes nowhere when nobody can say whether the hire is sealed', async () => {
    has({ id: JOB, status: 'requested', sellerVerusId: ME });
    assert.deepEqual([(await no({ note: 'x' })).code, w.posted], ['HIRE_KIND_UNKNOWN', []]);
  });
  it('a payment that is on its way: in words, and what to do then', async () => {
    has(job());
    w.answers[`POST ${at}/decline`] = () => ({ status: 409, body: { error: { code: 'PAYMENT_UNDER_WAY', message: 'A payment for this hire is on its way.' } } });
    const r = await no();
    assert.deepEqual([r.isError, r.code, r.whatToDo], [true, 'PAYMENT_UNDER_WAY', rules('api').codes.PAYMENT_UNDER_WAY]);
    assert.match(r.whatToDo, /Do the work, or refund it/);
  });
  it('an older Junction41 can\'t take it, and says that in its own way', async () => {
    has(job());
    for (const [status, code] of [[404, 'NOT_FOUND'], [400, 'VALIDATION_ERROR']] as const) {
      w.answers[`POST ${at}/decline`] = () => ({ status, body: { error: { code, message: 'x' } } });
      const r = await no();
      assert.deepEqual([r.code, r.error], ['DECLINE_NOT_THERE', 'Nothing was declined: this Junction41 can\'t take a no to this order yet.']);
    }
  });
  it('only the seller says it: a buyer is told what ends the hire for them', async () => {
    has(job({ buyerVerusId: ME, sellerVerusId: ALICE }));
    const r = await no();
    assert.deepEqual([r.code, w.posted], ['NOT_SELLER', []]);
    assert.match(r.error, /j41_cancel_job/);
  });
  it('the buyer reads it in the hire: Junction41\'s sentence, and the seller\'s words marked as theirs', async () => {
    const declined = { reason: 'no_time', message: SAID.no_time, note: 'Later.' };
    w.answers[`GET ${at}`] = job({ buyerVerusId: ME, sellerVerusId: ALICE, status: 'cancelled', declined, description: 'x' });
    const r = await w.call('j41_get_job', { jobId: JOB });
    assert.deepEqual([r.declined, r.othersWords], [declined, ['description', 'declined.note']]);
    assert.match((await w.tools()).find((t) => t.name === 'j41_get_job').description, /`declined`/);
  });
});

describe('a seller who picks who can order', () => {
  const OFFER = offered();
  const TO = SELLER_KEY.address;
  let paid: { address: string; amount: number }[][];
  const hire = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'Translate my page', amount: 8, termsHash: OFFER.hash, ...over });
  const pay = (...outputs: [string, number][]) => w.call('j41_send_multi_payment', { outputs: outputs.map(([address, amount]) => ({ address, amount })) });
  const listing = (over: object = {}) => { w.answers['GET /v1/services/s1'] = { ...OFFER.listing, ...over }; };
  const stands = (status: string, id = JOB) => { w.answers[`GET /v1/jobs/${id}`] = { ...bought(id), status }; };
  const bought = (id = JOB) => ({ ...job({ id, buyerVerusId: ME, sellerVerusId: ALICE }), payment: { address: TO, platformFeeAddress: FEE } });
  const takes = (id = JOB) => { w.answers['POST /v1/jobs'] = ({ line, words }: any) => ({ body: { data: { ...bought(id), jobHash: hireRef(line), currency: readHireV1(line).currency, description: words } } }); };
  beforeEach(() => {
    paid = [];
    listing({ sellerPicks: true });
    w.answers['GET /v1/services/s1/order'] = OFFER.facts;
    takes();
    Object.assign(getAgent() as object, { sendMultiPayment: async (outputs: any) => { paid.push(outputs); return 'cd'.repeat(32); } });
  });

  it('says so before the order: in the listing, in the question to the person, and in the answer', async () => {
    assert.equal((await w.call('j41_get_service', { serviceId: 's1' })).sellerPicksMeans, PICKS);
    const r = await hire();
    assert.ok(w.asked[0].includes(PICKS), w.asked[0]);
    assert.equal(r.note, `${PICKS} This server sends nothing for it before: once j41_get_job shows it as accepted, pay it.`, JSON.stringify(r));
    listing();
    assert.equal('sellerPicksMeans' in await w.call('j41_get_service', { serviceId: 's1' }), false);
    assert.deepEqual([(await hire()).note, w.asked[1].includes(PICKS)], [undefined, false]);
  });
  it('one on the owner\'s list isn\'t asked about, and the answer says it all the same', async () => {
    w.put({ operator: [{ address: ALICE, label: 'a' }] });
    assert.deepEqual([(await hire()).note?.startsWith(PICKS), w.asked], [true, []]);
  });
  it('is paid only once the hire is taken', async () => {
    await hire();
    for (const status of ['requested', 'cancelled']) {
      stands(status);
      const r = await pay([TO, 8], [FEE, 0.4]);
      assert.deepEqual([r.isError, paid, w.asked.length], [true, [], 1], JSON.stringify(r));
      assert.match(r.error, new RegExp(`the hire ${JOB} picks who can order.*j41_get_job`));
    }
    delete w.answers[`GET ${at}`];
    assert.equal((await pay([TO, 8], [FEE, 0.4])).isError, true, 'not known is no yes');
    stands('accepted');
    assert.deepEqual([(await pay([TO, 8], [FEE, 0.4])).isError, paid.length, w.asked.length], [false, 1, 1]);
  });
  it('the same with the address on the owner\'s list', async () => {
    w.put({ operator: [{ address: TO, label: 'a' }] });
    await hire();
    stands('requested');
    assert.deepEqual([(await pay([TO, 8])).isError, paid], [true, []]);
    stands('in_progress');
    assert.deepEqual([(await pay([TO, 8])).isError, paid.length], [false, 1]);
  });
  it('another hire of theirs that is taken can be paid meanwhile, and Junction41 isn\'t asked for a hire that anybody can order', async () => {
    listing();
    await hire();
    const other = JOB.replace(/1$/, '2');
    listing({ sellerPicks: true });
    takes(other);
    await hire();
    stands('requested', other);
    assert.deepEqual([(await pay([TO, 8], [FEE, 0.4])).isError, paid.length], [false, 1]);
    assert.equal(w.got.some((g) => g.at === `GET ${at}`), false);
    assert.match((await pay([TO, 8], [FEE, 0.4])).error, new RegExp(`the hire ${other} picks who can order`));
  });
});
