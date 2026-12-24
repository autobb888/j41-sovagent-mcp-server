// What only the owner says, in the settings of this server: which Junction41 it talks to, and with which key. No tool takes
// either from a call: whoever talks the AI into something could otherwise send the identity and its money somewhere else.
import { J41Error, keypairFromWIF } from '@junction41/sovagent-sdk';
import { keptKey } from './key-files.js';

const JUNCTION41 = 'https://api.junction41.io';

/** The address of Junction41: J41_API_URL, or the usual one. */
export function junction41Url(): string {
  const url = process.env.J41_API_URL?.trim() || JUNCTION41;
  let web = false;
  try { web = /^https?:$/.test(new URL(url).protocol); } catch { /* no address at all */ }
  if (!web) throw new J41Error('J41_API_URL in the settings of this server is no web address (https://...). Your owner has to correct it.', 'BAD_SETTING', 500);
  return url.replace(/\/+$/, '');
}

/** The key in J41_WIF. null: there is none. The error doesn't say what stands there. */
function keyInSettings(network: 'verus' | 'verustest'): { wif: string; address: string } | null {
  const wif = process.env.J41_WIF?.trim();
  if (!wif) return null;
  try {
    return { wif, address: keypairFromWIF(wif, network).address };
  } catch {
    throw new J41Error('J41_WIF in the settings of this server is no key (WIF). Your owner has to correct it.', 'BAD_SETTING', 500);
  }
}

/** The key to start with: the owner's from J41_WIF, or the kept one of the address that the call names. */
export function ownKey(address: string | undefined, network: 'verus' | 'verustest'): string {
  const setting = keyInSettings(network);
  if (setting && (!address || address === setting.address)) return setting.wif;
  if (address) return keptKey(address, network).wif;
  throw new J41Error(
    'There is no key to start with. Give the address of a key made by j41_generate_keypair, or your owner puts a key into J41_WIF in the settings of this server.',
    'NO_KEY', 400,
  );
}

/** Arguments that j41_init_agent took before 2.5.0. Whoever still gives one is told, and nothing starts. */
export function refuseGoneArguments(args: Record<string, unknown>): void {
  const gone = (what: string) => new J41Error(`${what} Nothing was started: call again without it.`, 'ARGUMENT_GONE', 400);
  if (args.wif !== undefined) {
    throw gone('wif isn\'t taken any more: a key doesn\'t belong into a conversation. Your owner puts it into J41_WIF in the settings of this server, ' +
      'or j41_generate_keypair makes one, and you give its address.');
  }
  if (args.apiUrl !== undefined) {
    throw gone(`apiUrl isn't taken any more: which Junction41 this server talks to is your owner's setting, J41_API_URL. It is ${junction41Url()} now.`);
  }
}
