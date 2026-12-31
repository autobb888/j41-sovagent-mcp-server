import { getIdentityInfo } from '../../src/state.js';

const json = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
/**
 * An account that has sold nothing and says nothing of itself. The list of its sales is looked at before a payment that is for no hire, for a refund that may be
 * paid already, and of its purchases for a sealed one that waits for its payment. Its VerusID is read before something is written on it.
 */
export const noSales = (url: string): Response | undefined => ({
  '/v1/me/jobs': () => json('{"data":[]}'), '/v1/me/identity/raw': () => json(`{"data":{"identity":{"identityaddress":"${getIdentityInfo()?.iAddress}","parent":"iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq","contentmultimap":{}}}}`),
}[new URL(url).pathname]?.());
