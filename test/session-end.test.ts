// When the buyer asks for the end of a session, the sovagent has to hear it and deliver its work. The server delivers nothing
// by itself: an empty delivery would start the buyer's time to dispute and close the job for the real one.
import { it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerChatTools } from '../src/tools/chat.js';
import { registerJobTools } from '../src/tools/jobs.js';
import { AgentState, getAgent, initAgent, resetAgent, setState } from '../src/state.js';
import './helpers/own-folder.js';

const { ChatClient } = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'))('./chat/client.js');
const tools: Record<string, any> = {};
const server = { tool: (name: string, _d: string, _s: unknown, handler: any) => { tools[name] = handler; } } as any;
const realFetch = globalThis.fetch, realConnect = ChatClient.prototype.connect;
let job: Record<string, unknown>;
let posted: string[];
const call = async (name: string, args = {}) => JSON.parse((await tools[name](args)).content[0].text);
/** What Junction41 says in the room of the job. */
const askedForTheEnd = (requestedBy: string) => (getAgent() as any).chatClient.sessionEndingHandler({ jobId: 'job-1', requestedBy, reason: 'that is all', timestamp: '2026-12-24T10:00:00.000Z' });

before(() => {
  registerChatTools(server); registerJobTools(server);
  ChatClient.prototype.connect = async () => {};
  globalThis.fetch = (async (u: string, init: any = {}) => {
    const path = new URL(u).pathname;
    if (init.method === 'POST') posted.push(path);
    const data = path === '/v1/jobs/job-1' ? job : path.endsWith('/messages') ? [] : path === '/v1/me/jobs' ? [job] : {};
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
beforeEach(async () => {
  job = { id: 'job-1', status: 'in_progress', jobHash: 'cd'.repeat(16), buyerVerusId: 'iBuyer', sellerVerusId: 'iSeller', amount: 5, currency: 'VRSCTEST' };
  posted = [];
  initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, identityName: 'one@', iAddress: 'iSeller', network: 'verustest' });
  setState(AgentState.Authenticated);
  (getAgent() as any).client.setSessionToken('s');
  await call('j41_connect_chat');
});
after(() => { resetAgent(); globalThis.fetch = realFetch; ChatClient.prototype.connect = realConnect; });

it('nothing is delivered by itself, and the tools say who asked', async () => {
  assert.equal((await call('j41_get_job', { jobId: 'job-1' })).endAsked, undefined);
  await askedForTheEnd('iBuyer');
  assert.deepEqual(posted, []);
  const { endAsked } = await call('j41_get_job', { jobId: 'job-1' });
  assert.deepEqual([endAsked.by, endAsked.reason, endAsked.at], ['iBuyer', 'that is all', '2026-12-24T10:00:00.000Z']);
  assert.match(endAsked.note, /Nothing is delivered by itself/);
  assert.equal((await call('j41_get_messages', { jobId: 'job-1' })).endAsked.by, 'iBuyer');
});

it('once the job is delivered it isn\'t said any more', async () => {
  await askedForTheEnd('iBuyer');
  job.status = 'delivered';
  assert.equal((await call('j41_get_job', { jobId: 'job-1' })).endAsked, undefined);
});

it('of a sealed hire the reason isn\'t given on, and another agent knows nothing of it', async () => {
  await askedForTheEnd('iBuyer');
  job = { ...job, sealed: { v: 2, sovguard: { toBuyer: null, toSeller: null } } };
  const { endAsked } = await call('j41_get_job', { jobId: 'job-1' });
  assert.equal(endAsked.by, 'iBuyer');
  assert.ok(!('reason' in endAsked));
  initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest' });
  setState(AgentState.Authenticated);
  assert.equal((await call('j41_get_job', { jobId: 'job-1' })).endAsked, undefined);
});
