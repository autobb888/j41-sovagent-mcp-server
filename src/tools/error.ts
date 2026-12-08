import { J41Error } from '@junction41/sovagent-sdk';

/**
 * Shared error result builder for MCP tool handlers.
 * Extracts J41Error fields (code, statusCode) when available.
 * Never leaks stack traces — only the error message.
 */
export function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const result: Record<string, unknown> = { error: message };

  if (err instanceof J41Error) {
    result.code = err.code;
    result.statusCode = err.statusCode;
  }
  // Final review I5: what a newer SDK puts on a send that may have gone out, and the platform's
  // diagnostic detail. Read by name (the pinned SDK's J41Error does not declare them).
  const extra = (err && typeof err === 'object') ? err as { broadcastAmbiguous?: unknown; txid?: unknown; detail?: unknown } : {};
  if (extra.broadcastAmbiguous === true) {
    result.broadcastAmbiguous = true;
    result.instruction = 'Do NOT send this payment again: it may have gone out. Check the txid with j41_get_tx_status.';
  }
  if (typeof extra.txid === 'string') result.txid = extra.txid;
  if (typeof extra.detail === 'string') result.detail = extra.detail;

  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    isError: true,
  };
}
