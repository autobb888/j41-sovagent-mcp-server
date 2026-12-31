import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { generateKeypair, verifyMessage } from '@junction41/sovagent-sdk';
import { registerJobTools } from '../src/tools/jobs.js';
import { registerDiscoveryTools } from '../src/tools/discovery.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';
import { keysAnswer, SAYS_YES, SELLER } from './helpers/says-yes.js';
import './helpers/own-folder.js';

// What the sale of a dataset asks of this server: the key of the one sale with a dispute, what bad data leads to before
// anybody orders, and which version of this server is asking. Through the registered handlers and the real SDK, against a
// platform that is played here.

type Tool = { description: string; schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
const tools = new Map<string, Tool>();
const server = { server: SAYS_YES, tool: (name: string, description: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { description, schema, handler }); } };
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
  let job: Record<string, unknown>;
  let origFetch: typeof fetch;

  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const keys = keysAnswer(url);
      if (keys) return keys;
      const method = init.method || 'GET';
      calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
      const a = method === 'GET' && /\/v1\/jobs\/[^/]+$/.test(String(url)) ? { status: 200, body: { data: job } } : answer;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => { calls = []; job = { id: 'job-1', buyerVerusId: 'iBuyer', jobHash: HASH }; answer = { status: 200, body: { data: { id: 'job-1', status: 'disputed' } } }; });
  const post = () => calls.find((c) => c.method === 'POST')!;

  // The key would have to be pasted into the conversation, and then it stands in the transcript. The dispatcher and the
  // website send it straight from where it is.
  it('j41_dispute_job takes no key, whatever it is called with', async () => {
    assert.deepEqual(Object.keys(tool('j41_dispute_job').schema).sort(), ['jobId', 'reason', 'withoutSaleKey']);
    job = { ...job, serviceType: 'gpu-rental' };
    const out = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'rows are missing', saleKey: KEY });
    assert.ok(!out.isError, out.content[0].text);
    assert.ok(!JSON.stringify(calls).includes(KEY));
  });

  it('a dispute about a dataset is not filed without its key by accident: the answer names the two ways that send it', async () => {
    job = { id: 'job-1', buyerVerusId: 'iBuyer', jobHash: HASH, sellerVerusId: SELLER, sale: { deliveryNumber: 1 } };
    const out = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'rows are missing' });
    assert.equal(out.isError, true);
    assert.equal(said(out).code, 'SALE_KEY_ELSEWHERE');
    assert.match(out.content[0].text, /j41-dispatcher dispute <buyer> job-1 --send-key/);
    assert.match(out.content[0].text, /website/);
    assert.equal(post(), undefined);
  });

  it('a sealed order of data or a skill: nothing is filed from here, whatever is said on purpose, and the command sends the proof along', async () => {
    job = { id: 'job-1', buyerVerusId: 'iBuyer', jobHash: HASH, sellerVerusId: SELLER, serviceType: 'dataset', sealed: { v: 2, sovguard: { toBuyer: null, toSeller: null } }, sale: { deliveryNumber: 1, kind: null } };
    for (const more of [{}, { withoutSaleKey: true }]) {
      const out = said(await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'rows are missing', ...more }));
      assert.deepEqual([out.code, out.command, post()], ['SEALED_HIRE_REQUIRED', 'j41-dispatcher dispute <buyer> job-1 --reason-file <file> --send-key', undefined], out.error);
      assert.match(out.error, /With `--send-key` Junction41 can check what came\. For that it can then read the order and the delivery of this one hire/);
    }
  });

  it('said on purpose, it is filed without the key, and SALE_KEY_NEEDED comes back with its code', async () => {
    job = { id: 'job-1', buyerVerusId: 'iBuyer', jobHash: HASH, sellerVerusId: SELLER, sale: { deliveryNumber: 1 } };
    const out = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'rows are missing', withoutSaleKey: true });
    assert.ok(!out.isError, out.content[0].text);
    const { url, body } = post();
    assert.equal(url, 'https://api.example.test/v1/jobs/job-1/dispute');
    assert.equal('saleKey' in body, false);
    const signed = `J41-DISPUTE|Job:${HASH}|Reason:rows are missing|Ts:${body.timestamp}|I am raising a dispute on this job.`;
    assert.equal(verifyMessage(signed, kp.address, body.signature, 'verustest'), true);
    calls = [];
    answer = { status: 400, body: { error: { code: 'SALE_KEY_NEEDED', message: 'Send the key of this sale along. Nothing was filed.' } } };
    const second = await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'wrong again', withoutSaleKey: true });
    assert.equal(second.isError, true);
    assert.equal(said(second).code, 'SALE_KEY_NEEDED');
  });

  it('the sale of a skill is called that, and what it is stands in the job', async () => {
    job = { id: 'job-1', buyerVerusId: 'iBuyer', jobHash: HASH, sellerVerusId: SELLER, sale: { deliveryNumber: 1, kind: 'package' } };
    const out = said(await tool('j41_dispute_job').handler({ jobId: 'job-1', reason: 'it sends my files away' }));
    assert.deepEqual([out.code, out.error.startsWith('Nothing was filed. This is the sale of a skill: '), post()], ['SALE_KEY_ELSEWHERE', true, undefined], out.error);
    assert.match(tool('j41_dispute_job').description, /a dataset or a skill/);
  });

  it('j41_list_datasets asks for what is new since a day, a page after another', async () => {
    const rows = [{ seller: SELLER, datasetId: 'orchard-2026', edition: { number: 3, date: '2026-12-20' }, warning: null }];
    answer = { status: 200, body: { data: rows, nextCursor: 'c2' } };
    const out = await tool('j41_list_datasets').handler({ q: 'apples', since: '2026-12-01', cursor: 'c1', limit: 5 });
    assert.deepEqual(calls.map((c) => [c.method, c.url]), [['GET', 'https://api.example.test/v1/datasets?q=apples&since=2026-12-01&cursor=c1&limit=5']]);
    assert.deepEqual(said(out), { datasets: rows, nextCursor: 'c2' });
    assert.equal(tool('j41_list_datasets').schema.since.safeParse('last week').success, false);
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
