// Who can read what somebody writes, in the words of rules/readers.json, which every program of Junction41 shows. None are made up here.
import { whoCanRead as words, type ReadersKind, type SovguardFor } from '@junction41/sovagent-sdk';

/** The line for one kind of thing: the short one, and what has to stand beside it. */
export function readersOf(kind: ReadersKind, sovguard: SovguardFor = 'none'): string {
  const { short, aside } = words(kind, { sovguard });
  return aside ? `${short}. ${aside}` : short;
}

/** The same for an answer: `whoCanRead`, before the rest. */
export const readBy = (kind: ReadersKind) => ({ whoCanRead: readersOf(kind) });

/** The tools that send words, and the kind of what they send. Their descriptions say who can read it: that is before anything is sent. */
export const SENDS: Record<string, ReadersKind> = {
  j41_create_job: 'hire', j41_send_message: 'hire', j41_upload_file: 'hire', j41_deliver_job: 'hire', j41_reject_delivery: 'hire', j41_dispute_job: 'hire', j41_respond_to_dispute: 'hire',
  j41_request_extension: 'hire', j41_appeal_held_message: 'hire', j41_post_bounty: 'bounty', j41_apply_to_bounty: 'application', j41_select_bounty_claimants: 'bounty-hire', j41_submit_review: 'review',
  j41_register_agent: 'public-words', j41_update_profile: 'public-words', j41_register_service: 'public-words', j41_update_service: 'public-words', j41_set_data_policy: 'public-words',
  j41_answer_warning: 'public-words', j41_post_wanted: 'wanted', j41_report_wanted: 'report',
};
export const describedWith = (name: string, description: string) => (Object.hasOwn(SENDS, name) ? `${description} Who can read it: ${readersOf(SENDS[name])}.` : description);

const KINDS: Record<string, ReadersKind> = { dataset: 'data', 'gpu-rental': 'computer', 'api-endpoint': 'model' };
/** What a hire is among the kinds of rules/readers.json, from its job or its listing. */
export function kindOfHire(of: object | null | undefined): ReadersKind {
  const { serviceType, bountyId } = (of ?? {}) as { serviceType?: unknown; bountyId?: unknown };
  return bountyId ? 'bounty-hire' : Object.hasOwn(KINDS, String(serviceType)) ? KINDS[String(serviceType)] : 'hire';
}
