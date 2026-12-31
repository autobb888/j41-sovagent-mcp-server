import { createRequire } from 'node:module';
import { HireTextError, IdentityWriteError, J41Error, RegistrationTimeoutError } from '@junction41/sovagent-sdk';

/** Here a tool does that. */
const SIGN_IN = 'Your login has run out, or there was none: it holds for an hour. Call j41_authenticate, and repeat this.';

let sentences: Record<string, unknown> | undefined;
/** What to do about a code of Junction41, in a plain sentence: rules/api.json has one for each. Read when the first one is needed. */
function whatToDo(code: string): string | undefined {
  if (code === 'UNAUTHORIZED') return SIGN_IN;
  sentences ??= (createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/api.json') as { codes: Record<string, unknown> }).codes;
  return Object.hasOwn(sentences, code) ? String(sentences[code]) : undefined;
}
/** The refusals of this server say themselves what wasn't done and what helps. */
const isOwn = (message: string) => message.startsWith('Nothing was ');

/** Which fields Junction41 has something against, and what it says of each. */
export function wrongFields(err: unknown): { field: string; message: string }[] {
  const { details } = (err ?? {}) as { details?: unknown };
  return (Array.isArray(details) ? details : []).filter((d) => typeof d?.message === 'string' && d.path !== undefined)
    .map(({ path, message }) => ({ field: [path].flat().join('.'), message }));
}

/**
 * Shared error result builder for MCP tool handlers.
 * Extracts J41Error fields (code, statusCode) when available.
 * Never leaks stack traces — only the error message.
 */
/** 503 codes that mean "the answer is unknown, retry" (authenticity reads and verification). */
const AUTHENTICITY_UNAVAILABLE_CODES = ['IDENTITY_LOOKUP_UNAVAILABLE', 'VERIFICATION_UNAVAILABLE'];
/** The coins are there, and are being spent in a transaction that has no block yet. The message says so, for an update of a VerusID and for a payment. */
const COINS_WAIT = 'COINS_WAIT_FOR_BLOCK';
/** What an update of a VerusID says that finds nothing to pay its fee with, also behind a sentence of a tool. Of a new name that is no fault: Junction41 sends it its first coins. */
const NO_COINS = /\bNo spendable R-address UTXOs for fee\b/;
const FIRST_COINS = 'A new name gets its first coins within a minute or two after its registration. If this one is new, wait, and call this again.';

export function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const result: Record<string, unknown> = { error: message };

  if (err instanceof J41Error) {
    result.code = err.code;
    result.statusCode = err.statusCode;
    const says = isOwn(message) || 'command' in err ? undefined : whatToDo(err.code);
    if (says && says !== message) result.whatToDo = says;
    const details = wrongFields(err);
    if (details.length) result.details = details;
  }
  if (err instanceof HireTextError) result.code = err.code; // a signed text that can't be read, or a value that doesn't go into one
  const { code } = (err ?? {}) as { code?: unknown };
  if (err instanceof IdentityWriteError || code === COINS_WAIT || code === 'COINS_HOLD_MORE') result.code = code; // found before anything went out
  if (code === COINS_WAIT) result.retryable = true;
  if (NO_COINS.test(message)) result.whatToDo = FIRST_COINS;
  // A registration takes longer than a call can wait, or Junction41 has nothing left to pay for names with. It goes on by itself, and the same call finds it again.
  if (err instanceof RegistrationTimeoutError) {
    if (!err.waits) result.error = `The registration of ${err.identityName} isn't in a block yet.`;
    Object.assign(result, { code: 'REGISTRATION_GOES_ON', onboardId: err.onboardId, identity: err.identityName, ...(err.waits && { waits: err.waits }), whatToDo: 'It isn\'t lost: it goes on by itself. Later call j41_register_identity again with the same name and the same kind, and it goes on where it is.' });
  }
  if (err instanceof Error && Array.isArray((err as { names?: unknown }).names)) result.names = (err as { names?: unknown }).names; // of a registration for several kinds: why each was refused
  // Final review I5: what a newer SDK puts on a send that may have gone out, and the platform's
  // diagnostic detail. Read by name (the pinned SDK's J41Error does not declare them).
  const extra = (err && typeof err === 'object') ? err as { broadcastAmbiguous?: unknown; txid?: unknown; detail?: unknown; retryAfter?: unknown; command?: unknown; terms?: unknown; refused?: unknown; field?: unknown } : {};
  if (extra.broadcastAmbiguous === true) {
    result.broadcastAmbiguous = true;
    result.instruction = 'Do NOT send this payment again: it may have gone out. Check the txid with j41_get_tx_status.';
  }
  if (typeof extra.txid === 'string') result.txid = extra.txid;
  if (typeof extra.detail === 'string') result.detail = extra.detail;
  if (typeof extra.command === 'string') result.command = extra.command; // what does it instead, on a dispatcher
  if (typeof extra.field === 'string') result.field = extra.field; // which value isn't right
  if (extra.terms && typeof extra.terms === 'object') result.terms = extra.terms; // what a seller promises, to be read before an order
  if (Array.isArray(extra.refused)) result.refused = extra.refused; // who can't be hired, and why, when nobody can
  if (typeof extra.retryAfter === 'number' && Number.isFinite(extra.retryAfter)) result.retryAfter = extra.retryAfter;
  // Authenticity: "unknown, retry" (a name lookup or a signature check the platform's node could not answer).
  if (err instanceof J41Error && err.statusCode === 503 && AUTHENTICITY_UNAVAILABLE_CODES.includes(err.code)) {
    result.retryable = true;
    result.instruction = 'Temporarily unavailable: retry after retryAfter seconds, with backoff. This is not a low score and not "no record".';
  }

  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    isError: true,
  };
}
