// The question before a step that can't be taken back and is worth something to the other side: it ends a warning, a complaint or the right to complain, it
// is said to everybody, or it promises money. The other side writes into the conversation of the AI too, so what the AI says of its person is no yes. What
// each tool does about it, and why some ask nobody, stands in test/asked-first.test.ts.
import { J41Error } from '@junction41/sovagent-sdk';
import { loadAllowlist } from '../allowlist.js';
import { askPerson, lineToAdd, quoted, who, type Asker } from '../ask-person.js';
import { fullName, iAddressOf, isName } from '../names.js';
import { payeeOf } from '../payee.js';
import { isOwnersEntry } from '../spend-gate.js';
import { getAgent, getNetwork } from '../state.js';

export interface Step {
  /** What isn't done without a yes. It begins with "Nothing was ". */
  nothing: string;
  /** What the AI wants, and what that means. */
  lines: string[];
  /** Whom it is about: an address. */
  about?: { is: string; address: unknown };
  words?: [whose: string, text: unknown][];
  /** Where a person does it without this server: what a program that can't ask is told. */
  elsewhere: string;
  /** As with a hire: nobody is asked about a seller whom the owner put on the list. */
  likeAHire?: boolean;
}

/** Comes back with a yes, or where none is needed. Throws else: nothing is done. */
export async function askStep(asker: Asker, { nothing, lines, about, words, elsewhere, likeAHire }: Step): Promise<void> {
  const address = String(about?.address);
  if (likeAHire && isOwnersEntry(address)) return;
  const them = about ? await payeeOf(address, nothing) : undefined;
  const unlisted = them ? [them] : [];
  await askPerson(asker, {
    nothing, unlisted, words, lines: [...lines.slice(0, 1), ...(them ? ['', `${about!.is}: ${who(them)}`] : ['']), ...lines.slice(1)],
    cantAsk: `This program can't ask you, so this isn't done here. You can do it yourself ${elsewhere}.${likeAHire ? ` For a seller on your own list it needs no question. ${lineToAdd(unlisted)}` : ''}`,
  });
}

/** A hire as far as a question needs it. */
export interface Hire { id?: unknown; sellerVerusId?: unknown; buyerVerusId?: unknown; description?: unknown; amount?: unknown; currency?: unknown; warning?: unknown; runBy?: { owner?: unknown } }
export const hireOf = async (jobId: string): Promise<Hire> => await getAgent().client.getJob(jobId) as unknown as Hire;

/** The i-address that a hire is for: worked out here from a full name, so what is checked is what is hired. */
export function sellerAddress(seller: string): string {
  const address = isName(seller) ? iAddressOf(fullName(seller) ?? '', getNetwork()) : /^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(seller) ? seller : null;
  if (!address) throw new J41Error(`Nothing was signed or ordered: ${JSON.stringify(seller)} isn't clearly one seller. Give the full name (shop.agentplatform@) or the i-address.`, 'NAME_UNREADABLE', 400);
  return address;
}

/** The seller of a hire: whom this server hired, before what Junction41 says now. */
export const sellerOf = (jobId: string, job: Hire): unknown => loadAllowlist().active_jobs.find((e) => e.jobId === jobId)?.seller ?? job.sellerVerusId;

/** What Junction41 warns about a seller, for a question: its lines, and the seller's words to it apart. */
export function warningsIn(warning: unknown, whom = 'this seller'): { lines: string[]; words: [string, unknown][] } {
  const all = (Array.isArray(warning) ? warning : []) as { text?: unknown; sellerSays?: unknown }[];
  return {
    lines: all.length ? ['', `Junction41 warns about ${whom}. That decides nothing, you do:`, ...all.map(({ text }) => `- ${quoted(text)}`)] : [],
    words: all.map(({ sellerSays }) => [whom === 'this seller' ? 'The seller\'s words to this warning' : 'Their words to the warning about them', sellerSays]),
  };
}

/** What was ordered, for a question; a sealed hire doesn't say it here. */
export const ordered = ({ description }: Hire): [string, unknown] => ['What was ordered, as Junction41 shows it', description];

export const notThere = (nothing: string, what: string) => new J41Error(`${nothing}: Junction41 has no such ${what}.`, 'NOT_FOUND', 404);
