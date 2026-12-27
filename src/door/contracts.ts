import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { NOT_CONNECTED, doorToken, gatewayBase } from './settings.js';

/**
 * Contracts (model access or data for a time), bought through the owner's dispatcher as everything here. They are registered only where the owner's
 * settings name what is sold (J41_CONTRACT_MODES): Junction41 sells none today. Each call is made once and never repeated.
 *
 * A data contract is bought on one dataset (gateway_request, kind data with its datasetId) and queried with gateway_data_query. A query has no
 * idempotency key: after a 5xx, or a failure once it was sent, it is outcome_unknown, and a repeat is a new query and a new charge.
 */
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 2 * 1024 * 1024;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: true };

const MODES = {
  pass: 'pass: one set price for a number of days',
  metered_term: 'metered_term: a deposit that each call draws down, for a number of days',
  per_request: 'per_request: a deposit that each call draws down, with no end date',
};
type Mode = keyof typeof MODES;

/** The contract modes on sale: the list Junction41 and the dispatcher read too. Unknown names are ignored; none named is none sold. */
export function soldModes(): Mode[] {
  const named = (process.env.J41_CONTRACT_MODES ?? '').split(',').map((s) => s.trim());
  return (Object.keys(MODES) as Mode[]).filter((m) => named.includes(m));
}

const fail = (error: string, extra: Record<string, unknown> = {}): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error, ...extra }) }],
  isError: true,
});
/** The dispatcher says nothing of warnings with a contract yet. An AI that names its seller has to know that it isn't "none". */
const NOT_SAID = 'Your dispatcher doesn\'t say here whether Junction41 warns about the seller, so it isn\'t known. Don\'t say that there is no warning.';
const namesOne = (is: any): boolean => (Array.isArray(is) ? is.some(namesOne) : typeof is?.seller === 'string' && !Object.hasOwn(is, 'warning'));
const ok = (data: unknown): ToolResult => ({ content: [data, ...(namesOne(data) ? [{ warningMeans: NOT_SAID }] : [])].map((is) => ({ type: 'text', text: JSON.stringify(is, null, 2) })) });

/** What the gateway said with a 5xx, for an outcome_unknown answer: its status, code and Retry-After, when it gave them. */
type Said = { statusCode?: number; gatewayCode?: string; retryAfter?: number };
type Unknown = (body: unknown, msg: string, said: Said) => ToolResult;

/** The request may have reached the gateway and been taken. Never tell the caller to start a new purchase. */
function outcomeUnknown(body: unknown, msg: string): ToolResult {
  const key = body && typeof body === 'object' ? (body as { idempotencyKey?: unknown }).idempotencyKey : undefined;
  return fail(
    `outcome unknown: the request may have been taken (${msg}). Do NOT send a new purchase with a new idempotencyKey. Re-send the same request with the SAME idempotencyKey${typeof key === 'string' ? ` "${key}"` : ''}: the gateway replays it safely.`,
    { code: 'outcome_unknown', ...(typeof key === 'string' ? { idempotencyKey: key } : {}) },
  );
}

/**
 * 2B Task 5: a query may have been answered and charged. It has no idempotency key to replay it by: a repeat is a new
 * query and a new charge, so the caller reads the balance first.
 */
const queryOutcomeUnknown: Unknown = (_body, msg, said) => fail(
  `outcome unknown: the query may have been answered and charged (${msg}). A repeat is a new query and a new charge: read the contract's balance with gateway_contracts before you query again.`,
  { code: 'outcome_unknown', ...said },
);

/** A small piece of the gateway's error answer that is safe to pass on: its reason and Retry-After. */
function saidOf(json: any): { reason?: string; retryAfter?: number } {
  if (!json || typeof json !== 'object') return {};
  return {
    ...(typeof json.reason === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(json.reason) ? { reason: json.reason } : {}),
    ...(Number.isInteger(json.retryAfter) && json.retryAfter > 0 ? { retryAfter: json.retryAfter } : {}),
  };
}

async function gatewayCall(method: 'GET' | 'POST', path: string, body?: unknown, unknown: Unknown = (b, m) => outcomeUnknown(b, m)): Promise<ToolResult> {
  const token = doorToken();
  if (!token) return fail('J41_HARNESS_TOKEN is not set: the gateway tools need a harness token', { code: 'no_harness_token' });
  const b = gatewayBase();
  if ('refused' in b) return fail(b.refused, { code: 'gateway_url_refused' });

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    // One attempt only: a request can spend, so a failed answer is never retried here.
    const res = await fetch(`${b.base}${path}`, {
      method,
      redirect: 'error',
      signal: ac.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = (await res.text()).slice(0, MAX_BYTES);
    let json: any;
    try { json = text ? JSON.parse(text) : {}; } catch { json = undefined; }
    if (method === 'POST' && res.status >= 500) {
      const { retryAfter } = saidOf(json);
      return unknown(body, `gateway answered ${res.status}`, {
        statusCode: res.status, ...(json && typeof json.code === 'string' ? { gatewayCode: json.code } : {}), ...(retryAfter ? { retryAfter } : {}),
      });
    }
    if (!res.ok) {
      const msg = json && typeof json.error === 'string' ? json.error : `gateway answered ${res.status}`;
      return fail(msg, { statusCode: res.status, ...(json && typeof json.code === 'string' ? { code: json.code } : {}), ...saidOf(json) });
    }
    if (json === undefined) return fail('gateway answered something that is not JSON', { statusCode: res.status });
    return ok(json.data !== undefined ? json.data : json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const cause = err && typeof err === 'object' ? (err as { cause?: { code?: unknown } }).cause : undefined;
    const connectCode = cause && typeof cause.code === 'string' ? cause.code : '';
    if (method === 'POST' && !NOT_CONNECTED.has(connectCode)) {
      return unknown(body, msg, {});
    }
    return fail(`gateway unreachable: ${msg}`, { code: 'gateway_unreachable' });
  } finally {
    clearTimeout(timer);
  }
}

export function registerContractTools(server: McpServer, sold: Mode[]): void {
  const [first, ...more] = sold;
  const term = z.number().int().min(1).max(365);
  server.tool(
    'gateway_request',
    'Ask the owner\'s dispatcher to buy a contract. The answer is at once: refused, pending_approval (the owner decides) or in_progress. Always send an idempotencyKey; repeating it with the same request answers the same request, and with a different request it is an error (idempotency_conflict) that is not retried. Follow the outcome with gateway_request_status.',
    {
      idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).describe('Your own unique key for this purchase, 1-128 letters, digits, . : - _'),
      kind: z.enum(['model', 'data', 'compute', 'agent']).describe('The listing kind'),
      seller: z.string().describe('The sovagent or seller i-address, as in the catalog'),
      listingId: z.string().min(1).max(128).describe('The listing id from the catalog'),
      mode: z.enum([first, ...more]).describe(`How the contract is paid. ${sold.map((m) => MODES[m]).join('; ')}`),
      term: sold.includes('per_request')
        ? term.optional().describe('Days, one of the terms in the catalog entry; required unless mode is per_request')
        : term.describe('Days, one of the terms in the catalog entry'),
      budget: z.string().describe('Positive amount the contract may spend'),
      ...(sold.some((m) => m !== 'pass') ? { deposit: z.string().optional().describe('Positive amount to deposit first; not for a pass') } : {}),
      purpose: z.string().optional().describe('Why you are buying; stays on the owner\'s machine'),
      alias: z.string().optional().describe('A name for this contract chain: lowercase letters, digits, . - _'),
      datasetId: z.string().regex(/^[a-z0-9-]{1,48}$/).optional().describe('kind data only, and then required: the dataset to buy, as in the catalog (datasetId)'),
    },
    async (args) => gatewayCall('POST', '/v1/harness/requests', args),
  );

  server.tool(
    'gateway_request_status',
    'Read one of your purchase requests: its state, the owner\'s decision and any reason.',
    { requestId: z.string().min(1).max(128).describe('The requestId gateway_request answered') },
    async ({ requestId }) => gatewayCall('GET', `/v1/harness/requests/${encodeURIComponent(requestId)}`),
  );

  server.tool(
    'gateway_contracts',
    'List your contracts with the gateway, or read one when an id is given: state, budget, balance and whether it is low or paused.',
    { id: z.string().min(1).max(128).optional().describe('A contract id (local or Junction41); omit to list all') },
    async ({ id }) => {
      if (id) return gatewayCall('GET', `/v1/harness/contracts/${encodeURIComponent(id)}`);
      return gatewayCall('GET', '/v1/harness/contracts');
    },
  );

  const scalar = z.union([z.string().max(256), z.number(), z.boolean()]);
  server.tool(
    'gateway_data_query',
    'Query one of your data contracts through the owner\'s gateway: the rows of its dataset where every condition holds, matching q, from offset. A query runs on the contract\'s own dataset and names none. Each call is a new query and a new charge (on a pass, one more of the day\'s queries), sent once and never retried: when the outcome is unknown, read the balance with gateway_contracts before you query again. no_credit (402, a prepaid contract only): top the contract up or end it; contract_paused (409): the owner decides how it goes on.',
    {
      contractId: z.string().min(1).max(128).describe('Your data contract\'s id (local or Junction41), from gateway_contracts'),
      where: z.array(z.object({
        field: z.string().min(1).max(64).describe('A field the dataset declares'),
        op: z.enum(['eq', 'in', 'gte', 'lte', 'contains']).describe('eq, in (a list), gte and lte (a number field), contains (a text field)'),
        value: z.union([scalar, z.array(scalar).min(1).max(32)]).describe('The value; a list of 1 to 32 for in'),
      })).max(8).optional().describe('Up to 8 conditions, all of which must hold'),
      q: z.string().max(200).optional().describe('Text to search for'),
      offset: z.number().int().min(0).optional().describe('The first row to answer (from nextOffset); default 0'),
    },
    async ({ contractId, ...query }) => gatewayCall('POST', `/v1/harness/contracts/${encodeURIComponent(contractId)}/query`, query, queryOutcomeUnknown),
  );
}
