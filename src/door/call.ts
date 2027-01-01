// One call to the dispatcher's door (its docs/local-door.md). What it refuses goes on in its words, with its code. Nothing is sent twice from here.
import { readFileSync } from 'node:fs';
import { marked, othersWords, type ToolResult } from '../others-words.js';
import { NOT_CONNECTED, doorToken, gatewayBase } from './settings.js';

/** The words and numbers of the door. A copy: `rules/SOURCE.json` says of what. */
export const DOOR = JSON.parse(readFileSync(new URL('../../rules/door.json', import.meta.url), 'utf8')) as {
  door: number; states: Record<string, { isOver: boolean; what: string; whatRented?: string }>; reasons: Record<string, string>; causes: Record<string, string>; callCodes: Record<string, { what: string }>;
  reviews: Record<string, { isOver: boolean; what: string }>;
};
/** What a word means; `isRented`: for a computer or a model, where some states mean something else. A word that is newer than this server has no sentence here, and goes on as it came. */
export const meaningOf = (words: Record<string, string | { what: string; whatRented?: string }>, word: unknown, isRented = false): string | undefined => {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) return undefined;
  const is = words[word];
  return typeof is === 'string' ? is : (isRented && is.whatRented) || is.what;
};

/** What the dispatcher or this server writes. Words in any other field are somebody else's, also in one that is newer than this server. */
export const OURS = ['error', 'stateMeans', '^reason', 'purchases.reason', 'reasonMeans', 'readers', 'terms.lines', 'runBy.says', 'warning.text', 'ownerWarning.text', 'question.q', 'question.where.value', 'command'];

export class DoorError extends Error {
  constructor(message: string, readonly code: string, readonly more: Record<string, unknown> = {}) { super(message); }
}

type Json = Record<string, any>;
interface Asked { lost?: string; seconds?: number }
const LOST = 'The answer got lost, so it isn\'t known here whether this was done. Look at it with gateway_purchases before you do it again.';

async function open(method: 'GET' | 'POST', path: string, body: object | undefined, { lost = LOST, seconds = 45 }: Asked): Promise<Response> {
  const at = gatewayBase();
  if ('refused' in at) throw new DoorError(at.refused, 'gateway_url_refused');
  let res: Response;
  try {
    res = await fetch(`${at.base}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(seconds * 1000),
      // A connection of its own for each call: one that was kept could be closed already, and then a call that was never sent looks like a lost answer.
      headers: { Authorization: `Bearer ${doorToken()}`, Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    const code = String((e as { cause?: { code?: unknown } }).cause?.code ?? '');
    if (NOT_CONNECTED.has(code)) throw new DoorError(`Your dispatcher doesn't answer at ${at.base}. It has to run: j41-dispatcher start`, 'dispatcher_away');
    throw method === 'GET' ? new DoorError('Your dispatcher didn\'t answer in time. Ask again.', 'dispatcher_away') : new DoorError(lost, 'outcome_unknown');
  }
  if (res.ok) return res;
  const said = await res.json().catch(() => null) as Json | null;
  if (typeof said?.code !== 'string') {
    if (method === 'POST' && res.status >= 500) throw new DoorError(lost, 'outcome_unknown');
    throw new DoorError(typeof said?.error === 'string' ? said.error : `Your dispatcher answered ${res.status}`, `http_${res.status}`);
  }
  const { error, code, cause, retryAfter, disputeFrom } = said;
  if (method === 'POST' && code === 'internal') throw new DoorError(`${meaningOf(DOOR.callCodes, code)} ${lost}`, code);
  throw new DoorError(typeof error === 'string' && error ? error : meaningOf(DOOR.callCodes, code) ?? code, code, { ...(cause === undefined ? {} : { cause }), ...(retryAfter === undefined ? {} : { retryAfter }), ...(disputeFrom === undefined ? {} : { disputeFrom }) });
}

/**
 * Asks the door, and gives its answer: `{data}`, and `next` in a list; or with `file` the open answer, whose bytes are a file. Throws a DoorError where it
 * refuses, isn't there, or its answer got lost: `lost` says what to do then. The system map reads the calls of this name.
 */
export function gatewayCall(method: 'GET', path: string, body: undefined, o: Asked & { file: true }): Promise<Response>;
export function gatewayCall(method: 'GET' | 'POST', path: string, body?: object, o?: Asked): Promise<Json>;
export async function gatewayCall(method: 'GET' | 'POST', path: string, body?: object, { file, ...o }: Asked & { file?: true } = {}): Promise<Json | Response> {
  const res = await open(method, path, body, o);
  if (file) return res;
  try { return await res.json() as Json; } catch {
    throw method === 'GET' ? new DoorError('Your dispatcher\'s answer can\'t be read. Ask again.', 'dispatcher_away') : new DoorError(o.lost ?? LOST, 'outcome_unknown');
  }
}

/** Whose words are whose, by the call, and what can be bought there: `about` says both. */
export interface About { door: number; sellersWords: Record<string, string[]>; kinds?: string[] }
let known: { of: string; is: Promise<About> } | undefined;
async function askAbout(): Promise<About> {
  const { data } = await gatewayCall('GET', '/v1/harness/about').catch((e: DoorError) => { if (['not_found', 'http_404'].includes(e.code)) return { data: null }; throw e; });
  if (typeof data?.door !== 'number') throw new DoorError('Your dispatcher needs version 2.43', 'dispatcher_too_old');
  if (data.door !== DOOR.door) throw new DoorError('Your dispatcher is newer than this server. Update the server: npm install -g @junction41/mcp-server', 'server_too_old');
  return data as About;
}
/** Once for this dispatcher, before the first call. An answer that can't be used is asked for again the next time, and nothing else is tried. */
export function about(): Promise<About> {
  const of = `${process.env.J41_GATEWAY_URL ?? ''} ${doorToken()}`;
  if (known?.of !== of) known = { of, is: askAbout().catch((e) => { known = undefined; throw e; }) };
  return known.is;
}

/** Computers and models, which a dispatcher from before doesn't sell yet. It would call that a call that isn't right; this says what helps, and nothing was sent. */
export async function hasKind({ kind, seller, listingId }: { kind: string; seller: string; listingId: string }): Promise<void> {
  if (!['compute', 'model'].includes(kind)) return;
  const sells = async () => { const { kinds } = await about(); return !Array.isArray(kinds) || kinds.includes(kind); };
  if (await sells()) return;
  known = undefined; // it may have been updated while this server runs
  if (await sells()) return;
  const whom = /^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(seller) ? seller : '<seller>', what = /^\w[\w-]{0,63}$/.test(listingId) ? listingId : '<listing>';
  throw new DoorError('Nothing was bought or asked: your dispatcher is too old to buy this here. Your person updates it (npm install -g @junction41/dispatcher), or orders this themselves with `command`; <buyer> is one of `j41-dispatcher buyers`.',
    'kind_not_available', { command: `j41-dispatcher hire <buyer> ${whom} --service ${what} --amount <amount> --description-file <file> --pay` });
}

/** A tool of the door: `about` first, and what goes wrong as an answer. */
export const throughDoor = <A>(run: (args: A, words: Record<string, string[]>) => Promise<ToolResult>) => async (args: A): Promise<ToolResult> => {
  try {
    return await run(args, (await about()).sellersWords ?? {});
  } catch (e) {
    const is = e instanceof DoorError ? { error: e.message, code: e.code, ...e.more } : { error: e instanceof Error ? e.message : String(e) };
    return marked({ content: [{ type: 'text', text: JSON.stringify(is) }], isError: true }, othersWords(is, { ours: OURS }));
  }
};
