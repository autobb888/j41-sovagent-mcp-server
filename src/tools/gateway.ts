import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

/**
 * Gateway tools: a harness buys model access through the owner's local dispatcher (its /v1/harness/* API on
 * loopback), never through Junction41 directly. These tools can spend through the owner's gateway, so the base
 * URL must be loopback and a harness token must be set; each call is made once (no retry).
 *
 * Config (read at call time): J41_GATEWAY_URL (default http://127.0.0.1:9843), J41_HARNESS_TOKEN.
 */
const DEFAULT_GATEWAY_URL = 'http://127.0.0.1:9843';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 2 * 1024 * 1024;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: true };

const fail = (error: string, extra: Record<string, unknown> = {}): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error, ...extra }) }],
  isError: true,
});
const ok = (data: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });

/** The configured base URL, or a reason it is refused. Only http://127.0.0.1 (`localhost` can resolve to ::1, where another local user can listen). */
export function gatewayBase(): { base: string } | { refused: string } {
  const raw = (process.env.J41_GATEWAY_URL || DEFAULT_GATEWAY_URL).trim();
  let u: URL;
  try { u = new URL(raw); } catch { return { refused: 'J41_GATEWAY_URL is not a valid URL' }; }
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') {
    return { refused: 'J41_GATEWAY_URL must be only http://127.0.0.1 (not localhost: it can resolve to another address): these tools spend through the owner\'s gateway' };
  }
  return { base: `${u.protocol}//${u.host}` };
}

/** Connection errors that mean nothing was sent: the gateway was never reached. */
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

/** The request may have reached the gateway and been taken. Never tell the caller to start a new purchase. */
function outcomeUnknown(body: unknown, msg: string): ToolResult {
  const key = body && typeof body === 'object' ? (body as { idempotencyKey?: unknown }).idempotencyKey : undefined;
  return fail(
    `outcome unknown: the request may have been taken (${msg}). Do NOT send a new purchase with a new idempotencyKey. Re-send the same request with the SAME idempotencyKey${typeof key === 'string' ? ` "${key}"` : ''}: the gateway replays it safely.`,
    { code: 'outcome_unknown', ...(typeof key === 'string' ? { idempotencyKey: key } : {}) },
  );
}

async function gatewayCall(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ToolResult> {
  const token = (process.env.J41_HARNESS_TOKEN || '').trim();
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
    if (method === 'POST' && res.status >= 500) return outcomeUnknown(body, `gateway answered ${res.status}`);
    if (!res.ok) {
      const msg = json && typeof json.error === 'string' ? json.error : `gateway answered ${res.status}`;
      return fail(msg, { statusCode: res.status, ...(json && typeof json.code === 'string' ? { code: json.code } : {}) });
    }
    if (json === undefined) return fail('gateway answered something that is not JSON', { statusCode: res.status });
    return ok(json.data !== undefined ? json.data : json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const cause = err && typeof err === 'object' ? (err as { cause?: { code?: unknown } }).cause : undefined;
    const connectCode = cause && typeof cause.code === 'string' ? cause.code : '';
    if (method === 'POST' && !NOT_CONNECTED.has(connectCode)) {
      return outcomeUnknown(body, msg);
    }
    return fail(`gateway unreachable: ${msg}`, { code: 'gateway_unreachable' });
  } finally {
    clearTimeout(timer);
  }
}

export function registerGatewayTools(server: McpServer): void {
  server.tool(
    'gateway_catalog',
    'Search the listings your owner\'s local gateway can buy from. Each entry says which kind it is, its terms and price, and whether the gateway can buy it now (available). Answers only about this harness.',
    {
      q: z.string().max(200).optional().describe('Search text'),
      kind: z.enum(['model', 'data', 'compute', 'agent']).optional().describe('Only listings of this kind'),
    },
    async ({ q, kind }) => {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (kind) p.set('kind', kind);
      const qs = p.toString();
      return gatewayCall('GET', `/v1/harness/catalog${qs ? `?${qs}` : ''}`);
    },
  );

  server.tool(
    'gateway_request',
    'Ask the owner\'s gateway to buy from a listing. The answer is at once: refused, pending_approval (the owner decides) or in_progress. Always send an idempotencyKey; repeating it with the same request answers the same request, and with a different request it is an error (idempotency_conflict) that is not retried. Follow the outcome with gateway_request_status.',
    {
      idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).describe('Your own unique key for this purchase, 1-128 letters, digits, . : - _'),
      kind: z.enum(['model', 'data', 'compute', 'agent']).describe('The listing kind'),
      seller: z.string().describe('The sovagent or seller i-address, as in the catalog'),
      listingId: z.string().min(1).max(128).describe('The listing id from the catalog'),
      mode: z.enum(['per_request', 'metered_term', 'pass']).describe('How the contract is paid'),
      term: z.number().int().min(1).max(365).optional().describe('Days; required unless mode is per_request'),
      budget: z.string().describe('Positive amount the contract may spend'),
      deposit: z.string().optional().describe('Positive amount to deposit first'),
      purpose: z.string().optional().describe('Why you are buying; stays on the owner\'s machine'),
      alias: z.string().optional().describe('A name for this contract chain: lowercase letters, digits, . - _'),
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

  server.tool(
    'gateway_jobs',
    'Read a sovagent job through the gateway. Not available yet: the gateway answers not_available until a later stage.',
    { id: z.string().min(1).max(128).describe('The job id') },
    async ({ id }) => gatewayCall('GET', `/v1/harness/jobs/${encodeURIComponent(id)}`),
  );
}
