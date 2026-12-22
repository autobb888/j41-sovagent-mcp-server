import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { registerGatewayTools } from '../src/tools/gateway.js';

type Tool = { description: string; schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function registeredTools(): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { tool: (name: string, description: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { description, schema, handler }); } };
  registerGatewayTools(server as any);
  return tools;
}
const payload = (out: any) => JSON.parse(out.content[0].text);

describe('gateway tools (mock gateway on loopback)', () => {
  let srv: http.Server;
  let seen: Array<{ method: string; url: string; auth: string | undefined; body: any }> = [];
  let reply: { status: number; body: unknown } = { status: 200, body: { data: {} } };
  let origFetch: typeof fetch;
  let fetched: string[] = [];
  const saved = { url: process.env.J41_GATEWAY_URL, token: process.env.J41_HARNESS_TOKEN, modes: process.env.J41_CONTRACT_MODES };

  before(async () => {
    srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    origFetch = globalThis.fetch;
    globalThis.fetch = ((url: any, init?: any) => { fetched.push(String(url)); return origFetch(url, init); }) as any;
  });
  after(async () => {
    globalThis.fetch = origFetch;
    await new Promise((r) => srv.close(r));
    for (const [k, v] of [['J41_GATEWAY_URL', saved.url], ['J41_HARNESS_TOKEN', saved.token], ['J41_CONTRACT_MODES', saved.modes]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  beforeEach(() => {
    seen = []; fetched = [];
    reply = { status: 200, body: { data: { ok: true } } };
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    process.env.J41_HARNESS_TOKEN = 'harness-tok';
    // No mode is sold unless it is named; the cases below buy a metered contract, so they switch every mode on.
    process.env.J41_CONTRACT_MODES = 'per_request,metered_term,pass';
  });

  const reqArgs = { idempotencyKey: 'k1', kind: 'model', seller: 'iSeller', listingId: 'l1', mode: 'metered_term', term: 7, budget: '5' };
  // 2B Task 5: a data request names its dataset; a query names the contract in the path and never a dataset in the body.
  const dataReqArgs = { ...reqArgs, idempotencyKey: 'k2', kind: 'data', listingId: 'svc-data', datasetId: 'orchard-2026' };
  const RED = [{ field: 'color', op: 'eq', value: 'red' }];
  const queryArgs = { contractId: 'c/1', where: RED, q: 'apple', offset: 100 };
  // [tool, args, method, path, the body sent (POST; default: the args)]
  const cases: Array<[string, any, string, string, any?]> = [
    ['gateway_catalog', {}, 'GET', '/v1/harness/catalog'],
    ['gateway_catalog', { q: 'llama', kind: 'model' }, 'GET', '/v1/harness/catalog?q=llama&kind=model'],
    ['gateway_request', reqArgs, 'POST', '/v1/harness/requests'],
    ['gateway_request', dataReqArgs, 'POST', '/v1/harness/requests'],
    ['gateway_request_status', { requestId: 'req_1' }, 'GET', '/v1/harness/requests/req_1'],
    ['gateway_contracts', {}, 'GET', '/v1/harness/contracts'],
    ['gateway_contracts', { id: 'c/1' }, 'GET', '/v1/harness/contracts/c%2F1'],
    ['gateway_jobs', { id: 'j1' }, 'GET', '/v1/harness/jobs/j1'],
    ['gateway_data_query', queryArgs, 'POST', '/v1/harness/contracts/c%2F1/query', { where: RED, q: 'apple', offset: 100 }],
    ['gateway_data_query', { contractId: 'c-2' }, 'POST', '/v1/harness/contracts/c-2/query', {}],
  ];
  for (const [name, args, method, url, sent] of cases) {
    it(`${name} ${JSON.stringify(args).slice(0, 30)} sends ${method} ${url} with the bearer token`, async () => {
      const out = await registeredTools().get(name)!.handler(args);
      assert.notEqual(out.isError, true, JSON.stringify(out));
      assert.deepEqual(seen.map((s) => [s.method, s.url]), [[method, url]]);
      assert.equal(seen[0].auth, 'Bearer harness-tok');
      assert.deepEqual(payload(out), { ok: true });
      if (method === 'POST') assert.deepEqual(seen[0].body, sent === undefined ? args : sent);
    });
  }

  it('the arguments a client sends survive the tools\' schemas: a data request keeps its datasetId, a query its filter', () => {
    const tools = registeredTools();
    // The MCP SDK parses arguments with these schemas, and zod drops keys a schema does not name.
    assert.deepEqual(z.object(tools.get('gateway_request')!.schema).parse(dataReqArgs), dataReqArgs);
    assert.deepEqual(z.object(tools.get('gateway_data_query')!.schema).parse(queryArgs), queryArgs);
    const q = z.object(tools.get('gateway_data_query')!.schema);
    for (const bad of [{ ...queryArgs, offset: -1 }, { ...queryArgs, offset: 1.5 }, { ...queryArgs, where: [{ field: 'color', op: 'like', value: 'r' }] }, { where: RED }]) {
      assert.equal(q.safeParse(bad).success, false, JSON.stringify(bad));
    }
    assert.equal(z.object(tools.get('gateway_request')!.schema).safeParse({ ...dataReqArgs, datasetId: 'Not An Id' }).success, false);
  });

  // Junction41 and the dispatcher keep the same rule: nothing named, no contract (22 December).
  it('with no mode named, no contract is sold: gateway_request says CONTRACTS_OFF and asks nobody', async () => {
    const { mode: _mode, term: _term, ...bare } = reqArgs;
    for (const value of [undefined, '', 'nonsense', 'PASS, metered']) {
      if (value === undefined) delete process.env.J41_CONTRACT_MODES; else process.env.J41_CONTRACT_MODES = value;
      const tools = registeredTools();
      const { description, schema, handler } = tools.get('gateway_request')!;
      assert.match(description, /^Junction41 doesn't sell contracts right now/, String(value));
      assert.match(tools.get('gateway_catalog')!.description, /doesn't sell contracts right now/);
      const said = Object.values(schema).map((f) => f.description).join(' ');
      assert.doesNotMatch(said, /\bpass\b|metered|per_request|deposit/i, 'no mode is offered');
      for (const args of [bare, reqArgs, { ...reqArgs, mode: 'pass' }]) {
        assert.equal(z.object(schema).safeParse(args).success, true, 'refused in words, not as a malformed request');
        const out = await handler(args);
        assert.equal(out.isError, true);
        assert.deepEqual(payload(out), { error: 'Junction41 doesn\'t sell contracts right now. Nothing was ordered, and there is nothing to pay.', code: 'CONTRACTS_OFF' });
      }
    }
    assert.deepEqual(fetched, [], 'nothing was sent');
  });

  it('with no mode named, a contract that is running can still be read and queried', async () => {
    delete process.env.J41_CONTRACT_MODES;
    const tools = registeredTools();
    assert.notEqual((await tools.get('gateway_contracts')!.handler({ id: 'c-2' })).isError, true);
    assert.notEqual((await tools.get('gateway_data_query')!.handler({ contractId: 'c-2' })).isError, true);
    assert.deepEqual(seen.map((s) => s.url), ['/v1/harness/contracts/c-2', '/v1/harness/contracts/c-2/query']);
  });

  it('the gateway\'s own CONTRACTS_OFF comes through with its code', async () => {
    reply = { status: 400, body: { error: 'Junction41 doesn\'t sell contracts right now.', code: 'CONTRACTS_OFF' } };
    const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
    assert.equal(out.isError, true);
    assert.deepEqual(payload(out), { error: 'Junction41 doesn\'t sell contracts right now.', statusCode: 400, code: 'CONTRACTS_OFF' });
  });

  // The schema is what a harness is offered, so it names only what can be bought.
  it('with only passes on sale, gateway_request offers those: the term is required, and there is no deposit to ask for', () => {
    const passArgs = { ...reqArgs, mode: 'pass' };
    const { term: _term, ...noTerm } = passArgs;
    for (const value of ['pass', ' pass ,nonsense']) {
      process.env.J41_CONTRACT_MODES = value;
      const { description, schema } = registeredTools().get('gateway_request')!;
      const s = z.object(schema);
      assert.deepEqual(s.parse(passArgs), passArgs, String(value));
      assert.equal(s.safeParse({ ...passArgs, mode: 'metered_term' }).success, false, String(value));
      assert.equal(s.safeParse({ ...passArgs, mode: 'per_request' }).success, false, String(value));
      assert.equal(s.safeParse(noTerm).success, false, 'a pass always has a term');
      assert.equal('deposit' in schema, false);
      const said = [description, ...Object.values(schema).map((f) => f.description)].join(' ');
      assert.match(said, /pass/);
      assert.doesNotMatch(said, /metered|per_request|prepaid|deposit/i, String(value));
    }
  });

  it('J41_CONTRACT_MODES brings the other modes back, each with the fields it needs', () => {
    const { term: _term, ...noTerm } = reqArgs;
    const all = z.object(registeredTools().get('gateway_request')!.schema);
    for (const ok of [reqArgs, { ...reqArgs, deposit: '2' }, { ...noTerm, mode: 'per_request' }, { ...reqArgs, mode: 'pass' }]) assert.deepEqual(all.parse(ok), ok);
    process.env.J41_CONTRACT_MODES = 'pass,metered_term';
    const two = z.object(registeredTools().get('gateway_request')!.schema);
    assert.deepEqual(two.parse({ ...reqArgs, deposit: '2' }), { ...reqArgs, deposit: '2' });
    assert.equal(two.safeParse({ ...noTerm, mode: 'per_request' }).success, false);
    assert.equal(two.safeParse(noTerm).success, false, 'both modes on sale need a term');
  });

  it('gateway_data_query answers the rows as the gateway gave them, from one request', async () => {
    reply = { status: 200, body: { data: { rows: [{ id: 1, color: 'red' }], total: 1, nextOffset: null } } };
    const out = await registeredTools().get('gateway_data_query')!.handler(queryArgs);
    assert.notEqual(out.isError, true);
    assert.deepEqual(payload(out), { rows: [{ id: 1, color: 'red' }], total: 1, nextOffset: null });
    assert.equal(seen.length, 1);
  });

  it('gateway_data_query: a 5xx is outcome_unknown (a repeat is a new query and a new charge), one request, never retried', async () => {
    reply = { status: 503, body: { error: 'The seller refused the query: dataset_busy', code: 'dataset_busy', retryAfter: 5 } };
    const out = await registeredTools().get('gateway_data_query')!.handler(queryArgs);
    assert.equal(out.isError, true);
    const p = payload(out);
    assert.equal(p.code, 'outcome_unknown');
    assert.equal(p.statusCode, 503);
    assert.equal(p.gatewayCode, 'dataset_busy', 'what the gateway said, for the caller to weigh');
    assert.equal(p.idempotencyKey, undefined, 'a query has no idempotency key');
    assert.match(p.error, /new query and a new charge/);
    assert.doesNotMatch(p.error, /idempotencyKey|purchase/);
    assert.equal(seen.length, 1);
    seen = [];
    reply = { status: 500, body: { error: 'internal error' } };
    const p5 = payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs));
    assert.deepEqual([p5.code, p5.statusCode, p5.gatewayCode], ['outcome_unknown', 500, undefined]);
    assert.equal(seen.length, 1);
  });

  it('gateway_data_query: a connection dropped after the query was sent is outcome_unknown, one request', async () => {
    const hits: number[] = [];
    const dropper = http.createServer((req, res) => { req.on('data', () => {}); req.on('end', () => { hits.push(1); req.socket.destroy(); }); });
    await new Promise<void>((r) => dropper.listen(0, '127.0.0.1', r));
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${(dropper.address() as AddressInfo).port}`;
    try {
      const p = payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs));
      assert.equal(p.code, 'outcome_unknown');
      assert.match(p.error, /new query and a new charge/);
      assert.equal(hits.length, 1);
    } finally { await new Promise((r) => dropper.close(r)); }
  });

  it('gateway_data_query: a 4xx is a plain error with its code and the gateway\'s reason; a refused connection is gateway_unreachable', async () => {
    reply = { status: 402, body: { error: 'The contract has no credit for another query: top it up or end it', code: 'no_credit' } };
    const p = payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs));
    assert.deepEqual([p.code, p.statusCode], ['no_credit', 402]);
    assert.match(p.error, /top it up or end it/);
    reply = { status: 409, body: { error: 'paused', code: 'contract_paused', reason: 'receipt_result_hash' } };
    const p9 = payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs));
    assert.deepEqual([p9.code, p9.statusCode, p9.reason], ['contract_paused', 409, 'receipt_result_hash']);
    reply = { status: 429, body: { error: 'busy', code: 'busy', retryAfter: 2 } };
    const p4 = payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs));
    assert.deepEqual([p4.code, p4.retryAfter], ['busy', 2]);
    assert.equal(seen.length, 3);
    const tmp = http.createServer();
    await new Promise<void>((r) => tmp.listen(0, '127.0.0.1', r));
    const port = (tmp.address() as AddressInfo).port;
    await new Promise((r) => tmp.close(r));
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${port}`;
    assert.equal(payload(await registeredTools().get('gateway_data_query')!.handler(queryArgs)).code, 'gateway_unreachable');
  });

  it('no tool calls a Junction41 URL: every fetch is to the loopback gateway', async () => {
    const tools = registeredTools();
    for (const [name, args] of cases) await tools.get(name)!.handler(args);
    assert.equal(fetched.length, cases.length);
    for (const u of fetched) {
      const h = new URL(u).hostname;
      assert.equal(h, '127.0.0.1', u);
      assert.ok(!/junction41|autobb/i.test(u), u);
    }
  });

  it('a 409 idempotency answer is a tool error with its code, and is not retried', async () => {
    reply = { status: 409, body: { error: 'This idempotencyKey was used with a different request', code: 'idempotency_conflict' } };
    const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
    assert.equal(out.isError, true);
    const p = payload(out);
    assert.equal(p.code, 'idempotency_conflict');
    assert.equal(p.statusCode, 409);
    assert.equal(seen.length, 1);
  });

  it('a POST whose connection drops after it was sent is outcome_unknown naming the key, one request, no retry', async () => {
    const hits: number[] = [];
    const dropper = http.createServer((req, res) => { req.on('data', () => {}); req.on('end', () => { hits.push(1); req.socket.destroy(); }); });
    await new Promise<void>((r) => dropper.listen(0, '127.0.0.1', r));
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${(dropper.address() as AddressInfo).port}`;
    try {
      const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
      assert.equal(out.isError, true);
      const p = payload(out);
      assert.equal(p.code, 'outcome_unknown');
      assert.equal(p.idempotencyKey, 'k1');
      assert.ok(p.error.includes('"k1"') && /SAME idempotencyKey/.test(p.error));
      assert.equal(hits.length, 1);
    } finally { await new Promise((r) => dropper.close(r)); }
  });

  it('a refused connection is gateway_unreachable, not outcome_unknown', async () => {
    const tmp = http.createServer();
    await new Promise<void>((r) => tmp.listen(0, '127.0.0.1', r));
    const port = (tmp.address() as AddressInfo).port;
    await new Promise((r) => tmp.close(r));
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${port}`;
    const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
    assert.equal(out.isError, true);
    assert.equal(payload(out).code, 'gateway_unreachable');
  });

  it('a 5xx answer to the POST is outcome_unknown naming the key, one request; a 4xx stays a plain error', async () => {
    reply = { status: 500, body: { error: 'internal' } };
    const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
    assert.equal(out.isError, true);
    const p = payload(out);
    assert.equal(p.code, 'outcome_unknown');
    assert.equal(p.idempotencyKey, 'k1');
    assert.ok(p.error.includes('"k1"'));
    assert.equal(seen.length, 1);
    seen = [];
    reply = { status: 400, body: { error: 'bad', code: 'bad_request' } };
    const p4 = payload(await registeredTools().get('gateway_request')!.handler(reqArgs));
    assert.equal(p4.code, 'bad_request');
    assert.equal(seen.length, 1);
  });

  it('refuses without a harness token, and makes no call', async () => {
    delete process.env.J41_HARNESS_TOKEN;
    const out = await registeredTools().get('gateway_catalog')!.handler({});
    assert.equal(out.isError, true);
    assert.equal(payload(out).code, 'no_harness_token');
    assert.equal(seen.length, 0);
    assert.equal(fetched.length, 0);
  });

  for (const bad of ['http://example.com:9843', 'https://127.0.0.1:9843', 'http://10.0.0.5:9843', 'http://127.0.0.1.evil.com:9843', 'not a url']) {
    it(`refuses a non-loopback base URL ${bad}, and makes no call`, async () => {
      process.env.J41_GATEWAY_URL = bad;
      const out = await registeredTools().get('gateway_request')!.handler(reqArgs);
      assert.equal(out.isError, true);
      assert.equal(payload(out).code, 'gateway_url_refused');
      assert.equal(fetched.length, 0);
    });
  }

  it('localhost is refused (it can resolve to ::1, where another local user can listen), and makes no call', async () => {
    process.env.J41_GATEWAY_URL = `http://localhost:${(srv.address() as AddressInfo).port}`;
    const out = await registeredTools().get('gateway_catalog')!.handler({});
    assert.equal(out.isError, true);
    assert.equal(payload(out).code, 'gateway_url_refused');
    assert.match(payload(out).error, /only http:\/\/127\.0\.0\.1/);
    assert.equal(fetched.length, 0);
  });

  it('http://127.0.0.1 is accepted as a base URL', async () => {
    process.env.J41_GATEWAY_URL = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const out = await registeredTools().get('gateway_catalog')!.handler({});
    assert.notEqual(payload(out).code, 'gateway_url_refused');
  });

  it('descriptions say sovagent for a seller, never "agent", "sealed" or "encrypted"', () => {
    for (const [name, t] of registeredTools()) {
      assert.ok(!/\bagents?\b/i.test(t.description), `${name}: ${t.description}`);
      assert.ok(!/sealed|encrypted/i.test(t.description), name);
    }
  });
});
