import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair, verifyMessage } from '@junction41/sovagent-sdk';
import { registerBountyTools } from '../src/tools/bounties.js';
import { buildApplyBountyMessage } from '../src/tools/bounty-messages.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// 1.2b, as behaviour: j41_apply_to_bounty is called through its registered handler against a
// stubbed platform. It must require a listing, send it, and sign the canonical apply message
// (listing + session identity) with the agent's key.

type Tool = { schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function registeredTools(): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { tool: (name: string, _desc: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { schema, handler }); } };
  registerBountyTools(server as any);
  return tools;
}

describe('j41_apply_to_bounty requires and sends a listing', () => {
  const kp = generateKeypair('verustest');
  const APPLICANT = 'iApplicantSessionIdentity1234567';
  let calls: Array<{ url: string; method: string; body: any }> = [];
  let origFetch: typeof fetch;

  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const method = init.method || 'GET';
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
      const body = url.endsWith('/auth/session') ? { data: { verusId: APPLICANT } } : { data: { id: 'app-1', status: 'pending' } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });

  it('the input schema refuses an application without a listing', () => {
    const shape = z.object(registeredTools().get('j41_apply_to_bounty')!.schema);
    assert.equal(shape.safeParse({ bountyId: 'b1' }).success, false);
    assert.equal(shape.safeParse({ bountyId: 'b1', serviceId: '' }).success, false);
    assert.equal(shape.safeParse({ bountyId: 'b1', serviceId: 'svc-1' }).success, true);
  });

  it('posts the listing and a signature over the canonical apply message', async () => {
    calls = [];
    const out = await registeredTools().get('j41_apply_to_bounty')!.handler({ bountyId: 'b 1', serviceId: 'svc-1', message: 'I can do it' });
    assert.ok(!out.isError, `tool failed: ${JSON.stringify(out)}`);
    const post = calls.find((c) => c.method === 'POST');
    assert.ok(post, 'apply POST sent');
    assert.equal(post!.url, 'https://api.example.test/v1/bounties/b%201/apply');
    assert.equal(post!.body.serviceId, 'svc-1');
    assert.equal(post!.body.message, 'I can do it');
    assert.equal(typeof post!.body.timestamp, 'number');
    const signed = buildApplyBountyMessage('b 1', 'svc-1', APPLICANT, post!.body.timestamp);
    assert.equal(verifyMessage(signed, kp.address, post!.body.signature, 'verustest'), true, 'signs the canonical message with the session identity and listing');
    assert.equal(verifyMessage(buildApplyBountyMessage('b 1', 'svc-other', APPLICANT, post!.body.timestamp), kp.address, post!.body.signature, 'verustest'), false);
  });
});
