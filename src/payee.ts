// Who gets the money: the address, and the name that belongs to it. A name counts only when it leads to the address by itself,
// worked out here. Junction41 is asked whether an identity exists; its answer can stop a payment and never lead it elsewhere.
import { J41Error } from '@junction41/sovagent-sdk';
import { fullName, iAddressOf, isAddress, isName } from './names.js';
import { getNetwork } from './state.js';
import { apiRequest } from './tools/api-request.js';

export interface Payee {
  address: string;
  /** Leads to `address`: worked out here. */
  name?: string;
}

const no = (nothing: string, why: string, code: string, status: number) => new J41Error(`${nothing}: ${why}`, code, status);

/**
 * The identity as Junction41 knows it. Coins that are sent to a name with a typing mistake are lost, so it has to exist and be
 * active. The answer needs no signature of the platform (the SDK's getIdentityKeys refuses to ask api.junction41.io without a
 * pinned signer). Throws when anything is in doubt.
 */
async function registered(idOrName: string, address: string, nothing: string): Promise<{ name?: unknown }> {
  let there: { iaddress?: unknown; name?: unknown } | undefined;
  try {
    there = (await apiRequest<{ data?: { iaddress?: unknown; name?: unknown } } | null>('GET', `/v1/identity/${encodeURIComponent(idOrName)}/keys`))?.data;
    if (typeof there?.iaddress !== 'string' || !there.iaddress) throw new Error('the answer names no i-address');
  } catch (err) {
    const { statusCode, code, message } = err as { statusCode?: unknown; code?: unknown; message?: unknown };
    if (statusCode === 404 && code === 'NOT_FOUND') {
      throw no(nothing, isName(idOrName)
        ? `Junction41 finds no identity with the name ${idOrName}. What is sent to a name that nobody has registered is lost. Check its spelling.`
        : `Junction41 finds no identity with the address ${idOrName}. What is sent to one that nobody has registered is lost.`, 'NAME_NOT_REGISTERED', 404);
    }
    if (statusCode === 410 && code === 'IDENTITY_REVOKED') throw no(nothing, `the identity ${idOrName} is revoked.`, 'NAME_REVOKED', 410);
    throw no(nothing, `Junction41 didn't say whether the identity ${idOrName} exists and is active (${String(message)}). Try again later.`, 'NAME_NOT_CHECKED', 503);
  }
  if (there.iaddress !== address) {
    throw no(nothing, `Junction41 has another i-address for ${idOrName} than ${isName(idOrName) ? 'the one that follows from the name on' : 'this one, on'} ${getNetwork()}. Was j41_init_agent given the right network?`, 'NAME_ADDRESS_DIFFERS', 409);
  }
  return there;
}

/** Whom an address belongs to, with the name that somebody gives for it: that one counts only when it leads there. */
export function payeeNamed(address: string, name: unknown): Payee {
  return typeof name === 'string' && isName(name) && iAddressOf(name, getNetwork()) === address ? { address, name: fullName(name)! } : { address };
}

/** Where the money of a payment goes. An address that is written out: there. A name: to its i-address. */
export async function resolveDestination(to: string): Promise<Payee> {
  if (!isName(to)) return { address: to };
  const name = fullName(to);
  const address = name && iAddressOf(name, getNetwork());
  if (!name || !address) {
    throw no('Nothing was sent', `${JSON.stringify(to)} isn't clearly one full name. Give it as friend@ or friend.agentplatform@.`, 'NAME_UNREADABLE', 400);
  }
  await registered(name, address, 'Nothing was sent');
  return { address, name };
}

/** The same for an address that somebody is asked about: that it is one, that its identity exists, and what that one is called. */
export async function payeeOf(address: string, nothing: string): Promise<Payee> {
  if (!isAddress(address)) throw no(nothing, `${JSON.stringify(address)} isn't an address. An R-address, an i-address or a full name is one.`, 'NOT_AN_ADDRESS', 400);
  if (!address.startsWith('i')) return { address };
  const { name } = await registered(address, address, nothing);
  return typeof name === 'string' && iAddressOf(name, getNetwork()) === address ? { address, name } : { address };
}
