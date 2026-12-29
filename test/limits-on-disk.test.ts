// The limits for the hour and the day hold over a restart, and for two servers at once: the sends of the last day are in a file.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { STANDALONE, sendsPath } from '../src/allowlist.js';
import * as state from '../src/state.js';
import { registerPaymentTools } from '../src/tools/payments.js';
import { noSales } from './helpers/no-sales.js';
import './helpers/own-folder.js';

const PAYEE = generateKeypair('verustest').address;
const HOUR = 3_600_000;
let dir: string, sent: number, answers: () => Promise<string>, realFetch: typeof fetch;
let send: (args: object) => Promise<any>;
registerPaymentTools({ tool: (name: string, _d: string, _s: unknown, handler: any) => { if (name === 'j41_send_currency') send = handler; } } as any);
const pay = async (amount: number) => JSON.parse((await send({ to: PAYEE, amount })).content[0].text);
/** Sends of another run of this server, or of another one beside it. */
const before = (...sends: { ago: number; amount: number }[]) => fs.writeFileSync(sendsPath(), JSON.stringify({ sends: sends.map((s) => ({ timestamp: Date.now() - s.ago, amount: s.amount, jobId: STANDALONE })) }));
const inFile = () => JSON.parse(fs.readFileSync(sendsPath(), 'utf8')).sends;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-limits-'));
  process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
  fs.writeFileSync(process.env.J41_ALLOWLIST_PATH, JSON.stringify({ permanent: [], operator: [{ address: PAYEE, label: 'x' }], active_jobs: [] }));
  state.initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest' });
  state.setState(state.AgentState.Authenticated);
  state.getRateLimiter().resume();
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => noSales(url) ?? new Response('{}', { status: 404 })) as typeof fetch;
  sent = 0;
  answers = async () => 'ab'.repeat(32);
  Object.assign(state.getAgent(), { login: async () => 'x', sendCurrency: async () => { const txid = await answers(); sent++; return txid; } });
});
afterEach(() => { globalThis.fetch = realFetch; state.resetAgent(); delete process.env.J41_ALLOWLIST_PATH; fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); });

describe('the limits after a restart', () => {
  it('a payment is in the file, readable only by its owner, when it goes out', async () => {
    let during: any[] = [];
    answers = async () => { during = inFile(); return 'ab'.repeat(32); };
    assert.ok((await pay(2)).txid);
    assert.deepEqual(during.map((s) => s.amount), [2]);
    assert.equal(fs.statSync(sendsPath()).mode & 0o777, 0o600);
  });

  it('the day counts what was sent before', async () => {
    before({ ago: 23 * HOUR, amount: 245 });
    assert.match((await pay(6)).error, /daily/i);
    assert.equal(sent, 0);
    assert.ok((await pay(5)).txid);
  });

  it('so do the hour and the pause', async () => {
    before(...Array.from({ length: 10 }, (_, i) => ({ ago: HOUR / 2 - i, amount: 1 })));
    assert.match((await pay(1)).error, /hourly/i);
    before({ ago: 2 * HOUR, amount: 1 }, { ago: 5_000, amount: 1 });
    assert.match((await pay(1)).error, /cooldown/i);
    assert.equal(sent, 0);
  });

  it('what is older than a day no longer counts, and leaves the file', async () => {
    before({ ago: 25 * HOUR, amount: 250 });
    assert.ok((await pay(6)).txid);
    assert.deepEqual(inFile().map((s: any) => s.amount), [6]);
  });

  it('a payment of which nothing went out is taken back', async () => {
    answers = async () => { throw new Error('No UTXOs available'); };
    assert.match((await pay(3)).error, /No UTXOs/);
    assert.deepEqual(inFile(), []);
  });

  it('a file that can\'t be read stops payments and stays as it is', async () => {
    fs.writeFileSync(sendsPath(), '{"sends": [{');
    assert.match((await pay(1)).error, /mcp-sends\.json/);
    assert.equal(sent, 0);
    assert.equal(fs.readFileSync(sendsPath(), 'utf8'), '{"sends": [{');
  });

  it('nothing is sent when it can\'t be noted', async () => {
    fs.chmodSync(dir, 0o500);
    assert.match((await pay(1)).error, /can't be noted/);
    assert.equal(sent, 0);
  });

  it('a send that an earlier version noted for a job counts as every other, for a day', async () => {
    const forJob = (ago: number, amount: number, over = {}) => ({ timestamp: Date.now() - ago, amount, jobId: 'job-1', ...over });
    const noted = (...sends: object[]) => fs.writeFileSync(sendsPath(), JSON.stringify({ sends }));
    noted(forJob(23 * HOUR, 245, { over: true }));
    assert.match((await pay(6)).error, /daily/i);
    noted(...Array.from({ length: 10 }, () => forJob(HOUR / 2, 1)));
    assert.match((await pay(1)).error, /hourly/i);
    noted(forJob(5_000, 1));
    assert.match((await pay(1)).error, /cooldown/i);
    assert.equal(sent, 0);
    noted(forJob(25 * HOUR, 250), forJob(2 * HOUR, 3));
    assert.ok((await pay(6)).txid);
    assert.deepEqual(inFile().map((s: any) => s.amount), [3, 6]);
  });

  it('a file of this version can be read by the one before, which asks for a job in each line', async () => {
    assert.ok((await pay(1)).txid);
    assert.deepEqual(inFile().map((s: any) => [Object.keys(s).sort(), s.jobId]), [[['amount', 'jobId', 'timestamp'], '_standalone']]);
  });
});
