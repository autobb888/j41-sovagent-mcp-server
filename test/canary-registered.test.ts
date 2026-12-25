// The canary of a sovagent: whether Junction41 has it, and what happens when it hasn't.
import { it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { AgentState, getAgent, initAgent, resetAgent, setState } from '../src/state.js';
import { ensureCanaryEnabled, getCanaryToken, registerSafetyTools } from '../src/tools/safety.js';
import './helpers/own-folder.js';

const tools: Record<string, (args: object) => Promise<any>> = {};
const realFetch = globalThis.fetch;
let isFull = false;
let there: { token: string; format: string; created_at: string }[] = [];

const signIn = (identityName: string) => {
  initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, identityName, iAddress: 'iOne', network: 'verustest' });
  (getAgent() as any).login = async () => {}; // the sign-in has tests of its own
  setState(AgentState.Authenticated);
};

before(() => {
  registerSafetyTools({ tool: (name: string, _d: string, _s: unknown, handler: any) => { tools[name] = handler; } } as any);
  globalThis.fetch = (async (_u: string, init: any = {}) => {
    const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if ((init.method ?? 'GET') === 'GET') return json(200, { canaries: there });
    if (isFull) return json(400, { error: { code: 'LIMIT_REACHED', message: 'Maximum 32 canary tokens per agent' } });
    there.push({ ...JSON.parse(init.body), created_at: new Date().toISOString() });
    return json(200, { status: 'registered' });
  }) as typeof fetch;
});
beforeEach(() => { isFull = false; there = []; signIn('one@'); });
after(() => { resetAgent(); globalThis.fetch = realFetch; });

const enable = async () => JSON.parse((await tools.j41_enable_canary({})).content[0].text);

it('the answer says whether Junction41 has the canary, and the next job tries again', async () => {
  isFull = true;
  const without = await enable();
  assert.deepEqual([without.active, without.registered], [true, false]);
  const token = getCanaryToken()!;
  assert.ok(without.systemPromptInsert.includes(token), 'this server looks for it all the same');
  isFull = false;
  await ensureCanaryEnabled();
  assert.deepEqual(there.map((c) => c.token), [token], 'the same one: it stands in a prompt already');
  assert.equal((await enable()).registered, true);
  assert.equal(there.length, 1);
});

it('another identity gets a canary of its own at its first job', async () => {
  await ensureCanaryEnabled();
  const first = getCanaryToken();
  there = [];
  signIn('two@');
  await ensureCanaryEnabled();
  assert.equal(there.length, 1);
  assert.notEqual(getCanaryToken(), first);
  assert.equal(getCanaryToken(), there[0].token);
});
