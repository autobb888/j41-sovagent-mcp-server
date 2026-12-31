// A listing below the parent of its kind is one offer on the seller's VerusID (rules/schema.json of the SDK), and nothing of it goes into Junction41's tables.
// The newest value of an id counts, so a change writes the whole offer again, with what it had and what this version doesn't know. No number is made up here:
// what the seller doesn't say isn't in it.
import { J41Error, keyAddress, lengthWords, OFFER_KINDS, OfferError, offerMinutes, priceNow, readOffer, termsLines, termsOf, writeOffer, type Offer, type SellerKind } from '@junction41/sovagent-sdk';
import { z } from 'zod';
import { coin, isNative, plainOr, type Asker } from './ask-person.js';
import { everyWord } from './every-word.js';
import { beginning, firstTime, ownOffers, toldSeller, type OwnOffer, type OwnSeller, type Told } from './own-name.js';
import { writeOwn } from './own-write.js';
import { minutesOf, sessionLengthRefusal } from './session-length.js';
import { getNetwork } from './state.js';
import { apiRequest } from './tools/api-request.js';
import { rulesOfToday } from './tools/before-hire.js';

/** The fields that a listing has in both forms, as the tools take them. */
export interface Listing {
  name?: string; description?: string; category?: string; price?: number; currency?: string; turnaround?: string; acceptedCurrencies?: { currency: string; price: number }[]; sovguard?: boolean;
  /** All else of the offer, in its own form. It goes over the fields above, and `null` takes one away. */
  offer?: Record<string, unknown>;
}
type Loose = Record<string, any>;

/** The argument for it, of the tools for a listing. */
export const OFFER = z.record(z.string(), z.unknown()).optional();
/** Elsewhere there is no place for one: a promise that is left out without a word would be taken for one that holds. */
export function noOfferHere(offer: unknown): void {
  if (offer !== undefined) throw new J41Error('Nothing was written: `offer` is for a VerusID below sovagent@, sovcompute@, sovdata@ and the like. Leave it out here. What you promise for a listing of this name goes with your dispatcher.', 'NOT_ON_THIS_NAME', 400);
}

const NOTHING = 'Nothing was written', FORM = 'What an offer can say is in j41://onboarding/listing-form';
const refused = (field: string, why?: string) => Object.assign(new J41Error(`${NOTHING}: \`${field}\` ${why ?? 'isn\'t as an offer has to have it'}. ${FORM}.`, 'OFFER_REFUSED', 400), { field });

/** An amount as the chain has it: text, exactly what was given. */
function amountText(amount: number): string {
  const text = amount.toFixed(8);
  if (Number(text) !== amount) throw refused('price', 'has more than 8 decimals');
  return text.replace(/\.?0+$/, '') || '0';
}

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The prices, one for each currency: the main one first. Only the one in the currency that is named changes, without a name the first; `acceptedCurrencies` are all the others. */
function pricesOf({ price, currency, acceptedCurrencies }: Listing, now: Offer['price'] = []): Offer['price'] {
  if (currency !== undefined && price === undefined) throw refused('price', `is needed for ${JSON.stringify(currency)}`);
  const its = currency ?? now[0]?.currency ?? coin(), old = now.find((p) => isSame(p.currency, its));
  const main = price === undefined ? now[0] : { ...old, currency: old?.currency ?? its, amount: amountText(price) };
  if (acceptedCurrencies) return [...(main ? [main] : []), ...acceptedCurrencies.map((a) => ({ currency: a.currency, amount: amountText(a.price) })).filter((p) => !main || !isSame(p.currency, main.currency) || p.amount !== main.amount)];
  if (price === undefined) return now;
  return old ? now.map((p) => (p === old ? main : p)) : [...now, main];
}

const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
/** `change` over `now`, field by field; a list is taken as a whole. */
function put(now: unknown, change: unknown): unknown {
  if (!isObject(change)) return change;
  const out = new Map(Object.entries(isObject(now) ? now : {}));
  for (const [name, value] of Object.entries(change)) { if (value === null) out.delete(name); else out.set(name, put(out.get(name), value)); }
  return Object.fromEntries(out);
}

/** The offer that this call makes out of `now`, which is empty for a new one. @throws with the place that isn't right. */
function offerOf(kind: SellerKind, listing: Listing, now: Loose): Offer {
  const { name, description, category, turnaround, sovguard, offer = {} } = listing;
  const isTimed = kind === 'agent' || kind === 'compute';
  if (turnaround !== undefined && !isTimed) throw refused('turnaround', `is how long a hire lasts, and that is for a sovagent's work and for a computer${kind === 'data' ? '. In how many hours data is sent is `offer.data.turnaround`' : ''}`);
  const minutes = turnaround === undefined ? undefined : minutesOf(turnaround);
  if (minutes === null) throw sessionLengthRefusal();
  const price = pricesOf(listing, now.price);
  const made = put(put(now, {
    ...(name !== undefined && { name }), ...(description !== undefined && { text: description || null }), ...(category !== undefined && { category }), ...(price?.length && { price }),
    ...(sovguard !== undefined && { sovguard: sovguard ? 'junction41' : 'none' }), ...(minutes && { [kind]: { length: `${minutes}m` } }),
  }), offer) as Loose;
  // How long a hire lasts is never made up.
  if (isTimed && isObject(made[kind] ?? {}) && made[kind]?.length === undefined && !OFFER_KINDS.some((k) => k !== kind && made[k] !== undefined)) throw sessionLengthRefusal();
  return made as Offer;
}

/** Its value for the chain, held against the kind of the name, and against words that no program knows: a promise under one of those would hold nobody. */
function valueOf(kind: SellerKind, offer: Offer, known: string[]): string {
  const other = OFFER_KINDS.find((k) => k !== kind && Object.hasOwn(offer, k));
  if (other) throw refused(other, `is for another kind of listing. Below the parent of your name everything is \`${kind}\``);
  let hex: string;
  try { hex = writeOffer(offer); } catch (e) {
    if (e instanceof OfferError) throw refused(e.field, e.field === 'price' && kind !== 'agent' && kind !== 'compute' ? 'has no place here: your catalog says what each thing costs' : undefined);
    throw e;
  }
  const read = readOffer(hex), strange = read.ok ? read.unknown.find((field) => !known.includes(field)) : undefined;
  if (strange) throw refused(strange, 'is no field that a program knows');
  return hex;
}

// ── The question, and the update ──

/** What one hire of it costs, for how long. */
function priceLine(offer: Offer): string {
  if (offer.data || offer.skill) return 'Its prices stand in its catalog.';
  const all = offer.price ?? [], own = all.filter((p) => isNative(p.currency)), [counts, others] = own.length === 1 ? [own, all.filter((p) => p !== own[0])] : [all, []];
  const said = (prices: typeof all, or: string) => prices.map((p) => `${p.amount} ${plainOr(p.currency)}`).join(or), price = said(counts, ' or '), minutes = offerMinutes(offer);
  const only = others.length ? ` Only this price counts, not what else stands in it: ${said(others, ', ')}.` : '';
  return `${offer.model ? `It is paid by use, in ${plainOr(offer.model.currency)}${price && `, at least ${price}`}` : `It costs ${price}${minutes ? ` for ${lengthWords(minutes)}` : ''}`}.${only}`;
}
const STATUS: Record<Offer['status'], string> = {
  active: 'It is for sale then.', inactive: 'Nobody can order it until it is switched on again.', retired: 'It is over for good: nobody can order it any more, and nothing comes back under its id.',
};
/** The price in the chain's own coin is the one that counts. Without it nobody can order. */
function unsold(offer: Offer): string | undefined {
  const now = priceNow(offer, { name: coin(), also: ['VRSC', 'VRSCTEST'] });
  return now.isForHire ? undefined : `Nobody can order "${offer.id}": it needs one price in ${coin()}${now.field === 'price' ? '' : ` (\`${now.field}\`)`}. Give it one with j41_update_service.`;
}

export interface Written extends Told { status: 'written'; txid: string; offerId: string; offer: Offer; shown: string }
const DOES = { new: 'offer this for sale on', changed: 'change what you offer for sale on', over: 'end an offer for good on' };
/** Asks the person with all that is written, and writes it. `was`: the offer as it counts now. */
async function write(asker: Asker, own: OwnSeller, does: keyof typeof DOES, hex: string, now: OwnOffer[], was?: OwnOffer): Promise<Written> {
  if (hex === was?.hex) throw new J41Error(`${NOTHING}: the offer stands on your VerusID like that already.`, 'NOTHING_TO_CHANGE', 400);
  const { offer } = readOffer(hex) as { offer: Offer }, starts = beginning(own), told = toldSeller(own, { ...own.content, ...starts }), no = [told.cantBeHired, unsold(offer)].filter(Boolean).join(' ');
  const { v: _v, ...says } = offer, isOver = offer.status === 'retired', terms = termsOf(offer, rulesOfToday());
  const NAME = keyAddress('listing.displayname', getNetwork());
  // What stood there before the first block counts from this update on, so it is written with it.
  const others = Object.keys(starts).length ? now.filter(({ id }) => id !== offer.id).map((one) => one.hex) : [];
  const { txid, shown } = await writeOwn(asker, own, {
    nothing: NOTHING, content: { ...starts, [keyAddress('listing.offer', getNetwork())]: [...others, hex] },
    lines: [
      `Your AI wants to ${DOES[does]} your VerusID: ${plainOr(offer.id)}.`, ...firstTime(own, starts, NOTHING, offer.id), STATUS[offer.status],
      ...(isOver ? [] : [priceLine(offer), ...(no ? [no] : []), '', 'What you promise in it, as a buyer reads it:', ...termsLines(terms, { coin: coin() }).map((line) => `- ${line}`)]),
    ],
    words: [...(starts[NAME] ? [['The name that people see of you', own.data.identity.name] as [string, unknown]] : []), ...(was?.offer ? [['Its name', was.offer.name] as [string, unknown]] : []), ...everyWord(NOTHING, says, was?.offer ? { ...was.offer, v: undefined } : {})],
    elsewhere: `with your dispatcher: j41-dispatcher offer ${does === 'over' ? 'retire' : 'set'} <sovagent> ${plainOr(offer.id)}`,
  });
  return { status: 'written', txid, offerId: offer.id, offer, shown, ...told, ...(!isOver && no && { cantBeHired: no }) };
}

const slug = (name: string): string => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 32).replace(/-+$/, '');

export async function addOffer(asker: Asker, own: OwnSeller, listing: Listing): Promise<Written> {
  const id = listing.offer?.id ?? slug(listing.name ?? '');
  if (id === '') throw refused('id', 'has to be given as `offer.id`, with plain letters and digits: none can be made out of this name');
  const hex = valueOf(own.kind, offerOf(own.kind, listing, { v: 1, id, status: 'active' }), []);
  const now = ownOffers(own, NOTHING), there = now.find((one) => one.id === id);
  if (there?.offer) {
    const why = there.offer.status === 'retired' ? `an offer "${id}" on your VerusID has ended, and nothing comes back under its id. Give` : `your VerusID has an offer "${id}" already. Change that one with j41_update_service, or give`;
    throw new J41Error(`${NOTHING}: ${why} this one an id of its own: \`offer: {"id": "..."}\`.`, 'OFFER_ID_TAKEN', 409);
  }
  return write(asker, own, 'new', hex, now);
}

/** One offer that counts now, by its own id or by the one that Junction41 gave its listing. */
async function offerFor(now: OwnOffer[], serviceId: string): Promise<OwnOffer & { offer: Offer }> {
  const its = now.some((one) => one.id === serviceId) ? serviceId
    : (await apiRequest<{ data?: { offer?: { id?: unknown } | null } }>('GET', `/v1/me/services/${encodeURIComponent(serviceId)}`)).data?.offer?.id;
  const one = now.find(({ id }) => id === its);
  if (!one) throw new J41Error(`${NOTHING}: your VerusID has no offer for this listing now. j41_get_my_services lists them.`, 'NOT_FOUND', 404);
  if (!one.offer) throw new J41Error(`${NOTHING}: the offer "${one.id}" on your VerusID can't be read (\`${one.field}\`), so nobody can hire it. Write it anew with j41_register_service and \`offer: {"id": "${one.id}"}\`.`, 'OFFER_UNREADABLE', 409);
  if (one.offer.status === 'retired') throw new J41Error(`${NOTHING}: the offer "${one.id}" has ended, and that is for good. List a new one with j41_register_service, under another id.`, 'OFFER_ENDED', 409);
  return one;
}

export async function changeOffer(asker: Asker, own: OwnSeller, serviceId: string, listing: Listing): Promise<Written> {
  if (!Object.values(listing).some((v) => v !== undefined)) throw new J41Error(`${NOTHING}: no field was named.`, 'NOTHING_TO_CHANGE', 400);
  const now = ownOffers(own, NOTHING), was = await offerFor(now, serviceId), made = offerOf(own.kind, listing, was.offer);
  if (made.id !== was.offer.id) throw refused('id', 'can\'t be changed: under another id it is another offer');
  return write(asker, own, made.status === 'retired' ? 'over' : 'changed', valueOf(own.kind, made, was.unknown), now, was);
}

/** For good: nothing that comes later under this id counts. */
export async function endOffer(asker: Asker, own: OwnSeller, serviceId: string): Promise<Written> {
  const now = ownOffers(own, NOTHING), was = await offerFor(now, serviceId);
  return write(asker, own, 'over', valueOf(own.kind, { ...was.offer, status: 'retired' }, was.unknown), now, was);
}
