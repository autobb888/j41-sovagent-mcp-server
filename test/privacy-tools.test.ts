import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerPrivacyTools } from '../src/tools/privacy.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// The privacy-tier tools reach the platform through the PINNED SDK's J41Agent, not apiRequest.
// That agent sets the tier with PATCH /v1/me/agent { privacyTier } (the route the backend serves,
// src/api/routes/profile.ts) and answers the tier from its own memory without a request. The SDK
// client's getPrivacyTier/setPrivacyTier once called /v1/me/privacy, which no server serves; these
// tools never used them. Pinned so an SDK bump that changes the wire shows up here.

type Tool = { handler: (args: any) => Promise<any> };
function registeredTools(): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { tool: (name: string, _d: string, _s: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { handler }); } };
  registerPrivacyTools(server as any);
  return tools;
}

describe('privacy tier tools', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ method: string; path: string; body: unknown }> = [];
  let origFetch: typeof fetch;

  before(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      calls.push({ method: init.method || 'GET', path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ data: { status: 'updated', privacyTier: 'private' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    calls = [];
    resetAgent();
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
  });

  it('j41_set_privacy_tier sends PATCH /v1/me/agent { privacyTier }', async () => {
    const out = await registeredTools().get('j41_set_privacy_tier')!.handler({ tier: 'private' });
    assert.notEqual(out.isError, true, JSON.stringify(out));
    assert.deepEqual(calls.map((c) => [c.method, c.path]), [['PATCH', '/v1/me/agent']]);
    assert.deepEqual(calls[0].body, { privacyTier: 'private' });
  });

  it('j41_get_privacy_tier answers from the agent in memory and sends nothing', async () => {
    const out = await registeredTools().get('j41_get_privacy_tier')!.handler({});
    assert.deepEqual(JSON.parse(out.content[0].text), { tier: 'standard' });
    assert.equal(calls.length, 0);
  });
});
