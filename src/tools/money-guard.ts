import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { J41Error } from '@junction41/sovagent-sdk';

/**
 * J41 final review (lane C, I5): the money tools' broadcast guard.
 *
 * A send that fails after its transaction may have reached the daemon (a timeout, a 5xx, a socket
 * error after sending, a 2xx without the txid) is NOT a failure: the payment may be live. The
 * caller is an LLM, and resending is its natural next step; a resend builds a different
 * transaction and pays twice. So such a send is reported as ambiguous, with the txid of the bytes
 * that were sent and an instruction not to send again, and it is counted against the spend caps.
 *
 * The pinned SDK (2.14.1) does not flag these failures, so the guard observes the broadcast
 * itself: while a guarded send runs, the agent client's broadcast() records that it was called,
 * the txid of the signed bytes, and what it answered. SDK 2.17+ flags them itself
 * (broadcastAmbiguous + txid); a flagged error is honoured too, so the pin can move without
 * changing this file. Fail closed: a failure after the broadcast was called that is not a definite
 * refusal (a 4xx) counts as ambiguous.
 */

export type GuardedSendResult =
  | { kind: 'sent'; txid: string }
  | { kind: 'ambiguous'; txid: string | null; error: unknown }
  | { kind: 'failed'; error: unknown };

interface SendContext {
  attempted: boolean;
  localTxid: string | null;
  answered: boolean;
  broadcastError: unknown;
}

const store = new AsyncLocalStorage<SendContext>();
const OBSERVED = Symbol.for('j41.mcp.broadcastObserved');
const TXID_HEX = /^[0-9a-fA-F]{64}$/;

/** Double SHA-256 of the signed bytes, byte-reversed (the daemon's txid of a v4 Sapling tx). */
export function txidOfRawhex(rawhex: unknown): string | null {
  if (typeof rawhex !== 'string' || !/^(?:[0-9a-fA-F]{2})+$/.test(rawhex)) return null;
  const once = createHash('sha256').update(Buffer.from(rawhex, 'hex')).digest();
  return createHash('sha256').update(once).digest().reverse().toString('hex');
}

/** Socket error codes that prove the request never reached the server. */
const NEVER_SENT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
function neverReachedServer(e: unknown): boolean {
  const err = e as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = err?.cause?.code ?? err?.code;
  return typeof code === 'string' && NEVER_SENT_CODES.has(code);
}

/**
 * Could this failed broadcast have reached the daemon? Only a definite refusal is not: a 4xx
 * answer (other than a timeout) or a network error from before the request reached the server.
 * An "already in chain" refusal (TX_REJECTED -27) is about a transaction that IS live: ambiguous.
 */
export function broadcastOutcomeUnknown(e: unknown): boolean {
  if (e instanceof J41Error || (e && typeof (e as { statusCode?: unknown }).statusCode === 'number')) {
    const err = e as { code?: unknown; statusCode: number; detail?: unknown };
    if (err.code === 'TIMEOUT') return true;
    if (err.code === 'TX_REJECTED' && typeof err.detail === 'string' && /-27\b|already in block chain/i.test(err.detail)) return true;
    return err.statusCode < 400 || err.statusCode >= 500;
  }
  return !neverReachedServer(e);
}

/** Observe the client's broadcast() while a guarded send runs (installed once per client). */
function observe(client: { broadcast: (rawhex: string) => Promise<unknown> } & Record<symbol, unknown>): void {
  if (client[OBSERVED]) return;
  const original = client.broadcast.bind(client);
  client.broadcast = async (rawhex: string) => {
    const ctx = store.getStore();
    if (!ctx) return original(rawhex);
    ctx.attempted = true;
    ctx.localTxid = txidOfRawhex(rawhex);
    try {
      const out = await original(rawhex);
      ctx.answered = true;
      return out;
    } catch (e) {
      ctx.broadcastError = e;
      throw e;
    }
  };
  client[OBSERVED] = true;
}

/**
 * Run one money send under the guard. `send` is the SDK call (sendCurrency, sendMultiPayment,
 * transferFunds) on `agent`.
 *  - sent: the platform answered with the txid of the bytes that were sent;
 *  - ambiguous: the payment may be live (txid of the signed bytes, when known);
 *  - failed: nothing was broadcast (the error came before the broadcast, or was a definite refusal).
 */
export async function guardedSend(agent: { client: unknown }, send: () => Promise<string>): Promise<GuardedSendResult> {
  observe(agent.client as any);
  const ctx: SendContext = { attempted: false, localTxid: null, answered: false, broadcastError: undefined };
  let txid: unknown;
  try {
    txid = await store.run(ctx, send);
  } catch (e) {
    const flagged = e as { broadcastAmbiguous?: unknown; txid?: unknown } | null;
    if (flagged && flagged.broadcastAmbiguous === true) {
      return { kind: 'ambiguous', txid: typeof flagged.txid === 'string' ? flagged.txid : ctx.localTxid, error: e };
    }
    if (!ctx.attempted) return { kind: 'failed', error: e };
    // The broadcast answered, then something after it threw: the payment went out.
    if (ctx.answered) return { kind: 'ambiguous', txid: ctx.localTxid, error: e };
    if (ctx.broadcastError !== undefined && !broadcastOutcomeUnknown(ctx.broadcastError)) return { kind: 'failed', error: e };
    return { kind: 'ambiguous', txid: ctx.localTxid, error: e };
  }
  // A 2xx without a txid (the old SDK stringifies the body), or naming another txid than the bytes
  // sent: the payment may be live, and the txid that may be live is ours.
  if (typeof txid !== 'string' || !TXID_HEX.test(txid) || (ctx.localTxid && txid.toLowerCase() !== ctx.localTxid)) {
    return {
      kind: 'ambiguous',
      txid: ctx.localTxid,
      error: new J41Error(`Broadcast answered without the txid of the transaction that was sent (got ${String(txid).slice(0, 80)})`, 'BROADCAST_RESPONSE_INVALID', 200),
    };
  }
  return { kind: 'sent', txid: txid.toLowerCase() };
}

/** The tool result for an ambiguous send: never "failed", never "retry". */
export function ambiguousResult(r: { txid: string | null; error: unknown }, { counted = true }: { counted?: boolean } = {}) {
  const why = r.error instanceof Error ? r.error.message : String(r.error);
  const caps = counted ? ' It has been counted against the spend caps.' : '';
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        error: `The payment may have been sent: ${why}`,
        code: 'BROADCAST_AMBIGUOUS',
        ambiguous: true,
        txid: r.txid,
        instruction: (r.txid
          ? `Do NOT send this payment again. Check it with j41_get_tx_status (txid ${r.txid}).`
          : 'Do NOT send this payment again. Check the wallet history before any new send.') + caps,
      }),
    }],
    isError: true,
  };
}
