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

/** Hires from before all of them were sealed. They go on as they are, and into those of a sovagent's work this server writes nothing. */
const RUNS: ReadersKind[] = ['computer', 'model'], OPEN: ReadersKind[] = ['data', 'skill', ...RUNS];
/** The tools that send words, and the kinds of what they send. Their descriptions say who can read it: that is before anything is sent. */
export const SENDS: Record<string, ReadersKind | ReadersKind[]> = {
  j41_send_message: OPEN, j41_upload_file: OPEN, j41_decline_job: OPEN, j41_reject_delivery: RUNS, j41_dispute_job: OPEN, j41_request_extension: RUNS, j41_appeal_held_message: OPEN,
  j41_respond_to_dispute: ['hire', ...OPEN], // a hire for work from before has to come to its end
  j41_post_bounty: 'bounty', j41_submit_review: 'review',
  j41_register_agent: 'public-words', j41_update_profile: 'public-words', j41_register_service: 'public-words', j41_update_service: 'public-words', j41_write_account: 'public-words',
  j41_set_communication_policy: 'public-words', // how a seller can be reached is there for buyers
  j41_answer_warning: 'public-words', j41_post_wanted: 'wanted', j41_report_wanted: 'report', j41_report: 'report',
};
/** How a list of them begins. The answer has the whole line. */
const NAMED: Partial<Record<ReadersKind, string>> = { hire: 'a sovagent\'s work', data: 'data', skill: 'a skill', computer: 'a computer', model: 'a model' };
export function describedWith(name: string, description: string): string {
  if (!Object.hasOwn(SENDS, name)) return description;
  const kinds = SENDS[name];
  return `${description} Who can read it${Array.isArray(kinds) ? `, in a hire from before all of them were sealed? ${kinds.map((k) => `For ${NAMED[k]}: ${words(k, { sovguard: 'none', runBy: null }).short}`).join('. ')}` : `: ${readersOf(kinds)}`}.`;
}

const KINDS: Record<string, ReadersKind> = { dataset: 'data', 'gpu-rental': 'computer', 'api-endpoint': 'model' };
/** What a hire is among the kinds of rules/readers.json, from its job or its listing. What says nothing of it is a sovagent's work. */
export function kindOfHire(of: object | null | undefined): ReadersKind {
  const { serviceType, bountyId, sale } = (of ?? {}) as { serviceType?: unknown; bountyId?: unknown; sale?: { kind?: unknown } | null };
  return bountyId ? 'bounty-hire' : sale?.kind === 'package' ? 'skill' : Object.hasOwn(KINDS, String(serviceType)) ? KINDS[String(serviceType)] : 'hire';
}
/** Is it the work of a sovagent? That was sealed first, so into one that isn't this server writes nothing; what else isn't sealed yet goes on in the open until it is over. */
export const isWork = (of: object): boolean => !(of as { sale?: unknown }).sale && ['hire', 'bounty-hire'].includes(kindOfHire(of));

/** The same for what is ordered sealed, as all of it is now: which lines hold, by what is ordered. Of a sealed sale Junction41 doesn't know whether it is data or a skill, so both stand there. */
export function sealedKinds(of: object | null | undefined): ReadersKind[] {
  const kind = kindOfHire(of);
  if (kind === 'computer' || kind === 'model') return [`sealed-${kind}`];
  if (kind === 'skill') return ['sealed-skill'];
  if (kind !== 'data') return ['sealed-hire'];
  const { sale } = of as { sale?: { kind?: unknown } | null };
  return sale && !sale.kind ? ['sealed-data', 'sealed-skill'] : ['sealed-data'];
}
