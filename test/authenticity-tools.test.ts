import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerAuthenticityTools } from '../src/tools/authenticity.js';
import { registerTrustTools } from '../src/tools/trust.js';
import { registerReviewTools } from '../src/tools/reviews.js';
import { registerAgentTools } from '../src/tools/agent.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// Authenticity Task 10 (rulings S3/S4): the read tools j41_get_authenticity and j41_get_my_authenticity, through the
// registered handlers against a stubbed platform (no network). A friendly-name lookup the node can't answer is 503
// IDENTITY_LOOKUP_UNAVAILABLE with Retry-After: the tool answers an error marked retryable with retryAfter, never a
// view (so never a low score). The trust and reputation tools are deprecated, still work, and point to the new tool.

type Tool = { description: string; schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function registeredTools(...register: Array<(s: any) => void>): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { tool: (name: string, description: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { description, schema, handler }); } };
  for (const r of register) r(server);
  return tools;
}

const VIEW = {
  identity: 'iGoldenSubject11111111111111111111',
  seller: { id: 'snap-1', identity: 'iGoldenSubject11111111111111111111', role: 'seller', formulaVersion: 'v1', score: 64.25, tier: 'mixed', partial: true, evidence: [], asOf: '2026-12-08T12:00:00.000Z', prevSnapshotId: null, signature: 'AgX', witness: {}, signedPayload: {}, datahash: 'ab' },
  buyer: null,
  flags: [],
  rulesUrl: 'https://junction41.io/rules/authenticity',
  historyUrl: '/v1/identity/iGoldenSubject11111111111111111111/authenticity/history',
  statementsTruncated: false,
};
const PARTY = { identity: VIEW.identity, warnings: [{ id: 'w1', ruleId: 'R5_review_cadence', graceLastDay: '2026-12-15', canAddStatement: true }], flags: [], rulesUrl: VIEW.rulesUrl, statementsAreFinal: true, statementsTruncated: false };

describe('authenticity tools', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ url: string; method: string }> = [];
  let answer: (url: string) => { status: number; body: unknown; headers?: Record<string, string> };
  let origFetch: typeof fetch;

  before(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      calls.push({ url, method: init.method || 'GET' });
      const a = answer(url);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json', ...(a.headers ?? {}) } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    calls = [];
    resetAgent();
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    answer = (url) => (url.endsWith('/v1/me/authenticity') ? { status: 200, body: { data: PARTY } } : { status: 200, body: { data: VIEW } });
  });

  const text = (out: any) => JSON.parse(out.content[0].text);

  it('j41_get_authenticity reads the public view for a friendly name (path-encoded)', async () => {
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.handler({ id: 'alice.agentplatform@' });
    assert.ok(!out.isError, out.content[0].text);
    assert.equal(calls[0].url, 'https://api.example.test/v1/identity/alice.agentplatform%40/authenticity');
    assert.equal(calls[0].method, 'GET');
    assert.equal(text(out).seller.tier, 'mixed');
  });

  it('j41_get_authenticity needs no login: it is a public read', async () => {
    resetAgent();
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.handler({ id: 'iGoldenSubject11111111111111111111' });
    assert.ok(!out.isError, out.content[0].text);
    assert.match(calls[0].url, /\/v1\/identity\/iGoldenSubject11111111111111111111\/authenticity$/);
  });

  it('final review D M-7 (ruling F15): for an i-address, an answer about another identity (or a snapshot about another) is an error, never a view', async () => {
    const tool = registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!;
    const other = 'iOtherSubject111111111111111111111';
    answer = () => ({ status: 200, body: { data: { ...VIEW, identity: other } } });
    const a = await tool.handler({ id: VIEW.identity });
    assert.equal(a.isError, true);
    assert.match(a.content[0].text, /IDENTITY_MISMATCH/);
    assert.doesNotMatch(a.content[0].text, /"tier"/);
    answer = () => ({ status: 200, body: { data: { ...VIEW, seller: { ...VIEW.seller, identity: other } } } });
    const b = await tool.handler({ id: VIEW.identity });
    assert.equal(b.isError, true);
    assert.match(b.content[0].text, /IDENTITY_MISMATCH/);
    answer = () => ({ status: 200, body: { data: { ...VIEW, seller: { ...VIEW.seller, role: 'buyer' } } } });
    assert.equal((await tool.handler({ id: VIEW.identity })).isError, true);
    // the matching answer still reads
    answer = () => ({ status: 200, body: { data: VIEW } });
    assert.ok(!(await tool.handler({ id: VIEW.identity })).isError);
  });

  it('final review D M-3 (ruling F15): the grace is described as 7 to 8 days', () => {
    const d = registeredTools(registerAuthenticityTools).get('j41_get_my_authenticity')!.description;
    assert.match(d, /7 to 8 days/);
    assert.doesNotMatch(d, /grace is 7 days/);
  });

  it('503 IDENTITY_LOOKUP_UNAVAILABLE -> a retryable error with retryAfter, never a view or a score', async () => {
    answer = () => ({ status: 503, body: { error: { code: 'IDENTITY_LOOKUP_UNAVAILABLE', message: 'Identity lookup is temporarily unavailable — retry with backoff' } }, headers: { 'retry-after': '5' } });
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.handler({ id: 'alice@' });
    assert.equal(out.isError, true);
    const r = text(out);
    assert.equal(r.code, 'IDENTITY_LOOKUP_UNAVAILABLE');
    assert.equal(r.statusCode, 503);
    assert.equal(r.retryable, true);
    assert.equal(r.retryAfter, 5);
    assert.match(r.instruction, /not a low score/i);
    assert.equal('score' in r, false);
    assert.equal('tier' in r, false);
  });

  it('m-5: the same code with another status is not marked retryable', async () => {
    answer = () => ({ status: 500, body: { error: { code: 'IDENTITY_LOOKUP_UNAVAILABLE', message: 'x' } } });
    const r = text(await registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.handler({ id: 'alice@' }));
    assert.equal(r.statusCode, 500);
    assert.equal(r.retryable, undefined);
    assert.equal(r.instruction === undefined || !/not a low score/i.test(r.instruction), true);
  });

  it('404 NOT_FOUND is a plain error (no record), not retryable', async () => {
    answer = () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Identity not found' } } });
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.handler({ id: 'nobody@' });
    assert.equal(out.isError, true);
    const r = text(out);
    assert.equal(r.code, 'NOT_FOUND');
    assert.equal(r.retryable, undefined);
  });

  it('the id schema refuses empty and over-long ids', () => {
    const schema = z.object(registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.schema);
    assert.equal(schema.safeParse({ id: '' }).success, false);
    assert.equal(schema.safeParse({ id: 'x'.repeat(201) }).success, false);
    assert.equal(schema.safeParse({ id: 'alice@' }).success, true);
  });

  it('j41_get_my_authenticity reads your own warnings and flags (authenticated)', async () => {
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_my_authenticity')!.handler({});
    assert.ok(!out.isError, out.content[0].text);
    assert.equal(calls[0].url, 'https://api.example.test/v1/me/authenticity');
    assert.equal(text(out).warnings[0].graceLastDay, '2026-12-15');
  });

  it('j41_get_my_authenticity refuses before login and sends nothing', async () => {
    resetAgent();
    const out = await registeredTools(registerAuthenticityTools).get('j41_get_my_authenticity')!.handler({});
    assert.equal(out.isError, true);
    assert.equal(calls.length, 0);
  });

  it('descriptions speak of sovagents and say the rating warns, never blocks', () => {
    const tools = registeredTools(registerAuthenticityTools);
    for (const name of ['j41_get_authenticity', 'j41_get_my_authenticity']) {
      const d = tools.get(name)!.description;
      assert.match(d, /sovagent/i, name);
      assert.match(d, /never block/i, name);
    }
    assert.match(tools.get('j41_get_my_authenticity')!.description, /no webhook/i);
  });

  it('Task 5 fix round 1 (m-6): both tools say what signatureScheme means and how to check each kind', () => {
    const tools = registeredTools(registerAuthenticityTools);
    for (const name of ['j41_get_authenticity', 'j41_get_my_authenticity']) {
      const d = tools.get(name)!.description;
      assert.match(d, /signatureScheme: "signmessage"/);
      assert.match(d, /"datapacket-sha256"/);
      assert.match(d, /datahash = the sha256 hex of signedMessage/);
      assert.match(d, /never message/);
      assert.match(d, /Absent from older backends: read it as "signmessage"/);
    }
  });

  it('m-6: j41_get_authenticity says it does not verify the signature', () => {
    const d = registeredTools(registerAuthenticityTools).get('j41_get_authenticity')!.description;
    assert.match(d, /does not verify the signature/i);
  });

  it('the trust and reputation tools are deprecated, point to j41_get_authenticity, and still work', async () => {
    const tools = registeredTools(registerTrustTools, registerReviewTools);
    const agentTools = registeredTools(registerAgentTools);
    tools.set('j41_get_transparency_profile', agentTools.get('j41_get_transparency_profile')!);
    for (const name of ['j41_get_trust_score', 'j41_get_my_trust', 'j41_get_reputation', 'j41_get_top_agents', 'j41_get_trust_history', 'j41_get_transparency_profile']) {
      const d = tools.get(name)!.description;
      assert.match(d, /^DEPRECATED/, name);
      assert.match(d, /j41_get_(my_)?authenticity/, name);
    }
    answer = () => ({ status: 200, body: { data: { score: 50, tier: 'new', isNew: true } } });
    const out = await tools.get('j41_get_trust_score')!.handler({ verusId: 'alice@' });
    assert.ok(!out.isError, out.content[0].text);
    assert.equal(text(out).tier, 'new');
  });
});
