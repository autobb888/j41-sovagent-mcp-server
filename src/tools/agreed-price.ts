// A price that comes after the hire: an extension, or a rework that costs something. The caller names it, Junction41's
// figure has to be the same, and only then may the hire's addresses get that much more.
import { randomUUID } from 'node:crypto';
import { J41Error } from '@junction41/sovagent-sdk';
import { lowerHire, raiseHire, toSats } from '../allowlist.js';
import { broadcastOutcomeUnknown } from './money-guard.js';

/** The price, when the caller named the one that Junction41 has. Throws otherwise: nothing was accepted. */
export function agreedPrice(what: string, parameter: string, asked: unknown, named: number | undefined): number {
  const price = asked === null || asked === undefined ? 0 : Number(asked);
  if (!Number.isFinite(price) || price < 0) throw new J41Error(`Nothing was accepted: Junction41 names no readable price for ${what}.`, 'PRICE_UNREADABLE', 502);
  if (toSats(price) !== toSats(named ?? 0)) {
    throw new J41Error(
      `Nothing was accepted: ${what} costs ${price}, plus the 5% platform fee if you are the one who pays, and you named ${named ?? 'no price'}. If you agree to ${price}, call this again with ${parameter}: ${price}.`,
      'PRICE_NOT_AGREED', 409,
    );
  }
  return price;
}

/**
 * Raise what the hire's addresses may get, then ask Junction41. A clear refusal takes it back. A lost answer doesn't: it may
 * have been accepted, and then it has to be paid. The same `key` never counts twice, so asking again is safe.
 */
export async function withRaisedHire<T>(jobId: string, key: string | null, price: number, ask: () => Promise<T>): Promise<T> {
  const id = key ?? `asked-${randomUUID()}`;
  const raised = price > 0 && raiseHire(undefined, jobId, id, price);
  try {
    return await ask();
  } catch (err) {
    if (raised && !broadcastOutcomeUnknown(err)) lowerHire(undefined, jobId, id, price);
    throw err;
  }
}
