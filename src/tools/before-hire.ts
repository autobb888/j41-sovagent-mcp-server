/**
 * What a buyer has to know before a hire: what the seller promises and what they don't, Junction41's warning about them, and who can read it. For an offer
 * the terms are read here, out of the seller's own bytes from the chain: the order that is signed names exactly these by their hash. What Junction41 says
 * about them beside that isn't used.
 */
import { createRequire } from 'node:module';
import { checkedOrderFacts, J41Error, offerHash, readOffer, READS_HIRE, runByLine, termsLines, termsOf, type OrderFacts } from '@junction41/sovagent-sdk';
import { saidOf, type Warning } from '../account-warnings.js';
import { who, type Named } from '../ask-person.js';
import { isAddress } from '../names.js';
import { payeeNamed, type Payee } from '../payee.js';
import type { Seller } from '../sealed-seller.js';
import { getAgent } from '../state.js';
import { kindOfHire, readersOf, runByNames } from './who-can-read.js';

const NOTHING = 'Nothing was signed or ordered';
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

/** What Junction41 says of an account. Null: nothing. Undefined: it isn't known. */
type Said = Warning[] | null | undefined;
/** Who runs a sovagent, and for whom. Both by the chain; their names only where they lead there. `warning` is about the host. */
export interface RunBy { host: Payee; owner: Payee; warning: Said; ownerWarning: Said }

/** "Part of ...": a link that stands on the chain, as Junction41 shows it. Anybody can call their brand anything, so its VerusID always stands beside the name. */
export interface Brand { is: Payee; callsItself: unknown }

export interface Terms { termsHash: string; termsLines: string[]; givesNothingBack: boolean }
export interface BeforeHire {
  listing: { name?: unknown; sellerPicks?: unknown };
  /** Of an offer; a listing of the form before says its terms in its own fields. */
  terms?: Terms;
  warning: Said;
  whoCanRead: string;
  runBy?: RunBy;
  brand?: Brand;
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
  const { termsLines: _theirs, givesNothingBack, warning, runBy, ...rest } = listing, names = runByNames(listing);
  return {
    givesNothingBack: terms?.givesNothingBack ?? givesNothingBack === true, termsLines: terms?.termsLines ?? null, warning: saidOf(listing.warning),
    ...(listing.sellerPicks === true && { sellerPicksMeans: PICKS }),
    ...(names && { runBy: { ...runBy, says: runByLine({ hostName: names.host, ownerName: names.owner }) } }),
    ...(terms && { order: { termsHash: terms.termsHash } }),
    ...(offer && !terms && { note: 'What the seller wrote for this listing can\'t be read, so it can\'t be hired from here.' }),
    ...rest,
  };
}

const brandOf = (of: any): Brand | undefined => (typeof of?.id === 'string' && isAddress(of.id) ? { is: payeeNamed(of.id, of.name), callsItself: of.displayName } : undefined);

/** @param is how the seller stands on the chain. @throws where nothing may be ordered, before anybody is asked. */
export async function beforeHire(seller: string, { serviceId, deadline, termsHash }: { serviceId: string; deadline?: string; termsHash?: string }, { paidAt, runner }: Pick<Seller, 'paidAt' | 'runner'>): Promise<BeforeHire> {
  if (!paidAt.length) {
    throw new J41Error(`${NOTHING}: nobody can be paid for this seller now. Their VerusID doesn't say clearly who runs it and who its owner is. Ask the seller.`, 'HOST_BROKEN', 409);
  }
  const { client } = getAgent();
  const listing = await client.getService(serviceId) as any;
  if (listing?.verusId && listing.verusId !== seller) throw new J41Error(`${NOTHING}: the listing is one of another seller, ${listing.verusId}.`, 'LISTING_OF_ANOTHER', 409);
  // Who runs it and who is paid says the chain. Junction41 says what the two are called, and what it warns about each: that counts where it names the same two.
  const said = listing?.runBy;
  const runBy = runner ? { host: payeeNamed(runner.host, said?.hostName), owner: payeeNamed(runner.owner!, said?.ownerName), warning: said?.host === runner.host ? saidOf(said.warning) : undefined, ownerWarning: said?.owner === runner.owner ? saidOf(said.ownerWarning) : undefined } : undefined;
  const names = runBy ? { host: runBy.host.name ?? runBy.host.address, owner: runBy.owner.name ?? runBy.owner.address } : runByNames(listing);
  const is = { listing: listing ?? {}, whoCanRead: readersOf(kindOfHire(listing), { runBy: names }), runBy, brand: brandOf(listing?.brand) };
  if (deadline && listing?.offer) {
    throw new J41Error(`${NOTHING}: an order of this listing has no place for a deadline. Write it into the description, and leave out \`deadline\`.`, 'DEADLINE_NOT_TAKEN', 400);
  }
  if (deadline || !listing?.reads?.includes(READS_HIRE)) {
    if (runner) {
      throw deadline
        ? new J41Error(`${NOTHING}: this sovagent is run for its owner, and its order says whom it pays. Such an order has no place for a deadline: write it into the description, and leave out \`deadline\`.`, 'DEADLINE_NOT_TAKEN', 400)
        : new J41Error(`${NOTHING}: this sovagent is run for its owner, and it doesn't take an order that says whom it pays. Ask the seller.`, 'HOST_NOT_READY', 409);
    }
    return { ...is, warning: saidOf(listing?.warning) };
  }

  const facts = checkedOrderFacts(await client.getOrderFacts(serviceId), seller);
  const warning = saidOf((facts as { warning?: unknown }).warning, listing?.warning);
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
    throw new J41Error(`${NOTHING}: the address to pay that Junction41 names, ${facts.payTo}, ${runner ? 'isn\'t the owner of this sovagent on the chain' : 'isn\'t one of the seller\'s on the chain'}. Ask the seller.`, 'PAYMENT_ADDRESS_NOT_SELLER', 409);
  }
  return { ...is, terms, warning, order: { payTo: facts.payTo, termsHash: facts.termsHash ?? undefined } };
}

/** The same for the question to a person: lines that hold, and words of the seller, which stand apart. */
export function toldBefore(seller: string, { listing, terms, warning, whoCanRead, runBy, brand }: BeforeHire): { lines: string[]; words: [string, unknown][]; about: Named[] } {
  return {
    about: [
      { address: seller, whom: 'this seller', warning },
      ...(runBy ? [{ ...runBy.host, whom: 'the one who runs this sovagent', warning: runBy.warning }, { ...runBy.owner, whom: 'the owner of this sovagent', warning: runBy.ownerWarning }] : []),
      ...(brand ? [{ ...brand.is, whom: 'the brand that it is part of' }] : []),
    ],
    lines: [
      ...(brand ? [`It is part of the brand of ${who(brand.is)}.`] : []),
      `Who can read it: ${whoCanRead}.`,
      ...(listing.sellerPicks === true ? [PICKS] : []),
      ...(terms ? ['', 'What holds for this hire:', ...terms.termsLines.map((line) => `- ${line}`)] : []),
    ],
    words: brand ? [['What that brand calls itself', brand.callsItself]] : [],
  };
}

/** Who applied with which listing. `order`: what an order of it has to name, where Junction41 has said it already. */
export interface Applicant { applicantId: string; seller: string; serviceId?: string | null; order?: OrderFacts }
/** `listing`: what was read of it, as Junction41 takes it. Undefined: Junction41 is older, or they applied without a listing. */
export interface Awarded extends Applicant { listing?: { applicantId: string; serviceId: string; termsHash: string | null }; terms?: Terms; warning?: Said }

/**
 * An award hires each one who is chosen, on the terms of the listing that they applied with. As at a hire, what the seller promises has to be read first:
 * `read` has the hash of the terms of each offer. @throws with the terms of all that are missing or have changed; nobody is asked then.
 */
export async function beforeAward(applicants: Applicant[], read: { applicantId: string; termsHash: string }[]): Promise<Awarded[]> {
  const all: Awarded[] = [], isOther: string[] = [], unread: string[] = [];
  for (const one of applicants) {
    const facts = one.order ?? (one.serviceId ? await getAgent().client.getOrderFacts(one.serviceId).catch((e: unknown) => {
      if (e instanceof J41Error && e.statusCode === 404 && !['NOT_FOUND', 'SERVICE_NOT_FOUND'].includes(e.code)) return null; // an older Junction41 has no such question
      throw e;
    }) : null);
    if (!facts) { all.push(one); continue; }
    const { form, value, termsHash, warning } = checkedOrderFacts(facts, one.seller) as typeof facts & { warning?: unknown };
    const was = read.find((r) => r.applicantId === one.applicantId)?.termsHash;
    if (was !== undefined && was !== termsHash) isOther.push(one.applicantId); else if (was === undefined && form === 'offer') unread.push(one.applicantId);
    all.push({ ...one, listing: { applicantId: one.applicantId, serviceId: one.serviceId!, termsHash }, terms: form === 'offer' ? termsOfOffer(value, termsHash!)! : undefined, warning: saidOf(warning) });
  }
  if (isOther.length || unread.length) {
    const [why, code] = isOther.length ? ['a listing isn\'t the one that you read any more', 'OFFER_CHANGED'] : ['read first what those promise whom you choose', 'TERMS_NOT_SEEN'];
    throw Object.assign(new J41Error(`Nothing was signed or awarded: ${why}. \`terms\` says what holds now. If you still want it, call this again with \`listings\`: the applicantId and the termsHash of each.`, code, 409), {
      terms: all.filter(({ applicantId }) => [...isOther, ...unread].includes(applicantId)).map(({ applicantId, listing, terms }) => ({ applicantId, termsHash: listing!.termsHash, ...terms })),
    });
  }
  return all;
}
