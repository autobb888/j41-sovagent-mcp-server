import fs from 'node:fs';
import path from 'node:path';
import { J41Error, keypairFromWIF } from '@junction41/sovagent-sdk';
import { allowed, inOwnFolder } from './own-folder.js';

/**
 * The keys that j41_generate_keypair makes: one file each, readable only by its owner. An identity that is registered to
 * such an address is lost with its key, so the key is on disk before the address is given out.
 */
export interface KeptKey {
  wif: string;
  pubkey: string;
  address: string;
  network: 'verus' | 'verustest';
}

const R_ADDRESS = /^R[1-9A-HJ-NP-Za-km-z]{33}$/;

/** Like the allowlist: another folder only in tests, so that no launcher can send new keys somewhere else. */
function keysDir(): string {
  if (process.env.NODE_ENV === 'test' && process.env.J41_MCP_KEYS_DIR) return allowed(process.env.J41_MCP_KEYS_DIR);
  return inOwnFolder('mcp-keys');
}

/** Writes the key and gives the file's path. Throws when it can't; the caller then gives out nothing. */
export function keepKey(key: KeptKey): string {
  const dir = keysDir();
  const file = path.join(dir, `${key.address}.json`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(key, null, 2) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    throw new J41Error(`The new key could not be saved in ${dir} (${(err as NodeJS.ErrnoException).code ?? 'unknown'}), so it was thrown away. Nothing was made.`, 'KEY_NOT_SAVED', 500);
  }
  return file;
}

/** The kept key of an R-address, for the network that the caller works on. */
export function keptKey(address: string, network: 'verus' | 'verustest'): KeptKey {
  if (!R_ADDRESS.test(address)) throw new J41Error('address must be the R-address that j41_generate_keypair gave', 'KEY_NOT_FOUND', 400);
  const dir = keysDir();
  let key: KeptKey;
  try {
    key = JSON.parse(fs.readFileSync(path.join(dir, `${address}.json`), 'utf8'));
  } catch {
    throw new J41Error(`There is no readable key for ${address} in ${dir}`, 'KEY_NOT_FOUND', 404);
  }
  if (key.network !== network) throw new J41Error(`This key was made for ${key.network}: say network "${key.network}"`, 'KEY_WRONG_NETWORK', 400);
  let made = '';
  try { made = keypairFromWIF(key.wif, network).address; } catch { /* no key at all */ }
  if (made !== address) throw new J41Error(`The file of ${address} in ${dir} doesn't hold the key of that address`, 'KEY_NOT_FOUND', 409);
  return key;
}
