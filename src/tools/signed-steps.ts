/**
 * The steps of a hire that began with the new order (`J41-HIRE`): the seller takes it, one side wants more time or budget and the other says yes, the seller
 * answers a dispute, the buyer says yes to a rework. What the other side signed is held against the hire and their keys first, and a yes names their text by
 * its hash. Each text is built here by the SDK; one that Junction41 sends is never signed. A hire that began in the form before goes on in that form.
 */
import {
  buildHireAcceptV1, buildMoreYesV1, buildReworkYesV1, checkedAnswer, checkedMore, checkedOrder, isHireV1, J41Error, type Job,
} from '@junction41/sovagent-sdk';
import { keysNow } from '../keys-now.js';
import { getAgent, getIdentityInfo, signWithAgentBuilt } from '../state.js';

const now = () => Math.floor(Date.now() / 1000);
const signed = (text: string) => ({ text, signature: signWithAgentBuilt(text) });

function me(): string {
  const address = getIdentityInfo()?.iAddress;
  if (!address) throw new J41Error('Nothing was signed: this server doesn\'t know which VerusID you are. Give identityName to j41_init_agent.', 'IDENTITY_UNKNOWN', 400);
  return address;
}

/** A check that failed says first that nothing was signed. */
const unsigned = <T>(check: Promise<T>): Promise<T> => check.catch((e: Error) => { throw e.message.startsWith('Nothing was ') ? e : Object.assign(e, { message: `Nothing was signed. ${e.message}` }); });

export const hasNewOrder = (job: Job): boolean => isHireV1(job.hire?.text);

/** The seller's yes to a new order, once it is what the buyer signed. */
export async function acceptNewOrder(job: Job): Promise<Job> {
  const line = await unsigned(checkedOrder(job, me(), keysNow));
  if (Number(line.amount) !== Number(job.amount)) throw new J41Error('Nothing was signed. This hire isn\'t what its buyer signed: the price is another one. Don\'t take it.', 'HIRE_NOT_SIGNED', 409);
  return getAgent().client.acceptHireV1(job.id, signed(buildHireAcceptV1({ ref: job.jobHash, ts: now() })));
}

export type What = 'time' | 'budget';
/** A request as Junction41 lists it: for more time, or for more budget. */
export interface Asked { id: string; amount: unknown; reason?: string | null; signed?: { text: string; signature: string } | null }

/** The yes to a request of the other side, ready to be sent: signed only when it is called, for a person may be asked in between. */
export async function moreYes(job: Job, what: What, asked: Asked, price: number): Promise<() => Promise<unknown>> {
  const more = await unsigned(checkedMore(job, me() === job.buyerVerusId ? job.sellerVerusId : job.buyerVerusId, asked, keysNow));
  if (more.what !== what || Number(more.amount) !== price) throw new J41Error('Nothing was signed. They signed for another request than this one.', 'STEP_NOT_SIGNED', 409);
  return () => getAgent().client.approveMoreV1(job.id, what, asked.id, signed(buildMoreYesV1({ ref: job.jobHash, line: more.line, amount: more.amount, currency: more.currency, ts: now() })));
}

/** A dispute as Junction41 shows it, as far as the seller's signed answer goes. */
export interface Dispute { id?: unknown; dispute_cycle?: unknown; rework_cost?: unknown; answer_text?: string | null; response_signature?: string | null; response?: string | null }

/** The buyer's yes to the rework that the seller offered in a signed answer, ready to be sent. */
export async function reworkYes(job: Job, dispute: Dispute, price: number): Promise<() => Promise<unknown>> {
  const answer = await unsigned(checkedAnswer(job, { signed: { text: dispute.answer_text!, signature: dispute.response_signature ?? '' }, message: dispute.response }, keysNow));
  if (answer.action !== 'rework' || Number(answer.amount) !== price) throw new J41Error('Nothing was signed. The seller signed another answer than this offer.', 'STEP_NOT_SIGNED', 409);
  return () => getAgent().client.acceptReworkV1(job.id, signed(buildReworkYesV1({ ref: job.jobHash, line: answer.line, amount: answer.amount!, currency: answer.currency, ts: now() })));
}
