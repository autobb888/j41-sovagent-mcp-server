/**
 * What a buyer has to know before an order: what the seller promises and what they don't, Junction41's warning about them, and who runs a sovagent. The terms
 * of an offer are read here, out of the seller's own text. What Junction41 says about them beside that isn't used.
 */
import { createRequire } from 'node:module';
import { offerHash, readOffer, runByLine, termsLines, termsOf } from '@junction41/sovagent-sdk';
import { saidOf } from '../account-warnings.js';
import { runByNames } from './who-can-read.js';

type Defaults = Parameters<typeof termsOf>[1];
interface Edition { id: string | null; date: string | null; terms: Defaults }
const { editions } = createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/defaults.json') as { editions: Edition[] };

/** Of a seller who picks who can order: the sentence of every program. */
export const PICKS = (createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/door.json') as { terms: { sellerPicks: string } }).terms.sellerPicks;

/** Junction41's rules of today, for what a seller doesn't say: the newest edition with a date that has come, else the first. */
export function rulesOfToday(now = new Date(), all = editions): Defaults {
  const today = now.toISOString().slice(0, 10);
  const dated = all.filter((e) => e.id && e.date && e.date <= today).sort((a, b) => (a.date! < b.date! ? -1 : 1)).pop();
  return (dated ?? all.find((e) => e.id === '0')!).terms;
}

export interface Terms { termsHash: string; termsLines: string[]; givesNothingBack: boolean }
/** The terms of an offer, from the hex of its bytes. Null: they can't be read. */
export function termsOfOffer(value: unknown, termsHash: string): Terms | null {
  const read = readOffer(value);
  if (!read.ok) return null;
  const terms = termsOf(read.offer, rulesOfToday());
  return { termsHash, termsLines: termsLines(terms), givesNothingBack: terms.givesNothingBack };
}

/**
 * A listing as a buyer has to read it: what the seller promises and the warning about them come first. Of an offer, `order.termsHash` is the hash to order it
 * with (`--terms` of the dispatcher's command). (The listing's own `termsHash` is another one: of the terms of its contracts.)
 */
export function forBuyers(listing: any): object {
  const { offer } = listing;
  const hex = typeof offer?.text === 'string' ? Buffer.from(offer.text, 'utf8').toString('hex') : '';
  const terms = offer && hex && offerHash(hex) === offer.sha256 ? termsOfOffer(hex, offer.sha256) : null;
  const { termsLines: _theirs, givesNothingBack, warning, runBy, ...rest } = listing, names = runByNames(listing);
  return {
    givesNothingBack: terms?.givesNothingBack ?? givesNothingBack === true, termsLines: terms?.termsLines ?? null, warning: saidOf(listing.warning),
    ...(listing.sellerPicks === true && { sellerPicksMeans: PICKS }),
    ...(names && { runBy: { ...runBy, says: runByLine({ hostName: names.host, ownerName: names.owner }) } }),
    ...(terms && { order: { termsHash: terms.termsHash } }),
    ...(offer && !terms && { note: 'What the seller wrote for this listing can\'t be read, so it can\'t be ordered.' }),
    ...rest,
  };
}
