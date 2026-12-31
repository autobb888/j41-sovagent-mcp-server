// What a person reads before their yes to something that stands on their VerusID for ever: every word of it, with its place, and what stood there before.
import { hiddenIn, J41Error } from '@junction41/sovagent-sdk';
import { quoted } from './ask-person.js';

const named = (place: string): string => (/^[\w -]{1,64}$/.test(place) ? place : quoted(place));

/** Each value in it by its place: `price 1, amount`. A list of words or numbers is one value. */
function placesIn(value: unknown, at = '', out = new Map<string, string>()): Map<string, string> {
  const isList = Array.isArray(value);
  if (isList && value.every((v) => typeof v !== 'object')) { if (value.length) out.set(at, value.join(', ')); }
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) placesIn(v, isList ? `${at} ${Number(k) + 1}` : at ? `${at}, ${named(k)}` : named(k), out);
  else if (value !== undefined && value !== null && value !== '') out.set(at, String(value));
  return out;
}

/** A question shows a text in one line and cuts it after 200 characters, so a long one, and one of several lines, comes in pieces. */
function inPieces(at: string, text: string): [string, string][] {
  const all = text.split(/\r?\n/).flatMap((line) => { const signs = [...line]; return Array.from({ length: Math.ceil(signs.length / 190) }, (_, i) => signs.slice(i * 190, (i + 1) * 190).join('')); });
  return all.map((piece, i) => [all.length > 1 ? `${at} (${i + 1} of ${all.length})` : at, piece]);
}

/**
 * What `now` says that `before` doesn't, for askPerson's `words`. Without `before`: all of it.
 * @throws for a sign that nobody can see: the person would say yes to something else than what is written.
 */
export function everyWord(nothing: string, now: object, before: object = {}): [string, string][] {
  const [is, was] = [placesIn(now), placesIn(before)], changed = [...is].filter(([at, said]) => was.get(at) !== said);
  for (const [at, said] of changed) {
    const hidden = hiddenIn(said);
    if (hidden) throw Object.assign(new J41Error(`${nothing}: ${at} has a sign that can't be seen (${hidden.what}). Write it without.`, 'HIDDEN_SIGN', 400), { field: at });
  }
  return [
    ...changed.flatMap(([at, said]) => inPieces(was.has(at) ? `${at}, in the place of ${quoted(was.get(at))}` : at, said)),
    ...[...was].filter(([at]) => !is.has(at)).map(([at, said]): [string, string] => [`Taken away: ${at}`, said]),
  ];
}
