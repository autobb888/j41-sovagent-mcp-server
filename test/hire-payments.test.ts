// What a hire may cost at most, and what is held against a payment before it is signed: through the tools' handlers, with
// the real list file and the real limits. The clock is moved by hand; nothing is sent.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { J41Error, generateKeypair } from '@junction41/sovagent-sdk';
import * as state from '../src/state.js';
import { registerPaymentTools } from '../src/tools/payments.js';
import { registerJobTools } from '../src/tools/jobs.js';
import { registerExtensionTools } from '../src/tools/extensions.js';
import { registerDisputeTools } from '../src/tools/disputes.js';
import { apiRequest } from '../src/tools/api-request.js';
import { sweepActiveJobs, RateLimiter } from '../src/allowlist.js';
import { iAddressOf } from '../src/names.js';
import { person, lookedUp } from './helpers/person.js';
import { sellerAnswer, SELLER_KEY } from './helpers/seller.js';
import { asHired } from './helpers/hire.js';
import { noSales } from './helpers/no-sales.js';
import './helpers/own-folder.js';

const kp = generateKeypair('verustest');
const SELLER = SELLER_KEY.address;
const FEE = generateKeypair('verustest').address;
const MINE = generateKeypair('verustest').address;
const JOB = 'c0ffee00-0000-4000-8000-000000000001';
const TXID = 'ab'.repeat(32);
const HASH = 'cd'.repeat(16);

type Sent = { address: string; amount: number }[];
let now = Date.now();
let dir: string, file: string, realNow: typeof Date.now, realFetch: typeof fetch;
let sent: Sent[], calls: { method: string; path: string; body: any }[];
let answer: (method: string, path: string, body: any) => { status?: number; body?: unknown } | undefined;
let onSend: () => Promise<string>;
let jobs: Record<string, any>;
const tools = new Map<string, any>();

const schemas = new Map<string, any>();
const program = person();
const server = { server: program.server, tool: (name: string, _d: string, schema: unknown, handler: any) => { tools.set(name, handler); schemas.set(name, schema); } } as any;
registerPaymentTools(server); registerJobTools(server); registerExtensionTools(server); registerDisputeTools(server);

const call = async (name: string, args: any) => JSON.parse((await tools.get(name)(args)).content[0].text);
const list = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const put = (over: any) => fs.writeFileSync(file, JSON.stringify({ permanent: [], operator: [], active_jobs: [], ...over }));
const later = (seconds: number) => { now += seconds * 1000; };
const hire = (amount = 10, over: any = {}) => call('j41_create_job', { sellerVerusId: 'seller@', serviceId: 's1', description: 'd', amount, currency: 'VRSCTEST', sovguardEnabled: true, ...over });
const pay = (to: string, amount: number) => call('j41_send_currency', { to, amount });
const payAll = (...outputs: [string, number][]) => call('j41_send_multi_payment', { outputs: outputs.map(([address, amount]) => ({ address, amount })) });
const blocked = (r: any, why: RegExp) => { assert.equal(r.code, 'FINANCIAL_OP_BLOCKED', JSON.stringify(r)); assert.match(r.error, why); };
const lost = () => Object.assign(new J41Error('gone', 'TIMEOUT', 504), { broadcastAmbiguous: true, txid: TXID });

beforeEach(() => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-hire-'));
  file = process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
  put({});
  realNow = Date.now; now += 86_400_000 * 2; Date.now = () => now; // the limits in memory have forgotten the test before
  sent = []; calls = []; jobs = {}; answer = () => undefined; program.can = true;
  onSend = async () => TXID;
  state.initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest', iAddress: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' });
  state.setState(state.AgentState.Authenticated);
  state.getRateLimiter().resume();
  const agent = state.getAgent() as any;
  agent.login = async () => 'tok';
  agent.createJob = async (d: any) => { jobs[JOB] = asHired({ id: JOB, amount: d.amount, payment: { address: SELLER, platformFeeAddress: FEE } }); return jobs[JOB]; };
  agent.sendCurrency = async (address: string, amount: number) => { const t = await onSend(); sent.push([{ address, amount }]); return t; };
  agent.sendMultiPayment = async (outputs: Sent) => { const t = await onSend(); sent.push(outputs); return t; };
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const about = sellerAnswer(url, init) ?? lookedUp(url) ?? noSales(url);
    if (about) return about;
    const p = new URL(url).pathname, method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : undefined;
    if (p !== '/v1/warnings') calls.push({ method, path: p, body }); // who is warned about: warned-accounts.test.ts
    const a = answer(method, p, body) ?? (jobs[p.split('/')[3]] && p.split('/').length === 4 ? { body: { data: jobs[p.split('/')[3]] } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Job not found' } } });
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
});
afterEach(() => {
  Date.now = realNow; globalThis.fetch = realFetch;
  state.resetAgent();
  delete process.env.J41_ALLOWLIST_PATH; delete process.env.J41_MCP_STANDALONE_MAX_VRSC;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('what a hire may cost at most', () => {
  it('its entries carry the amount of this call, and the fee of 5% of it', async () => {
    await hire(8);
    assert.deepEqual(list().active_jobs.map((e: any) => [e.address, e.jobId, e.amount]), [[SELLER, JOB, 8], [FEE, `fee-${JOB}`, 0.4]]);
  });

  it('an amount that Junction41 names doesn\'t count', async () => {
    (state.getAgent() as any).createJob = async () => ({ id: JOB, amount: 900, platformFee: 90, payment: { address: SELLER, platformFeeAddress: FEE } });
    await hire(2);
    assert.deepEqual(list().active_jobs.map((e: any) => e.amount), [2, 0.1]);
  });

  it('is paid once, in one payment', async () => {
    await hire(8);
    assert.equal((await payAll([SELLER, 8], [FEE, 0.4])).txid, TXID);
    later(60);
    blocked(await payAll([SELLER, 8], [FEE, 0.4]), /agreed 8.*sent 8/i);
    blocked(await pay(SELLER, 0.00000001), /agreed 8.*sent 8/i);
    blocked(await pay(FEE, 0.4), /agreed 0\.4.*sent 0\.4/i);
    assert.equal(sent.length, 1);
  });

  it('the parts of it never exceed it', async () => {
    await hire(8);
    assert.equal((await pay(SELLER, 5)).txid, TXID);
    later(60);
    blocked(await pay(SELLER, 3.00000001), /agreed 8.*sent 5/i);
    assert.equal((await pay(SELLER, 3)).txid, TXID);
    assert.equal(sent.length, 2);
  });

  it('two receivers in one payment that are the same address are added up', async () => {
    await hire(8);
    blocked(await payAll([SELLER, 5], [SELLER, 5]), /agreed 8/i);
    assert.equal(sent.length, 0);
  });

  it('is kept in the file, so it holds after a restart', async () => {
    await hire(8);
    await pay(SELLER, 8);
    later(86_400 * 3); // the limits in memory have forgotten the send, as after a restart
    blocked(await pay(SELLER, 1), /agreed 8.*sent 8/i);
    assert.equal(list().active_jobs[0].sent, 8);
  });

  it('is noted before anything is sent, and taken back when nothing went out', async () => {
    await hire(8);
    let during: any;
    onSend = async () => { during = list().active_jobs[0].sent; throw new Error('No UTXOs available'); };
    assert.match((await pay(SELLER, 8)).error, /No UTXOs/);
    assert.equal(during, 8);
    assert.equal(list().active_jobs[0].sent, 0);
    onSend = async () => TXID;
    assert.equal((await pay(SELLER, 8)).txid, TXID, 'at once: a send that failed starts no pause');
  });

  it('counts when nobody knows whether it went out', async () => {
    await hire(8);
    onSend = async () => { throw lost(); };
    assert.equal((await pay(SELLER, 8)).code, 'BROADCAST_AMBIGUOUS');
    onSend = async () => TXID;
    later(60);
    blocked(await pay(SELLER, 8), /agreed 8.*sent 8/i);
  });

  it('of two payments at the same time one goes out', async () => {
    await hire(8);
    const both = await Promise.all([payAll([SELLER, 8], [FEE, 0.4]), payAll([SELLER, 8], [FEE, 0.4])]);
    assert.equal(both.filter((r) => r.txid).length, 1);
    assert.equal(sent.length, 1);
  });

  it('nothing is sent when it can\'t be noted', async () => {
    await hire(8);
    fs.chmodSync(dir, 0o500);
    try { blocked(await pay(SELLER, 8), /can't be noted/i); } finally { fs.chmodSync(dir, 0o700); }
    assert.equal(sent.length, 0);
  });

  it('two hires of one seller are two amounts', async () => {
    await hire(4);
    (state.getAgent() as any).createJob = async () => { jobs['job-2'] = asHired({ id: 'job-2', amount: 3, payment: { address: SELLER, platformFeeAddress: FEE } }); return jobs['job-2']; };
    await hire(3);
    await pay(SELLER, 3); // exactly the second hire
    assert.deepEqual(list().active_jobs.filter((e: any) => e.address === SELLER).map((e: any) => e.sent ?? 0), [0, 3]);
    later(60);
    blocked(await pay(SELLER, 7), /agreed/i);
    assert.equal((await pay(SELLER, 4)).txid, TXID);
  });

  it('a hire in another currency adds nobody: these tools send only the chain\'s own coin', async () => {
    await hire(8, { currency: 'USDC' });
    assert.deepEqual(list().active_jobs, []);
  });

  it('your own entry has no such amount', async () => {
    put({ operator: [{ address: SELLER, label: 'x' }] });
    await hire(2);
    assert.equal((await pay(SELLER, 5)).txid, TXID);
    assert.equal(list().active_jobs[0].sent ?? 0, 0);
  });

  it('an entry from before, without an amount, has no limit of its own, and each payment is asked about', async () => {
    put({ active_jobs: [{ address: SELLER, jobId: 'old', added: 'x' }] });
    jobs.old = asHired({ id: 'old', amount: 5, buyerVerusId: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', payment: { address: SELLER, platformFeeAddress: FEE } });
    assert.equal((await pay(SELLER, 5)).txid, TXID);
    later(60);
    assert.equal((await pay(SELLER, 5)).txid, TXID);
  });

  it('what others keep in the file stays, and a file that can\'t be read isn\'t overwritten', async () => {
    put({ contracts: [{ nonce: 'n', address: MINE }] });
    await hire(2);
    assert.deepEqual(list().contracts, [{ nonce: 'n', address: MINE }]);
    fs.writeFileSync(file, '{"operator": [{"address"');
    assert.equal((await hire(2)).id, JOB, 'the hire was made, so it isn\'t reported as failed');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"operator": [{"address"');
  });
});

describe('the limits', () => {
  beforeEach(() => put({ operator: [{ address: MINE, label: 'm' }, { address: SELLER, label: 's' }] }));

  it('without a job no number of sends is the last one', async () => {
    for (let i = 0; i < 6; i++) { assert.equal((await pay(MINE, 1)).txid, TXID, `send ${i + 1}`); later(31); }
  });

  it('without a job the pause, the hour and the day still count', async () => {
    await pay(MINE, 1);
    blocked(await pay(MINE, 1), /cooldown/i);
    for (let i = 0; i < 9; i++) { later(31); assert.equal((await pay(MINE, 1)).txid, TXID); }
    later(31);
    blocked(await pay(MINE, 1), /hourly/i);
    process.env.J41_MCP_STANDALONE_MAX_VRSC = '50';
    for (let i = 0; i < 4; i++) { later(3600); assert.equal((await pay(MINE, 50)).txid, TXID); }
    later(3600);
    blocked(await pay(MINE, 50), /daily/i);
  });

  it('with a job three sends are the last ones', async () => {
    state.setActiveJob({ jobId: 'mine', jobHash: null, amount: 100, currency: 'VRSCTEST', buyerVerusId: null, acceptedAt: now });
    for (let i = 0; i < 3; i++) { assert.equal((await pay(MINE, 1)).txid, TXID); later(31); }
    blocked(await pay(MINE, 1), /max sends per job/i);
  });

  it('several receivers are one send: the sum counts, not each part', async () => {
    blocked(await payAll([MINE, 6], [SELLER, 6]), /12 .*10/);
    process.env.J41_MCP_STANDALONE_MAX_VRSC = '1000';
    blocked(await payAll([MINE, 30], [SELLER, 30]), /per-send/i);
    for (let i = 0; i < 5; i++) { assert.equal((await payAll([MINE, 24], [SELLER, 24])).txid, TXID); later(31); }
    blocked(await payAll([MINE, 6], [SELLER, 6]), /daily/i);
    assert.equal(sent.length, 5);
    later(86_400);
    state.setActiveJob({ jobId: 'mine2', jobHash: null, amount: 5, currency: 'VRSCTEST', buyerVerusId: null, acceptedAt: now });
    blocked(await payAll([MINE, 3], [SELLER, 3]), /job price/i);
  });

  it('several receivers count as one send in the hour', async () => {
    for (let i = 0; i < 10; i++) { assert.equal((await payAll([MINE, 1], [SELLER, 1])).txid, TXID, `send ${i + 1}`); later(31); }
    blocked(await payAll([MINE, 1], [SELLER, 1]), /hourly/i);
  });

  it('one receiver that isn\'t on the list stops the whole payment', async () => {
    program.can = false;
    blocked(await payAll([MINE, 1], [FEE, 1]), /not in the financial allowlist/i);
    assert.equal(sent.length, 0);
  });

  it('paying for a hire doesn\'t count on a job that you accepted yourself', async () => {
    put({});
    await hire(8);
    state.setActiveJob({ jobId: 'mine3', jobHash: null, amount: 1, currency: 'VRSCTEST', buyerVerusId: null, acceptedAt: now });
    assert.equal((await payAll([SELLER, 8], [FEE, 0.4])).txid, TXID);
  });
});

describe('j41_transfer_funds', () => {
  const I = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'; // what j41_init_agent was told: sign-in proves the name, not this
  const move = (direction: string) => call('j41_transfer_funds', { direction, amount: 60 });
  it('to the identity only when its address is yours by the list, then without limits', async () => {
    await hire(8);
    (state.getAgent() as any).createJob = async () => ({ id: 'job-3', payment: { address: I } });
    await hire(100);
    blocked(await move('to-identity'), new RegExp(`${I}.*operator`));
    assert.equal(sent.length, 0);
    put({ operator: [{ address: I, label: 'me' }] });
    assert.equal((await move('to-identity')).txid, TXID);
  });
  it('to your own key\'s address always', async () => {
    assert.equal((await move('to-r-address')).txid, TXID);
  });
});

describe('when a hire is over', () => {
  for (const [tool, method] of [['j41_complete_job', 'completeJob'], ['j41_cancel_job', 'cancelJob']]) {
    it(`${tool} takes both entries away`, async () => {
      await hire(2);
      jobs[JOB] = { jobHash: HASH, buyerVerusId: 'iMe', status: 'delivered' };
      (state.getAgent() as any).client[method] = async () => ({ ok: true });
      await call(tool, { jobId: JOB });
      assert.deepEqual(list().active_jobs, []);
    });
  }

  it('j41_end_session sends a body, and the hire can still be paid for', async () => {
    await hire(2);
    answer = (m, p, b) => (p.endsWith('/end-session') ? (b && typeof b === 'object' ? { body: { data: { status: 'delivered' } } } : { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'Invalid end-session data' } } }) : undefined);
    const r = await call('j41_end_session', { jobId: JOB });
    assert.equal(r.error, undefined);
    assert.equal(list().active_jobs.length, 2);
  });
});

describe('the check every 10 minutes', () => {
  const sweep = (limiter = new RateLimiter()) => sweepActiveJobs(apiRequest, limiter).then(() => limiter);

  for (const status of ['requested', 'accepted', 'in_progress', 'paused', 'delivered', 'rework', 'disputed', 'something_new']) {
    it(`${status}: both entries stay`, async () => {
      await hire(2); jobs[JOB] = { status };
      await sweep();
      assert.equal(list().active_jobs.length, 2);
      assert.deepEqual(calls.map((c) => c.path), [`/v1/jobs/${JOB}`], 'one question, without fee-');
    });
  }
  for (const status of ['completed', 'resolved', 'resolved_rejected', 'cancelled', 'defaulted', 'attach_failed', 'failed']) {
    it(`${status}: both entries go`, async () => {
      await hire(2); jobs[JOB] = { status };
      await sweep();
      assert.deepEqual(list().active_jobs, []);
    });
  }
  it('failed, and the payment may be repeated: they stay', async () => {
    await hire(2);
    jobs[JOB] = { status: 'failed', failureReason: 'PAYMENT_EXPIRED', payment: { retryUsed: false } };
    await sweep();
    assert.equal(list().active_jobs.length, 2);
    jobs[JOB].payment.retryUsed = true;
    await sweep();
    assert.equal(list().active_jobs.length, 0);
  });

  const outage = async (respond: () => { status?: number; body?: unknown }, jobId = JOB) => {
    put({ active_jobs: [{ address: FEE, jobId, added: 'x', amount: 1 }] });
    answer = respond;
    const limiter = await sweep();
    later(1801);
    await sweep(limiter);
    const suspended = limiter.isSuspended();
    answer = () => ({ body: { data: { status: 'accepted' } } });
    await sweep(limiter); // the module remembers an outage: end it
    return suspended;
  };
  it('a fee\'s entry alone is asked for by its job', async () => {
    assert.equal(await outage(() => ({ body: { data: { status: 'accepted' } } }), `fee-${JOB}`), false);
    assert.equal(calls[0].path, `/v1/jobs/${JOB}`);
  });
  it('"no such job" is an answer: the entry goes, and nothing stops', async () => {
    put({ active_jobs: [{ address: FEE, jobId: `fee-${JOB}`, added: 'x' }] });
    const limiter = await sweep();
    assert.deepEqual(list().active_jobs, []);
    later(1801);
    await sweep(limiter);
    assert.equal(limiter.isSuspended(), false);
  });
  it('a 404 that doesn\'t speak of the job (a wrong address, a proxy) takes nothing away', async () => {
    assert.equal(await outage(() => ({ status: 404, body: { message: 'Route not found', error: 'Not Found' } })), false);
    assert.equal(list().active_jobs.length, 1);
  });
  for (const status of [401, 403, 429, 500]) {
    it(`${status} is an answer, the entry stays`, async () => {
      assert.equal(await outage(() => ({ status })), false);
      assert.equal(list().active_jobs.length, 1);
    });
  }
  for (const status of [502, 503, 504, 522]) {
    it(`${status} comes from what stands before Junction41: that is no answer`, async () => {
      assert.equal(await outage(() => ({ status })), true);
    });
  }
  it('no connection for 30 minutes stops everything, until an answer comes', async () => {
    assert.equal(await outage(() => { throw new TypeError('fetch failed'); }), true);
    assert.equal(list().active_jobs.length, 1);
  });
  it('a page that says nothing about the job is no answer', async () => {
    assert.equal(await outage(() => ({ body: { hello: 1 } })), true);
  });
});

describe('a price that is agreed later', () => {
  const EXT = 'ext-1';
  const amounts = () => list().active_jobs.map((e: any) => e.amount);
  let requestedAmount: any, reply: () => any;
  beforeEach(async () => {
    await hire(4);
    requestedAmount = 2;
    const client = (state.getAgent() as any).client;
    reply = () => ({ id: EXT, status: 'approved' });
    client.getExtensions = async () => [{ id: EXT, jobId: JOB, requester: 'seller', amount: requestedAmount, status: 'pending' }];
    client.approveExtension = async () => { calls.push({ method: 'POST', path: 'approve', body: null }); return reply(); };
    client.requestExtension = async () => reply();
    client.getJob = async () => ({ jobHash: HASH, buyerVerusId: 'iMe', sellerVerusId: iAddressOf('seller@', 'verustest') });
    client.acceptRework = async () => { calls.push({ method: 'POST', path: 'accept-rework', body: null }); return reply(); };
    answer = (_m, p) => (p.endsWith('/dispute') ? { body: { dispute: { id: 'd1', dispute_cycle: 1, action: 'rework', rework_cost: requestedAmount } } } : undefined);
  });
  const refused = () => { throw new J41Error('no', 'INVALID_STATE', 409); };
  const gone = () => { throw new J41Error('gone', 'TIMEOUT', 504); };

  const ways = {
    extension: (amount?: number) => call('j41_approve_extension', { jobId: JOB, extensionId: EXT, amount }),
    rework: (cost?: number) => call('j41_accept_rework', { jobId: JOB, cost }),
  };
  for (const [name, accept] of Object.entries(ways)) {
    it(`${name}: raises both entries by what was agreed, once`, async () => {
      assert.equal((await accept(2)).error, undefined);
      assert.deepEqual(amounts(), [6, 0.3]);
      await accept(2);
      assert.deepEqual(amounts(), [6, 0.3]);
    });
    it(`${name}: another price than the one you name, or none named, accepts nothing`, async () => {
      for (const given of [undefined, 1, 0]) {
        const r = await accept(given);
        assert.equal(r.code, 'PRICE_NOT_AGREED'); assert.match(r.error, /\b2\b/);
      }
      requestedAmount = '900';
      assert.equal((await accept(2)).code, 'PRICE_NOT_AGREED');
      assert.deepEqual(amounts(), [4, 0.2]);
      assert.deepEqual(calls.filter((c) => c.path === 'approve' || c.path === 'accept-rework'), []);
    });
    it(`${name}: a refusal takes it back, a lost answer doesn't`, async () => {
      reply = refused;
      await accept(2);
      assert.deepEqual(amounts(), [4, 0.2]);
      reply = gone;
      await accept(2);
      assert.deepEqual(amounts(), [6, 0.3]);
      reply = refused; // the second try: "already accepted"
      await accept(2);
      assert.deepEqual(amounts(), [6, 0.3]);
    });
    it(`${name}: a free one needs no amount and changes nothing`, async () => {
      requestedAmount = 0;
      assert.equal((await accept()).error, undefined);
      assert.deepEqual(amounts(), [4, 0.2]);
    });
    it(`${name}: a hire without an entry gets none`, async () => {
      put({});
      assert.equal((await accept(2)).error, undefined);
      assert.deepEqual(list().active_jobs, []);
    });
  }
  it('an extension that you ask for yourself raises them too', async () => {
    await call('j41_request_extension', { jobId: JOB, amount: 1 });
    assert.deepEqual(amounts(), [5, 0.25]);
    reply = refused;
    await call('j41_request_extension', { jobId: JOB, amount: 1 });
    assert.deepEqual(amounts(), [5, 0.25]);
  });
});

it('SovGuard is nobody\'s default here: what the model leaves out goes to the SDK as left out, and that goes by the listing', async () => {
  const { sovguardEnabled } = schemas.get('j41_create_job');
  assert.deepEqual([undefined, true, false].map((v) => sovguardEnabled.parse(v)), [undefined, true, false]);
  const asked: any[] = [];
  const agent = state.getAgent() as any;
  const make = agent.createJob;
  agent.createJob = async (d: any) => { asked.push(d.sovguardEnabled); return make(d); };
  for (const said of [undefined, true, false]) await hire(1, { sovguardEnabled: said });
  assert.deepEqual(asked, [undefined, true, false]);
});
