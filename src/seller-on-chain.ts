/**
 * How a seller stands on the chain, right before a hire is signed: where they are paid, and who runs them. A Verus node is asked and Junction41, because
 * Junction41 alone could name somebody else.
 */
import { J41Error, payAddressesOf, readRunner, type Runner } from '@junction41/sovagent-sdk';
import { identityByNode, REVOKED, type ChainIdentity } from './chain-node.js';
import { getAgent } from './state.js';
import type { Network } from './names.js';

const no = (why: string, code: string, status: number) => new J41Error(`Nothing was signed or ordered. ${why}`, code, status);

/** The identity as Junction41 has it now: the newest entry of its history. */
async function identityByJunction41(iAddress: string): Promise<ChainIdentity> {
  const history = (await getAgent().client.getIdentityHistory({ identity: iAddress, heightStart: 0 })).data?.history as { height: number; identity?: ChainIdentity }[] | undefined;
  const newest = (Array.isArray(history) ? history : []).filter((e) => Number.isInteger(e?.height) && e.identity).sort((a, b) => a.height - b.height).at(-1)?.identity;
  if (!newest || (newest.identityaddress && newest.identityaddress !== iAddress)) throw new Error('Junction41 has no such identity');
  return newest;
}

export interface Seller {
  /** Where a hire of theirs is paid, by the chain: at their i-address or the key that signs for it alone, or at their owner's VerusID. Empty: nobody can be paid. */
  paidAt: string[];
  /** Who runs this sovagent for its owner, by the chain. Null: nobody, or it can't be read, and then `paidAt` is empty. */
  runner: Runner | null;
}

/** How this seller is paid. Throws where that can't be said; then nobody is hired. Without a node of one's own, no address counts that Junction41 alone names: neither a key's nor an owner's. */
export async function readSeller(iAddress: string, network: Network): Promise<Seller> {
  const asked = await Promise.allSettled([identityByNode(iAddress, network), identityByJunction41(iAddress)] as const);
  const silent = asked.find((a) => a.status === 'rejected');
  if (silent) throw no(`How this seller stands on the chain has to be known first, and that can't be read just now (${(silent.reason as Error)?.message ?? 'no answer'}). Try again in a minute.`, 'SELLER_UNREAD', 503);
  const [byNode, byJunction41] = asked.map((a) => (a as PromiseFulfilledResult<ChainIdentity | undefined>).value);
  if ([byNode, byJunction41].some((i) => i && (Number(i.flags) & REVOKED) !== 0)) throw no('This seller\'s VerusID is revoked.', 'SELLER_REVOKED', 410);
  const identity = byNode ?? { ...byJunction41!, identityaddress: iAddress }, all = payAddressesOf({ identity }, network);
  return { paidAt: byNode ? all : all.filter((a) => a === iAddress), runner: all.length ? readRunner({ identity }, network) : null };
}
