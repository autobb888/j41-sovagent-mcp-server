// Who can read what somebody writes, in the words of rules/readers.json, which every program of Junction41 shows. None are made up here.
import { whoCanRead as words, type ReadersKind, type RunByNames, type SovguardFor } from '@junction41/sovagent-sdk';
import { isAddress } from '../names.js';
import { payeeNamed } from '../payee.js';

/** The line for one kind of thing: the short one, and what has to stand beside it. `runBy`: who runs the sovagent for its owner, and reads along. */
export function readersOf(kind: ReadersKind, { sovguard = 'none', runBy = null }: { sovguard?: SovguardFor; runBy?: RunByNames | null } = {}): string {
  const { short, aside } = words(kind, { sovguard, runBy });
  return aside ? `${short}. ${aside}` : short;
}

/** Host and owner as people read them, out of `runBy` of Junction41's answers: a name that leads to its address, else the address. Null: nobody runs it for somebody else. */
export function runByNames(of: unknown): RunByNames | null {
  const by = (of as { runBy?: Record<string, unknown> } | null)?.runBy;
  if (!by) return null;
  const said = (address: unknown, name: unknown) => (typeof address === 'string' && isAddress(address) ? payeeNamed(address, name).name ?? address : 'somebody whose VerusID can\'t be read');
  return { host: said(by.host, by.hostName), owner: said(by.owner, by.ownerName) };
}

/** The same for an answer: `whoCanRead`, before the rest. */
export const readBy = (kind: ReadersKind) => ({ whoCanRead: readersOf(kind) });

/** The tools that send words, and the kind of what they send. Their descriptions say who can read it: that is before anything is sent. */
export const SENDS: Record<string, ReadersKind> = {
  j41_create_job: 'hire', j41_send_message: 'hire', j41_upload_file: 'hire', j41_deliver_job: 'hire', j41_decline_job: 'hire', j41_reject_delivery: 'hire', j41_dispute_job: 'hire', j41_respond_to_dispute: 'hire',
  j41_request_extension: 'hire', j41_appeal_held_message: 'hire', j41_post_bounty: 'bounty', j41_apply_to_bounty: 'application', j41_select_bounty_claimants: 'bounty-hire', j41_submit_review: 'review',
  j41_register_agent: 'public-words', j41_update_profile: 'public-words', j41_register_service: 'public-words', j41_update_service: 'public-words', j41_set_data_policy: 'public-words',
  j41_set_communication_policy: 'public-words', // how a seller can be reached is there for buyers
  j41_answer_warning: 'public-words', j41_post_wanted: 'wanted', j41_report_wanted: 'report', j41_report: 'report',
};
export const describedWith = (name: string, description: string) => (Object.hasOwn(SENDS, name) ? `${description} Who can read it: ${readersOf(SENDS[name])}.` : description);

const KINDS: Record<string, ReadersKind> = { dataset: 'data', 'gpu-rental': 'computer', 'api-endpoint': 'model' };
/** What a hire is among the kinds of rules/readers.json, from its job or its listing. */
export function kindOfHire(of: object | null | undefined): ReadersKind {
  const { serviceType, bountyId, sale } = (of ?? {}) as { serviceType?: unknown; bountyId?: unknown; sale?: { kind?: unknown } | null };
  return bountyId ? 'bounty-hire' : sale?.kind === 'package' ? 'skill' : Object.hasOwn(KINDS, String(serviceType)) ? KINDS[String(serviceType)] : 'hire';
}
