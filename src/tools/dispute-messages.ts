/**
 * Final review (lane C, I6/M8): the job hash a dispute message signs, and the withdraw message.
 *
 * The dispute routes verify a signature over the JOB HASH (backend src/api/routes/jobs.ts,
 * generateDisputeRespondMessage / generateReworkAcceptMessage / generateDisputeWithdrawMessage, and
 * the legacy truncated form for respond and rework-accept). These tools used to sign
 * `job.signatures.request` (the buyer's request signature, always set), so every call was a 401.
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
 * Byte-identical to the backend's generateDisputeWithdrawMessage and SDK 2.17's
 * buildDisputeWithdrawMessage (the pinned SDK 2.14.1 has no builder for it). Full job hash.
 */
export function buildDisputeWithdrawMessage(jobHash: string, timestamp: number): string {
  return `J41-DISPUTE-WITHDRAW|Job:${jobHash}|Ts:${timestamp}`;
}
