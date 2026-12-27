// A seller as a Verus node and Junction41 give them, for every hire in the tests: j41_create_job asks both before it signs.
import { createHash } from 'node:crypto';
import { generateKeypair, keyAddress, signDatahashOffline } from '@junction41/sovagent-sdk';

export const SELLER_KEY = generateKeypair('verustest');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface SellerSays {
  /** The mark on the identity, as the node and as Junction41 show it. */
  nodeMark?: boolean; j41Mark?: boolean;
  /** The caps of the key binding at Junction41; none: it has no binding. */
  caps?: string; bindingSig?: string;
  /** Whom the text of the binding names; the seller's own signature is right for it. */
  bindingOf?: string;
  /** Other fields of the identity, as each of the two shows them. */
  node?: object | ((iAddress: string) => object); j41?: object;
  /** Who doesn't answer. */
  down?: ('node' | 'history' | 'binding')[];
  info?: object;
  /** What the node says beside the identity. */
  status?: string;
}

/** The answer to one question about a seller, or undefined when the request is about something else. */
export function sellerAnswer(url: string, init: any, says: SellerSays = {}): Response | undefined {
  const { pathname, hostname } = new URL(url);
  const identity = (id: string, mark: boolean | undefined, over: object = {}) => ({
    identityaddress: id, primaryaddresses: [SELLER_KEY.address], minimumsignatures: 1, flags: 0,
    contentmultimap: mark ? { [keyAddress('listing.sealkeys', 'verustest')]: ['68697265732d7632'] } : {}, ...over,
  });
  const down = (who: string) => (says.down as string[] | undefined)?.includes(who) && json({ error: { code: 'DOWN', message: 'down' } }, 500);
  if (hostname === 'api.verustest.net') {
    const { method, params } = JSON.parse(init.body);
    if (down('node')) return json({ error: { code: -1 } }, 500);
    if (method === 'getinfo') return json({ result: { name: 'VRSCTEST', testnet: true, chainid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', ...says.info } });
    return json({ result: { identity: identity(params[0], says.nodeMark, typeof says.node === 'function' ? says.node(params[0]) : says.node), status: says.status ?? 'active' } });
  }
  const history = /^\/v1\/identity\/([^/]+)\/history$/.exec(pathname);
  if (history) return down('history') || json({ data: { history: [{ height: 5, identity: identity(history[1], says.j41Mark, says.j41) }, { height: 4, identity: identity(history[1], false) }] } });
  const binding = /^\/v1\/keys\/bindings\/([^/]+)$/.exec(pathname);
  if (!binding) return undefined;
  if (down('binding')) return down('binding') as Response;
  if (!says.caps) return json({ error: { code: 'KEY_BINDING_NOT_FOUND', message: 'none' } }, 404);
  return json({ data: served(binding[1], says.caps, says.bindingSig, says.bindingOf) });
}

function served(owner: string, caps: string, sig?: string, names = owner) {
  const text = `J41-KEY-V2|intake|j41-seal-v2|${names}|-|1|${'ab'.repeat(43)}|${'cd'.repeat(32)}|${caps}|1900000000|1800000000`;
  const datahashHex = createHash('sha256').update(text, 'utf8').digest('hex');
  return { binding: text, bindingSig: sig ?? signDatahashOffline({ wif: SELLER_KEY.wif, signerIAddress: owner, datahashHex, blockHeight: 4000, network: 'verustest' }) };
}
