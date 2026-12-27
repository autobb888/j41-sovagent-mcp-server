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

// Final review (lane C, I5), continued in its own process (the rate limiter is a process singleton):
// j41_send_multi_payment and j41_transfer_funds through their handlers, and errorResult.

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

describe('j41_send_multi_payment and j41_transfer_funds through their handlers', () => {
  const kp = generateKeypair('verustest');
  const dest = generateKeypair('verustest').address;
  let tmp: string;
  let origFetch: typeof fetch;
  const posted: string[] = [];
  let stateMod: any;
  let tools: Map<string, any>;

  before(async () => {
    process.env.NODE_ENV = 'test';
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-guard2-'));
    process.env.J41_ALLOWLIST_PATH = path.join(tmp, 'financial-allowlist.json');
    fs.writeFileSync(process.env.J41_ALLOWLIST_PATH, JSON.stringify({ permanent: [{ address: dest, label: 'test' }], operator: [{ address: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', label: 'mine' }], active_jobs: [] }));
    stateMod = await import('../src/state.js');
    const { registerPaymentTools } = await import('../src/tools/payments.js');
    const { registerJobTools } = await import('../src/tools/jobs.js');
    tools = new Map();
    const server = { tool: (name: string, _d: string, schema: Record<string, z.ZodTypeAny>, handler: any) => { tools.set(name, { schema, handler }); } } as any;
    registerPaymentTools(server);
    registerJobTools(server);
    stateMod.initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest', iAddress: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' });
    stateMod.setState(stateMod.AgentState.Authenticated);
    const agent = stateMod.getAgent();
    agent.login = async () => 'tok';
    agent.client.getUtxos = async () => ({ utxos: [
      { txid: '22'.repeat(32), vout: 0, satoshis: 5_000_000_00, address: kp.address },
      { txid: '44'.repeat(32), vout: 0, satoshis: 5_000_000_00, address: kp.address },
      { txid: '33'.repeat(32), vout: 0, satoshis: 5_000_000_00, address: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' },
    ] });
    agent.client.getChainInfo = async () => ({ blockHeight: 1000 });
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: any = {}) => {
      const about = noSales(_url);
      if (about) return about;
      posted.push(JSON.parse(init.body).rawhex);
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; stateMod.resetAgent(); delete process.env.J41_ALLOWLIST_PATH; fs.rmSync(tmp, { recursive: true, force: true }); });

  it('j41_send_multi_payment: a reset after sending is ambiguous with the local txid, and counted', async () => {
    const limiter = stateMod.getRateLimiter();
    const fresh = limiter.checkSend('_standalone', 1, Infinity);
    const out = await tools.get('j41_send_multi_payment').handler({ outputs: [{ address: dest, amount: 1 }] });
    const body = JSON.parse(out.content[0].text);
    assert.equal(body.code, 'BROADCAST_AMBIGUOUS', out.content[0].text);
    assert.equal(body.txid, txidOfRawhex(posted[0]));
    if (fresh.allowed) assert.equal(limiter.checkSend('_standalone', 1, Infinity).allowed, false, 'counted (cooldown now active)');
  });

  it('j41_transfer_funds: ambiguous too (own addresses, not counted)', async () => {
    posted.length = 0;
    const out = await tools.get('j41_transfer_funds').handler({ direction: 'to-identity', amount: 1 });
    const body = JSON.parse(out.content[0].text);
    assert.equal(body.code, 'BROADCAST_AMBIGUOUS', out.content[0].text);
    assert.equal(body.txid, txidOfRawhex(posted[0]));
    assert.doesNotMatch(body.instruction, /spend caps/);
  });
});

describe('errorResult carries what a newer SDK flags', () => {
  it('txid, broadcastAmbiguous and detail are kept', async () => {
    const { errorResult } = await import('../src/tools/error.js');
    const err = Object.assign(new J41Error('x', 'NETWORK_ERROR', 0), { broadcastAmbiguous: true, txid: 'ab'.repeat(32), detail: 'd' });
    const body = JSON.parse(errorResult(err).content[0].text);
    assert.equal(body.code, 'NETWORK_ERROR');
    assert.equal(body.broadcastAmbiguous, true);
    assert.equal(body.txid, 'ab'.repeat(32));
    assert.equal(body.detail, 'd');
    assert.match(body.instruction, /Do NOT send this payment again/);
  });
});
