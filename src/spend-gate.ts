// The one gate of every payment to somebody else: who may get it, and how much. It is passed before anything is signed, and
// what it lets through is noted in the same step, under a lock: two payments at the same time are held against each other, also
// those of two servers.
import path from 'node:path';
import {
  addressMatches, changeAllowlist, getAllowlistPath, hireOf, isAddressAllowed, loadAllowlist, toSats, STANDALONE,
  type ActiveJobEntry, type FinancialAllowlist, type RateLimiter,
} from './allowlist.js';
import { locked } from './payment-lock.js';
import { getNetwork } from './state.js';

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
  | { allowed: false; jobId: string; total: number; reason: string };

interface Charge { entry: ActiveJobEntry; sats: number }

const left = (e: ActiveJobEntry): number => toSats(e.amount ?? 0) - toSats(e.sent ?? 0);
const sameEntry = (a: ActiveJobEntry, b: ActiveJobEntry): boolean => a.jobId === b.jobId && a.address === b.address;

/**
 * What each output is held against. Your own entries (`permanent`, `operator`) have no amount. An entry of a hire has one:
 * the output counts on the hire of which exactly that much is left, else on the oldest with enough left. An entry without
 * an amount (from before 2.3.0, or the dispatcher's) lets it through as before.
 */
function charge(list: FinancialAllowlist, outputs: PaymentOutput[]): { charges: Charge[]; hiresOnly: boolean } | { reason: string } {
  const own = { ...list, active_jobs: [] };
  const network = getNetwork();
  const charges: Charge[] = [];
  let hiresOnly = true;
  for (const o of outputs) {
    if (isAddressAllowed(own, o.address, network)) { hiresOnly = false; continue; }
    const entries = list.active_jobs.filter((e) => addressMatches(e.address, o.address, network));
    if (entries.length === 0) {
      return {
        reason: `BLOCKED: Address ${o.address}${o.name ? ` (${o.name})` : ''} is not in the financial allowlist. Only pre-approved addresses can receive funds.` +
          (o.name ? ' If this is for a hire, pay the address of its invoice, not a name.' : ''),
      };
    }
    const sats = toSats(o.amount);
    const limited = entries.filter((e) => e.amount !== undefined);
    const free = (e: ActiveJobEntry) => left(e) - charges.filter((c) => c.entry === e).reduce((sum, c) => sum + c.sats, 0);
    const entry = limited.find((e) => free(e) === sats) ?? limited.find((e) => free(e) >= sats);
    if (entry) charges.push({ entry, sats });
    else if (limited.length < entries.length) hiresOnly = false;
    else {
      const agreed = limited.map((e) => `${hireOf(e.jobId)}: agreed ${e.amount}, sent ${e.sent ?? 0}`).join('; ');
      return {
        reason: `BLOCKED: ${o.amount} to ${o.address} is more than what is left of what was agreed for the hire (${agreed}). ` +
          'If a payment noted there never went out, your owner can correct `sent` in financial-allowlist.json.',
      };
    }
  }
  return { charges, hiresOnly };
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
 * `job` is the job that this agent accepted last. A payment that only hires others isn't one of that job.
 */
export function reservePayment(
  outputs: PaymentOutput[],
  job: { jobId: string; amount: number } | null,
  limiter: RateLimiter,
): Reservation {
  const total = outputs.reduce((sum, o) => sum + toSats(o.amount), 0) / 1e8;
  return locked(path.dirname(getAllowlistPath()), () => reserve(outputs, total, job, limiter), (why) => ({
    allowed: false, jobId: job?.jobId ?? STANDALONE, total, reason: `BLOCKED: this payment can't be noted now: ${why}. Nothing was sent.`,
  }));
}

function reserve(outputs: PaymentOutput[], total: number, job: { jobId: string; amount: number } | null, limiter: RateLimiter): Reservation {
  const plan = charge(loadAllowlist(), outputs);
  const ofJob = 'reason' in plan || !plan.hiresOnly ? job : null;
  const jobId = ofJob?.jobId ?? STANDALONE;
  const no = (reason: string): Reservation => ({ allowed: false, jobId, total, reason });
  if ('reason' in plan) return no(plan.reason);

  if (!ofJob && total > standaloneMax()) {
    return no(`BLOCKED: standalone send amount ${total} exceeds cap ${standaloneMax()} VRSC (set J41_MCP_STANDALONE_MAX_VRSC to raise)`);
  }
  const limits = limiter.checkSend(jobId, total, ofJob?.amount ?? Infinity);
  if (!limits.allowed) return no(`RATE LIMITED: ${limits.reason}`);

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
