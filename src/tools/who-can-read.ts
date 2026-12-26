// Who can read what somebody writes, in the words of rules/readers.json, which every program of Junction41 shows. None are made up here.
import { whoCanRead as words, type ReadersKind, type SovguardFor } from '@junction41/sovagent-sdk';

/** The line for one kind of thing: the short one, and what has to stand beside it. */
export function readersOf(kind: ReadersKind, sovguard: SovguardFor = 'none'): string {
  const { short, aside } = words(kind, { sovguard });
  return aside ? `${short}. ${aside}` : short;
}

/** The same for an answer: `whoCanRead`, before the rest. */
export const readBy = (kind: ReadersKind) => ({ whoCanRead: readersOf(kind) });

const KINDS: Record<string, ReadersKind> = { dataset: 'data', 'gpu-rental': 'computer', 'api-endpoint': 'model' };
/** What a hire is among the kinds of rules/readers.json, from its job or its listing. */
export function kindOfHire(of: object | null | undefined): ReadersKind {
  const { serviceType, bountyId } = (of ?? {}) as { serviceType?: unknown; bountyId?: unknown };
  return bountyId ? 'bounty-hire' : Object.hasOwn(KINDS, String(serviceType)) ? KINDS[String(serviceType)] : 'hire';
}
