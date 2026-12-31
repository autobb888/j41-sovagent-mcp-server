// The VerusID that this server works for. Below sovagent@, sovcompute@, sovdata@ and the like its parent says what it sells, and everything that it sells stands
// on it as offers, in the SDK's form (rules/schema.json): so there the tools for a listing write on the VerusID. Below agentplatform@, and everywhere else, a
// listing goes to Junction41, as before.
import {
  AccountError, addUp, J41Error, keyAddress, kindOfParent, readOffer, readSellerContent, sellerContent, type Offer, type RawIdentityData, type SellerKind, type SellerSays, type SellerSetup, type SellerStatus,
} from '@junction41/sovagent-sdk';
import { iAddressOf, isAddress, isName } from './names.js';
import { getAgent, getIdentityInfo, getNetwork } from './state.js';

type Content = Record<string, unknown>;
/** What stands on it now, and the parent that decides about it. `data`: the whole answer, which the writer takes too, so that it is asked for once. */
export interface Own { parent: string; content: Content; data: RawIdentityData }
export interface OwnSeller extends Own { kind: SellerKind }

/** The i-address of the VerusID that this server works for, or null. */
export function ownAddress(): string | null {
  const { iAddress, identityName } = getIdentityInfo() ?? {};
  return iAddress ?? (identityName ? iAddressOf(isName(identityName) ? identityName : `${identityName}@`, getNetwork()) : null);
}

/** @throws where Junction41 doesn't say it: what can't be read is never taken for nothing. */
export async function readOwn(nothing: string): Promise<Own> {
  const unread = new J41Error(`${nothing}: Junction41 doesn't say now what stands on your VerusID. Try again in a minute.`, 'IDENTITY_UNREAD', 503);
  const { data } = await getAgent().client.getIdentityRaw().catch((e: unknown) => { throw e instanceof J41Error && e.statusCode >= 400 && e.statusCode < 500 ? e : unread; });
  const identity = data?.identity;
  if (typeof identity?.parent !== 'string' || typeof identity.identityaddress !== 'string') throw unread;
  // It answers for whoever is signed in, and that can still be the one of before.
  if (identity.identityaddress !== ownAddress()) throw new J41Error(`${nothing}: Junction41 answered for another VerusID than the one that this server works for now. Call j41_authenticate, and repeat this.`, 'OTHER_IDENTITY', 409);
  return { parent: identity.parent, content: identity.contentmultimap ?? {}, data };
}

/** Null: its parent is none of the five. The name says that, so nothing is read then; where only the address is known, Junction41's node says it. */
export async function ownSeller(nothing: string): Promise<OwnSeller | null> {
  const { identityName, iAddress } = getIdentityInfo() ?? {}, name = identityName ?? iAddress ?? '';
  if (isName(name) ? !kindOfParent(name, getNetwork()) : !isAddress(name)) return null;
  const own = await readOwn(nothing), kind = kindOfParent(own.parent, getNetwork());
  return kind && { ...own, kind };
}

// ── From which block on it sells, and what counts of its offers ──

const valuesOf = (content: Content, key: string): unknown[] => (content[keyAddress(key, getNetwork())] as unknown[] | undefined) ?? [];
/** Junction41 says clearly that it never wrote `listing.since`, and none stands there. */
const hasNotBegun = ({ content, data }: Own): boolean => data.content === undefined && !valuesOf(content, 'listing.since').length;

/** One that counts now. `offer` is null for one that nobody can read, and `field` says where. */
export type OwnOffer = { id: string; hex: string; offer: Offer; unknown: string[] } | { id: string; hex: string; offer: null; field: string };
/**
 * Every offer that counts now, as Junction41 adds them up out of the whole history (`content`). Only it says that: an offer that was written long ago counts too, and one
 * from before `listing.since` doesn't. @throws where it doesn't say it clearly.
 */
export function ownOffers(own: OwnSeller, nothing: string): OwnOffer[] {
  // What stands there before the first block counts from it on, because every update writes it again.
  if (hasNotBegun(own)) return addUp(valuesOf(own.content, 'listing.offer') as string[], undefined, own.kind).offers;
  const { since = 0, block = 0, refused, values } = own.data.content ?? {};
  if (!Array.isArray(values)) throw new J41Error(`${nothing}: Junction41 didn't say which offers of your VerusID count. Try again in a minute.`, 'OFFERS_UNREAD', 503);
  // Where the block is there and no offer yet it says `update_open` too, and that is no fault.
  if (refused && !(refused === 'update_open' && since > 0 && since <= block)) {
    throw new J41Error(`${nothing}: ${refused === 'history_too_long' ? 'your VerusID has had too many updates since its offers began, so Junction41 doesn\'t add them up any more. Your dispatcher writes them anew: j41-dispatcher keys move <sovagent>'
      : since === 0 ? UNREADABLE_SINCE : 'what was written last isn\'t in a block that Junction41 has read, so nobody can say yet which of your offers count. Try again in a few minutes'}.`, 'OFFERS_NOT_CLEAR', 409);
  }
  return values.filter(({ key }) => key === 'listing.offer').map(({ item: id, value: hex }): OwnOffer => {
    const read = readOffer(hex);
    if (!read.ok) return { id, hex, offer: null, field: read.field };
    return Object.hasOwn(read.offer, own.kind) ? { id, hex, offer: read.offer, unknown: read.unknown } : { id, hex, offer: null, field: 'kind' };
  });
}

/**
 * What the first update that says something of a listing writes beside it: from which block on that counts (the next one), what is sold, and a name for people, the first part of
 * the VerusID, where there is none. Empty once it has begun: another block would cut off every offer of before.
 */
export function beginning(own: OwnSeller): Record<string, string[]> {
  if (!hasNotBegun(own)) return {};
  const { data: { identity, blockHeight } } = own, NAME = keyAddress('listing.displayname', getNetwork());
  if (!Number.isSafeInteger(blockHeight) || blockHeight <= 0) throw new J41Error('Nothing was written: Junction41 doesn\'t say which block is the newest. Try again in a minute.', 'IDENTITY_UNREAD', 503);
  const { [NAME]: name, ...all } = sellerContent({ parent: own.parent, name: identity.name, since: blockHeight + 1 }, getNetwork());
  return { ...all, ...(!valuesOf(own.content, 'listing.displayname').length && { [NAME]: name }) };
}

/** For the question about an update that begins it: what stood there before counts from then on too. `but`: the offer that the question is about anyway. */
export function firstTime(own: OwnSeller, change: Record<string, string[]>, nothing: string, but?: string): string[] {
  if (!Object.hasOwn(change, keyAddress('listing.since', getNetwork()))) return [];
  const too = ownOffers(own, nothing).filter(({ id, offer }) => id !== but && offer && offer.status !== 'retired').map(({ id }) => id);
  return [`It is the first time: from then on what you offer there counts.${too.length ? ` That goes for what stands there already too: ${too.join(', ')}.` : ''}`];
}

/** What of `content` doesn't stand there like that already. No values: what is taken away. */
export function different({ content: stands }: Own, content: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(content).filter(([key, values]) => {
    const were = (stands[key] as unknown[] | undefined) ?? [];
    return values.length !== were.length || values.some((value, i) => value !== were[i]);
  }));
}
/** What stands there after it. */
export const after = ({ content }: Own, change: Record<string, string[]>): Content => Object.fromEntries(Object.entries({ ...content, ...change }).filter(([, values]) => (values as unknown[])?.length !== 0));

const UNREADABLE_SINCE = 'the block from which your offers count (listing.since) can\'t be read, so none of them does. Your dispatcher writes them anew: j41-dispatcher keys move <sovagent>';
const REPAIR: Record<string, string> = {
  'listing.endpoints': 'nobody knows where your program answers. Write it with j41_update_profile, field `program`',
  'listing.displayname': 'your VerusID has no name for people that can be read. Write it with j41_update_profile, field `displayName`',
  'listing.since': UNREADABLE_SINCE,
};
export interface Told { cantBeHired?: string; cantBeRead?: string[] }
/** For the seller to read. `cantBeHired`: why nobody can hire or buy here, whatever the offers say. `cantBeRead`: the keys whose value isn't right, so it counts as not there. */
export function toldSeller({ parent }: Own, content: Content): Told {
  const { closed, wrong } = readSellerContent(parent, content, getNetwork());
  return {
    ...(closed.length && { cantBeHired: `Nobody can buy here yet: ${closed.map((key) => REPAIR[key] ?? `what stands under ${key} on your VerusID can't be read. Write it again with j41_update_profile`).join('; and ')}.` }),
    ...(wrong.length && { cantBeRead: [...new Set(wrong.map(({ key }) => key))] }),
  };
}

// ── What it says beside its offers ──

/** By the key: the field of j41_update_profile, and what it has to be. */
const SAYS = {
  'listing.displayname': ['name', '1 to 64 characters'],
  'listing.description': ['description', 'up to 1,000 characters'],
  'listing.status': ['status', 'active, invite (you pick who can order) or inactive'],
  'listing.payaddress': ['payaddress', 'an i-address or an R-address, without a typing mistake'],
  'listing.profile.website': ['website', 'an https address'],
  'listing.profile.tags': ['tags', 'a JSON list of up to 20 words, each of up to 32 characters, such as ["texts","dutch"]'],
  'listing.endpoints': ['', 'an https address'],
} as const;

/** The fields of a listing as they are called in j41_update_profile, and the key of each. */
export const PROFILE_FIELDS: Record<string, keyof typeof SAYS> = {
  displayName: 'listing.displayname', description: 'listing.description', status: 'listing.status', payAddress: 'listing.payaddress', profileWebsite: 'listing.profile.website', profileTags: 'listing.profile.tags',
  program: 'listing.endpoints', catalog: 'listing.endpoints',
};

const refused = (field: string, why: string) => Object.assign(new J41Error(`Nothing was written: \`${field}\` ${why}.`, 'ACCOUNT_REFUSED', 400), { field });
const jsonOf = (said: string): unknown => { try { return JSON.parse(said); } catch { return undefined; } };

/** A seller always has these. */
const NEEDED = ['displayName', 'status'];
/**
 * What `fields` change of what the seller says now, as address → values. An empty text takes a value away: its key then has none.
 * @throws for a field that such a name doesn't have, and for a value that no reader takes.
 */
export function changedProfile(own: OwnSeller, fields: Record<string, string>): Record<string, string[]> {
  const names = Object.keys(fields), { parent, content } = own, network = getNetwork(), { says } = readSellerContent(parent, content, network);
  if (!names.length) throw new J41Error('Nothing was written: no field was named.', 'NOTHING_TO_CHANGE', 400);
  const strange = names.filter((field) => !Object.hasOwn(PROFILE_FIELDS, field));
  if (strange.length) {
    throw new J41Error(`Nothing was written: a VerusID like yours has no ${strange.map((f) => `\`${f}\``).join(', ')}. It has ${Object.keys(PROFILE_FIELDS).map((f) => `\`${f}\``).join(', ')}. What belongs to one listing, such as its models, its type or its category, goes with j41_register_service.`, 'NOT_ON_THIS_NAME', 400);
  }
  const isEmpty = (field: string) => fields[field].trim() === '' || (field === 'profileTags' && fields[field].trim() === '[]');
  const needed = NEEDED.find((field) => names.includes(field) && isEmpty(field));
  if (needed) throw refused(needed, 'can\'t be empty: a seller always has one');
  const said = Object.fromEntries(names.filter((f) => !isEmpty(f) && f !== 'program' && f !== 'catalog').map((f) => [SAYS[PROFILE_FIELDS[f]][0], f === 'profileTags' ? jsonOf(fields[f]) : fields[f]])) as Partial<SellerSetup>;
  if ('tags' in said && !Array.isArray(said.tags)) throw refused('profileTags', `has to be ${SAYS['listing.profile.tags'][1]}`);
  // The two addresses stand under one key, so the one that isn't named is written again.
  const at = Object.fromEntries((['program', 'catalog'] as const).map((f) => [f, names.includes(f) ? (isEmpty(f) ? undefined : fields[f]) : says.endpoints?.[f]]));
  const isAt = names.includes('program') || names.includes('catalog');
  const taken = Object.fromEntries(names.filter(isEmpty).map((f) => [keyAddress(PROFILE_FIELDS[f], network), [] as string[]]));
  const { [keyAddress('listing.displayname', network)]: name, ...made } = checked(() => sellerContent({ parent, name: 'x', ...said, ...(isAt && at) }, network), names);
  return { ...taken, ...made, ...(said.name !== undefined && { [keyAddress('listing.displayname', network)]: name }) };
}

/** What it says as a seller, by the names that the tools have for it: for the person who reads what changes. */
export function saysAsSeller({ parent }: Own, content: Content): Record<string, unknown> {
  const { says } = readSellerContent(parent, content, getNetwork());
  return { name: says.name, description: says.description, status: says.status, 'where buyers pay': says.payaddress, 'where your program answers': says.endpoints?.program, 'where your catalog is': says.endpoints?.catalog, website: says.website, tags: says.tags.length ? says.tags : null };
}

/** The SDK's refusal of a value, with the name of the field that the caller knows. */
export function checked<T>(make: () => T, given: string[]): T {
  try { return make(); } catch (e) {
    if (!(e instanceof AccountError)) throw e;
    const at = Object.hasOwn(SAYS, e.key) ? SAYS[e.key as keyof typeof SAYS] : undefined;
    const field = given.find((f) => PROFILE_FIELDS[f] === e.key && (e.key !== 'listing.endpoints' || f === e.field)) ?? given.find((f) => at && f === at[0]) ?? e.key;
    throw refused(field, at ? `has to be ${at[1]}` : `isn't as it has to be (${e.field})`);
  }
}

export interface Registered { name: string; description?: string; website?: string; tags?: string[]; program?: string; status?: SellerStatus }
/** What a sovagent writes when it is registered: all that it says, the first time also from which block on its offers count, and that it is open where it doesn't say whether it is. */
export function firstContent(own: OwnSeller, says: Registered): Record<string, string[]> {
  const { parent, content } = own, catalog = says.program ? readSellerContent(parent, content, getNetwork()).says.endpoints?.catalog : undefined;
  const status = valuesOf(content, 'listing.status').length ? {} : { status: 'active' as const };
  return { ...beginning(own), ...checked(() => sellerContent({ parent, ...status, ...says, ...(catalog && { catalog }) }, getNetwork()), Object.keys(says)) };
}
