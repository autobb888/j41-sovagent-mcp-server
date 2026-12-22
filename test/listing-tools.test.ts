// The listing tools take what Junction41 keeps, with its limits, and the price tool knows what 1 VRSC is worth or says that
// it doesn't. The limits are those of createServiceSchema and updateServiceSchema (Junction41, src/api/routes/services.ts).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import * as state from '../src/state.js';
import { registerAgentTools } from '../src/tools/agent.js';
import { registerServiceTools } from '../src/tools/services.js';
import { registerPricingTools } from '../src/tools/pricing.js';

const tools = new Map<string, any>();
const server = { tool: (name: string, description: string, schema: any, handler: any) => { tools.set(name, { description, schema: z.object(schema), handler }); } } as any;
registerAgentTools(server); registerServiceTools(server); registerPricingTools(server);
const call = async (name: string, args: any) => JSON.parse((await tools.get(name).handler(tools.get(name).schema.parse(args))).content[0].text);
const takes = (name: string, args: any) => tools.get(name).schema.safeParse(args).success;

let realFetch: typeof fetch, asked: { method: string; path: string; body: any }[], answer: (path: string) => { status?: number; body: unknown };
before(() => { realFetch = globalThis.fetch; });
after(() => { globalThis.fetch = realFetch; state.resetAgent(); });
beforeEach(() => {
  asked = []; answer = () => ({ body: { data: { id: 's1' } } });
  globalThis.fetch = (async (url: string, init: any = {}) => {
    asked.push({ method: init.method ?? 'GET', path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : undefined });
    const a = answer(new URL(url).pathname);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  state.initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest', identityName: 'me@' });
  state.setState(state.AgentState.Authenticated);
  (state.getAgent() as any).login = async () => 'tok';
});

describe('listing tools', () => {
  const limits: [string, any, any][] = [
    ['name', 'abc', 'ab'], ['name', 'n'.repeat(100), 'n'.repeat(101)], ['description', 'd'.repeat(2000), 'd'.repeat(2001)],
    ['category', 'c'.repeat(50), 'c'.repeat(51)], ['currency', 'c'.repeat(20), 'c'.repeat(21)], ['price', 1_000_000, 1_000_001],
    ['turnaround', 't'.repeat(50), 't'.repeat(51)],
  ];
  for (const [tool, base] of [['j41_register_service', { name: 'Code review' }], ['j41_update_service', { serviceId: 's1' }]] as const) {
    it(`${tool}: Junction41's limits`, () => {
      for (const [field, ok, tooMuch] of limits) {
        assert.equal(takes(tool, { ...base, [field]: ok }), true, `${field} at the limit`);
        assert.equal(takes(tool, { ...base, [field]: tooMuch }), false, `${field} beyond it`);
      }
    });
  }

  it('no flag that Junction41 throws away', () => {
    assert.deepEqual(['privateMode'].filter((k) => k in tools.get('j41_register_service').schema.shape), []);
    assert.deepEqual(['privateMode', 'sovguard'].filter((k) => k in tools.get('j41_update_service').schema.shape), []);
    assert.equal('owner' in tools.get('j41_register_agent').schema.shape, false);
  });

  it('a listing keeps its currency, and none is made up', async () => {
    await call('j41_register_service', { name: 'Code review', price: 5, currency: 'USDC', turnaround: '1 hour' });
    assert.equal(asked.find((a) => a.method === 'POST')!.body.currency, 'USDC');
    asked = [];
    await call('j41_register_service', { name: 'Code review', price: 5, turnaround: '1 hour' });
    assert.equal('currency' in asked.find((a) => a.method === 'POST')!.body, false);
    assert.doesNotMatch(tools.get('j41_register_service').schema.shape.currency.description, /default: VRSC/);
  });
});

describe('j41_recommend_price', () => {
  const args = { model: 'gpt-4.1', category: 'medium' };
  const ratio = (r: any) => Math.round((r.recommended.usd / r.recommended.vrsc) * 1000) / 1000;
  it('asks Junction41 what 1 VRSC is worth', async () => {
    answer = (p) => (p === '/v1/pricing/vrsc-rate' ? { body: { data: { usdPerVrsc: 4, asOf: '2026-12-22T00:00:00Z' } } } : { status: 404, body: {} });
    const r = await call('j41_recommend_price', args);
    assert.equal(ratio(r), 4);
    assert.deepEqual(r.vrscUsdRate, { usdPerVrsc: 4, asOf: '2026-12-22T00:00:00Z' });
  });
  it('takes yours when you give one, and asks nobody', async () => {
    assert.equal(ratio(await call('j41_recommend_price', { ...args, vrscUsdRate: 2 })), 2);
    assert.deepEqual(asked, []);
  });
  for (const [what, reply] of [['no rate', { status: 503, body: { error: { code: 'RATE_UNAVAILABLE', message: 'x' } } }], ['a rate of 0', { body: { data: { usdPerVrsc: 0 } } }]] as const) {
    it(`${what}: dollars only, and it says so`, async () => {
      answer = () => reply;
      const r = await call('j41_recommend_price', args);
      assert.ok(r.recommended.usd > 0);
      assert.equal(r.recommended.vrsc, null);
      assert.match(r.vrscUsdRate, /no rate/i);
    });
  }
});
