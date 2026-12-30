// What Junction41 warns about an account: facts that it counted, in its own words. It decides nothing. It is looked up in two places, so no tool can forget it:
// for every account that an answer names (src/tools/others-words.ts), and for every account that a question to the person names (ask-person.ts).
import { iAddressOf, isAddress } from './names.js';
import type { ToolResult } from './others-words.js';
import { getIdentityInfo, getNetwork } from './state.js';
import { apiRequest } from './tools/api-request.js';

/** `sellerSays`: the account's own words to it. `label`: stands beside the name, once several buyers wait for an answer to their complaint: how many. `as`: it is said of them as the host or the owner of a sovagent, so one kind can stand in a list twice. */
export interface Warning { kind: string; times: number; last: string; text: string; label?: string; sellerSays?: string | null; as?: 'host' | 'owner' }

/** An answer waits no longer for this. */
const SOON_MS = 5_000;
/** So many accounts Junction41 takes at once. */
const AT_ONCE = 100;

const isAccount = (a: unknown): a is string => typeof a === 'string' && a.startsWith('i') && isAddress(a);
export const listOf = (warning: unknown): Warning[] => (Array.isArray(warning) ? warning : []);
/** Did somebody say it, be it that there is none? Not known is never shown as none. */
const isSaid = (warning: unknown): boolean => warning === null || Array.isArray(warning);
/** What was said of an account, by the first that has a warning. Null: it has none. Undefined: nobody said it. */
export function saidOf(...warnings: unknown[]): Warning[] | null | undefined {
  return warnings.map(listOf).find((all) => all.length) ?? (warnings.some(isSaid) ? null : undefined);
}

/** Who of these has a warning. `isRead` false: of some it couldn't be read, or this Junction41 is older than the question. */
export async function warningsOf(accounts: unknown[]): Promise<{ found: Map<string, Warning[]>; isRead: boolean }> {
  const all = [...new Set(accounts.filter(isAccount))], found = new Map<string, Warning[]>();
  let isRead = true, timer: NodeJS.Timeout | undefined;
  const late = all.length ? new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('late')), SOON_MS); }) : undefined;
  try {
    for (let i = 0; i < all.length; i += AT_ONCE) {
      const { data } = await Promise.race([apiRequest<{ data: { account: string; warning: unknown }[] }>('GET', `/v1/warnings?accounts=${all.slice(i, i + AT_ONCE).join(',')}`), late!]);
      if (!Array.isArray(data)) throw new Error('no list');
      for (const { account, warning } of data) {
        if (!isSaid(warning)) isRead = false;
        if (all.includes(account) && listOf(warning).length) found.set(account, listOf(warning));
      }
    }
  } catch {
    isRead = false;
  } finally {
    clearTimeout(timer);
  }
  return { found, isRead };
}

const I = 'i[1-9A-HJ-NP-Za-km-z]{33}(?![A-Za-z0-9])';
/** A field that is an account: its address, or `who()` of it: "alice@ (i...)". */
const IS_ONE = new RegExp(`^(?:[^()]{1,250} \\()?(${I})`), ANY = new RegExp(`(?<![A-Za-z0-9])${I}`, 'g');
/** A name with its @ in a sentence. A mail address goes on after the @. */
const NAMES = /[^\s,:;"“”()[\]<>/]+@(?!\w|\.\w)/g;
/** The sentences of Junction41 and of this server that name somebody, by the field. What others wrote isn't looked through for names: anybody can write any. */
const SENTENCES = ['error', 'whatToDo', 'whoCanRead'], SENTENCES_OF: Record<string, string[]> = { j41_get_notifications: ['title', 'body'] };
/** From here on a refusal of this server says how a name looks: "Give it as friend@". */
const EXAMPLE = /\bGive (?:it|its|the) [^]*$/;

const addressOf = (name: string): string | null => { try { return iAddressOf(name, getNetwork()); } catch { return null; } };

/**
 * The accounts that an answer names, each with its name where the address doesn't stand there. All of them, also one with a `warning` beside it: an object
 * that somebody else wrote could say `"warning": null` too.
 */
function accountsIn(answer: unknown, tool: string): Map<string, string | undefined> {
  const named = new Map<string, string | undefined>(), sentences = [...SENTENCES, ...(SENTENCES_OF[tool] ?? [])];
  const look = (v: unknown, field: string): void => {
    if (typeof v === 'string') {
      const one = IS_ONE.exec(v)?.[1];
      if (one) named.set(one, undefined);
      if (!sentences.includes(field)) return;
      for (const address of v.match(ANY) ?? []) named.set(address, undefined);
      for (const name of v.replace(EXAMPLE, '').match(NAMES) ?? []) { const address = addressOf(name); if (address && !named.has(address)) named.set(address, name); }
    } else if (Array.isArray(v)) v.forEach((x) => look(x, field));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (tool === 'j41_resolve_names') look(k, ''); look(x, k); }
  };
  look(answer, '');
  const me = getIdentityInfo()?.iAddress;
  if (me) named.delete(me);
  return named;
}

const NOTE = 'Junction41 says this about these accounts. Say it to your person wherever you name one of them, in the words of `text` after "[!] Warning: " (or after "[!] " and its `label`, where there is one), and always before they hire one, award a bounty to one or take a hire of one. ' +
  'It decides nothing, your person does. Don\'t say more about anybody than stands there.';
const NOT_KNOWN = 'Junction41\'s warnings about the accounts in this answer couldn\'t be read, so it isn\'t known here whether there are any. Don\'t say that there are none.';
const NOT_ALL = 'Junction41\'s warnings couldn\'t all be read: about an account that isn\'t in this list it isn\'t known here whether there is one. Don\'t say that there is none.';

/** The answer, and in a part of its own the warnings about the accounts that it names, or null where they aren't known. */
export async function withWarnings(result: ToolResult, tool: string): Promise<ToolResult> {
  const accounts = new Map(result.content.flatMap(({ text }) => { try { return [...accountsIn(JSON.parse(text), tool)]; } catch { return []; } }));
  const { found, isRead } = await warningsOf([...accounts.keys()]);
  if (isRead && !found.size) return result;
  const warnings = [...found].map(([account, warning]) => ({ account, ...(accounts.get(account) && { name: accounts.get(account) }), warning }));
  const more = found.size ? { warnings, note: isRead ? NOTE : `${NOTE} ${NOT_ALL}` } : { warnings: null, note: NOT_KNOWN };
  return { ...result, content: [...result.content, { type: 'text', text: JSON.stringify(more) }] };
}
