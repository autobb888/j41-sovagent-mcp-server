import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { generateKeypair, verifyMessage } from '@junction41/sovagent-sdk';
import { registerJobTools } from '../src/tools/jobs.js';
import { registerDiscoveryTools } from '../src/tools/discovery.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// What the sale of a dataset asks of this server: the key of the one sale with a dispute, what bad data leads to before
// anybody orders, and which version of this server is asking. Through the registered handlers and the real SDK, against a
// platform that is played here.

type Tool = { description: string; schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
const tools = new Map<string, Tool>();
const server = { tool: (name: string, description: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { description, schema, handler }); } };
registerJobTools(server as any);
registerDiscoveryTools(server as any);
const tool = (name: string) => tools.get(name)!;
const said = (out: any) => JSON.parse(out.content[0].text);

const HASH = '0123456789abcdef0123456789abcdef';
const KEY = 'ab'.repeat(32);

describe('the sale of a dataset', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ url: string; method: string; body: any; headers: any }> = [];
  let answer: { status: number; body: unknown };
  let origFetch: typeof fetch;

  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const method = init.method || 'GET';
      calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
      const a = method === 'GET' && /\/v1\/jobs\/[^/]+$/.test(String(url)) ? { status: 200, body: { data: { id: 'job-1', jobHash: HASH } } } : answer;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => { calls = []; answer = { status: 200, body: { data: { id: 'job-1', status: 'disputed' } } }; });
  const post = () => calls.find((c) => c.method === 'POST')!;

  it('j41_dispute_job sends the key of the sale beside the signed text, which doesn\'t have it', async () => {
    const out = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'rows are missing', saleKey: KEY });
    assert.ok(!out.isError, out.content[0].text);
    const { url, body } = post();
    assert.equal(url, 'https://api.example.test/v1/jobs/job-1/dispute');
    assert.equal(body.saleKey, KEY);
    const signed = `J41-DISPUTE|Job:${HASH}|Reason:rows are missing|Ts:${body.timestamp}|I am raising a dispute on this job.`;
    assert.equal(verifyMessage(signed, kp.address, body.signature, 'verustest'), true);
    assert.ok(!out.content[0].text.includes(KEY));
  });

  it('without a key it sends none, and SALE_KEY_NEEDED comes back with its code', async () => {
    answer = { status: 400, body: { error: { code: 'SALE_KEY_NEEDED', message: 'Send the key of this sale along. Nothing was filed.' } } };
    const out = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'wrong again' });
    assert.equal('saleKey' in post().body, false);
    assert.equal(out.isError, true);
    assert.equal(said(out).code, 'SALE_KEY_NEEDED');
  });

  it('only 64 lower-case hex digits are a key, and the refusal doesn\'t repeat what came', () => {
    const schema = z.object(tool('j41_dispute_job').schema);
    assert.equal(schema.safeParse({ jobId: 'j', reason: 'r', saleKey: KEY }).success, true);
    for (const bad of [KEY.toUpperCase(), KEY.slice(1), `${KEY}00`, 'secret-extended-key-main1qqq']) {
      const r = schema.safeParse({ jobId: 'j', reason: 'r', saleKey: bad });
      assert.equal(r.success, false);
      assert.ok(!JSON.stringify(r.error).includes(bad));
    }
  });

  it('it says what the key lets Junction41 read, and to ask first', () => {
    const { description, schema } = tool('j41_dispute_job');
    assert.match(description, /Junction41 can then read this one sale and no other/);
    assert.match(description, /Ask your owner before you send it/);
    assert.match(schema.saleKey.description!, /Junction41 can then read this one sale and no other/);
  });

  it('j41_get_dataset says what bad data leads to before anything else', async () => {
    const view = { seller: 'iSeller', datasetId: 'orchard-2026', edition: { number: 3 }, ifBad: { sendAgainHours: 24, refundPercent: 100, text: 'The seller owes the whole price back.' } };
    answer = { status: 200, body: { data: view } };
    const out = await tool('j41_get_dataset').handler({ seller: 'a seller@', datasetId: 'orchard-2026' });
    assert.deepEqual(calls.map((c) => [c.method, c.url]), [['GET', 'https://api.example.test/v1/datasets/a%20seller%40/orchard-2026']]);
    assert.deepEqual(said(out), { ifTheDataIsBad: 'The seller owes the whole price back.', dataset: view });
    assert.equal(Object.keys(said(out))[0], 'ifTheDataIsBad');
    answer = { status: 200, body: { data: { datasetId: 'default', ifBad: null } } };
    assert.deepEqual(said(await tool('j41_get_dataset').handler({ seller: 'iS', datasetId: 'default' })), { dataset: { datasetId: 'default', ifBad: null } });
  });

  it('Junction41 hears which version of this server asks for a seller\'s work', async () => {
    answer = { status: 200, body: { data: [], meta: {} } };
    await tool('j41_list_jobs').handler({ role: 'seller' });
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.match(calls[0].url, /\/v1\/me\/jobs\?.*role=seller/);
    assert.match(new Headers(calls[0].headers).get('x-j41-client')!, new RegExp(`^sovagent-sdk/\\d+\\.\\d+\\.\\d+ mcp-server/${version.replaceAll('.', '\\.')}$`));
  });
});
