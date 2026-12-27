import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair, verifyMessage, buildDisputeRespondMessage, buildReworkAcceptMessage } from '@junction41/sovagent-sdk';
import { registerDisputeTools } from '../src/tools/disputes.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';
import { keysAnswer, SAYS_YES, SELLER } from './helpers/says-yes.js';
import './helpers/own-folder.js';

// Final review (lane C, I6 + M8), through the registered handlers against a stubbed platform:
//  - respond / rework-accept / withdraw sign the JOB HASH (never signatures.request), and refuse a
//    job with no hash;
//  - get_dispute and submit_refund_txid return the platform's whole body (those routes have no
//    `data` envelope);
//  - an apiRequest error keeps the platform's code and status.

type Tool = { schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function registeredTools(): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  registerDisputeTools({ server: SAYS_YES, tool: (name: string, _d: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { schema, handler }); } } as any);
  return tools;
}

const HASH = '0123456789abcdef0123456789abcdef';
const REQ_SIG = 'AgX3RequestSignatureNotTheJobHash0000000000000000';

describe('dispute tools sign the job hash and return the platform answer', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ url: string; method: string; body: any }> = [];
  let job: any;
  let answer: (url: string, method: string) => { status: number; body: unknown };
  let origFetch: typeof fetch;

  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const keys = keysAnswer(url);
      if (keys) return keys;
      const method = init.method || 'GET';
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
      const a = /\/v1\/jobs\/[^/]+$/.test(url) && method === 'GET' ? { status: 200, body: { data: job } } : answer(url, method);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    calls = [];
    job = { id: 'job-1', jobHash: HASH, buyerVerusId: 'iBuyer', sellerVerusId: SELLER, signatures: { request: REQ_SIG } };
    answer = () => ({ status: 200, body: { status: 'ok' } });
  });

  const post = () => calls.find((c) => c.method === 'POST')!;

  it('j41_respond_to_dispute signs the job hash', async () => {
    const out = await registeredTools().get('j41_respond_to_dispute')!.handler({ jobId: 'job-1', action: 'rejected', message: 'no' });
    assert.ok(!out.isError, out.content[0].text);
    const p = post();
    assert.equal(verifyMessage(buildDisputeRespondMessage({ jobHash: HASH, action: 'rejected', timestamp: p.body.timestamp }), kp.address, p.body.signature, 'verustest'), true);
    assert.equal(verifyMessage(buildDisputeRespondMessage({ jobHash: REQ_SIG, action: 'rejected', timestamp: p.body.timestamp }), kp.address, p.body.signature, 'verustest'), false);
  });

  it('j41_accept_rework signs the job hash and returns the invoice', async () => {
    answer = () => ({ status: 200, body: { status: 'ok', message: 'Pay 3 + 0.15 fee within 24h', reworkInvoice: { extensionId: 'ext-1', amount: 3, fee: 0.15, status: 'approved' } } });
    const out = await registeredTools().get('j41_accept_rework')!.handler({ jobId: 'job-1' });
    assert.ok(!out.isError, out.content[0].text);
    const p = post();
    assert.match(p.url, /\/dispute\/rework-accept$/);
    assert.equal(verifyMessage(buildReworkAcceptMessage({ jobHash: HASH, timestamp: p.body.timestamp }), kp.address, p.body.signature, 'verustest'), true);
    assert.equal(JSON.parse(out.content[0].text).reworkInvoice.extensionId, 'ext-1');
  });

  it('j41_withdraw_dispute signs J41-DISPUTE-WITHDRAW over the full job hash', async () => {
    answer = () => ({ status: 200, body: { status: 'resolved_rejected', action: 'withdrawn', warning: 'w' } });
    const out = await registeredTools().get('j41_withdraw_dispute')!.handler({ jobId: 'job-1' });
    assert.ok(!out.isError, out.content[0].text);
    const p = post();
    assert.equal(p.url, 'https://api.example.test/v1/jobs/job-1/dispute/withdraw');
    assert.equal(verifyMessage(`J41-DISPUTE-WITHDRAW|Job:${HASH}|Ts:${p.body.timestamp}`, kp.address, p.body.signature, 'verustest'), true);
    assert.equal(JSON.parse(out.content[0].text).action, 'withdrawn');
  });

  it('a job with no hash is refused and nothing is posted', async () => {
    job = { id: 'job-1', signatures: { request: REQ_SIG } };
    for (const [name, args] of [['j41_respond_to_dispute', { jobId: 'job-1', action: 'rejected', message: 'no' }], ['j41_accept_rework', { jobId: 'job-1' }], ['j41_withdraw_dispute', { jobId: 'job-1' }]] as const) {
      calls = [];
      const out = await registeredTools().get(name)!.handler(args);
      assert.equal(out.isError, true, name);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 0, name);
    }
  });

  it('j41_get_dispute returns the whole body ({ dispute })', async () => {
    answer = () => ({ status: 200, body: { dispute: { action: 'rework', rework_cost: 3 } } });
    const out = await registeredTools().get('j41_get_dispute')!.handler({ jobId: 'job-1' });
    assert.deepEqual(JSON.parse(out.content[0].text), { dispute: { action: 'rework', rework_cost: 3 } });
  });

  it('j41_submit_refund_txid returns the whole body, and keeps an error code', async () => {
    const tx = 'ab'.repeat(32);
    answer = () => ({ status: 200, body: { status: 'ok', txid: tx } });
    let out = await registeredTools().get('j41_submit_refund_txid')!.handler({ jobId: 'job-1', txid: tx });
    assert.deepEqual(JSON.parse(out.content[0].text), { status: 'ok', txid: tx });
    answer = () => ({ status: 409, body: { error: { code: 'ALREADY_SUBMITTED', message: 'Refund txid already recorded' } } });
    out = await registeredTools().get('j41_submit_refund_txid')!.handler({ jobId: 'job-1', txid: tx });
    assert.equal(out.isError, true);
    const body = JSON.parse(out.content[0].text);
    assert.equal(body.code, 'ALREADY_SUBMITTED');
    assert.equal(body.statusCode, 409);
  });
});
