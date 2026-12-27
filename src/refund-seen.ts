/**
 * A refund that may be paid already. Junction41 saw a transaction that could be it, or something else as well, and counts it for neither until somebody says
 * what it was: `paymentAmbiguities` of a hire. Until then the refund stands there as open, and whoever reads only that pays a second time.
 */
import { J41Error } from '@junction41/sovagent-sdk';
import { apiRequest } from './tools/api-request.js';

type Thing = Record<string, any>;
/** `transactions` null: it couldn't be read whether there are any. */
export interface RefundSeen { transactions: string[] | null; means: string }

const MEANS = 'Junction41 saw this, and can\'t say whether it is the refund of this hire or something else. So the refund still counts as open. Don\'t pay again: whoever sent it for the refund names it with j41_submit_refund_txid.';
const UNREAD: RefundSeen = { transactions: null, means: 'Whether a transaction for this refund was seen already couldn\'t be read. Look at j41_get_job before anything is paid.' };

const transactionsOf = (job: Thing): string[] => (Array.isArray(job.paymentAmbiguities) ? job.paymentAmbiguities : [])
  .filter((a: Thing) => typeof a?.txid === 'string' && Array.isArray(a.legs) && a.legs.some((leg: unknown) => /^s?refund:/.test(String(leg))))
  .map((a: Thing) => a.txid);

/** For the answer about a hire, before all the rest. */
export function refundSeen(job: Thing): { refundSeen?: RefundSeen } {
  const transactions = transactionsOf(job);
  return transactions.length ? { refundSeen: { transactions, means: MEANS } } : {};
}

const hire = (jobId: string) => apiRequest<{ data?: Thing }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`).then(({ data }) => data ?? {});

/** The same where only the number of the hire is known. */
export const refundSeenOf = (jobId: string): Promise<{ refundSeen?: RefundSeen }> => hire(jobId).then(refundSeen, () => ({ refundSeen: UNREAD }));

/** One of your sales whose refund may be paid already, and whom that is about. */
export interface UnclearRefund { jobId: string; transactions: string[]; isTo(address: string): boolean }

/** Your sales with such a transaction. Throws when they can't be read. */
export async function unclearRefunds(): Promise<UnclearRefund[]> {
  const { data } = await apiRequest<{ data?: Thing[] }>('GET', '/v1/me/jobs?role=seller&limit=100');
  if (!Array.isArray(data)) throw new J41Error('The list of your sales has another form.', 'RESPONSE_INVALID', 502);
  const all = await Promise.all(data.filter((job) => transactionsOf(job).length).map(async (job) => {
    const to = await apiRequest<{ data?: { address?: unknown } }>('GET', `/v1/jobs/${encodeURIComponent(job.id)}/refund-invoice`)
      .then((r) => r.data?.address, (e: unknown) => (!(e instanceof J41Error) ? undefined : e.code === 'NO_REFUND_PENDING' ? null : [403, 404].includes(e.statusCode) ? '' : undefined));
    // '': another one pays this refund, so only the buyer is known. Undefined: not read, so it could be about anybody.
    return to === null ? null : { jobId: String(job.id), transactions: transactionsOf(job), isTo: (address: string) => typeof to !== 'string' || address === to || address === job.buyerVerusId };
  }));
  return all.filter((one) => one !== null);
}
