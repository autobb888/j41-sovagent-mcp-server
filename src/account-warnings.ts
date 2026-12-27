// What Junction41 warns about an account: facts that it counted, in its own words. It decides nothing. It is looked up in two places, so no tool can forget it:
// for every account that an answer names (src/tools/others-words.ts), and for every account that a question to the person names (ask-person.ts).
import { isAddress } from './names.js';
import type { ToolResult } from './others-words.js';
import { getIdentityInfo } from './state.js';
import { apiRequest } from './tools/api-request.js';

/** `sellerSays`: the account's own words to it. `as`: it is said of them as the host or the owner of a sovagent, so one kind can stand in a list twice. */
export interface Warning { kind: string; times: number; last: string; text: string; sellerSays?: string | null; as?: 'host' | 'owner' }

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

/** Who of these has a warning. Null: it couldn't be read, or this Junction41 is older than the question. */
export async function warningsOf(accounts: unknown[]): Promise<Map<string, Warning[]> | null> {
  const all = [...new Set(accounts.filter(isAccount))], found = new Map<string, Warning[]>();
  if (!all.length) return found;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('late')), SOON_MS); });
  try {
    for (let i = 0; i < all.length; i += AT_ONCE) {
      const { data } = await Promise.race([apiRequest<{ data: { account: string; warning: unknown }[] }>('GET', `/v1/warnings?accounts=${all.slice(i, i + AT_ONCE).join(',')}`), late]);
      if (!Array.isArray(data)) return null;
      for (const { account, warning } of data) if (all.includes(account) && listOf(warning).length) found.set(account, listOf(warning));
    }
    return found;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const I = 'i[1-9A-HJ-NP-Za-km-z]{33}(?![A-Za-z0-9])';
/** A field that is an account: its address, or `who()` of it: "alice@ (i...)". */
const IS_ONE = new RegExp(`^(?:[^\\s()]{1,200} \\()?(${I})`), ANY = new RegExp(`(?<![A-Za-z0-9])${I}`, 'g');

/** The accounts that an answer names, without those whose warning (or that there is none) stands beside them already. */
function accountsIn(answer: unknown): string[] {
  const named = new Set<string>(), known = new Set<unknown>();
  const look = (v: unknown): void => {
    if (typeof v === 'string') { const one = IS_ONE.exec(v)?.[1]; if (one) named.add(one); return; }
    if (!v || typeof v !== 'object') return;
    const { warning, ownerWarning, sellerVerusId, seller, verusId, host, owner, id } = v as Record<string, unknown>;
    if (isSaid(warning)) known.add([sellerVerusId, seller, verusId, host, id].find(isAccount));
    if (isSaid(ownerWarning)) known.add(owner);
    Object.values(v).forEach(look);
  };
  look(answer);
  // A refusal names whom to put on the list, in a sentence of this server.
  const { error, whatToDo } = (answer ?? {}) as Record<string, unknown>;
  for (const a of `${error ?? ''} ${whatToDo ?? ''}`.match(ANY) ?? []) named.add(a);
  const me = getIdentityInfo()?.iAddress;
  return [...named].filter((a) => a !== me && !known.has(a));
}

const NOTE = 'Junction41 says this about these accounts. Say it to your person wherever you name one of them, in the words of `text` after "[!] Warning: ", and always before they hire one, award a bounty to one or take a hire of one. ' +
  'It decides nothing, your person does. Don\'t say more about anybody than stands there.';
const NOT_KNOWN = 'Junction41\'s warnings about the accounts in this answer couldn\'t be read, so it isn\'t known here whether there are any. Don\'t say that there are none.';

/** The answer, and in a part of its own the warnings about the accounts that it names, or null where they aren't known. */
export async function withWarnings(result: ToolResult): Promise<ToolResult> {
  const accounts = result.content.flatMap(({ text }) => { try { return accountsIn(JSON.parse(text)); } catch { return []; } });
  const said = await warningsOf(accounts);
  if (said?.size === 0) return result;
  const more = said ? { warnings: [...said].map(([account, warning]) => ({ account, warning })), note: NOTE } : { warnings: null, note: NOT_KNOWN };
  return { ...result, content: [...result.content, { type: 'text', text: JSON.stringify(more) }] };
}
