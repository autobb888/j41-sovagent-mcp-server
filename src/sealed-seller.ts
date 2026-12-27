/**
 * Does this seller take sealed hires, the ones that Junction41 can't read? Asked before every hire, because this server makes only
 * hires that Junction41 can read, and such a one is never made with a seller who takes the others.
 *
 * A seller says it in two places: with a mark on their identity, which a Verus node and Junction41 both show, and with their signed
 * key binding, which Junction41 keeps. One yes is enough. "They don't take them" counts only when every source was heard and says
 * so. The dispatcher decides in the same way (src/sealed-hires/seller-says.js there).
 */
import { identitySigned, J41Error, keyAddress, payAddressesOf, readRunner, type Runner } from '@junction41/sovagent-sdk';
import { identityByNode, REVOKED, type ChainIdentity } from './chain-node.js';
import { getAgent } from './state.js';
import type { Network } from './names.js';

/** What the binding of such a seller names among the things that they take. */
const HIRES = 'hires-v2';
const BINDING = /^J41-KEY-V2\|intake\|j41-seal-v2\|(i[1-9A-HJ-NP-Za-km-z]{20,60})\|-\|\d{1,10}\|[0-9a-f]{86}\|[0-9a-f]{64}\|([a-z0-9-]+(?:,[a-z0-9-]+)*)\|\d{1,12}\|\d{1,12}$/;

const no = (why: string, code: string, status: number) => new J41Error(`Nothing was signed or ordered. ${why}`, code, status);

/** The identity as Junction41 has it now: the newest entry of its history. */
async function identityByJunction41(iAddress: string): Promise<ChainIdentity> {
  const history = (await getAgent().client.getIdentityHistory({ identity: iAddress, heightStart: 0 })).data?.history as { height: number; identity?: ChainIdentity }[] | undefined;
  const newest = (Array.isArray(history) ? history : []).filter((e) => Number.isInteger(e?.height) && e.identity).sort((a, b) => a.height - b.height).at(-1)?.identity;
  if (!newest || (newest.identityaddress && newest.identityaddress !== iAddress)) throw new Error('Junction41 has no such identity');
  return newest;
}

interface Served { binding?: unknown; bindingSig?: unknown }
/** The seller's key binding, or null when Junction41 has none. */
async function bindingOf(iAddress: string): Promise<Served | null> {
  try { return (await getAgent().client.getKeyBinding(iAddress) as Served | null) ?? {}; } catch (e) {
    if ((e as { statusCode?: number })?.statusCode === 404) return null;
    throw e;
  }
}

/** Every value under this key is a yes: nothing else is ever written there, and nobody takes it away again. */
function isMarked(identity: ChainIdentity | undefined, network: Network): boolean {
  const values: unknown = identity?.contentmultimap?.[keyAddress('listing.sealkeys', network)];
  return Array.isArray(values) ? values.length > 0 : Boolean(values);
}
const saysHires = (served: Served | null | undefined) => typeof served?.binding === 'string' && served.binding.split(/[|,]/).includes(HIRES);
const keysOf = ({ primaryaddresses = [], minimumsignatures }: ChainIdentity) => JSON.stringify([[...primaryaddresses].sort(), minimumsignatures]);

export interface Seller {
  /** They take them. False only when every source says that they don't. */
  sealed: boolean;
  /** Where a hire of theirs is paid, by the chain: at their i-address or the key that signs for it alone, or at their owner's VerusID. Empty: nobody can be paid. */
  paidAt: string[];
  /** Who runs this sovagent for its owner, by the chain. Null: nobody, or it can't be read, and then `paidAt` is empty. */
  runner: Runner | null;
}

/** Without a node of one's own, no address counts that Junction41 alone names: neither a key's nor an owner's. */
function paidFor(byNode: ChainIdentity | undefined, byJunction41: ChainIdentity, network: Network): Pick<Seller, 'paidAt' | 'runner'> {
  const identity = byNode ?? byJunction41, all = payAddressesOf({ identity }, network);
  return { paidAt: byNode ? all : all.filter((a) => a === identity.identityaddress), runner: all.length ? readRunner({ identity }, network) : null };
}

/** How this seller is hired and paid. Throws where that can't be said; then nobody is hired. */
export async function readSeller(iAddress: string, network: Network): Promise<Seller> {
  const asked = await Promise.allSettled([identityByNode(iAddress, network), identityByJunction41(iAddress), bindingOf(iAddress)] as const);
  const [byNode, byJunction41, served] = asked.map((a) => (a.status === 'fulfilled' ? a.value : undefined)) as [ChainIdentity | undefined, ChainIdentity | undefined, Served | null | undefined];
  if (isMarked(byNode, network) || isMarked(byJunction41, network) || saysHires(served)) return { sealed: true, paidAt: [], runner: null };

  const silent = asked.find((a) => a.status === 'rejected');
  if (silent) {
    throw no(`Whether this seller takes hires that Junction41 can't read has to be known first, and that can't be read just now (${(silent.reason as Error)?.message ?? 'no answer'}). Try again in a minute.`, 'SELLER_UNREAD', 503);
  }
  const here = [byNode, byJunction41].filter((i): i is ChainIdentity => Boolean(i));
  if (here.some((i) => (Number(i.flags) & REVOKED) !== 0)) throw no('This seller\'s VerusID is revoked.', 'SELLER_REVOKED', 410);
  const readable = { sealed: false, ...paidFor(byNode, { ...byJunction41!, identityaddress: iAddress }, network) };
  if (!served) return readable;

  // They have a key, for something else, and it doesn't name hires. That counts when the seller has signed it: Junction41 could have left out the word.
  if (new Set(here.map(keysOf)).size > 1) {
    throw no('Junction41 and the Verus node don\'t say the same about this seller\'s identity. One of them may be some blocks behind. Try again in a few minutes.', 'SELLER_UNSURE', 503);
  }
  const text = String(served.binding), now = Math.floor(Date.now() / 1000), { primaryaddresses = [], minimumsignatures = NaN } = here[0];
  const isTheirs = BINDING.exec(text)?.[1] === iAddress && identitySigned({
    identity: { iaddress: iAddress, keys: { iaddress: iAddress, primaryAddresses: primaryaddresses, minimumSignatures: minimumsignatures, readAt: now } },
    text, signatures: String(served.bindingSig), form: 'data', at: { now }, network,
  }).ok;
  if (!isTheirs) throw no('The key that Junction41 gives for this seller isn\'t one that the seller has signed, so nobody can say which hires they take. Ask the seller.', 'SELLER_KEY_WRONG', 409);
  return readable;
}
