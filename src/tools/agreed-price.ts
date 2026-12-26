// A price that comes after the hire: an extension, or a rework that costs something. The caller names it, Junction41's
// figure has to be the same, the person says yes to it unless the seller stands on the owner's list, and only then may the hire's
// addresses get that much more.
import { randomUUID } from 'node:crypto';
import { J41Error } from '@junction41/sovagent-sdk';
import { feeOf, loadAllowlist, lowerHire, raiseHire, toSats } from '../allowlist.js';
import { askPerson, coin, inFull, plainOr, readableAmount, who, type Asker } from '../ask-person.js';
import { payeeOf } from '../payee.js';
import { isOwnersEntry } from '../spend-gate.js';
import { getAgent, getIdentityInfo } from '../state.js';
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

/** What costs more, for the question: what it is, and the words that came with it. */
export interface More { what: string; words?: [whose: string, text: unknown] }

/** False: this side is the seller's, which pays nothing. True: it pays, and that is agreed to. Throws without a yes. */
async function payerAgrees(asker: Asker, jobId: string, price: number, { what, words }: More): Promise<boolean> {
  const job = await getAgent().client.getJob(jobId) as unknown as { sellerVerusId?: string; description?: unknown };
  if (job.sellerVerusId && job.sellerVerusId === getIdentityInfo()?.iAddress) return false;
  // Whom this server hired, before what Junction41 says now.
  const seller = loadAllowlist().active_jobs.find((e) => e.jobId === jobId)?.seller ?? String(job.sellerVerusId);
  if (isOwnersEntry(seller)) return true;

  const nothing = 'Nothing was accepted';
  const payee = await payeeOf(seller, nothing);
  const sats = readableAmount(price, nothing), fee = toSats(feeOf(price));
  await askPerson(asker, {
    nothing, unlisted: [payee],
    lines: [
      `Your AI wants to pay more for a hire that is running: ${what}.`, '',
      `Who gets it: ${who(payee)}`,
      `How much more: ${inFull(sats)} ${coin()}, and Junction41's fee of ${inFull(fee)} ${coin()}`,
      `In all: ${inFull(sats + fee)} ${coin()} more. Your yes covers its payment, and nothing above it.`,
      `The hire: ${plainOr(jobId)}`,
    ],
    words: [['What was ordered, as Junction41 shows it', job.description], ...(words ? [words] : [])],
  });
  return true;
}

/**
 * Have the person say yes to the price, raise what the hire's addresses may get, then ask Junction41 (`accept`, which also signs).
 * A clear refusal of it takes the raise back. A lost answer doesn't: it may have been accepted, and then it has to be paid. The
 * same `key` never counts twice, so accepting again is safe.
 */
export async function withRaisedHire<T>(asker: Asker, jobId: string, key: string | null, price: number, more: More, accept: () => Promise<T>): Promise<T> {
  const id = key ?? `asked-${randomUUID()}`;
  const raised = price > 0 && await payerAgrees(asker, jobId, price, more) && raiseHire(undefined, jobId, id, price);
  try {
    return await accept();
  } catch (err) {
    if (raised && !broadcastOutcomeUnknown(err)) lowerHire(undefined, jobId, id, price);
    throw err;
  }
}
