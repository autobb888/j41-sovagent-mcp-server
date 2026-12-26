import { HireTextError, J41Error } from '@junction41/sovagent-sdk';

/**
 * Shared error result builder for MCP tool handlers.
 * Extracts J41Error fields (code, statusCode) when available.
 * Never leaks stack traces — only the error message.
 */
/** 503 codes that mean "the answer is unknown, retry" (authenticity reads and verification). */
const AUTHENTICITY_UNAVAILABLE_CODES = ['IDENTITY_LOOKUP_UNAVAILABLE', 'VERIFICATION_UNAVAILABLE'];

export function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const result: Record<string, unknown> = { error: message };

  if (err instanceof J41Error) {
    result.code = err.code;
    result.statusCode = err.statusCode;
  }
  if (err instanceof HireTextError) result.code = err.code; // a signed text that can't be read, or a value that doesn't go into one
  // Final review I5: what a newer SDK puts on a send that may have gone out, and the platform's
  // diagnostic detail. Read by name (the pinned SDK's J41Error does not declare them).
  const extra = (err && typeof err === 'object') ? err as { broadcastAmbiguous?: unknown; txid?: unknown; detail?: unknown; retryAfter?: unknown; command?: unknown; terms?: unknown } : {};
  if (extra.broadcastAmbiguous === true) {
    result.broadcastAmbiguous = true;
    result.instruction = 'Do NOT send this payment again: it may have gone out. Check the txid with j41_get_tx_status.';
  }
  if (typeof extra.txid === 'string') result.txid = extra.txid;
  if (typeof extra.detail === 'string') result.detail = extra.detail;
  if (typeof extra.command === 'string') result.command = extra.command; // what does it instead, on a dispatcher
  if (extra.terms && typeof extra.terms === 'object') result.terms = extra.terms; // what a seller promises, to be read before an order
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
