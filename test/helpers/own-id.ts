// The VerusID that this server works for, as it stands on the chain, for the tools that write on it: a node's answer about it, its history, and what a
// transaction that was sent out writes. The transaction is the real one of the SDK, and is read back out of its bytes.
import { createRequire } from 'node:module';
import { PARENTS } from '@junction41/sovagent-sdk';
import { identityInOutput } from '@junction41/sovagent-sdk/dist/identity/carried.js';
import { iAddressOf } from '../../src/names.js';

const sdk = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'));
const utxolib = sdk('@bitgo/utxo-lib');
const { Identity, IdentityScript } = sdk('verus-typescript-primitives');
const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'; // verustest
export const HEIGHT = 1_400_000;

/** The parent of a whole name, as an i-address. */
const parentOf = (name: string): string => {
  const above = name.replace(/@$/, '').split('.').slice(1).join('.');
  return PARENTS.find((row) => `${row.name}` === above)?.verustest ?? (above ? iAddressOf(`${above}@`, 'verustest')! : CHAIN);
};

export type Content = Record<string, unknown[]>;
/** What a node says of the VerusID with this name and this one key. */
export function identityOf(name: string, key: string, contentmultimap: Content = {}) {
  const parent = parentOf(name);
  return {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [key], parent, name: name.replace(/@$/, '').split('.')[0], contentmap: {}, contentmultimap,
    identityaddress: iAddressOf(name, 'verustest')!, revocationauthority: parent, recoveryauthority: parent, systemid: CHAIN, timelock: 0,
  };
}

/** The answers about it. `updates`: what each of its updates held, the oldest first, each a block after the other; the last one is what stands there now. */
export function answersAbout(name: string, key: string, updates: Content[] = [{}]): Record<string, unknown> {
  const now = identityOf(name, key, updates.at(-1)), { identityaddress: _, ...json } = now;
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(json)).toBuffer().toString('hex');
  return {
    'GET /v1/me/identity/raw': { identity: now, txid: '11'.repeat(32), blockHeight: HEIGHT - 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } },
    'GET /v1/me/identity/history': { history: updates.map((held, i) => ({ height: HEIGHT - 100 + i, identity: identityOf(name, key, held) })) },
    'GET /v1/tx/info': { blockHeight: HEIGHT, chain: 'VRSCTEST' },
    'GET /v1/tx/utxos': { address: key, utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 5_000_000, address: key }] },
    'POST /v1/tx/broadcast': (body: { rawhex: string }) => ({ body: { data: { txid: transaction(body.rawhex).getId() } } }),
  };
}

const transaction = (hex: string) => utxolib.Transaction.fromHex(hex, utxolib.networks.verustest);
type Posted = { at: string; body: any }[];
const sentIn = (posted: Posted) => posted.filter((p) => p.at === 'POST /v1/tx/broadcast').map(({ body }) => transaction(body.rawhex));
export const txidsIn = (posted: Posted): string[] => sentIn(posted).map((tx) => tx.getId());
/** What stands on the VerusID once the transactions that were sent are in a block, one after the other. */
export const writtenBy = (posted: Posted): Content[] => sentIn(posted).map((tx) => identityInOutput(tx.outs[0].script.toString('hex')).toJson().contentmultimap as Content);
