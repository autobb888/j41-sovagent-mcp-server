/**
 * A hire once more, right before a payment for it. Since the person said yes its seller can have said no, or it is over, or Junction41 names another address
 * or another price. Money that is sent all the same has to come back, and somebody has to send it.
 */
import { feeOf, hireOf, isOver, toSats, type ActiveJobEntry } from './allowlist.js';
import { getIdentityInfo } from './state.js';
import { apiRequest } from './tools/api-request.js';

type Thing = Record<string, any>;
/** Why nothing is paid. `declined`: Junction41's reason of the seller, and what they wrote. */
export interface NotPaid { reason: string; declined?: Thing }
/** The hire as Junction41 has it, or why that isn't known. */
export type HireNow = { job: Thing } | { unread: string };
/**
 * An output that is for a hire. `list`: all entries of that hire. `own`: the address stands on the owner's list too. `isMixed`: something went to the same
 * address from here for another hire, and Junction41 may have counted it for this one.
 */
export interface ForHire { entry: ActiveJobEntry; sats: number; list: ActiveJobEntry[]; own: boolean; isMixed: boolean }

/** The entry of Junction41's part. */
export const isFee = (e: ActiveJobEntry): boolean => e.jobId !== hireOf(e.jobId);
const sent = (e: ActiveJobEntry): number => toSats(e.sent ?? 0);

export async function hireNow(jobId: string): Promise<HireNow> {
  const unread = { unread: `Junction41 couldn't be asked about the hire ${jobId} now` };
  try {
    const { data } = await apiRequest<{ data?: Thing }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
    // A stranger, for one when the login has run out, gets it without its payment.
    return typeof data?.status === 'string' && data.payment && Number.isFinite(Number(data.amount ?? NaN)) ? { job: data } : unread;
  } catch (err) {
    const { statusCode, code } = err as { statusCode?: unknown; code?: unknown };
    return statusCode === 404 && code === 'NOT_FOUND' ? { unread: `Junction41 doesn't know the hire ${jobId}` } : unread;
  }
}

/** A seller who picks who can order has taken it. */
export const isTaken = (now: HireNow): boolean => 'job' in now && !['requested', 'cancelled'].includes(now.job.status);

/** Its payment isn't in a block yet, and Junction41 holds the hire up until it is. The reason alone can be left over from before. */
const isHeld = (job: Thing): boolean => job.status === 'paused' && job.pauseReason === 'PAYMENT_NOT_MINED';

/** What speaks against any payment for it. An order of data says until when it can be paid: in its extra day its state is `cancelled` already. */
function state(job: Thing, jobId: string): string | null {
  if (job.declined) return `the seller said no to the hire ${jobId}`;
  if (isHeld(job)) return `the hire ${jobId} waits until its payment is in a block, and takes no other one before`;
  if (job.sale ? job.sale.payUntil : !isOver(job) && job.status !== 'disputed') return null;
  if (job.sale?.stage === 'hired') return `the seller of the order ${jobId} hasn't stored the data yet, so there is nothing to pay`;
  if (job.status === 'cancelled') return `the hire ${jobId} is cancelled`;
  if (job.status === 'disputed') return `the hire ${jobId} is in dispute, and takes no payment meanwhile`;
  return `the hire ${jobId} takes no payment any more (${job.sale?.stage ?? job.status})`;
}

/** What differs from the yes, of one part of the hire. */
function another({ payment, ...job }: Thing, e: ActiveJobEntry, jobId: string): string | null {
  const to = isFee(e) ? payment.platformFeeAddress : payment.address;
  if (typeof to !== 'string' || !to) return `Junction41 can't say now where the hire ${jobId} is paid`;
  if (to !== e.address) return `for the hire ${jobId} Junction41 names ${to} now, and you said yes to ${e.address}`;
  // The job's own amount grows with each paid extension; `hire.amount` stays.
  const hired = Number(job.hire?.amount ?? job.amount), agreed = e.price ?? e.amount;
  const isKnown = agreed !== undefined && (e.price !== undefined || !e.raised?.length) && (job.hire?.amount !== undefined || !e.raised?.length);
  if (isKnown && toSats(isFee(e) ? feeOf(hired) : hired) !== toSats(agreed)) return `the hire ${jobId} costs ${hired} now by Junction41, and you said yes to another price`;
  const fee = Number(payment.feeAmount ?? feeOf(Number(job.amount)));
  // Junction41 rounds a half satoshi, and this server a started one.
  return Math.abs(toSats(fee) - toSats(feeOf(Number(job.amount)))) <= 1 ? null : `Junction41 takes ${fee} for the hire ${jobId} now, and you said yes to 5%`;
}

/** The transaction with which this part was paid from elsewhere, for one with a phone. What went from here is noted in the entry. */
function paidWith({ payment, ...job }: Thing, { entry: e, sats, own, isMixed }: ForHire, jobId: string): string | null {
  if (own || isMixed || e.amount === undefined) return null;
  const part = (amount: unknown) => toSats(isFee(e) ? feeOf(Number(amount)) : Number(amount));
  const txid = payment.hireDead || job.status === 'failed' ? null : isFee(e) ? payment.platformFeeTxid : payment.txid;
  const seen = (Array.isArray(job.paymentsSeen) ? job.paymentsSeen : []).find((p: Thing) => p?.leg === `hire:${jobId}` && p.side === (isFee(e) ? 'fee' : 'labour'))?.txid;
  const paid = txid ? part(job.amount) : seen ? part(job.hire?.amount ?? job.amount) : 0;
  return paid > sent(e) && sats > toSats(e.amount) - paid ? String(txid || seen) : null;
}

/** Why this output isn't paid now; null: nothing speaks against it. */
export function whyNotPaid(now: HireNow, output: ForHire): NotPaid | null {
  const { entry, list } = output, jobId = hireOf(entry.jobId);
  const no = (why: string, then = '', declined?: Thing): NotPaid => ({ reason: `BLOCKED: ${why}. Nothing${list.some(sent) ? ' more' : ''} was paid.${then}`, ...(declined && { declined }) });
  if ('unread' in now) return no(now.unread, ' Try it again later. If it stays like this, log in again with j41_authenticate.');
  const { job } = now, { payment } = job;
  // The dispatcher notes a buyer here, for money that goes back to them: that is owed just because the hire is over.
  if (entry.amount === undefined && job.buyerVerusId !== getIdentityInfo()?.iAddress) return null;
  const over = state(job, jobId);
  if (over) return no(over, job.declined ? ' `declined` says why.' : isHeld(job) ? ' Wait: it goes on by itself then.' : '', job.declined ?? undefined);
  const isDone = (e: ActiveJobEntry) => sent(e) > 0 || Boolean(isFee(e) ? payment.platformFeeTxid : payment.txid);
  const paid = paidWith(job, output, jobId);
  if (paid) return no(`this part of the hire ${jobId} is paid already, with ${paid}`);
  // Also the part that is still to come: a fee is lost if the seller can't be paid after it.
  for (const e of [entry, ...list.filter((e) => e !== entry && !isDone(e))]) {
    const differs = another(job, e, jobId);
    if (differs) return no(differs, ' Look at it with j41_get_job.');
  }
  return null;
}
