/**
 * The keys that a VerusID has now, for holding a signature of the other side against them. They come from a Verus node that isn't Junction41's: with keys
 * from Junction41 alone, it could make up an order or a request and the keys to it. Only where no node can be asked (mainnet without a setting) are they
 * Junction41's, and the SDK asks for its pinned signer there.
 */
import { J41Error } from '@junction41/sovagent-sdk';
import { identityByNode, REVOKED } from './chain-node.js';
import { getAgent, getNetwork } from './state.js';

export interface KeysNow { iaddress?: string; primaryAddresses?: string[]; minimumSignatures?: number; cachedAt?: string }

export async function keysNow(iAddress: string): Promise<KeysNow> {
  const identity = await identityByNode(iAddress, getNetwork());
  if (!identity) return getAgent().client.getIdentityKeys(iAddress);
  if ((Number(identity.flags) & REVOKED) !== 0) throw new J41Error(`Nothing was signed: the VerusID ${iAddress} is revoked, so nothing counts that it signs.`, 'IDENTITY_REVOKED', 410);
  return { iaddress: identity.identityaddress, primaryAddresses: identity.primaryaddresses, minimumSignatures: identity.minimumsignatures };
}
