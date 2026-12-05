/**
 * Canonical bounty signing messages. Byte-identical to the backend builders in
 * src/api/routes/bounties.ts (golden-tested in every client).
 */
export function buildPostBountyMessage(title: string, amount: number | string, currency: string, timestamp: number): string {
  const amt = Number(amount).toFixed(4);
  return `J41-BOUNTY|Post:${title}|Amount:${amt}|Currency:${currency}|Ts:${timestamp}|I commit to funding this bounty.`;
}

export function buildApplyBountyMessage(bountyId: string, serviceId: string, applicantVerusId: string, timestamp: number): string {
  return `J41-BOUNTY-APPLY|Bounty:${bountyId}|Service:${serviceId}|Applicant:${applicantVerusId}|Ts:${timestamp}|I apply to claim this bounty with this listing.`;
}

export function buildBountyAwardMessage(bountyId: string, applicantVerusIds: string[], timestamp: number): string {
  const sorted = [...applicantVerusIds].sort().join(',');
  return `J41-BOUNTY-AWARD|Bounty:${bountyId}|Applicants:${sorted}|Ts:${timestamp}|I award this bounty to the listed applicants.`;
}
