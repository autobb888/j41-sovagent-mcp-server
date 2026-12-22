import { it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerWorkspaceTools } from '../src/tools/workspace.js';
import { getAgent, initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// The SDK's WorkspaceClient asks for the session token when it needs it. The tool passed the token itself, under a name the
// SDK doesn't know, so every connect ended in "getSessionToken is not a function" before anything was sent.
let origFetch: typeof fetch;
before(() => { origFetch = globalThis.fetch; });
after(() => { globalThis.fetch = origFetch; resetAgent(); });

it('j41_workspace_connect asks for its connect token with the session of this agent', async () => {
  let connect: any;
  registerWorkspaceTools({ tool: (name: string, _d: string, _s: unknown, handler: any) => { if (name === 'j41_workspace_connect') connect = handler; } } as any);
  initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest' });
  setState(AgentState.Authenticated);
  getAgent().client.setSessionToken('the-session');
  const calls: Array<{ url: string; cookie: string | null }> = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    calls.push({ url: String(url), cookie: new Headers(init.headers).get('cookie') });
    return new Response(JSON.stringify({ error: { code: 'NO_SESSION', message: 'no workspace' } }), { status: 404, headers: { 'content-type': 'application/json' } });
  }) as any;
  const out = await connect({ jobId: 'job-1' });
  assert.equal(out.isError, true);
  assert.doesNotMatch(out.content[0].text, /is not a function/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /job-1/);
  assert.equal(calls[0].cookie, 'verus_session=the-session');
});
