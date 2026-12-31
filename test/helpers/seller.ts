// A VerusID as a Verus node gives it: whose signature stands under a step of a hire is held against the keys that it has now.
import { generateKeypair } from '@junction41/sovagent-sdk';

export const SELLER_KEY = generateKeypair('verustest');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface SellerSays {
  /** Other fields of the identity. */
  node?: object | ((iAddress: string) => object);
  down?: boolean;
  info?: object;
  /** What the node says beside the identity. */
  status?: string;
}

/** The answer to one question about a VerusID, or undefined when the request is about something else. */
export function sellerAnswer(url: string, init: any, says: SellerSays = {}): Response | undefined {
  const identity = (id: string, over: object = {}) => ({ identityaddress: id, primaryaddresses: [SELLER_KEY.address], minimumsignatures: 1, flags: 0, contentmultimap: {}, ...over });
  if (new URL(url).hostname !== 'api.verustest.net') return undefined;
  const { method, params } = JSON.parse(init.body);
  if (says.down) return json({ error: { code: -1 } }, 500);
  if (method === 'getinfo') return json({ result: { name: 'VRSCTEST', testnet: true, chainid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', ...says.info } });
  return json({ result: { identity: identity(params[0], typeof says.node === 'function' ? says.node(params[0]) : says.node), status: says.status ?? 'active' } });
}
