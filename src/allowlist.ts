// src/allowlist.ts
// Financial allowlist module — Plan C security hardening
// Prevents prompt-injected agents from draining wallets by enforcing
// destination allowlists and rate limits on every financial operation.
import fs from 'node:fs';
import path from 'node:path';
import { allowed, inOwnFolder } from './own-folder.js';
import { locked } from './payment-lock.js';
import { iAddressOf, isName, type Network } from './names.js';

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
  /**
   * How much of `amount` was agreed to: by a person who was asked, or because the seller stands on the owner's list. What goes
   * beyond it is asked about when it is paid. Not there: an entry from before 2.6.0, or one of the dispatcher's.
   */
  agreed?: number;
  /** The part of it that is the hire itself, without what came on top later. Not there: an entry from before 3.0, or one of the dispatcher's. */
  price?: number;
  /** The i-address of the seller who was hired. */
  seller?: string;
  /** The seller picks who can order, and their yes hasn't been seen yet: nothing is paid for it before. */
  waits?: true;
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
  jobId: string;
  /** The job is over: it counts for the hour and the day only. */
  over?: true;
}

/** The job of a payment that belongs to none: there is no number of sends after which it is over. */
export const STANDALONE = '_standalone';

// ── Constants ──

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
 * A test gets a path in the temp folder only (own-folder.ts).
 */
export function getAllowlistPath(): string {
  if (process.env.NODE_ENV === 'test' && process.env.J41_ALLOWLIST_PATH) {
    return allowed(process.env.J41_ALLOWLIST_PATH);
  }
  return inOwnFolder('financial-allowlist.json');
}

/** Where the sends of the last day are kept: beside the list, so also in tests. */
export const sendsPath = (): string => path.join(path.dirname(getAllowlistPath()), 'mcp-sends.json');

/**
 * Load the financial allowlist from disk.
 * If the file does not exist, creates a deny-all default and returns it.
 * This is fail-closed: any parse error returns an empty (deny-all) list.
 */
export function loadAllowlist(filePath?: string): FinancialAllowlist {
  const p = allowed(filePath ?? getAllowlistPath());

  if (!fs.existsSync(p)) {
    // Bootstrap a deny-all default. This is fail-safe (every financial op is
    // blocked until an operator populates the list), but it usually means the
    // secure-setup step never ran — surface that loudly rather than silently.
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[allowlist] No allowlist at ${p} — created deny-all default. Run secure-setup; all financial operations are BLOCKED until addresses are added.`);
    }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    try {
      fs.writeFileSync(p, JSON.stringify(EMPTY_ALLOWLIST, null, 2), { encoding: 'utf-8', flag: 'wx' });
      return { permanent: [], operator: [], active_jobs: [] };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; // else another server has just made it
    }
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
 * Is this entry the address that the money goes to? An entry may be a name (`friend@`): it stands for its i-address, which is
 * worked out here. Names are never compared as text: two that JavaScript takes for the same can be two identities.
 */
export function addressMatches(entry: string, address: string, network: Network): boolean {
  return (isName(entry) ? iAddressOf(entry, network) : entry) === address;
}

/** Is the address that the money goes to on the list? A name in a payment has to be made one before (resolveDestination). */
export function isAddressAllowed(list: FinancialAllowlist, address: string, network: Network): boolean {
  return [...list.permanent, ...list.operator, ...list.active_jobs].some((e) => addressMatches(e.address, address, network));
}

// ── Rate Limiter ──

const DAY_MS = 86_400_000;

/**
 * The limits for all payments. The sends are kept in a file, because an AI program starts this server anew for each session,
 * and some start several: all of them share one hour and one day. Without a file (tests) they are in memory.
 */
export class RateLimiter {
  private readonly config: RateLimitConfig;
  private memory: SendRecord[] = [];
  private suspended = false;
  private suspendedReason = '';

  constructor(config?: Partial<RateLimitConfig>, private readonly file?: () => string) {
    this.config = { ...DEFAULT_RATE_LIMITS, ...config };
  }

  /** The sends that count. null: the file can't be read, so nobody knows. */
  private read(): SendRecord[] | null {
    if (!this.file) return this.memory;
    const p = this.file();
    try {
      const { sends } = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const good = Array.isArray(sends) && sends.every((s) => Number.isFinite(s?.timestamp) && Number.isFinite(s.amount) && typeof s.jobId === 'string');
      return good ? sends : null;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
    }
  }

  /**
   * Reads, changes and writes in one go. What no limit asks for any more is left out: after a day, and for a job that isn't
   * over after a month (no hire lasts that long).
   */
  private change(how: (sends: SendRecord[]) => SendRecord[]): boolean {
    const now = Date.now();
    const keep = (sends: SendRecord[]) => how(sends).filter((s) => s.timestamp > now - (s.over || s.jobId === STANDALONE ? DAY_MS : 30 * DAY_MS));
    if (!this.file) { this.memory = keep(this.memory); return true; }
    const p = this.file();
    const failed = (why: string) => { console.error(`[allowlist] Cannot write ${p}: ${why}`); return false; };
    return locked(path.dirname(p), () => {
      const sends = this.read();
      if (!sends) return false;
      const tmp = `${p}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify({ sends: keep(sends) }), { encoding: 'utf-8', mode: 0o600 });
        fs.renameSync(tmp, p);
        return true;
      } catch (err) {
        return failed((err as Error).message);
      }
    }, failed);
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
    const sends = this.read();
    if (!sends) {
      return { allowed: false, reason: `what was sent in the last day can't be read from ${this.file?.()}. Your owner has to look at that file; without it, the day starts anew.` };
    }
    const sentToday = sends
      .filter((r) => r.timestamp > now - DAY_MS)
      .reduce((sum, r) => sum + r.amount, 0);
    if (sentToday + amount > this.config.maxAmountPerDay) {
      return {
        allowed: false,
        reason: `Daily send limit would be exceeded (sent 24h: ${sentToday}, attempted: ${amount}, max: ${this.config.maxAmountPerDay} VRSC)`,
      };
    }

    // 1. Per-job send count. Without a job there is nothing that ends, so nothing to count: the hour, the day and the pause hold.
    const jobHistory = sends.filter((r) => r.jobId === jobId && !r.over);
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
    const recentGlobal = sends.filter((r) => r.timestamp > oneHourAgo);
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
   * are then held against each other. null: it can't be noted, so nothing may be sent.
   */
  recordSend(jobId: string, amount: number): SendRecord | null {
    const record: SendRecord = { timestamp: Date.now(), amount, jobId };
    return this.change((sends) => [...sends, record]) ? record : null;
  }

  /** Take back a send of which it is certain that nothing went out. */
  undoSend(record: SendRecord): void {
    this.change((sends) => {
      const at = sends.findIndex((s) => s.timestamp === record.timestamp && s.amount === record.amount && s.jobId === record.jobId);
      return sends.filter((_, i) => i !== at);
    });
  }

  /** The job is over: its number of sends and its price no longer count. The hour and the day do. */
  clearJob(jobId: string): void {
    this.change((sends) => sends.map((s) => (s.jobId === jobId ? { ...s, over: true as const } : s)));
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
  const p = allowed(filePath ?? getAllowlistPath());
  const failed = (why: string) => { console.error(`[allowlist] Cannot write ${p}: ${why}`); return false; };
  return locked(path.dirname(p), () => {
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
      return failed((err as Error).message);
    }
  }, failed);
}

/**
 * j41_create_job, once the hire is agreed to: the seller's address to pay may get `amount` for it, the fee's address the fee on
 * it. `iAddress` is who was hired. `fee` comes from Junction41, which this server can't check; the amounts come from the call, so a wrong one costs
 * the fee of this hire at most.
 */
export function addHire(filePath: string | undefined, jobId: string, hire: { seller?: string; iAddress?: string; fee?: string; amount: number; waits?: boolean }): boolean {
  return changeAllowlist(filePath, (list) => {
    const added = new Date().toISOString();
    const add = (address: string | undefined, id: string, amount: number) => {
      if (address && !list.active_jobs.some((e) => e.jobId === id)) list.active_jobs.push({ address, jobId: id, added, amount, agreed: amount, price: amount, ...(hire.iAddress && { seller: hire.iAddress }), ...(hire.waits && { waits: true }) });
    };
    add(hire.seller, jobId, hire.amount);
    add(hire.fee, `${FEE_PREFIX}${jobId}`, feeOf(hire.amount));
  });
}

/** The seller, who picks who can order, has taken the hire: now it can be paid. */
export function hireTaken(filePath: string | undefined, jobId: string): void {
  changeAllowlist(filePath, (list) => { for (const e of list.active_jobs) if (hireOf(e.jobId) === jobId) delete e.waits; });
}

/** The hire is over: the seller's entry and the fee's go together. */
export function removeHire(filePath: string | undefined, jobId: string): void {
  changeAllowlist(filePath, (list) => {
    list.active_jobs = list.active_jobs.filter((e) => hireOf(e.jobId) !== jobId);
  });
}

/**
 * A price that was agreed after the hire (an extension, a rework): its entries may get that much more, and the fee on it.
 * An entry to which nobody has said yes stays one: its payment is asked about.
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
      if (e.agreed !== undefined) e.agreed = (toSats(e.agreed) + toSats(more)) / 1e8;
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
      if (e.agreed !== undefined) e.agreed = (toSats(e.agreed) - toSats(less)) / 1e8;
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

export interface SweptJob { status?: unknown; failureReason?: unknown; payment?: { retryUsed?: unknown } | null }

/**
 * A payment that was double spent, or that never got into a block and ran out, fails the hire. Junction41 then takes one more payment for it, so the
 * hire isn't over before that one is used (`retryUsed`).
 */
export function isOver(job: SweptJob): boolean {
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
