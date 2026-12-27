// What this seller owes back for payments that came for nothing: for a hire that they said no to or that its buyer cancelled, or for one that was paid twice.
// What a dispute promised isn't among it. Nothing is sent from here: the person pays from their wallet, and says yes before a transaction is named as the refund.
import { J41Error } from '@junction41/sovagent-sdk';
import { coin, inFull, isNative, plainOr, type Asker } from '../ask-person.js';
import { toSats } from '../allowlist.js';
import { refundSeen, type RefundSeen } from '../refund-seen.js';
import { apiRequest } from './api-request.js';
import { askStep } from './ask-step.js';

/** One such payment, as Junction41 lists it. */
interface Leg {
  legId: string; jobId?: string | null; contractId?: string | null; buyerVerusId?: string | null; payAddress?: string | null; amount: number; currency: string; txid: string; claimId?: string | null;
  paymentsSeen?: { txid: string }[]; paymentAmbiguities?: { txid: string }[];
}
export interface Wanted { jobId?: string; legId?: string; after?: string }

const refuse = (why: string, code = 'VALIDATION_ERROR', status = 400) => new J41Error(`Nothing was reported: ${why}`, code, status);
const howMuch = ({ amount, currency }: Leg): string => `${inFull(toSats(Number(amount)))} ${isNative(currency) ? coin() : plainOr(currency)}`;
const seenOf = (leg: Leg): RefundSeen | undefined => refundSeen({ refundsSeen: leg.paymentsSeen, unclear: leg.paymentAmbiguities }).refundSeen;
/** The VerusID, and the address that paid only where nobody has said whose it is: whoever changed their keys may have lost the old ones to somebody. */
const payTo = (leg: Leg): string | null => leg.buyerVerusId ?? leg.payAddress ?? null;

async function pageOf(after?: string): Promise<{ legs: Leg[]; next: string | null }> {
  const { data, meta } = await apiRequest<{ data?: Leg[]; meta?: { nextCursor?: string | null } }>('GET', `/v1/me/stranded-refunds?limit=100${after === undefined ? '' : `&after=${encodeURIComponent(after)}`}`);
  if (!Array.isArray(data)) throw new J41Error('The list of what you owe back has another form.', 'RESPONSE_INVALID', 502);
  return { legs: data, next: meta?.nextCursor ?? null };
}
/** Of one hire, or one of them: the whole list is read for it. */
async function legsOf({ jobId, legId }: Wanted): Promise<Leg[]> {
  const found: Leg[] = [];
  for (let after: string | undefined; ;) {
    const { legs, next } = await pageOf(after);
    found.push(...legs.filter((leg) => (jobId === undefined || leg.jobId === jobId) && (legId === undefined || leg.legId === legId)));
    if (next === null || next === after) return found;
    after = next;
  }
}

function whatToDo(leg: Leg): string {
  if (leg.paymentsSeen?.length) return 'Don\'t pay: this is paid already. It is recorded by itself once the chain has confirmed it.';
  if (leg.paymentAmbiguities?.length) return 'Don\'t pay before this is clear. If you sent that transaction for this, name it here. If it was for something else, your person decides.';
  if (leg.claimId) return 'Don\'t pay it by hand: a dispatcher of yours has taken it, and would pay it a second time. It waits there for your person: `j41-dispatcher refunds list`. Only if that dispatcher is gone for good, they pay it by hand, to `payTo`.';
  if (!payTo(leg)) return 'Don\'t pay yet: it isn\'t known to whom this goes back.';
  return `Your person pays ${howMuch(leg)} to ${payTo(leg)} from their wallet, out of an address of your VerusID: a payment from anywhere else doesn't count. Once the chain has confirmed it, name its transaction here. This server sends nothing for it.`;
}
const NOTE = 'What a buyer paid stands here only once the chain has confirmed it. Don\'t pay it back before: it may never arrive. What you owe after a dispute isn\'t here: that says j41_get_dispute.';

/** What is owed, first what Junction41 has seen of it. `txid` of Junction41 is what the buyer paid, so it has another name here. */
export async function owedBackList(wanted: Wanted): Promise<object> {
  const { legs, next } = wanted.jobId === undefined && wanted.legId === undefined ? await pageOf(wanted.after) : { legs: await legsOf(wanted), next: null };
  const owed = legs.map(({ txid: paidWith, ...leg }) => {
    const all = { ...leg, txid: paidWith }, seen = seenOf(all);
    return { ...(seen && { refundSeen: seen }), whatToDo: whatToDo(all), payTo: payTo(all), ...leg, paidWith };
  });
  return { note: NOTE, owed, nextCursor: next };
}

/** Names the transaction that paid one of them back, after the person's yes. */
export async function nameRefund(asker: Asker, { legId, jobId }: Wanted & { legId: string }, named: string): Promise<unknown> {
  const txid = named.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txid)) throw refuse('a transaction is named by its 64 hex digits.', 'INVALID_TXID');
  const [leg] = await legsOf({ legId });
  if (!leg) throw refuse('Junction41 doesn\'t list this among what you owe. The buyer\'s payment isn\'t confirmed yet, or you have paid it back already: `payment.sellerRefund` of j41_get_job says which.', 'NOT_LISTED', 409);
  if (jobId !== undefined && leg.jobId !== jobId) throw refuse('this `legId` is of another hire.');
  if (txid === leg.txid.toLowerCase()) throw refuse('this transaction is what the buyer paid. Name the one that paid it back.', 'TXID_REUSED', 409);
  const others = (seenOf(leg)?.transactions ?? []).filter((seen) => seen.toLowerCase() !== txid);
  await askStep(asker, {
    nothing: 'Nothing was reported', ...(leg.buyerVerusId && { about: { is: 'The buyer', address: leg.buyerVerusId } }), elsewhere: `with \`j41-dispatcher refunds report ${leg.legId} ${txid}\`, or with a program that can ask you`,
    lines: [
      'Your AI wants to tell Junction41 that you have paid a buyer their money back. Have you?',
      `How much: ${howMuch(leg)}`, leg.jobId ? `The hire: ${plainOr(leg.jobId)}` : `The contract: ${plainOr(leg.contractId)}`, `The transaction: ${txid}`,
      ...(others.length ? [`Junction41 saw another one that could be it: ${others.map(plainOr).join(', ')}`] : []),
      'If you say yes: Junction41 looks it up on the chain, and counts it for this and for nothing else. Nothing is paid with it.',
    ],
  });
  return (await apiRequest<{ data: unknown }>('POST', '/v1/me/stranded-refunds/refund-txid', { legId: leg.legId, txid })).data;
}

/** A hire without a refund from a dispute can have a payment that is owed back all the same. Says how that is named, or what Junction41 said. */
export async function orItsLeg(jobId: string, said: unknown): Promise<never> {
  const legs = said instanceof J41Error && said.code === 'NO_REFUND_PENDING' ? await legsOf({ jobId }).catch(() => []) : [];
  if (!legs.length) throw said;
  throw refuse(`no dispute of this hire has a refund open. What you owe is a payment that came for nothing, and is named with \`legId\`: ${legs.map((leg) => leg.legId).join(', ')}.`, 'LEG_NEEDED', 409);
}
