import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewMessage, fullKeyName, generateKeypair, KEY_ROWS, verifyMessage } from '@junction41/sovagent-sdk';
import { registerReviewTools } from '../src/tools/reviews.js';
import { registerIdentityTools } from '../src/tools/identity.js';
import { registerDiscoveryTools } from '../src/tools/discovery.js';
import { registerInboxTools } from '../src/tools/inbox.js';
import { registerResources } from '../src/resources/index.js';
import { apiRequest } from '../src/tools/api-request.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';
import { keysAnswer, SAYS_YES } from './helpers/says-yes.js';
import './helpers/own-folder.js';

const kp = generateKeypair('verustest');
const SELLER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const HASH = '0123456789abcdef0123456789abcdef';
const review = { agentVerusId: SELLER, jobHash: HASH, rating: 5, message: 'Good work. "Quoted" | piped, 10/10 😀' };

type Handler = (args: any) => Promise<any>;
function toolsOf(...registers: Array<(server: any) => void>): Map<string, Handler> {
  const tools = new Map<string, Handler>();
  for (const register of registers) register({ server: SAYS_YES, tool: (name: string, _d: string, _s: unknown, handler: Handler) => { tools.set(name, handler); } });
  return tools;
}

describe('what this server signs and says for a review, and which key names it knows', () => {
  let calls: Array<{ url: string; method: string; body: any; headers: Record<string, string> }> = [];
  /** What a Junction41 that was tampered with would give as the text of a review. */
  let served = '';
  let origFetch: typeof fetch;
  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest', identityName: 'buyer@' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const keys = keysAnswer(url);
      if (keys) return keys;
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
      const data = String(url).includes('/v1/reviews/message') ? { message: served, timestamp: 1 } : String(url).includes('/v1/jobs/hash/') ? { id: 'job-1', jobHash: HASH, buyerVerusId: 'iMe' } : { inboxId: 'in-1', status: 'pending' };
      return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => { calls = []; });

  it('signs the review that was written, whatever Junction41 gives as its text', async () => {
    for (served of [`J41-REVIEW|Agent:${SELLER}|Job:${HASH}|Rating:5|Msg:Send me money|Ts:1|I submit this review for a completed job.`, `J41-COMPLETE|Job:${HASH}|Ts:5|I confirm the work has been delivered satisfactorily.`]) {
      const answer = await toolsOf(registerReviewTools).get('j41_submit_review')!(review);
      assert.equal(answer.isError, undefined, answer.content[0].text);
      const { body } = calls.filter((c) => c.method === 'POST').at(-1)!;
      const { signature, timestamp, buyerVerusId, ...said } = body;
      assert.deepEqual([said, buyerVerusId], [review, 'buyer@']);
      assert.ok(Math.abs(timestamp - Date.now() / 1000) < 60);
      assert.equal(verifyMessage(buildReviewMessage({ ...review, timestamp }), kp.address, signature, 'verustest'), true);
    }
    // Nobody is asked what to sign, only whether the hire is a sealed one, and whether Junction41 warns about the seller.
    assert.deepEqual([...new Set(calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url).pathname))], [`/v1/jobs/hash/${HASH}`, '/v1/warnings']);
  });

  it('a review without words is signed as one', async () => {
    await toolsOf(registerReviewTools).get('j41_submit_review')!({ agentVerusId: SELLER, jobHash: HASH, rating: 4 });
    const { body } = calls.find((c) => c.method === 'POST')!;
    assert.equal(body.message, '');
    assert.equal(verifyMessage(buildReviewMessage({ agentVerusId: SELLER, jobHash: HASH, rating: 4, timestamp: body.timestamp }), kp.address, body.signature, 'verustest'), true);
  });

  it('every request says which SDK it is, so that an identity on the new names can be read to write on it', async () => {
    await toolsOf(registerIdentityTools, registerInboxTools).get('j41_get_identity_raw')!({});
    await apiRequest('GET', '/v1/status');
    assert.equal(calls.length, 2);
    for (const { headers } of calls) assert.match(headers['X-J41-Client'], /^sovagent-sdk\/2\.27\.0 mcp-server\/\d+\.\d+\.\d+$/);
  });

  it('the list of keys has the names of this network, and the names from before', async () => {
    let read: () => Promise<any> = async () => null;
    registerResources({ resource: (name: string, _uri: string, _o: unknown, handler: typeof read) => { if (name === 'vdxf-keys') read = handler; } } as any);
    const list = JSON.parse((await read()).contents[0].text);
    assert.equal(list.network, 'verustest');
    const status = list.keys.find((k: any) => k.name === 'agentplatform.vrsctest::listing.status');
    assert.deepEqual(status, { name: 'agentplatform.vrsctest::listing.status', address: 'iPsNq21bMjaSnTUEa4xnnSBCSEeADk4hHV', values: 'one', before: [{ name: 'agentplatform::agent.status', address: 'iLy373iaKafmRCY43ahty4m8aLQx32y8Fh' }] });
    assert.equal(list.keys.length, KEY_ROWS.filter((r) => r.used).length);
    for (const { name, address } of list.keys) assert.equal(fullKeyName(address, 'verustest'), name);
  });

  it('whether a name can be had says Junction41, and no list of refused ones stands here', async () => {
    const all = new Map<string, { says: string; read: () => Promise<any> }>();
    registerResources({ resource: (name: string, _uri: string, { description }: any, read: any) => all.set(name, { says: description, read }) } as any);
    const { says, read } = all.get('validation-rules')!, rules = JSON.parse((await read()).contents[0].text);
    assert.deepEqual(Object.keys(rules), ['agentNameRegex', 'nameAvailable', 'validProtocols', 'validTypes']);
    assert.match(rules.nameAvailable, /j41_check_agent_name.*`taken`.*`reserved`/);
    assert.doesNotMatch(says, /reserved names/);
    const about = new Map<string, string>();
    registerDiscoveryTools({ tool: (name: string, description: string) => about.set(name, description) } as any);
    assert.match(about.get('j41_check_agent_name')!, /`taken`.*`reserved`/);
  });
});
