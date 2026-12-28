// A seller as a Verus node and Junction41 give them, for every hire in the tests: j41_create_job asks both before it signs.
import { generateKeypair } from '@junction41/sovagent-sdk';

export const SELLER_KEY = generateKeypair('verustest');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface SellerSays {
  /** Other fields of the identity, as each of the two shows them. */
  node?: object | ((iAddress: string) => object); j41?: object;
  /** Who doesn't answer. */
  down?: ('node' | 'history')[];
  info?: object;
  /** What the node says beside the identity. */
  status?: string;
}

/** The answer to one question about a seller, or undefined when the request is about something else. */
export function sellerAnswer(url: string, init: any, says: SellerSays = {}): Response | undefined {
  const { pathname, hostname } = new URL(url);
  const identity = (id: string, over: object = {}) => ({ identityaddress: id, primaryaddresses: [SELLER_KEY.address], minimumsignatures: 1, flags: 0, contentmultimap: {}, ...over });
  const down = (who: string) => (says.down as string[] | undefined)?.includes(who) && json({ error: { code: 'DOWN', message: 'down' } }, 500);
  if (hostname === 'api.verustest.net') {
    const { method, params } = JSON.parse(init.body);
    if (down('node')) return json({ error: { code: -1 } }, 500);
    if (method === 'getinfo') return json({ result: { name: 'VRSCTEST', testnet: true, chainid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', ...says.info } });
    return json({ result: { identity: identity(params[0], typeof says.node === 'function' ? says.node(params[0]) : says.node), status: says.status ?? 'active' } });
  }
  const history = /^\/v1\/identity\/([^/]+)\/history$/.exec(pathname);
  return history ? down('history') || json({ data: { history: [{ height: 5, identity: identity(history[1], says.j41) }, { height: 4, identity: identity(history[1]) }] } }) : undefined;
}
