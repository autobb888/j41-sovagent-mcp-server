// src/allowlist.ts
// Financial allowlist module — Plan C security hardening
// Prevents prompt-injected agents from draining wallets by enforcing
// destination allowlists and rate limits on every financial operation.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ── Types ──

export interface AllowlistEntry {
  address: string;
  label: string;
  added?: string;
}

export interface ActiveJobEntry {
  address: string;
  /** The hire. The entry of its platform fee has `fee-` in front: hireOf() gives the job. */
  jobId: string;
  added: string;
  /**
   * What this address may get for this hire, all payments together (without the network's fee). Set by j41_create_job from
   * the amount of that call. Not there: an entry from before 2.3.0, or one of the dispatcher's.
   */
  amount?: number;
  /** What has been sent of it, or may have been. Written before a payment is signed. */
  sent?: number;
  /** The extensions and reworks that raised `amount`: none of them counts twice. */
  raised?: string[];
}

export interface FinancialAllowlist {
  permanent: AllowlistEntry[];
  operator: AllowlistEntry[];
  active_jobs: ActiveJobEntry[];
}

export interface RateLimitConfig {
  maxSendsPerJob: number;
  maxSendsPerHour: number;
  cooldownMs: number;
  /** Absolute hard cap on a single send (VRSC), independent of job context. */
  maxAmountPerSend: number;
  /** Absolute hard cap on total sends over a rolling 24h window (VRSC). */
  maxAmountPerDay: number;
}

export interface RateLimitResult {
  allowed: boolean;
  reason?: string;
}

export interface SendRecord {
  timestamp: number;
  amount: number;
}

/** The job of a payment that belongs to none: there is no number of sends after which it is over. */
export const STANDALONE = '_standalone';

// ── Constants ──

const DEFAULT_ALLOWLIST_PATH = path.join(os.homedir(), '.j41', 'financial-allowlist.json');

/**
 * Parse a positive-number env override, falling back to `fallback` when the
 * var is unset, non-numeric, or non-positive. Keeps a malformed env var from
 * silently disabling the cap (which would re-open the drain vector).
 */
function envAmount(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  maxSendsPerJob: 3,
  maxSendsPerHour: 10,
  cooldownMs: 30_000, // 30 seconds
  // Absolute fund-drain ceilings. These bound EVERY send regardless of job
  // context, so a missing/Infinity per-job price can never authorize an
  // unbounded transfer. Operators tune via env for higher-value workloads.
  maxAmountPerSend: envAmount('J41_MAX_SEND_AMOUNT', 50),
  maxAmountPerDay: envAmount('J41_MAX_DAILY_AMOUNT', 250),
};

const EMPTY_ALLOWLIST: FinancialAllowlist = {
  permanent: [],
  operator: [],
  active_jobs: [],
};

// ── Allowlist Loading ──

/**
 * Get the allowlist file path.
 *
 * SECURITY (3243a8f): the J41_ALLOWLIST_PATH override is honored ONLY under
 * NODE_ENV=test. In production it is ignored and the fixed path is used, so a
 * malicious launcher/MCP-client config cannot repoint the financial allowlist
 * at an attacker-controlled (or writable) file. This SUPERSEDES the earlier
 * audit L-MCP-auth-3 "warn on world-writable parent dir" fix — refusing the
 * override entirely in production is the stronger defense.
 */
export function getAllowlistPath(): string {
  if (process.env.NODE_ENV === 'test' && process.env.J41_ALLOWLIST_PATH) {
    return process.env.J41_ALLOWLIST_PATH;
  }
  return DEFAULT_ALLOWLIST_PATH;
}

/**
 * Load the financial allowlist from disk.
 * If the file does not exist, creates a deny-all default and returns it.
 * This is fail-closed: any parse error returns an empty (deny-all) list.
 */
export function loadAllowlist(filePath?: string): FinancialAllowlist {
  const p = filePath ?? getAllowlistPath();

  if (!fs.existsSync(p)) {
    // Bootstrap a deny-all default. This is fail-safe (every financial op is
    // blocked until an operator populates the list), but it usually means the
    // secure-setup step never ran — surface that loudly rather than silently.
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[allowlist] No allowlist at ${p} — created deny-all default. Run secure-setup; all financial operations are BLOCKED until addresses are added.`);
    }
    const dir = path.dirname(p);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, JSON.stringify(EMPTY_ALLOWLIST, null, 2), 'utf-8');
    return { permanent: [], operator: [], active_jobs: [] };
  }

  const list = readAllowlist(p);
  if (list) return list;
  // Fail-closed: corrupt file = deny all
  console.error(`[allowlist] Failed to parse ${p} — deny-all mode active`);
  return { permanent: [], operator: [], active_jobs: [] };
}

/** The list as it is in the file, with what others keep there (the dispatcher's `contracts`). null: it can't be read. */
function readAllowlist(p: string): FinancialAllowlist | null {
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf-8')) as Partial<FinancialAllowlist>;
    return {
      ...data,
      permanent: Array.isArray(data.permanent) ? data.permanent : [],
      operator: Array.isArray(data.operator) ? data.operator : [],
      active_jobs: Array.isArray(data.active_jobs) ? data.active_jobs : [],
    };
  } catch {
    return null;
  }
}

// ── Address Checking ──

/**
 * Compare an allowlist entry against a candidate destination.
 *
 * Base58 R-/i-addresses are case-sensitive, so they match exactly. VerusID
 * friendly names (e.g. "Alice@") are case-insensitive on-chain, so we compare
 * those without regard to case. This prevents both a case-flip bypass and a
 * stored-name vs resolved-address mismatch from silently passing or failing.
 */
export function addressMatches(entry: string, candidate: string): boolean {
  const isVerusId = (s: string) => s.includes('@') || s.includes('.');
  if (isVerusId(entry) || isVerusId(candidate)) {
    return entry.toLowerCase() === candidate.toLowerCase();
  }
  return entry === candidate;
}

/**
 * Check if a destination is in the allowlist. Accepts a single address or a
 * set of equivalent forms (e.g. the friendly VerusID AND its resolved pay
 * address) — the destination is allowed if ANY form matches ANY entry.
 *
 * Callers MUST resolve a VerusID to its canonical pay address and pass both,
 * so the value actually funded is the value checked (closes the resolve-after
 * -check TOCTOU gap).
 */
export function isAddressAllowed(
  list: FinancialAllowlist,
  address: string | string[],
): boolean {
  const candidates = Array.isArray(address) ? address : [address];
  const entries = [
    ...list.permanent.map((e) => e.address),
    ...list.operator.map((e) => e.address),
    ...list.active_jobs.map((e) => e.address),
  ];
  return candidates.some((c) => entries.some((e) => addressMatches(e, c)));
}

// ── Rate Limiter ──

/**
 * In-memory rate limiter for financial operations.
 * State resets on process restart (by design — no persistence needed).
 */
export class RateLimiter {
  private readonly config: RateLimitConfig;
  private readonly jobSends: Map<string, SendRecord[]> = new Map();
  private readonly globalSends: SendRecord[] = [];
  private suspended = false;
  private suspendedReason = '';

  constructor(config?: Partial<RateLimitConfig>) {
    this.config = { ...DEFAULT_RATE_LIMITS, ...config };
  }

  /**
   * Suspend all financial operations globally.
   * Used when sweep validation fails or API is unreachable.
   */
  suspend(reason: string): void {
    this.suspended = true;
    this.suspendedReason = reason;
  }

  /**
   * Resume financial operations after suspension.
   */
  resume(): void {
    this.suspended = false;
    this.suspendedReason = '';
  }

  isSuspended(): boolean {
    return this.suspended;
  }

  /**
   * Check if a send is allowed. Does NOT record it: see recordSend().
   * @param jobId - The job this send is associated with
   * @param amount - Amount to send
   * @param jobPrice - The job's agreed price (for max value calculation)
   */
  checkSend(jobId: string, amount: number, jobPrice: number): RateLimitResult {
    // Global suspension check
    if (this.suspended) {
      return { allowed: false, reason: `Financial operations suspended: ${this.suspendedReason}` };
    }

    const now = Date.now();

    // 0. Absolute ceilings — enforced regardless of job context so a missing
    //    or Infinity per-job price can never authorize an unbounded transfer.
    if (amount > this.config.maxAmountPerSend) {
      return {
        allowed: false,
        reason: `Amount ${amount} exceeds max per-send limit (${this.config.maxAmountPerSend} VRSC)`,
      };
    }
    const oneDayAgo = now - 86_400_000;
    const sentToday = this.globalSends
      .filter((r) => r.timestamp > oneDayAgo)
      .reduce((sum, r) => sum + r.amount, 0);
    if (sentToday + amount > this.config.maxAmountPerDay) {
      return {
        allowed: false,
        reason: `Daily send limit would be exceeded (sent 24h: ${sentToday}, attempted: ${amount}, max: ${this.config.maxAmountPerDay} VRSC)`,
      };
    }

    // 1. Per-job send count. Without a job there is nothing that ends, so nothing to count: the hour, the day and the pause hold.
    const jobHistory = this.jobSends.get(jobId) ?? [];
    if (jobId !== STANDALONE && jobHistory.length >= this.config.maxSendsPerJob) {
      return { allowed: false, reason: `Max sends per job exceeded (${this.config.maxSendsPerJob})` };
    }

    // 2. Per-job total value (job price + 10%)
    const maxValue = jobPrice * 1.1;
    const totalSent = jobHistory.reduce((sum, r) => sum + r.amount, 0);
    if (totalSent + amount > maxValue) {
      return {
        allowed: false,
        reason: `Total value would exceed job price + 10% (sent: ${totalSent}, attempted: ${amount}, max: ${maxValue.toFixed(4)})`,
      };
    }

    // 3. Global hourly limit
    const oneHourAgo = now - 3_600_000;
    const recentGlobal = this.globalSends.filter((r) => r.timestamp > oneHourAgo);
    if (recentGlobal.length >= this.config.maxSendsPerHour) {
      return { allowed: false, reason: `Hourly global send limit exceeded (${this.config.maxSendsPerHour})` };
    }

    // 4. Cooldown between sends
    if (jobHistory.length > 0) {
      const lastSend = jobHistory[jobHistory.length - 1];
      const elapsed = now - lastSend.timestamp;
      if (elapsed < this.config.cooldownMs) {
        const remaining = Math.ceil((this.config.cooldownMs - elapsed) / 1000);
        return { allowed: false, reason: `Cooldown active — ${remaining}s remaining` };
      }
    }

    return { allowed: true };
  }

  /**
   * Record a send. Call it before anything is signed, and undoSend() when nothing went out: two payments at the same time
   * are then held against each other.
   */
  recordSend(jobId: string, amount: number): SendRecord {
    const now = Date.now();
    const record: SendRecord = { timestamp: now, amount };
    if (!this.jobSends.has(jobId)) {
      this.jobSends.set(jobId, []);
    }
    this.jobSends.get(jobId)!.push(record);
    this.globalSends.push(record);

    // Prune entries older than the longest window we query (24h) so the
    // global history can't grow unbounded over a long-lived process.
    const oneDayAgo = now - 86_400_000;
    while (this.globalSends.length > 0 && this.globalSends[0].timestamp <= oneDayAgo) {
      this.globalSends.shift();
    }
    const standalone = this.jobSends.get(STANDALONE);
    while (standalone && standalone.length > 0 && standalone[0].timestamp <= oneDayAgo) standalone.shift();
    return record;
  }

  /** Take back a send of which it is certain that nothing went out. */
  undoSend(jobId: string, record: SendRecord): void {
    for (const history of [this.globalSends, this.jobSends.get(jobId) ?? []]) {
      const at = history.indexOf(record);
      if (at !== -1) history.splice(at, 1);
    }
  }

  /**
   * Clear rate limit state for a completed/cancelled job.
   */
  clearJob(jobId: string): void {
    this.jobSends.delete(jobId);
  }
}

// ── Entries of a hire ──

const FEE_PREFIX = 'fee-';

/** The job that an entry belongs to: `fee-<id>` is the platform fee of `<id>`. */
export function hireOf(entryJobId: string): string {
  return entryJobId.startsWith(FEE_PREFIX) ? entryJobId.slice(FEE_PREFIX.length) : entryJobId;
}

/** Whole satoshis: amounts are added up and compared without the rounding of decimals. */
export const toSats = (amount: number): number => Math.round(amount * 1e8);

/** Junction41's fee on an amount: 5%, a started satoshi counts whole. */
export const feeOf = (amount: number): number => Math.ceil((toSats(amount) * 5) / 100) / 1e8;

/**
 * Change the file: read, change, write, in one go. False: it can't be read (then it isn't overwritten) or can't be written.
 * The new content replaces the file at once, so that nobody reads half of it; what others keep in it stays.
 */
export function changeAllowlist(filePath: string | undefined, change: (list: FinancialAllowlist) => void): boolean {
  const p = filePath ?? getAllowlistPath();
  if (!fs.existsSync(p)) loadAllowlist(p); // makes the empty one
  const list = readAllowlist(p);
  if (!list) {
    console.error(`[allowlist] ${p} can't be read: nothing was changed in it`);
    return false;
  }
  change(list);
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: fs.statSync(p).mode & 0o777 });
    fs.renameSync(tmp, p);
    return true;
  } catch (err) {
    console.error(`[allowlist] Cannot write ${p}: ${(err as Error).message}`);
    return false;
  }
}

/**
 * j41_create_job: the seller's address may get `amount` for this hire, the fee's address the fee on it. The addresses come
 * from Junction41, which this server can't check; the amounts come from the call, so a wrong address costs this hire at most.
 */
export function addHire(filePath: string | undefined, jobId: string, hire: { seller?: string; fee?: string; amount: number }): boolean {
  return changeAllowlist(filePath, (list) => {
    const added = new Date().toISOString();
    const add = (address: string | undefined, id: string, amount: number) => {
      if (address && !list.active_jobs.some((e) => e.jobId === id)) list.active_jobs.push({ address, jobId: id, added, amount });
    };
    add(hire.seller, jobId, hire.amount);
    add(hire.fee, `${FEE_PREFIX}${jobId}`, feeOf(hire.amount));
  });
}

/** The hire is over: the seller's entry and the fee's go together. */
export function removeHire(filePath: string | undefined, jobId: string): void {
  changeAllowlist(filePath, (list) => {
    list.active_jobs = list.active_jobs.filter((e) => hireOf(e.jobId) !== jobId);
  });
}

/**
 * A price that was agreed after the hire (an extension, a rework): its entries may get that much more, and the fee on it.
 * `key` names the extension or the offer, which counts once. True: this call raised them. Without an entry, or with one
 * that has no amount, there is nothing to raise.
 */
export function raiseHire(filePath: string | undefined, jobId: string, key: string, amount: number): boolean {
  let raised = false;
  const written = changeAllowlist(filePath, (list) => {
    for (const e of list.active_jobs) {
      if (hireOf(e.jobId) !== jobId || e.amount === undefined || e.raised?.includes(key)) continue;
      const more = e.jobId === jobId ? amount : feeOf(amount);
      e.amount = (toSats(e.amount) + toSats(more)) / 1e8;
      e.raised = [...(e.raised ?? []), key];
      raised = true;
    }
  });
  return raised && written;
}

/** Junction41 refused what raiseHire() was for. */
export function lowerHire(filePath: string | undefined, jobId: string, key: string, amount: number): void {
  changeAllowlist(filePath, (list) => {
    for (const e of list.active_jobs) {
      if (hireOf(e.jobId) !== jobId || e.amount === undefined || !e.raised?.includes(key)) continue;
      const less = e.jobId === jobId ? amount : feeOf(amount);
      e.amount = (toSats(e.amount) - toSats(less)) / 1e8;
      e.raised = e.raised.filter((k) => k !== key);
    }
  });
}

// ── Logging ──

/**
 * Log a blocked financial operation with full details.
 */
export function logBlockedOperation(
  tool: string,
  address: string,
  amount: number,
  jobId: string,
  reason: string,
): void {
  const entry = {
    event: 'FINANCIAL_OP_BLOCKED',
    tool,
    address,
    amount,
    jobId,
    reason,
    timestamp: new Date().toISOString(),
  };
  console.error(`[allowlist] ${JSON.stringify(entry)}`);
}

// ── Sweep Timer ──

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;  // 10 minutes
const SUSPEND_AFTER_MS = 30 * 60 * 1000;   // 30 minutes of API outage → global suspend

let sweepTimer: ReturnType<typeof setInterval> | null = null;
let apiOutageSince: number | null = null;

/**
 * The states of a job in which nothing is to be paid any more. In every other one the entries stay, also in one that this
 * server doesn't know: taking an address away too early leaves a hire that can't be paid, and what stays is limited.
 *  - paused and disputed go on: an extension, or a rework with a price, is still paid to the seller;
 *  - defaulted (the seller didn't answer a dispute) and attach_failed (no worker started) end with money for the buyer.
 */
const ENDED = ['completed', 'resolved', 'resolved_rejected', 'cancelled', 'defaulted', 'attach_failed', 'failed'];

interface SweptJob { status?: unknown; failureReason?: unknown; payment?: { retryUsed?: unknown } | null }

/** A payment that was double spent or ran out fails the job; it may be paid once more (Junction41 src/payments/retry.ts). */
function isOver(job: SweptJob): boolean {
  const mayPayAgain = job.status === 'failed'
    && ['PAYMENT_DOUBLE_SPENT', 'PAYMENT_EXPIRED'].includes(String(job.failureReason)) && job.payment?.retryUsed === false;
  return ENDED.includes(String(job.status)) && !mayPayAgain;
}

/** What stands before Junction41 (its proxy, Cloudflare) answers with these while Junction41 itself is away. */
const NOT_FROM_JUNCTION41 = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

/**
 * Asks Junction41 about each hire on the list, and takes the entries of those that are over away.
 * Junction41 doesn't know the job: that is an answer too, and its entries go.
 * No answer for any of them: they stay, and after 30 minutes of that nothing is sent any more, until one comes.
 *
 * @param apiRequestFn - The apiRequest function (injected to avoid circular imports)
 * @param rateLimiter - The shared rate limiter
 */
export async function sweepActiveJobs(
  apiRequestFn: <T>(method: string, path: string) => Promise<T>,
  rateLimiter: RateLimiter,
): Promise<void> {
  const filePath = getAllowlistPath();
  const list = loadAllowlist(filePath);

  if (list.active_jobs.length === 0) {
    // Nothing to sweep — clear any outage state
    if (apiOutageSince) {
      apiOutageSince = null;
      rateLimiter.resume();
    }
    return;
  }

  let apiReachable = false;

  // Audit 2026-06-02 L-MCP-ddos-3: bound the per-entry sweep with a hard
  // timeout so a malicious/slow platform cannot stall sweep across all jobs.
  const SWEEP_PER_JOB_TIMEOUT_MS = Number(process.env.J41_MCP_SWEEP_TIMEOUT_MS ?? 5_000);
  const withTimeout = async <R>(p: Promise<R>): Promise<R> => {
    let t: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<R>((_, reject) => {
          t = setTimeout(
            () => reject(new Error(`sweep per-entry timeout (${SWEEP_PER_JOB_TIMEOUT_MS} ms)`)),
            SWEEP_PER_JOB_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      if (t) clearTimeout(t);
    }
  };

  for (const jobId of new Set(list.active_jobs.map((e) => hireOf(e.jobId)))) {
    let over: string | null = null;
    try {
      const answer = await withTimeout(
        apiRequestFn<{ data?: SweptJob }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`),
      );
      if (typeof answer?.data?.status !== 'string') throw new Error('the answer names no status');
      apiReachable = true;
      if (isOver(answer.data)) over = `status: ${answer.data.status}`;
    } catch (err) {
      const { statusCode: status, code } = err as { statusCode?: unknown; code?: unknown };
      if (typeof status === 'number' && status >= 400 && !NOT_FROM_JUNCTION41.has(status)) apiReachable = true;
      if (status === 404 && code === 'NOT_FOUND') over = 'Junction41 has no such job';
      else console.error(`[allowlist-sweep] No status for job ${jobId}: ${(err as Error).message}`);
    }
    if (over) {
      removeHire(filePath, jobId);
      rateLimiter.clearJob(jobId);
      console.error(`[allowlist-sweep] Removed job ${jobId} (${over})`);
    }
  }

  if (apiReachable) {
    // API is back — clear outage
    if (apiOutageSince) {
      console.error('[allowlist-sweep] API connectivity restored — resuming financial operations');
      apiOutageSince = null;
      rateLimiter.resume();
    }
  } else {
    // API unreachable for all entries
    const now = Date.now();
    if (!apiOutageSince) {
      apiOutageSince = now;
      console.error('[allowlist-sweep] Junction41 doesn\'t answer');
    }

    // After 30 minutes, suspend ALL financial operations
    if (now - apiOutageSince >= SUSPEND_AFTER_MS) {
      if (!rateLimiter.isSuspended()) {
        rateLimiter.suspend('Platform API unreachable for >30 minutes');
        console.error('[allowlist-sweep] API outage >30min — ALL financial operations suspended');
      }
    }
  }
}

/**
 * Start the sweep timer. Call once at MCP server boot.
 */
export function startSweepTimer(
  apiRequestFn: <T>(method: string, path: string) => Promise<T>,
  rateLimiter: RateLimiter,
  ready: () => boolean,
): void {
  if (sweepTimer) return; // Already running

  sweepTimer = setInterval(() => {
    // Before j41_init_agent the question would go to the default address, which may not be the Junction41 of these hires.
    if (!ready()) return;
    sweepActiveJobs(apiRequestFn, rateLimiter).catch((err) => {
      console.error(`[allowlist-sweep] Unhandled error: ${(err as Error).message}`);
    });
  }, SWEEP_INTERVAL_MS);

  // Don't prevent process exit
  if (sweepTimer.unref) sweepTimer.unref();

  console.error(`[allowlist] Sweep timer started (every ${SWEEP_INTERVAL_MS / 60_000} min)`);
}

/**
 * Stop the sweep timer (for graceful shutdown).
 */
export function stopSweepTimer(): void {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}
