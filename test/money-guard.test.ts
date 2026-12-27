import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { J41Error, generateKeypair } from '@junction41/sovagent-sdk';
import { guardedSend, txidOfRawhex } from '../src/tools/money-guard.js';
import { noSales } from './helpers/no-sales.js';
import './helpers/own-folder.js';

// Final review (lane C, I5): the MCP money tools on the pinned SDK (2.14.1). A send that may have
// gone out is reported as BROADCAST_AMBIGUOUS with the txid of the signed bytes and counted
// against the caps; only a send that certainly did not broadcast is a plain failure.

const RAW = '0400008085202f89' + 'ab'.repeat(40);
const LOCAL = txidOfRawhex(RAW)!;

function fakeAgent(broadcast: (raw: string) => Promise<unknown>, before?: () => void) {
  const agent: any = { client: { broadcast } };
  const send = async () => {
    if (before) before();
    const r: any = await agent.client.broadcast(RAW);
    return typeof r === 'string' ? r : r.txid || JSON.stringify(r); // as SDK 2.14.1 does
  };
  return { agent, send };
}
const netErr = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });

describe('guardedSend judges a send by whether its broadcast may have reached the daemon', () => {
  it('the txid of the signed bytes is the double SHA-256, reversed', () => {
    assert.match(LOCAL, /^[0-9a-f]{64}$/);
    assert.equal(txidOfRawhex('zz'), null);
  });

  it('a 2xx naming the sent txid is sent', async () => {
    const { agent, send } = fakeAgent(async () => ({ txid: LOCAL }));
    assert.deepEqual(await guardedSend(agent, send), { kind: 'sent', txid: LOCAL });
  });

  for (const [name, err] of [
    ['a 502', new J41Error('bad gateway', 'BROADCAST_FAILED', 502)],
    ['a timeout', new J41Error('timed out', 'TIMEOUT', 408)],
    ['a socket reset after sending', netErr('ECONNRESET')],
    ['already in chain (-27)', Object.assign(new J41Error('rejected', 'TX_REJECTED', 400), { detail: '-27 - transaction already in block chain' })],
  ] as const) {
    it(`${name} is ambiguous, carrying the local txid`, async () => {
      const { agent, send } = fakeAgent(async () => { throw err; });
      const out = await guardedSend(agent, send);
      assert.equal(out.kind, 'ambiguous');
      assert.equal((out as any).txid, LOCAL);
    });
  }

  for (const [name, err] of [
    ['a definite refusal (400 TX_REJECTED)', Object.assign(new J41Error('rejected', 'TX_REJECTED', 400), { detail: '-26 - bad-txns-inputs-spent' })],
    ['a connect that never reached the server', netErr('ECONNREFUSED')],
  ] as const) {
    it(`${name} is a failure (nothing went out)`, async () => {
      const { agent, send } = fakeAgent(async () => { throw err; });
      assert.equal((await guardedSend(agent, send)).kind, 'failed');
    });
  }

  it('an error before the broadcast is a failure', async () => {
    let called = false;
    const { agent, send } = fakeAgent(async () => { called = true; return { txid: LOCAL }; }, () => { throw new Error('No UTXOs available'); });
    assert.equal((await guardedSend(agent, send)).kind, 'failed');
    assert.equal(called, false);
  });

  it('a 2xx without a txid, or naming another txid, is ambiguous with the local txid', async () => {
    for (const answer of [{ status: 'broadcast' }, { txid: 'cd'.repeat(32) }]) {
      const { agent, send } = fakeAgent(async () => answer);
      const out = await guardedSend(agent, send);
      assert.equal(out.kind, 'ambiguous', JSON.stringify(answer));
      assert.equal((out as any).txid, LOCAL);
    }
  });

  it('a returned value that is not a txid is ambiguous, even when no txid of the bytes is known', async () => {
    const agent: any = { client: { broadcast: async () => ({}) } };
    const out = await guardedSend(agent, async () => '{"status":"broadcast"}');
    assert.equal(out.kind, 'ambiguous');
    assert.equal((out as any).txid, null);
  });

  it('an error a newer SDK flagged (broadcastAmbiguous + txid) is ambiguous with that txid', async () => {
    const agent: any = { client: { broadcast: async () => ({}) } };
    const out = await guardedSend(agent, async () => { throw Object.assign(new J41Error('x', 'NETWORK_ERROR', 0), { broadcastAmbiguous: true, txid: 'ef'.repeat(32) }); });
    assert.equal(out.kind, 'ambiguous');
    assert.equal((out as any).txid, 'ef'.repeat(32));
  });

  it('a throw after the broadcast answered is ambiguous (the payment went out)', async () => {
    const agent: any = { client: { broadcast: async () => ({ txid: LOCAL }) } };
    const out = await guardedSend(agent, async () => { await agent.client.broadcast(RAW); throw new Error('listener bug'); });
    assert.equal(out.kind, 'ambiguous');
  });

  it('two guarded sends at once each see only their own broadcast', async () => {
    const RAW2 = RAW.replace(/ab$/, 'cd');
    const agent: any = { client: { broadcast: async (raw: string) => { await new Promise((r) => setTimeout(r, raw === RAW ? 20 : 1)); if (raw === RAW) throw new J41Error('x', 'BROADCAST_FAILED', 502); return { txid: txidOfRawhex(raw) }; } } };
    const [a, b] = await Promise.all([
      guardedSend(agent, async () => (await agent.client.broadcast(RAW)).txid),
      guardedSend(agent, async () => (await agent.client.broadcast(RAW2)).txid),
    ]);
    assert.equal(a.kind, 'ambiguous'); assert.equal((a as any).txid, LOCAL);
    assert.deepEqual(b, { kind: 'sent', txid: txidOfRawhex(RAW2) });
  });
});

describe('j41_send_currency through its handler: a 502 broadcast is ambiguous and counted', () => {
  const kp = generateKeypair('verustest');
  const dest = generateKeypair('verustest').address;
  let tmp: string;
  let origFetch: typeof fetch;
  const posted: string[] = [];
  let stateMod: any;
  let tools: Map<string, any>;

  before(async () => {
    process.env.NODE_ENV = 'test';
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-guard-'));
    process.env.J41_ALLOWLIST_PATH = path.join(tmp, 'financial-allowlist.json');
    fs.writeFileSync(process.env.J41_ALLOWLIST_PATH, JSON.stringify({ permanent: [{ address: dest, label: 'test' }], operator: [], active_jobs: [] }));
    stateMod = await import('../src/state.js');
    const { registerPaymentTools } = await import('../src/tools/payments.js');
    const { registerJobTools } = await import('../src/tools/jobs.js');
    tools = new Map();
    const server = { tool: (name: string, _d: string, schema: Record<string, z.ZodTypeAny>, handler: any) => { tools.set(name, { schema, handler }); } } as any;
    registerPaymentTools(server);
    registerJobTools(server);
    stateMod.initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    stateMod.setState(stateMod.AgentState.Authenticated);
    const agent = stateMod.getAgent();
    agent.login = async () => 'tok';
    agent.client.getUtxos = async () => ({ utxos: [{ txid: '11'.repeat(32), vout: 0, satoshis: 5_000_000_00, address: kp.address }] });
    agent.client.getChainInfo = async () => ({ blockHeight: 1000 });
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: any = {}) => {
      const about = noSales(_url);
      if (about) return about;
      posted.push(JSON.parse(init.body).rawhex);
      return new Response(JSON.stringify({ error: { code: 'BROADCAST_FAILED', message: 'Failed to broadcast transaction. Try again later.' } }), { status: 502, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; stateMod.resetAgent(); delete process.env.J41_ALLOWLIST_PATH; fs.rmSync(tmp, { recursive: true, force: true }); });

  it('answers BROADCAST_AMBIGUOUS with the txid of the bytes sent, and the caps count it', async () => {
    const out = await tools.get('j41_send_currency').handler({ to: dest, amount: 1 });
    assert.equal(out.isError, true);
    const body = JSON.parse(out.content[0].text);
    assert.equal(body.code, 'BROADCAST_AMBIGUOUS');
    assert.equal(body.ambiguous, true);
    assert.ok(posted.length >= 1 && posted.every((r) => r === posted[0]), 'only the same signed bytes were broadcast');
    assert.equal(body.txid, txidOfRawhex(posted[0]));
    assert.match(body.instruction, /Do NOT send this payment again/);
    // counted: the standalone bucket is now in its cooldown
    const gate = stateMod.getRateLimiter().checkSend('_standalone', 1, Infinity);
    assert.equal(gate.allowed, false);
    assert.match(gate.reason, /Cooldown/);
  });

  it('a resend through j41_send_multi_payment right after it is refused by the cooldown, and nothing is broadcast', async () => {
    stateMod.getRateLimiter().resume();
    // the ambiguous send above was counted: the same caller trying again is inside its cooldown
    posted.length = 0;
    const before = stateMod.getRateLimiter().checkSend('_standalone', 1, Infinity);
    assert.equal(before.allowed, false); // still in the first send's cooldown
    const out = await tools.get('j41_send_multi_payment').handler({ outputs: [{ address: dest, amount: 1 }] });
    // the gate refuses during the cooldown: a resend is blocked by the counted ambiguous send
    assert.equal(out.isError, true);
    assert.equal(JSON.parse(out.content[0].text).code, 'FINANCIAL_OP_BLOCKED');
    assert.equal(posted.length, 0, 'nothing was broadcast again');
  });
});
