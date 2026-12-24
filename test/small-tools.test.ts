// What the tools send to Junction41 has to be what Junction41 reads, and what they say happened has to have happened.
import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { z } from 'zod';
import { AgentState, getAgent, initAgent, resetAgent, setState } from '../src/state.js';
import { registerBountyTools } from '../src/tools/bounties.js';
import { registerInboxTools } from '../src/tools/inbox.js';
import { registerPrivacyTools } from '../src/tools/privacy.js';
import './helpers/own-folder.js';

const tools: Record<string, (args: object) => Promise<any>> = {};
/** As over the protocol: what the schema doesn't know is dropped. */
const server = { tool: (name: string, _d: string, shape: any, handler: any) => { tools[name] = async (args) => handler(z.object(shape).parse(args)); } } as any;
const realFetch = globalThis.fetch;
let sent: { method: string; path: string; body: any }[];
let item: Record<string, unknown>;

before(() => {
  registerBountyTools(server); registerInboxTools(server); registerPrivacyTools(server);
  globalThis.fetch = (async (u: string, init: any = {}) => {
    const p = new URL(u).pathname, method = init.method ?? 'GET';
    if (method !== 'GET') sent.push({ method, path: p, body: init.body && JSON.parse(init.body) });
    const data = p === '/v1/me/inbox/item-1' ? item : { success: true, status: 'accepted' };
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
beforeEach(() => {
  sent = [];
  initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, identityName: 'one@', iAddress: 'iOne', network: 'verustest' });
  setState(AgentState.Authenticated);
});
after(() => { resetAgent(); globalThis.fetch = realFetch; });

it('the end of a bounty goes out under the name that Junction41 reads', async () => {
  await tools.j41_post_bounty({ title: 't', description: 'd', amount: 1, deadline: '2027-01-31T00:00:00Z' });
  assert.equal(sent[0].path, '/v1/bounties');
  assert.equal(sent[0].body.applicationDeadline, '2027-01-31T00:00:00Z');
  assert.equal(sent[0].body.deadline, undefined);
});

it('a data policy has the fields that Junction41 asks for', async () => {
  await tools.j41_set_data_policy({ retention: 'job-duration', allowTraining: false, allowThirdParty: false });
  assert.deepEqual(sent, [{ method: 'PUT', path: '/v1/me/data-policy', body: { retention: 'job-duration', allowTraining: false, allowThirdParty: false } }]);
  for (const retention of ['ephemeral', 'session', 'persistent']) {
    await assert.rejects(tools.j41_set_data_policy({ retention, allowTraining: false, allowThirdParty: false }), `${retention} is none of Junction41's`);
  }
});

describe('accepting an inbox item', () => {
  const how = { review: ['acceptReview', 'review:accepted'], attestation: ['acceptAttestationTuple', 'attestation:accepted'], job_record: ['acceptJobRecord', 'job_record:accepted'] };
  for (const [type, [method, event]] of Object.entries(how)) {
    it(`a ${type} is written on the identity, not only ticked off`, async () => {
      item = { id: 'item-1', type, status: 'pending' };
      const agent = getAgent() as any;
      agent[method] = async (inboxId: string) => { agent.emit(event, { inboxId, txid: 'ab'.repeat(32) }); };
      const out = JSON.parse((await tools.j41_accept_inbox_item({ itemId: 'item-1' })).content[0].text);
      assert.deepEqual([out.status, out.txid], ['accepted', 'ab'.repeat(32)]);
      assert.deepEqual(sent, [], 'the SDK tells Junction41 itself');
    });
  }

  it('when it can\'t be written it stays pending', async () => {
    item = { id: 'item-1', type: 'review', status: 'pending' };
    (getAgent() as any).acceptReview = async () => { throw new Error('no UTXOs available'); };
    const out = await tools.j41_accept_inbox_item({ itemId: 'item-1' });
    assert.ok(out.isError, out.content[0].text);
    assert.deepEqual(sent, []);
  });

  it('one that is done already is said to be that', async () => {
    item = { id: 'item-1', type: 'review', status: 'accepted' };
    const out = await tools.j41_accept_inbox_item({ itemId: 'item-1' });
    assert.ok(out.isError, out.content[0].text);
    assert.match(out.content[0].text, /ALREADY_PROCESSED/);
  });

  it('with the txid of a write of your own, and for what isn\'t for the chain, it is only accepted', async () => {
    item = { id: 'item-1', type: 'review', status: 'pending' };
    await tools.j41_accept_inbox_item({ itemId: 'item-1', txid: 'cd'.repeat(32) });
    item = { id: 'item-1', type: 'something_else', status: 'pending' };
    await tools.j41_accept_inbox_item({ itemId: 'item-1' });
    assert.deepEqual(sent.map((s) => [s.path, s.body]), [['/v1/me/inbox/item-1/accept', { txid: 'cd'.repeat(32) }], ['/v1/me/inbox/item-1/accept', undefined]]);
  });
});

it('over SSE a second program gets a clear answer while one is connected, and the next one is let in', async () => {
  const free = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => free.once('listening', r));
  const { port } = free.address() as net.AddressInfo;
  await new Promise((r) => free.close(r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-sse-'));
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', '--transport', 'sse', '--port', String(port)],
    { cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), env: { ...process.env, HOME: home, J41_MCP_SSE_TOKEN: 'secret' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const open = () => new Promise<{ status: number; first: string; close: () => void }>((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/sse', headers: { Authorization: 'Bearer secret' } }, (res) => {
      res.once('data', (d) => resolve({ status: res.statusCode!, first: String(d), close: () => req.destroy() }));
    });
    req.on('error', reject);
  });
  try {
    await new Promise<void>((resolve, reject) => { child.stderr!.on('data', (d) => { if (String(d).includes('listening on')) resolve(); }); child.once('exit', reject); });
    const one = await open();
    assert.equal(one.status, 200);
    const two = await open();
    assert.equal(two.status, 503);
    assert.match(two.first, /one program at a time/i);
    one.close();
    await new Promise((r) => setTimeout(r, 200));
    const three = await open();
    assert.equal(three.status, 200);
    three.close();
  } finally {
    child.removeAllListeners('exit');
    child.kill('SIGKILL');
    fs.rmSync(home, { recursive: true, force: true });
  }
});
