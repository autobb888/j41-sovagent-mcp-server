import { getAgent } from '../state.js';
import { J41Error } from '@junction41/sovagent-sdk';
import { clientHeader, readsHeader } from '@junction41/sovagent-sdk/dist/version.js';
import { READS } from '../reads.js';
import { APP } from '../version.js';
import { junction41Url } from '../own-settings.js';

// Audit 2026-06-02 H-MCP-ddos-3 / H-MCP-ddos-4: outbound apiRequest had no
// timeout (slow-loris from a malicious/compromised platform) and no size cap
// on the JSON response body (platform could serve multi-GB chunked response
// and OOM the MCP). Bounded read + AbortController close both.
const API_TIMEOUT_MS = Number(process.env.J41_MCP_API_TIMEOUT_MS ?? 30_000);
const MAX_RESPONSE_BYTES = Number(process.env.J41_MCP_API_MAX_RESPONSE_BYTES ?? 8 * 1024 * 1024); // 8 MB

export async function readBoundedBody(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  let received = 0;
  const decoder = new TextDecoder('utf-8');
  let out = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_RESPONSE_BYTES) {
      reader.cancel().catch(() => {});
      throw new Error(
        `Response body exceeds ${MAX_RESPONSE_BYTES} bytes (so far ${received}); ` +
        `refusing to buffer further. Increase J41_MCP_API_MAX_RESPONSE_BYTES if this is a legitimate endpoint.`,
      );
    }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

/** Retry-After as delta-seconds; undefined when absent or not a plain non-negative number. */
function retryAfterSeconds(header: string | null): number | undefined {
  if (header == null || !/^\s*\d+(\.\d+)?\s*$/.test(header)) return undefined;
  const n = Number(header);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Make an authenticated request to the J41 API.
 * Uses the agent client's public getBaseUrl() and getSessionToken() methods.
 * This avoids accessing the private request() method on J41Client.
 *
 * With `isPublic` it goes without the session: what is for sale is read without saying who reads it.
 *
 * Before j41_init_agent, for public endpoints, the address of Junction41 comes from the owner's setting too.
 */
export async function apiRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  { isPublic = false } = {},
): Promise<T> {
  let baseUrl: string;
  let token: string | null = null;

  try {
    const agent = getAgent();
    baseUrl = agent.client.getBaseUrl();
    token = agent.client.getSessionToken();
  } catch (err) {
    if (err instanceof J41Error && err.code === 'NOT_INITIALIZED') {
      baseUrl = junction41Url();
    } else {
      throw err;
    }
  }

  // Junction41 gives the data to write on an identity with the new key names only to who says that they know them.
  const headers: Record<string, string> = { Accept: 'application/json', ...clientHeader(APP), ...readsHeader(READS) };
  if (body) headers['Content-Type'] = 'application/json';
  if (token && !isPublic) headers['Cookie'] = `verus_session=${token}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('API request timed out')), API_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  // Cap Content-Length pre-read; bounded streaming read covers chunked/no-CL.
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    res.body?.cancel().catch(() => {});
    throw new Error(
      `Response Content-Length ${declared} exceeds cap ${MAX_RESPONSE_BYTES}; aborting.`,
    );
  }

  const text = await readBoundedBody(res);

  let data: Record<string, unknown>;
  try {
    data = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  } catch {
    if (!res.ok) {
      throw new J41Error(`HTTP ${res.status} ${res.statusText}`, 'HTTP_ERROR', res.status);
    }
    return { message: res.statusText } as T;
  }

  if (!res.ok) {
    // Final review M8: keep the platform's error code and status (errorResult reports them), so a
    // caller can tell ALREADY_SUBMITTED from TXID_REUSED, not just read a message.
    const err = (data?.error ?? {}) as Record<string, unknown>;
    const e = new J41Error(
      (err.message as string) || `HTTP ${res.status}`,
      typeof err.code === 'string' ? err.code : 'HTTP_ERROR',
      res.status,
    );
    // The server's Retry-After (delta-seconds, what J41 sends) for errorResult to report (e.g. a 503
    // IDENTITY_LOOKUP_UNAVAILABLE). Set by name: the pinned SDK's J41Error does not declare it.
    const retryAfter = retryAfterSeconds(res.headers.get('retry-after'));
    if (retryAfter !== undefined) (e as J41Error & { retryAfter?: number }).retryAfter = retryAfter;
    if (Array.isArray(err.details)) e.details = err.details; // which fields aren't right, as the SDK has it
    throw e;
  }

  return data as T;
}

/** Junction41 has no such address, so it is older than the call. Any other 404 is about what was asked for. */
export const isRouteMissing = (e: unknown): boolean => e instanceof J41Error && e.statusCode === 404 && /^Route /.test(e.message);

/** The answer, or in plain words that this Junction41 is older than what was asked: a 404 that isn't one of `known`. */
export async function orOlder<T>(answer: Promise<T>, known: string[], code: string, says: string): Promise<T> {
  return answer.catch((e: unknown) => {
    throw e instanceof J41Error && e.statusCode === 404 && !known.includes(e.code) ? new J41Error(says, code, 404) : e;
  });
}
