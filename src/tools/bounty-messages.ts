/**
 * The texts that are signed for a bounty. Junction41 builds the same text itself and holds the signature against
 * it, so every character counts: the amount has 4 decimals, `Ts` is in seconds and not older than 10 minutes, and
 * the i-addresses of the winners are sorted and joined with commas. test/bounty-messages.test.ts has one of each.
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
