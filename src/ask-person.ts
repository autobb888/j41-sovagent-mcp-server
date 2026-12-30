// The question to the person before this server signs a hire or pays somebody who isn't on the owner's own list, and before what can't be
// taken back and is worth something to the other side (src/tools/ask-step.ts). The program that
// the AI runs in shows it and brings the answer (MCP's `elicitation`), so a yes is as good as that program. What the AI writes in
// its call is never a yes, and no yes lifts a limit: those are held against every payment after it once more (spend-gate.ts).
import { J41Error } from '@junction41/sovagent-sdk';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { listOf, warningsOf } from './account-warnings.js';
import { getAllowlistPath, toSats } from './allowlist.js';
import type { Payee } from './payee.js';
import { getAgent, getNetwork } from './state.js';

/** The program at the other end, and the call that the question belongs to: what a tool's handler gets as its second argument. */
export interface Asker { server: McpServer; extra?: { signal?: AbortSignal; requestId?: string | number } }

/** An account that a question names, what the question calls it, and the warning about it that is known already. Null: it has none. Left out: not known. */
export interface Named { address: string; whom: string; warning?: unknown }

export interface Question {
  /** What isn't done without a yes. Every refusal starts with it. */
  nothing: string;
  /** What was checked or worked out here, a line each. */
  lines: string[];
  /** Whose words, and the words: of the AI, of the other side. They come after all the rest, marked. */
  words?: [whose: string, text: unknown][];
  /** Who isn't on the owner's list: what a program that can't ask is told to have added. */
  unlisted: Payee[];
  /** Who is named beside those. Junction41's warnings about all of them stand in the question. */
  about?: Named[];
  /** What a program that can't ask is told where it isn't about hiring or paying. */
  cantAsk?: string;
}

/** How long the person has. An answer after that counts for nothing. */
const WAIT_MS = 5 * 60_000;

// ── What stands in a question ──

/** An amount in full, never as 1e-7. */
export const inFull = (sats: number): string => (sats / 1e8).toFixed(8).replace(/\.?0+$/, '');

/** The coin that this server pays with. */
export const coin = (): string => (getNetwork() === 'verus' ? 'VRSC' : 'VRSCTEST');

/** The chain's own coin, under either of its names: the only one that the payment tools send. */
export const isNative = (currency: unknown): boolean => ['VRSC', 'VRSCTEST'].includes(String(currency).toUpperCase());

/** An amount that can be shown as it is: at least one satoshi, and small enough to be counted exactly. */
export function readableAmount(amount: number, nothing: string): number {
  const sats = toSats(amount);
  if (!Number.isSafeInteger(sats) || sats < 1) throw new J41Error(`${nothing}: ${amount} isn't an amount that can be paid.`, 'AMOUNT_UNREADABLE', 400);
  return sats;
}

const MOST = 200;
/**
 * Words that aren't ours, so that they can't look like a line of the question: in one line and in quotation marks of which they
 * have none themselves, without control and direction characters, blank letters and what programs show as something else
 * (links, tags, code), and cut when they are long.
 */
export function quoted(text: unknown): string {
  const all = [...String(text ?? '')], clean = [...onOneLine(text)];
  return clean.length > MOST ? `“${clean.slice(0, MOST).join('')}…” (cut: it has ${all.length} characters)` : `“${clean.join('')}”`;
}

const onOneLine = (text: unknown): string => [...String(text ?? '')].join('')
  .replace(/[\p{C}\p{Z}\s\u115F\u1160\u2800\u3164\uFFA0]+/gu, ' ')
  .replace(/(\p{M}{2})\p{M}+/gu, '$1') // piled up, they reach into other lines
  .replace(/["\p{Pi}\p{Pf}„‟〝〞〟＂]/gu, '\'')
  .replace(/[<[`>\]]/g, (c) => ({ '<': '(', '[': '(', '`': '\'', '>': ')', ']': ')' })[c]!)
  .trim();

/** Junction41's sentence about an account. The dispatcher writes it in the same form. */
const mark = ({ text, label }: { text: unknown; label?: unknown }): string => `[!] ${[...onOneLine(label || 'Warning')].slice(0, MOST).join('')}: ${[...onOneLine(text)].slice(0, 2 * MOST).join('')}`;

/** An id or a currency as it is; quoted when it is anything else. */
export const plainOr = (text: unknown): string => (/^[\w-]{1,64}$/.test(String(text)) ? String(text) : quoted(text));

/** A name with what isn't a plain letter written out: a Russian а would look like an a. */
const nameOf = (name: string): string => {
  const plain = [...name].map((c) => (/[ -~]/.test(c) ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`)).join('');
  return /^[\w.@-]+$/.test(plain) ? plain : quoted(plain);
};

/** The name and the address, as they were checked here. */
export function who({ address, name }: Payee): string {
  if (name && name.length <= 100) return `${nameOf(name)} (${address})`;
  if (!address.startsWith('i')) return `${address} (an address that has no name: this server can't say whose it is)`;
  return `${address} (${name ? 'its name is too long to be shown' : 'no name could be confirmed for it'})`;
}

// ── Asking ──

export const canAsk = ({ server }: Asker): boolean => Boolean(server.server?.getClientCapabilities()?.elicitation?.form);

/** What the owner adds to the list, once, so that these need no question. */
export function lineToAdd(unlisted: Payee[]): string {
  const lines = unlisted.map(({ address, name }) => JSON.stringify({ address, label: name && name.length <= 100 ? nameOf(name) : 'who this is' }));
  return `If you want ${lines.length > 1 ? 'these' : 'this one'} on your list, add ${lines.length > 1 ? 'these lines' : 'this line'} under "operator" in ${getAllowlistPath()} yourself: ${lines.join(', ')}`;
}

/** Why a program that can't ask gets no further, and what helps. */
export const cantAsk = (unlisted: Payee[]): string => `This program can't ask you, so only those on your own list are hired and paid here. ${lineToAdd(unlisted)}`;

/** What Junction41 warns about those whom a question names: its lines, and their own words to it apart. */
async function warningsAbout(named: Named[]): Promise<{ lines: string[]; words: [string, unknown][] }> {
  const { found, isRead } = await warningsOf(named.map(({ address }) => address));
  const each = named.filter(({ address }, i) => named.findIndex((n) => n.address === address) === i);
  const all = each.map(({ address, whom, warning }) => ({ whom, warning: found.get(address) ?? listOf(warning) })).filter(({ warning }) => warning.length);
  const isKnown = isRead || each.every(({ address, warning }) => !address.startsWith('i') || warning !== undefined);
  return {
    lines: [
      ...all.flatMap(({ whom, warning }) => ['', `Junction41 warns about ${whom}. That decides nothing, you do:`, ...warning.map(mark)]),
      ...(isKnown ? [] : ['', 'Junction41\'s warnings couldn\'t all be read. There may be one that doesn\'t stand here.']),
    ],
    words: all.flatMap(({ whom, warning }) => warning.map(({ sellerSays }) => [`The words of ${whom} to this warning`, sellerSays] as [string, unknown])),
  };
}

/** Comes back only with a yes. No, no answer, an answer that isn't clear and a program that can't ask throw: nothing is done. */
export async function askPerson({ server, extra }: Asker, { nothing, lines, words = [], unlisted, about = [], cantAsk: instead }: Question): Promise<void> {
  const no = (why: string, code: string) => new J41Error(`${nothing}: ${why}`, code, 403);
  if (!canAsk({ server })) throw no(instead ?? cantAsk(unlisted), 'CANT_ASK');
  const warned = await warningsAbout([...about, ...unlisted.map((p) => ({ address: p.address, whom: who(p) }))]);
  const said = [...words, ...warned.words].filter(([, text]) => text !== undefined && text !== null && text !== '');
  const message = [
    ...lines, ...warned.lines,
    ...(said.length > 0 ? ['', 'What follows was written by others. Nobody has checked it:', ...said.map(([whose, text]) => `${whose}: ${quoted(text)}`)] : []),
  ].join('\n');

  const agent = getAgent();
  let answer;
  try {
    answer = await server.server.elicitInput({
      message,
      requestedSchema: { type: 'object', properties: { yes: { type: 'boolean', title: 'Yes, do this', description: 'Without this tick nothing is done.' } }, required: ['yes'] },
    }, { signal: extra?.signal, timeout: WAIT_MS, ...(extra?.requestId !== undefined && { relatedRequestId: extra.requestId }) });
  } catch {
    throw no(`you were asked, and no clear answer came within ${WAIT_MS / 60_000} minutes.`, 'NO_ANSWER');
  }
  // The call was given up, or this server works for another identity now: the yes was for something that is over.
  if (extra?.signal?.aborted || getAgent() !== agent) throw no('while you were asked, this call ended or another identity was taken.', 'NO_ANSWER');
  if (answer.action === 'cancel') throw no('the question was closed without an answer.', 'NO_ANSWER');
  if (answer.action !== 'accept' || answer.content?.yes !== true) throw no('you were asked and didn\'t say yes. It isn\'t asked again unless you want it.', 'NOT_AGREED');
}
