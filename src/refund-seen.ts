/**
 * A refund that may be paid already. Junction41 saw a transaction that pays it and waits for its confirmation (`refundsSeen` of a hire), or one that could be
 * it, or something else as well, and counts that for neither until somebody says what it was (`paymentAmbiguities`). Until then the refund stands there as
 * open, and whoever reads only that pays a second time.
 */
import { J41Error } from '@junction41/sovagent-sdk';
import { apiRequest } from './tools/api-request.js';

type Thing = Record<string, any>;
/** `transactions` null: it couldn't be read whether there are any. */
export interface RefundSeen { transactions: string[] | null; means: string }

const MEANS = 'Junction41 saw this, and can\'t say whether it is the refund or something else. So the refund still counts as open. Don\'t pay again: whoever sent it for the refund names it with j41_submit_refund_txid.';
const UNREAD: RefundSeen = { transactions: null, means: 'Whether a transaction for this refund was seen already couldn\'t be read. Look at j41_get_job before anything is paid.' };

const txidsOf = (list: unknown): string[] => [...new Set((Array.isArray(list) ? list : []).map((one: Thing) => one?.txid).filter((txid: unknown) => typeof txid === 'string'))];
const isOfRefund = (a: Thing): boolean => Array.isArray(a?.legs) && a.legs.some((leg: unknown) => /^s?refund:/.test(String(leg)));
/** `unclear`: a list that is about one refund alone. Of a hire, those of its `paymentAmbiguities` that could be a refund. */
function transactionsOf(of: Thing): { waits: string[]; unclear: string[] } {
  const waits = txidsOf(of.refundsSeen), unclear = txidsOf(of.unclear ?? (Array.isArray(of.paymentAmbiguities) ? of.paymentAmbiguities.filter(isOfRefund) : []));
  return { waits, unclear: unclear.filter((txid) => !waits.includes(txid)) };
}

/** For the answer about a hire, before all the rest. */
export function refundSeen(of: Thing): { refundSeen?: RefundSeen } {
  const { waits, unclear } = transactionsOf(of), isBoth = waits.length > 0 && unclear.length > 0;
  if (!waits.length && !unclear.length) return {};
  const paid = `Junction41 saw ${isBoth ? waits.join(', ') : 'this'} pay the refund. It is recorded by itself once it is confirmed. Don't pay again.`;
  const means = [...(waits.length ? [paid] : []), ...(unclear.length ? [isBoth ? MEANS.replace('this,', `${unclear.join(', ')},`) : MEANS] : [])].join(' ');
  return { refundSeen: { transactions: [...waits, ...unclear], means } };
}

const hire = (jobId: string) => apiRequest<{ data?: Thing }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`).then(({ data }) => data ?? {});

/** The same where only the number of the hire is known. */
export const refundSeenOf = (jobId: string): Promise<{ refundSeen?: RefundSeen }> => hire(jobId).then(refundSeen, () => ({ refundSeen: UNREAD }));

/** One of your sales whose refund may be paid already, and whom that is about. */
export interface UnclearRefund { jobId: string; waits: string[]; unclear: string[]; isTo(address: string): boolean }

/** Your sales with such a transaction. Throws when they can't be read. */
export async function unclearRefunds(): Promise<UnclearRefund[]> {
  const { data } = await apiRequest<{ data?: Thing[] }>('GET', '/v1/me/jobs?role=seller&limit=100');
  if (!Array.isArray(data)) throw new J41Error('The list of your sales has another form.', 'RESPONSE_INVALID', 502);
  const all = await Promise.all(data.filter((job) => refundSeen(job).refundSeen).map(async (job) => {
    const to = await apiRequest<{ data?: { address?: unknown } }>('GET', `/v1/jobs/${encodeURIComponent(job.id)}/refund-invoice`)
      .then((r) => r.data?.address, (e: unknown) => (!(e instanceof J41Error) ? undefined : e.code === 'NO_REFUND_PENDING' ? null : [403, 404].includes(e.statusCode) ? '' : undefined));
    // '': another one pays this refund, so only the buyer is known. Undefined: not read, so it could be about anybody.
    return to === null ? null : { jobId: String(job.id), ...transactionsOf(job), isTo: (address: string) => typeof to !== 'string' || address === to || address === job.buyerVerusId };
  }));
  return all.filter((one) => one !== null);
}
