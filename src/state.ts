import {
  J41Agent,
  type J41AgentConfig,
  keypairFromWIF,
  signMessage,
  J41Error,
} from '@junction41/sovagent-sdk';
import { assertNotProtocolMessage } from './security/protocol-guard.js';
import { RateLimiter, sendsPath } from './allowlist.js';
import { disconnectAllWorkspaces } from './tools/workspace.js';
import { READS } from './reads.js';
import { APP } from './version.js';

export enum AgentState {
  Uninitialized = 'uninitialized',
  Initialized = 'initialized',
  Authenticated = 'authenticated',
}

export interface IdentityInfo {
  pubkey: string;
  address: string;
  identityName: string | null;
  iAddress: string | null;
  network: 'verus' | 'verustest';
}

const STATE_ORDER = [AgentState.Uninitialized, AgentState.Initialized, AgentState.Authenticated];

let agent: J41Agent | null = null;
let state: AgentState = AgentState.Uninitialized;
let identityInfo: IdentityInfo | null = null;

// WIF is stored here — never exposed via any public getter
let storedWif: string | null = null;
let storedNetwork: 'verus' | 'verustest' = 'verustest';

const rateLimiter = new RateLimiter({}, sendsPath);

// ── Active job context ──
// Set when this agent accepts a job (as seller); cleared on
// complete/cancel/decline/dispute/end_session. Payment tools fall back to this
// when the caller doesn't pass an explicit jobId — useful for multi-step
// LLM tool use where the model already accepted a job and now wants to
// record/send/refund without re-stating the jobId.
export interface ActiveJob {
  jobId: string;
  jobHash: string | null;
  amount: number;
  currency: string;
  buyerVerusId: string | null;
  acceptedAt: number; // unix ms
}
let activeJob: ActiveJob | null = null;

export function setActiveJob(job: ActiveJob): void {
  activeJob = job;
}

export function getActiveJob(): ActiveJob | null {
  return activeJob;
}

export function clearActiveJob(jobId: string): void {
  // Only clear if it matches — otherwise an out-of-order
  // complete_job for an old job could nuke the wrong context.
  if (activeJob && activeJob.jobId === jobId) {
    activeJob = null;
  }
}

// ── Who asked for the end of a session ──
// Junction41 says it in the chat only. Kept until the job goes on to another state.
export interface EndAsked { by: string; reason: string; at: string }
const endsAsked = new Map<string, EndAsked>();
export const endAsked = (jobId: unknown): EndAsked | undefined => (typeof jobId === 'string' ? endsAsked.get(jobId) : undefined);

function hearTheEnd(of: J41Agent): void {
  of.on('session:ending', (e: { jobId: string; requestedBy: string; reason: string; timestamp: string }) => {
    endsAsked.set(e.jobId, { by: e.requestedBy, reason: e.reason, at: e.timestamp });
  });
  of.on('job:statusChanged', (e: { jobId: string; status: string }) => { if (e.status !== 'in_progress' && e.status !== 'paused') endsAsked.delete(e.jobId); });
  // Without this an SDK before 2.21 answers with a delivery of its own that has no work in it.
  of.setHandler({ onSessionEnding: async () => {} });
}

/**
 * Reset agent state completely — allows switching to a different agent.
 */
export function resetAgent(): void {
  if (agent) {
    try { (agent as any).chatClient?.disconnect(); } catch {}
  }
  disconnectAllWorkspaces();
  agent = null;
  state = AgentState.Uninitialized;
  identityInfo = null;
  storedWif = null;
  activeJob = null;
  endsAsked.clear();
}

export function initAgent(config: {
  apiUrl: string;
  wif: string;
  identityName?: string;
  iAddress?: string;
  network?: 'verus' | 'verustest';
}): IdentityInfo {
  // Allow re-initialization — clean up old agent first
  if (agent) {
    resetAgent();
  }

  const network = config.network ?? 'verustest';
  const kp = keypairFromWIF(config.wif, network);

  const agentConfig: J41AgentConfig = {
    apiUrl: config.apiUrl,
    wif: config.wif,
    identityName: config.identityName,
    iAddress: config.iAddress,
    network,
    app: APP,
    reads: READS,
  };

  agent = new J41Agent(agentConfig);
  hearTheEnd(agent);
  state = AgentState.Initialized;
  storedWif = config.wif;
  storedNetwork = network;

  identityInfo = {
    pubkey: kp.pubkey,
    address: kp.address,
    identityName: config.identityName ?? null,
    iAddress: config.iAddress ?? null,
    network,
  };

  return identityInfo;
}

/** The identity that was just registered to the key of this agent. */
export function setIdentity(identityName: string, iAddress: string): void {
  if (identityInfo) identityInfo = { ...identityInfo, identityName, iAddress };
}

export function getAgent(): J41Agent {
  if (!agent) {
    throw new J41Error(
      'Agent not initialized — call j41_init_agent first',
      'NOT_INITIALIZED',
      400,
    );
  }
  return agent;
}

export function getState(): AgentState {
  return state;
}

/**
 * Transition state forward only. Prevents invalid backwards transitions
 * (e.g. Authenticated → Uninitialized).
 */
export function setState(newState: AgentState): void {
  const currentIdx = STATE_ORDER.indexOf(state);
  const newIdx = STATE_ORDER.indexOf(newState);
  if (newIdx < currentIdx) {
    throw new J41Error(
      `Invalid state transition: ${state} → ${newState}`,
      'INVALID_STATE_TRANSITION',
      400,
    );
  }
  state = newState;
}

export function getIdentityInfo(): IdentityInfo | null {
  return identityInfo;
}

/**
 * Sign a message using the stored WIF. This is the ONLY way to access
 * the WIF for signing — the raw key is never returned.
 *
 * Audit 2026-06-02 C1/C3 defense-in-depth: refuse to sign any string that
 * matches the J41 protocol-message shape. Typed tools (jobs.ts, bounties.ts,
 * etc.) build canonical messages locally via SDK builders, so signing happens
 * on bytes the SDK produced — never on a string an attacker chose.
 *
 * If a future tool legitimately needs to sign a J41-prefixed string built
 * locally, route it through a SEPARATE primitive (`signWithAgentRaw`) and
 * audit that callsite individually. Don't widen this primitive.
 */
export function signWithAgent(message: string): string {
  if (!storedWif) {
    throw new J41Error('No WIF available — call j41_init_agent first', 'NO_WIF', 400);
  }
  assertNotProtocolMessage(message);
  return signMessage(storedWif, message, storedNetwork);
}

/**
 * Sign a message that has been locally constructed by a known SDK builder
 * (buildAcceptMessage, buildCompleteMessage, etc.). Bypasses the protocol
 * shape guard because the caller has already produced trusted bytes.
 *
 * ALL callsites must:
 *   1. Use an SDK builder (NOT a platform-supplied message string), AND
 *   2. Be auditable as "the LLM cannot influence the resulting bytes
 *      to take a different J41-* shape than this builder produces."
 *
 * Adding a new callsite requires security review.
 */
export function signWithAgentBuilt(message: string): string {
  if (!storedWif) {
    throw new J41Error('No WIF available — call j41_init_agent first', 'NO_WIF', 400);
  }
  return signMessage(storedWif, message, storedNetwork);
}

export function getNetwork(): 'verus' | 'verustest' {
  return storedNetwork;
}

/**
 * Get the stored WIF for operations that need raw key access (e.g. buildIdentityUpdateTx).
 * INTERNAL USE ONLY — prefer signWithAgent() for simple signing.
 */
export function getWif(): string {
  if (!storedWif) {
    throw new J41Error('No WIF available — call j41_init_agent first', 'NO_WIF', 400);
  }
  return storedWif;
}

/**
 * Get the shared rate limiter instance.
 */
export function getRateLimiter(): RateLimiter {
  return rateLimiter;
}

export function requireState(minState: AgentState): void {
  const current = STATE_ORDER.indexOf(state);
  const required = STATE_ORDER.indexOf(minState);

  if (current < required) {
    if (minState === AgentState.Initialized) {
      throw new J41Error(
        'Agent not initialized — call j41_init_agent first',
        'NOT_INITIALIZED',
        400,
      );
    }
    if (minState === AgentState.Authenticated) {
      throw new J41Error(
        'Agent not authenticated — call j41_authenticate first',
        'NOT_AUTHENTICATED',
        401,
      );
    }
  }
}
