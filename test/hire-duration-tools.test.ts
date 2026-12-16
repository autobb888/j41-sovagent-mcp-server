// Hire duration (J41 2026-12-06 plan, Task 3), through the registered tool handlers against a
// stubbed platform:
//  - j41_register_service (an agent listing) and j41_update_service (an agent or dataset listing)
//    need a turnaround J41 can read; otherwise they refuse locally with J41's own refusal
//    (400 SESSION_LENGTH_REQUIRED and its message) and send nothing. An api-endpoint or gpu-rental
//    listing keeps its own rules; an update J41 ignores (privateMode, sovguard) is not checked.
//  - j41_get_job / j41_list_jobs show the job's session end and lifecycle as J41 sends them.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerAgentTools } from '../src/tools/agent.js';
import { registerServiceTools } from '../src/tools/services.js';
import { registerJobTools } from '../src/tools/jobs.js';
import { initAgent, setState, resetAgent, getAgent, AgentState } from '../src/state.js';

const MESSAGE = 'Set how long a hire lasts, for example "1 hour" or "24h".';

type Tool = { schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function tools(): Map<string, Tool> {
  const map = new Map<string, Tool>();
  const server = { tool: (name: string, _d: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { map.set(name, { schema, handler }); } } as any;
  registerAgentTools(server);
  registerServiceTools(server);
  registerJobTools(server);
  return map;
}

const refusal = (out: any) => {
  assert.equal(out.isError, true, out.content[0].text);
  const body = JSON.parse(out.content[0].text);
  assert.equal(body.code, 'SESSION_LENGTH_REQUIRED');
  assert.equal(body.error, MESSAGE);
  assert.equal(body.statusCode, 400);
};

describe('listing tools need a hire length J41 can read', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ url: string; method: string; body: any }> = [];
  let listings: any[] = [];
  let registered: any[] = [];
  let origFetch: typeof fetch;

  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const method = init.method || 'GET';
      calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : undefined });
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      // Fix round 1 (M5): the owner's one-listing endpoint (GET /v1/me/services/:id, owner-checked)
      // returns J41's owner view (transformService: serviceType = service_type || 'agent'). The
      // list endpoint returns nothing here, so a lookup through the first page finds nothing.
      const one = method === 'GET' ? /\/v1\/me\/services\/([^/?]+)$/.exec(String(url)) : null;
      if (one) {
        const id = decodeURIComponent(one[1]);
        if (id === 'svc-broken') return json(500, { error: { code: 'INTERNAL', message: 'boom' } });
        if (id === 'svc-empty') return json(200, { data: null });
        const found = listings.find((l) => l.id === id);
        return found ? json(200, { data: found }) : json(404, { error: { code: 'NOT_FOUND', message: 'Service not found' } });
      }
      if (method === 'GET' && /\/v1\/me\/services(\?|$)/.test(String(url))) return json(200, { data: [], meta: { total: listings.length } });
      return json(200, { data: { id: 'svc-1', ok: true } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    calls = [];
    registered = [];
    listings = [
      { id: 'svc-1', name: 'Audit', serviceType: 'agent', turnaround: '4 hours', status: 'active' },
      { id: 'svc-legacy', name: 'Old', serviceType: 'agent', turnaround: 'fast', status: 'active' },
      { id: 'svc-data', name: 'Data', serviceType: 'dataset', turnaround: '1 day', status: 'active' },
      { id: 'svc-api', name: 'API', serviceType: 'api-endpoint', turnaround: null, status: 'active' },
    ];
    (getAgent() as any).registerService = async (args: any) => { registered.push(args); return { serviceId: 'svc-new' }; };
  });

  const puts = () => calls.filter((c) => c.method === 'PUT');

  it('j41_register_service refuses a missing or unreadable turnaround and registers nothing', async () => {
    const t = tools().get('j41_register_service')!;
    for (const turnaround of [undefined, '', 'fast', 'instant', '1.5 hours', '1-2 days']) {
      refusal(await t.handler({ name: 'Audit', price: 1, turnaround }));
    }
    assert.equal(registered.length, 0);
    assert.equal(calls.length, 0);
  });

  it('j41_register_service sends a readable turnaround as given', async () => {
    const out = await tools().get('j41_register_service')!.handler({ name: 'Audit', price: 1, turnaround: '24h' });
    assert.ok(!out.isError, out.content[0].text);
    assert.equal(registered.length, 1);
    assert.equal(registered[0].turnaround, '24h');
  });

  it('j41_register_service lets an empty turnaround reach the handler (J41\'s message, not a schema error)', () => {
    const schema = z.object(tools().get('j41_register_service')!.schema);
    assert.equal(schema.safeParse({ name: 'Audit', turnaround: '' }).success, true);
    assert.equal(schema.safeParse({ name: 'Audit' }).success, true);
  });

  it('j41_update_service refuses an unreadable turnaround on an agent or dataset listing', async () => {
    const t = tools().get('j41_update_service')!;
    refusal(await t.handler({ serviceId: 'svc-1', turnaround: 'fast' }));
    refusal(await t.handler({ serviceId: 'svc-data', turnaround: '' }));
    assert.equal(puts().length, 0);
  });

  it('j41_update_service refuses any J41-checked edit of a listing whose stored length is unreadable', async () => {
    refusal(await tools().get('j41_update_service')!.handler({ serviceId: 'svc-legacy', name: 'Renamed' }));
    assert.equal(puts().length, 0);
    // The lookup is the one-listing endpoint, not a page of the list.
    assert.deepEqual(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /v1/me/services/svc-legacy']);
  });

  it('j41_update_service sends the update when the lookup fails or finds nothing (J41 decides)', async () => {
    const t = tools().get('j41_update_service')!;
    for (const serviceId of ['svc-broken', 'svc-unknown', 'svc-empty']) {
      calls = [];
      const out = await t.handler({ serviceId, turnaround: 'fast' });
      assert.ok(!out.isError, `${serviceId}: ${out.content[0].text}`);
      assert.equal(puts().length, 1, serviceId);
    }
  });

  it('j41_update_service sends a fixed length, a readable listing\'s edit, and what J41 does not check', async () => {
    const t = tools().get('j41_update_service')!;
    for (const args of [
      { serviceId: 'svc-legacy', turnaround: '2 hours' },
      { serviceId: 'svc-1', name: 'Renamed' },
      { serviceId: 'svc-api', turnaround: 'real-time' },
      { serviceId: 'svc-legacy', privateMode: true },
      { serviceId: 'svc-unknown', turnaround: 'fast' },
    ]) {
      calls = [];
      const out = await t.handler(args);
      assert.ok(!out.isError, `${JSON.stringify(args)}: ${out.content[0].text}`);
      assert.equal(puts().length, 1, JSON.stringify(args));
      const { serviceId, ...rest } = args;
      assert.match(puts()[0].url, new RegExp(`/v1/me/services/${serviceId}$`));
      assert.deepEqual(puts()[0].body, rest);
    }
  });
});

describe('job tools show the session end and lifecycle J41 sends', () => {
  const kp = generateKeypair('verustest');
  let origFetch: typeof fetch;
  const job = {
    id: 'job-1', jobHash: 'h', status: 'in_progress',
    session: { minutes: 240, startedAt: '2026-12-08T08:00:00.000Z', endsAt: '2026-12-08T12:00:00.000Z', graceEndsAt: '2026-12-08T12:10:00.000Z' },
    lifecycle: { idleAutoPause: false },
  };
  before(() => {
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      const body = /\/v1\/jobs\/job-1$/.test(String(url)) ? { data: job } : { data: [job], meta: { total: 1 } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });

  it('j41_get_job and j41_list_jobs pass session.endsAt / graceEndsAt and idleAutoPause through, with no idle wording', async () => {
    const t = tools();
    const one = await t.get('j41_get_job')!.handler({ jobId: 'job-1' });
    assert.ok(!one.isError, one.content[0].text);
    const got = JSON.parse(one.content[0].text);
    assert.equal(got.session.endsAt, '2026-12-08T12:00:00.000Z');
    assert.equal(got.session.graceEndsAt, '2026-12-08T12:10:00.000Z');
    assert.equal(got.lifecycle.idleAutoPause, false);
    const list = await t.get('j41_list_jobs')!.handler({});
    assert.ok(!list.isError, list.content[0].text);
    assert.match(list.content[0].text, /"endsAt": "2026-12-08T12:00:00.000Z"/);
    for (const out of [one, list]) assert.doesNotMatch(out.content[0].text, /idle timeout|auto-?pause after|pauses after/i);
  });
});

// Final fix wave (lane C M6): a buyer driving the MCP pays an extension on a delivered or rework job
// with no hint that it may buy no time. The tool description now says so.
describe('j41_pay_extension warns about paying after the session ended', () => {
  it('the description says a delivered or rework job may get no working time unless the clock closed it', async () => {
    const { registerExtensionTools } = await import('../src/tools/extensions.js');
    const described = new Map<string, string>();
    registerExtensionTools({ tool: (name: string, d: string) => { described.set(name, d); } } as any);
    const d = described.get('j41_pay_extension');
    assert.ok(d, 'registered');
    assert.match(d!, /^Submit payment transaction IDs for an approved extension\./);
    assert.match(d!, /5% of the extension amount \(not of the job\) to the platform fee address/);
    assert.match(d!, /On a delivered or rework job, paying may buy no working time unless the session clock closed the job \(session\.closedByClock\), which the payment reopens\./);
  });
});
