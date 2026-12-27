// The one gate of every payment to somebody else: who may get it, and how much. It is passed before anything is signed, and
// what it lets through is noted in the same step, under a lock: two payments at the same time are held against each other, also
// those of two servers. Who isn't on the owner's list and wasn't agreed to with a hire gets something only after the person was
// asked, and then all limits are looked at once more. A payment that could be a refund a second time is asked about as well, also when it goes to somebody on the list.
import path from 'node:path';
import {
  addressMatches, changeAllowlist, getAllowlistPath, hireOf, hireTaken, isAddressAllowed, loadAllowlist, toSats, STANDALONE,
  type ActiveJobEntry, type FinancialAllowlist, type RateLimiter,
} from './allowlist.js';
import { askPerson, canAsk, cantAsk, coin, inFull, plainOr, readableAmount, who, type Asker, type Named } from './ask-person.js';
import { payeeOf, type Payee } from './payee.js';
import { locked } from './payment-lock.js';
import { unclearRefunds, type UnclearRefund } from './refund-seen.js';
import { getNetwork } from './state.js';
import { apiRequest } from './tools/api-request.js';

export interface PaymentOutput {
  /** Where the money goes. */
  address: string;
  amount: number;
  /** The name it was worked out from, if the payment gave one. */
  name?: string;
}

export type Reservation =
  /** `release`: nothing went out, take everything back. */
  | { allowed: true; jobId: string; total: number; release: () => void }
  /** `unasked`: only a yes is missing. What was seen of each output, for the question. */
  | { allowed: false; jobId: string; total: number; reason: string; unasked?: Seen[] };

interface Charge { entry: ActiveJobEntry; sats: number }

/** An output of a payment: on the owner's list, or for a hire, or neither; and whether somebody has to say yes to it. */
interface Seen { output: PaymentOutput; own?: true; hire?: string; needsYes: boolean }

const left = (e: ActiveJobEntry): number => toSats(e.amount ?? 0) - toSats(e.sent ?? 0);
const sameEntry = (a: ActiveJobEntry, b: ActiveJobEntry): boolean => a.jobId === b.jobId && a.address === b.address;

const notTaken = (e: ActiveJobEntry): string => `BLOCKED: the seller of the hire ${hireOf(e.jobId)} picks who can order, and Junction41 doesn't show that they have taken it. Nothing is paid before that. Look at it with j41_get_job, and pay once it is accepted. If they said no, \`declined\` says why.`;

/** Asks Junction41 about each hire that this payment could be for and that still waits for its seller's yes. No answer is no yes. */
async function lookForTheYes(outputs: PaymentOutput[]): Promise<void> {
  const network = getNetwork(), waiting = loadAllowlist().active_jobs.filter((e) => e.waits && outputs.some((o) => addressMatches(e.address, o.address, network)));
  for (const jobId of new Set(waiting.map((e) => hireOf(e.jobId)))) {
    const status = await apiRequest<{ data?: { status?: unknown } }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`).then(({ data }) => data?.status, () => undefined);
    if (typeof status === 'string' && !['requested', 'cancelled'].includes(status)) hireTaken(undefined, jobId);
  }
}

/** Refunds of yours that this payment could pay a second time. What goes to an address of a hire of yours is for that. */
async function refundsAgain(outputs: PaymentOutput[]): Promise<UnclearRefund[]> {
  const network = getNetwork(), { active_jobs: hires } = loadAllowlist();
  const others = outputs.filter((o) => !hires.some((e) => addressMatches(e.address, o.address, network)));
  return others.length ? (await unclearRefunds()).filter((r) => others.some((o) => r.isTo(o.address))) : [];
}

/**
 * What each output is held against. Your own entries (`permanent`, `operator`) have no amount. An entry of a hire has one:
 * the output counts on the hire of which exactly that much is left, else on the oldest with enough left, and first on one that
 * was agreed to. An entry without an amount (from before 2.3.0, or the dispatcher's) has no limit of its own.
 */
function charge(list: FinancialAllowlist, outputs: PaymentOutput[]): { charges: Charge[]; hiresOnly: boolean; seen: Seen[] } | { reason: string } {
  const own = { ...list, active_jobs: [] };
  const network = getNetwork();
  const charges: Charge[] = [];
  const seen: Seen[] = [];
  let hiresOnly = true;
  for (const o of outputs) {
    const all = list.active_jobs.filter((e) => addressMatches(e.address, o.address, network)), entries = all.filter((e) => !e.waits);
    if (all.length > 0 && entries.length === 0) return { reason: notTaken(all[0]) };
    if (isAddressAllowed(own, o.address, network)) { hiresOnly = false; seen.push({ output: o, own: true, needsYes: false }); continue; }
    if (entries.length === 0) {
      const theirs = list.active_jobs.find((e) => e.seller === o.address && e.jobId === hireOf(e.jobId));
      if (theirs) {
        return { reason: `BLOCKED: ${o.address} is not in the financial allowlist. It is the seller of the hire ${theirs.jobId}, which is paid at the address of its invoice: ${theirs.address}. Sent elsewhere, it wouldn't count for the hire.` };
      }
      seen.push({ output: o, needsYes: true });
      continue;
    }
    const sats = toSats(o.amount);
    const limited = entries.filter((e) => e.amount !== undefined);
    const here = (e: ActiveJobEntry) => charges.filter((c) => c.entry === e).reduce((sum, c) => sum + c.sats, 0);
    const free = (e: ActiveJobEntry) => left(e) - here(e);
    const agreedTo = (e: ActiveJobEntry) => e.agreed !== undefined && toSats(e.sent ?? 0) + here(e) + sats <= toSats(e.agreed);
    const fits = (some: ActiveJobEntry[]) => some.find((e) => free(e) === sats) ?? some.find((e) => free(e) >= sats);
    const entry = fits(limited.filter(agreedTo)) ?? fits(limited);
    if (entry) {
      seen.push({ output: o, hire: hireOf(entry.jobId), needsYes: !agreedTo(entry) });
      charges.push({ entry, sats });
    } else if (limited.length < entries.length) {
      hiresOnly = false;
      seen.push({ output: o, hire: hireOf(entries.find((e) => e.amount === undefined)!.jobId), needsYes: true });
    } else {
      const waiting = all.find((e) => e.waits);
      if (waiting) return { reason: notTaken(waiting) };
      const agreed = limited.map((e) => `${hireOf(e.jobId)}: agreed ${e.amount}, sent ${e.sent ?? 0}`).join('; ');
      return {
        reason: `BLOCKED: ${o.amount} to ${o.address} is more than what is left of what was agreed for the hire (${agreed}). ` +
          'If a payment noted there never went out, your owner can correct `sent` in financial-allowlist.json.',
      };
    }
  }
  return { charges, hiresOnly, seen };
}

/** Is it an address that you put on the list yourself (`permanent`, `operator`)? */
export const isOwnersEntry = (address: string): boolean => isAddressAllowed({ ...loadAllowlist(), active_jobs: [] }, address, getNetwork());

/** The most that one payment without a job may be. */
function standaloneMax(): number {
  const max = Number(process.env.J41_MCP_STANDALONE_MAX_VRSC ?? '10');
  if (!Number.isFinite(max) || max <= 0) throw new Error('J41_MCP_STANDALONE_MAX_VRSC must be a positive finite number');
  return max;
}

/**
 * One payment, to one or several receivers: its sum is held against every limit, and it counts as one send.
 * `job` is the job that this agent accepted last. A payment that only hires others isn't one of that job, and neither is one to
 * somebody who is on no list. `agreed`: the person said yes to exactly this payment (passPayment). It takes the place of the
 * list, not of a limit. `doubtful`: who may have been paid already.
 */
export function reservePayment(
  outputs: PaymentOutput[],
  job: { jobId: string; amount: number } | null,
  limiter: RateLimiter,
  agreed = false,
  doubtful: ReadonlySet<string> = new Set(),
): Reservation {
  const total = outputs.reduce((sum, o) => sum + toSats(o.amount), 0) / 1e8;
  return locked(path.dirname(getAllowlistPath()), () => reserve(outputs, total, job, limiter, agreed, doubtful), (why) => ({
    allowed: false, jobId: job?.jobId ?? STANDALONE, total, reason: `BLOCKED: this payment can't be noted now: ${why}. Nothing was sent.`,
  }));
}

function reserve(outputs: PaymentOutput[], total: number, job: { jobId: string; amount: number } | null, limiter: RateLimiter, agreed: boolean, doubtful: ReadonlySet<string>): Reservation {
  const plan = charge(loadAllowlist(), outputs);
  const ofJob = 'reason' in plan || (!plan.hiresOnly && plan.seen.every((s) => s.own || s.hire)) ? job : null;
  const jobId = ofJob?.jobId ?? STANDALONE;
  const no = (reason: string): Reservation => ({ allowed: false, jobId, total, reason });
  if ('reason' in plan) return no(plan.reason);

  if (!ofJob && total > standaloneMax()) {
    return no(`BLOCKED: standalone send amount ${total} exceeds cap ${standaloneMax()} VRSC (set J41_MCP_STANDALONE_MAX_VRSC to raise)`);
  }
  const limits = limiter.checkSend(jobId, total, ofJob?.amount ?? Infinity);
  if (!limits.allowed) return no(`RATE LIMITED: ${limits.reason}`);
  const missing = agreed ? [] : plan.seen.filter((s) => s.needsYes || doubtful.has(s.output.address));
  if (missing.length > 0) {
    const names = missing.map(({ output: { address, name }, hire }) => `${address}${name ? ` (${name})` : ''}${hire ? ` for the hire ${hire}` : ''}`).join(', ');
    return { allowed: false, jobId, total, unasked: plan.seen, reason: `BLOCKED: ${names} is not in the financial allowlist as an entry of your own, and nobody has agreed to this payment.` };
  }

  const note = (sign: 1 | -1) => plan.charges.length === 0 || changeAllowlist(undefined, (list) => {
    for (const c of plan.charges) {
      const e = list.active_jobs.find((x) => sameEntry(x, c.entry));
      if (e) e.sent = Math.max(0, toSats(e.sent ?? 0) + sign * c.sats) / 1e8;
    }
  });
  if (!note(1)) return no('BLOCKED: this payment can\'t be noted in financial-allowlist.json, so what was agreed for the hire couldn\'t be kept to. Nothing was sent.');
  const record = limiter.recordSend(jobId, total);
  if (!record) {
    note(-1);
    return no('BLOCKED: this payment can\'t be noted in mcp-sends.json, so the limits for the hour and the day couldn\'t be kept to. Nothing was sent.');
  }
  return { allowed: true, jobId, total, release: () => { note(-1); limiter.undoSend(record); } };
}

/**
 * One payment through the gate, as the payment tools take it. When nothing but a yes is missing, the person is asked, and with it
 * everything is looked at again: a limit that was reached while the question was open holds.
 */
export async function passPayment(asker: Asker, outputs: PaymentOutput[], job: { jobId: string; amount: number } | null, limiter: RateLimiter): Promise<Reservation> {
  await lookForTheYes(outputs);
  const again = await refundsAgain(outputs).catch(() => null);
  if (!again) {
    const total = outputs.reduce((sum, o) => sum + toSats(o.amount), 0) / 1e8;
    return { allowed: false, jobId: job?.jobId ?? STANDALONE, total, reason: 'BLOCKED: Junction41 couldn\'t say whether a refund of yours is paid already, and this payment could be one. Nothing was sent. Try it again later.' };
  }
  const held = reservePayment(outputs, job, limiter, false, new Set(outputs.map((o) => o.address).filter((address) => again.some((r) => r.isTo(address)))));
  if (held.allowed || !held.unasked) return held;

  const nothing = 'Nothing was sent';
  const unlisted: Payee[] = [], about: Named[] = [];
  const lines: string[] = [];
  for (const { output: { address, name, amount }, own, hire, needsYes } of held.unasked) {
    const payee = name || !needsYes ? { address, name } : await payeeOf(address, nothing);
    if (needsYes) unlisted.push(payee);
    about.push({ address, whom: own ? address : who(payee) });
    const why = own ? ', who is on your own list' : hire ? `, for the hire ${plainOr(hire)}, to which you ${needsYes ? 'haven\'t said yes here' : 'said yes'}` : '';
    lines.push(`${inFull(readableAmount(amount, nothing))} ${coin()} to ${own ? address : who(payee)}${why}`);
  }
  if (!canAsk(asker)) {
    if (!again.length) return { ...held, reason: `${held.reason} ${cantAsk(unlisted)}` };
    const seen = again.map((r) => `Junction41 saw ${r.transactions.join(', ')}, which could be the refund of the hire ${plainOr(r.jobId)}`).join('; ');
    return { ...held, reason: `BLOCKED: ${seen}. If it was that, name it with j41_submit_refund_txid and don't pay again. If it was something else, this payment needs a yes, and this program can't ask you.` };
  }
  await askPerson(asker, {
    nothing, unlisted, about,
    lines: [
      'Your AI wants to send coins of yours. Sent coins don\'t come back.', '',
      ...lines,
      `In all: ${inFull(toSats(held.total))} ${coin()}. Your yes is for this one payment.`,
      ...again.flatMap((r) => ['', `This could be the refund of the hire ${plainOr(r.jobId)} a second time. Junction41 saw ${r.transactions.map(plainOr).join(', ')} and can't say whether that was it.`,
        'If it was, say no, and have your AI name it with j41_submit_refund_txid.']),
      ...(held.unasked.some((s) => s.needsYes && !s.hire) ? ['This server doesn\'t know what it is for. Ask your AI if you don\'t either.'] : []),
    ],
  });
  return reservePayment(outputs, job, limiter, true);
}
