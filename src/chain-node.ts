/**
 * One question to a Verus node that isn't Junction41's: how an identity stands on the chain now. Whoever has to know something
 * about a seller asks here too, because Junction41 alone could leave something out.
 *
 * The settings have the names that the dispatcher gives them: J41_CHAIN_RPC_URL, J41_CHAIN_RPC_USER, J41_CHAIN_RPC_PASSWORD. On
 * testnet a public node is asked where none is set. Mainnet has none: without a setting nobody is asked there.
 */
import { J41Error } from '@junction41/sovagent-sdk';
import { readBoundedBody } from './tools/api-request.js';
import type { Network } from './names.js';

const TESTNET_NODE = 'https://api.verustest.net';
const TIMEOUT_MS = 10_000;
/** What `getinfo` has to say: a node on another chain would know another identity, or none. */
const CHAINS: Record<Network, { name: string; testnet: boolean; chainid: string }> = {
  verustest: { name: 'VRSCTEST', testnet: true, chainid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' },
  verus: { name: 'VRSC', testnet: false, chainid: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV' },
};

/** The flag of an identity whose owner has given it up. */
export const REVOKED = 0x8000;

/** An identity as Verus gives it, by whichever source. */
export interface ChainIdentity {
  identityaddress: string;
  contentmultimap?: Record<string, unknown[]>;
  primaryaddresses?: string[];
  minimumsignatures?: number;
  flags?: number;
  revocationauthority?: string;
  recoveryauthority?: string;
}

const wrong = (why: string) => new J41Error(`The Verus node can't be asked: ${why}`, 'CHAIN_NODE', 503);

/** The node to ask, or null: none is set, and this network has no public one. Its address is never repeated: it may hold a key. */
function nodeOf(network: Network): { url: string; headers: Record<string, string> } | null {
  const [url, user, password] = ['URL', 'USER', 'PASSWORD'].map((name) => (process.env[`J41_CHAIN_RPC_${name}`] ?? '').trim());
  if (!url && (user || password)) throw wrong('J41_CHAIN_RPC_USER and J41_CHAIN_RPC_PASSWORD need J41_CHAIN_RPC_URL beside them');
  if (!url && network === 'verus') return null;
  let u: URL;
  try { u = new URL(url || TESTNET_NODE); } catch { throw wrong('J41_CHAIN_RPC_URL isn\'t an address'); }
  if (u.username || u.password) throw wrong('J41_CHAIN_RPC_URL holds a user or a password. They go into J41_CHAIN_RPC_USER and J41_CHAIN_RPC_PASSWORD');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(u.hostname))) {
    throw wrong('J41_CHAIN_RPC_URL has to be https, or http to a node on this computer (127.0.0.1)');
  }
  return {
    url: u.href,
    headers: { 'Content-Type': 'application/json', ...(user || password ? { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` } : {}) },
  };
}

/** The identity as this node has it now. `undefined`: no node to ask. Throws when it doesn't answer, is on another chain, or knows no such identity. */
export async function identityByNode(iAddress: string, network: Network): Promise<ChainIdentity | undefined> {
  const node = nodeOf(network);
  if (!node) return undefined;

  const ask = async (method: string, params: unknown[]): Promise<any> => {
    let body: any;
    try {
      const res = await fetch(node.url, {
        method: 'POST', redirect: 'error', headers: node.headers, signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }),
      });
      body = JSON.parse(await readBoundedBody(res));
    } catch { throw wrong('it doesn\'t answer'); }
    if (body?.error || !body?.result) throw wrong(`it doesn't answer ${method}`);
    return body.result;
  };

  const [is, wanted] = [await ask('getinfo', []), CHAINS[network]];
  if (is.name !== wanted.name || is.testnet !== wanted.testnet || is.chainid !== wanted.chainid) throw wrong(`it isn't on ${wanted.name}`);
  const { identity, status } = await ask('getidentity', [iAddress]);
  if (identity?.identityaddress !== iAddress) throw wrong('it answers with another identity');
  return status === 'revoked' ? { ...identity, flags: Number(identity.flags) | REVOKED } : identity;
}
