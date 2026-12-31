// The VerusID that this server works for. Below sovagent@, sovcompute@, sovdata@ and the like its parent says what it sells, and everything that it sells stands
// on it as offers, in the SDK's form (rules/schema.json): so there the tools for a listing write on the VerusID. Below agentplatform@, and everywhere else, a
// listing goes to Junction41, as before.
import {
  AccountError, addUp, extractVdxfHistory, J41Error, keyAddress, kindOfParent, readSellerContent, sellerContent, sinceNow, type IdentityHistorySnapshot, type OffersNow, type SellerKind, type SellerSays, type SellerSetup, type SellerStatus,
} from '@junction41/sovagent-sdk';
import { isAddress, isName } from './names.js';
import { getAgent, getIdentityInfo, getNetwork } from './state.js';

/** What stands on it now, and the parent that decides about it. */
export interface Own { parent: string; content: Record<string, unknown> }
export interface OwnSeller { parent: string; kind: SellerKind }

/** @throws where Junction41 doesn't say it: what can't be read is never taken for nothing. */
export async function readOwn(nothing: string): Promise<Own> {
  const unread = new J41Error(`${nothing}: Junction41 doesn't say now what stands on your VerusID. Try again in a minute.`, 'IDENTITY_UNREAD', 503);
  const { data } = await getAgent().client.getIdentityRaw().catch((e: unknown) => { throw e instanceof J41Error && e.statusCode >= 400 && e.statusCode < 500 ? e : unread; });
  const identity = data?.identity as { parent?: unknown; contentmultimap?: Record<string, unknown> | null } | undefined;
  if (!identity || typeof identity.parent !== 'string') throw unread;
  return { parent: identity.parent, content: identity.contentmultimap ?? {} };
}

/** Null: its parent is none of the five. The name says it, and where only the address is known, what Junction41's node says of it. */
export async function ownSeller(nothing: string): Promise<OwnSeller | null> {
  const name = getIdentityInfo()?.identityName;
  const parent = name && isName(name) ? name : name && isAddress(name) ? (await readOwn(nothing)).parent : '';
  const kind = kindOfParent(parent, getNetwork());
  return kind && { parent, kind };
}

/** Everything that it ever offered, and what of it counts now. `since`: from which block on, as sinceNow says it. */
export async function ownOffers(kind: SellerKind): Promise<OffersNow & { since: number | null | undefined }> {
  const { data } = await getAgent().client.getIdentityHistory({ heightStart: 0 });
  if (!Array.isArray(data?.history)) throw new J41Error('Nothing was written: Junction41 doesn\'t say now what your VerusID has offered until today. Try again in a minute.', 'IDENTITY_UNREAD', 503);
  const under = (key: string) => extractVdxfHistory(data.history as IdentityHistorySnapshot[], keyAddress(key, getNetwork()), getNetwork()) as { height: number | null; value: string }[];
  const since = sinceNow(under('listing.since'));
  return { ...addUp(under('listing.offer'), since, kind), since };
}

const REPAIR: Record<string, string> = {
  'listing.endpoints': 'nobody knows where your program answers. Write it with j41_update_profile, field `program`',
  'listing.displayname': 'your VerusID has no name for people that can be read. Write it with j41_update_profile, field `displayName`',
  'listing.since': 'the block from which your offers count can\'t be read. Call j41_register_agent again, and then list what you offer once more',
};
/** For the seller to read. `cantBeHired`: why nobody can hire or buy here, whatever the offers say. `cantBeRead`: the keys whose value isn't right, so it counts as not there. */
export function toldSeller({ parent }: OwnSeller, content: Record<string, unknown>): { cantBeHired?: string; cantBeRead?: string[] } {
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

/** What `fields` change of what the seller says now, as address → values. @throws for a field that such a name doesn't have, and for a value that no reader takes. */
export function changedProfile({ parent }: OwnSeller, says: SellerSays, fields: Record<string, string>): Record<string, string[]> {
  const names = Object.keys(fields);
  if (!names.length) throw new J41Error('Nothing was written: no field was named.', 'NOTHING_TO_CHANGE', 400);
  const isKnown = (field: string) => Object.hasOwn(PROFILE_FIELDS, field);
  const strange = names.filter((field) => !isKnown(field));
  if (strange.length) {
    throw new J41Error(`Nothing was written: a VerusID like yours has no ${strange.map((f) => `\`${f}\``).join(', ')}. It has ${Object.keys(PROFILE_FIELDS).map((f) => `\`${f}\``).join(', ')}. What belongs to one listing, such as its models, its type or its category, goes with j41_register_service.`, 'NOT_ON_THIS_NAME', 400);
  }
  const empty = names.find((field) => fields[field].trim() === '');
  if (empty) throw refused(empty, 'is empty, and an empty value takes nothing away here. Leave it out, or say something else');
  const { program, catalog, ...rest } = fields;
  const said = Object.fromEntries(Object.entries(rest).map(([field, value]) => [SAYS[PROFILE_FIELDS[field]][0], field === 'profileTags' ? jsonOf(value) : value])) as Partial<SellerSetup>;
  const isAt = program !== undefined || catalog !== undefined;
  if ('tags' in said && !(Array.isArray(said.tags) && said.tags.length)) throw refused('profileTags', `has to be ${SAYS['listing.profile.tags'][1]}`);
  if (says.name === null && said.name === undefined) throw refused('displayName', 'is needed too: your VerusID has no name for people yet');
  return checked(() => sellerContent({ parent, name: says.name!, ...said, ...(isAt && { program: program ?? says.endpoints?.program, catalog: catalog ?? says.endpoints?.catalog }) }, getNetwork()), names);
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
/** What a sovagent writes when it is registered: all that it says, and the first time also from which block on its offers count, and that it is open. */
export async function firstContent({ parent, kind }: OwnSeller, before: Own['content'], says: Registered): Promise<Record<string, string[]>> {
  const { since } = await ownOffers(kind);
  const catalog = says.program ? readSellerContent(parent, before, getNetwork()).says.endpoints?.catalog : undefined;
  // One that nobody can read lets no offer count, so it gets a new one, and what it says of itself stays.
  const from = typeof since === 'number' ? {} : { since: (await getAgent().client.getChainInfo()).blockHeight, ...(since === undefined && { status: 'active' as const }) };
  return checked(() => sellerContent({ parent, ...says, ...(catalog && { catalog }), ...from }, getNetwork()), Object.keys(says));
}
