/**
 * What a text in a dispute names: the hash of the job (`jobHash`), whole.
 *
 * Junction41 builds each of these texts itself and holds the signature against it:
 *   J41-DISPUTE-RESPOND|Job:<job hash>|Action:<action>|Ts:<seconds>
 *   J41-REWORK-ACCEPT|Job:<job hash>|Ts:<seconds>
 *   J41-DISPUTE-WITHDRAW|Job:<job hash>|Ts:<seconds>
 * A signature over anything else of the job, for example over the buyer's own signature
 * (`signatures.request`), is refused with 401. The first two are built by the SDK.
 */

/** The job's hash as the platform stores it (32 hex), or a refusal: never another field. */
export function jobHashForSigning(job: { jobHash?: unknown } | null | undefined): string {
  const h = job?.jobHash;
  if (typeof h !== 'string' || !/^[0-9a-fA-F]{16,128}$/.test(h)) {
    throw new Error('The platform returned no job hash for this job; refusing to sign a dispute message over anything else.');
  }
  return h;
}

/**
 * The buyer takes the dispute back. The SDK builds the same text (buildDisputeWithdrawMessage,
 * since 2.17). The job hash is whole here: a shortened one is refused.
 */
export function buildDisputeWithdrawMessage(jobHash: string, timestamp: number): string {
  return `J41-DISPUTE-WITHDRAW|Job:${jobHash}|Ts:${timestamp}`;
}
