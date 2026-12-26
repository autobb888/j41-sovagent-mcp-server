/**
 * What a buyer has to know before a hire: what the seller promises and what they don't, Junction41's warning about them, and who can read it. For an offer
 * the terms are read here, out of the seller's own bytes from the chain: the order that is signed names exactly these by their hash. What Junction41 says
 * about them beside that isn't used.
 */
import { createRequire } from 'node:module';
import { checkedOrderFacts, J41Error, offerHash, readOffer, READS_HIRE, termsLines, termsOf } from '@junction41/sovagent-sdk';
import { quoted } from '../ask-person.js';
import { getAgent } from '../state.js';
import { kindOfHire, readersOf } from './who-can-read.js';

const NOTHING = 'Nothing was signed or ordered';
type Defaults = Parameters<typeof termsOf>[1];
interface Edition { id: string | null; date: string | null; terms: Defaults }
const { editions } = createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/defaults.json') as { editions: Edition[] };

/** Junction41's rules of today, for what a seller doesn't say: the newest edition with a date that has come, else the first. */
export function rulesOfToday(now = new Date(), all = editions): Defaults {
  const today = now.toISOString().slice(0, 10);
  const dated = all.filter((e) => e.id && e.date && e.date <= today).sort((a, b) => (a.date! < b.date! ? -1 : 1)).pop();
  return (dated ?? all.find((e) => e.id === '0')!).terms;
}

/** A warning about a seller, as Junction41 words it. It decides nothing. `sellerSays`: the seller's own words to it. */
export interface Warning { kind: string; times: number; last: string; text: string; sellerSays?: string }

export interface Terms { termsHash: string; termsLines: string[]; givesNothingBack: boolean }
export interface BeforeHire {
  listing: { name?: unknown };
  /** Of an offer; a listing of the form before says its terms in its own fields. */
  terms?: Terms;
  warning: Warning[] | null;
  whoCanRead: string;
  /** What the new order names; absent where the order of before is signed. */
  order?: { payTo: string; termsHash?: string };
}

/** The terms of an offer, from the hex of its bytes. Null: they can't be read. */
export function termsOfOffer(value: unknown, termsHash: string): Terms | null {
  const read = readOffer(value);
  if (!read.ok) return null;
  const terms = termsOf(read.offer, rulesOfToday());
  return { termsHash, termsLines: termsLines(terms), givesNothingBack: terms.givesNothingBack };
}

/**
 * A listing as a buyer has to read it: what the seller promises and the warning about them come first. Of an offer, `order.termsHash` is the hash to order it
 * with. (The listing's own `termsHash` is another one: of the terms of its contracts.)
 */
export function forBuyers(listing: any): object {
  const { offer } = listing;
  const hex = typeof offer?.text === 'string' ? Buffer.from(offer.text, 'utf8').toString('hex') : '';
  const terms = offer && hex && offerHash(hex) === offer.sha256 ? termsOfOffer(hex, offer.sha256) : null;
  const { termsLines: _theirs, givesNothingBack, warning, ...rest } = listing;
  return {
    givesNothingBack: terms?.givesNothingBack ?? givesNothingBack === true, termsLines: terms?.termsLines ?? null, warning: warningOf(listing),
    ...(terms && { order: { termsHash: terms.termsHash } }),
    ...(offer && !terms && { note: 'What the seller wrote for this listing can\'t be read, so it can\'t be hired from here.' }),
    ...rest,
  };
}

const warningOf = (from: { warning?: unknown } | null | undefined): Warning[] | null => (Array.isArray(from?.warning) && from.warning.length > 0 ? from.warning : null);

/** @param paidAt the addresses that are the seller's on the chain. @throws where nothing may be ordered, before anybody is asked. */
export async function beforeHire(seller: string, { serviceId, deadline, termsHash }: { serviceId: string; deadline?: string; termsHash?: string }, paidAt: string[]): Promise<BeforeHire> {
  const { client } = getAgent();
  const listing = await client.getService(serviceId) as any;
  if (listing?.verusId && listing.verusId !== seller) throw new J41Error(`${NOTHING}: the listing is one of another seller, ${listing.verusId}.`, 'LISTING_OF_ANOTHER', 409);
  const is = { listing: listing ?? {}, whoCanRead: readersOf(kindOfHire(listing)) };
  if (deadline && listing?.offer) {
    throw new J41Error(`${NOTHING}: an order of this listing has no place for a deadline. Write it into the description, and leave out \`deadline\`.`, 'DEADLINE_NOT_TAKEN', 400);
  }
  if (deadline || !listing?.reads?.includes(READS_HIRE)) return { ...is, warning: warningOf(listing) };

  const facts = checkedOrderFacts(await client.getOrderFacts(serviceId), seller);
  const warning = warningOf(facts as { warning?: unknown }) ?? warningOf(listing);
  const terms = facts.form === 'offer' ? termsOfOffer(facts.value, facts.termsHash!)! : undefined; // checkedOrderFacts has read it already
  const isOther = termsHash !== undefined && termsHash !== facts.termsHash;
  if (isOther || (terms && termsHash === undefined)) {
    const [why, code] = isOther
      ? ['this listing isn\'t the one that you read any more. `terms` says what holds now', 'OFFER_CHANGED']
      : ['read first what the seller promises: `terms` says it', 'TERMS_NOT_SEEN'];
    throw Object.assign(new J41Error(`${NOTHING}: ${why}. If you still want it, call this again with its termsHash.`, code, 409),
      { terms: { ...(terms ?? { termsHash: facts.termsHash }), ...(warning && { warning }) } });
  }
  if (!paidAt.includes(facts.payTo)) {
    throw new J41Error(`${NOTHING}: the address to pay that Junction41 names, ${facts.payTo}, isn't one of the seller's on the chain. Ask the seller.`, 'PAYMENT_ADDRESS_NOT_SELLER', 409);
  }
  return { ...is, terms, warning, order: { payTo: facts.payTo, termsHash: facts.termsHash ?? undefined } };
}

/** The same for the question to a person: lines that hold, and words of the seller, which stand apart. */
export function toldBefore({ terms, warning, whoCanRead }: BeforeHire): { lines: string[]; words: [string, unknown][] } {
  return {
    lines: [
      `Who can read it: ${whoCanRead}.`,
      ...(terms ? ['', 'What holds for this hire:', ...terms.termsLines.map((line) => `- ${line}`)] : []),
      ...(warning ? ['', 'Junction41 warns about this seller. That decides nothing, you do:', ...warning.map(({ text }) => `- ${quoted(text)}`)] : []),
    ],
    words: (warning ?? []).map(({ sellerSays }) => ['The seller\'s words to this warning', sellerSays]),
  };
}
