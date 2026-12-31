// The VerusID that this server works for, as it stands on the chain, for the tools that write on it: a small chain of its updates, Junction41's answer about it, and
// what a transaction that was sent out writes. Every transaction is the real one of the SDK, and is read back out of its bytes.
import { createRequire } from 'node:module';
import { addUp, buildIdentityUpdateTx, keyAddress, kindOfParent, PARENTS, sinceNow, type OffersContent, type RawIdentityData } from '@junction41/sovagent-sdk';
import { identityInOutput } from '@junction41/sovagent-sdk/dist/identity/carried.js';
import { iAddressOf } from '../../src/names.js';

const sdk = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'));
const utxolib = sdk('@bitgo/utxo-lib');
const { Identity, IdentityScript } = sdk('verus-typescript-primitives');
const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'; // verustest
/** The newest block, before a tool has written anything. */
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

interface Update { height: number; txid: string; scriptHex: string; content: Content }
const under = (content: Content, name: string) => (content[keyAddress(name, 'verustest')] ?? []) as string[];

/** What counts of a seller, as Junction41 adds it up: undefined for one who never wrote `listing.since`. Each update holds all that stood there, so an offer counts again in every one. */
function contentOf(updates: Update[], parent: string): OffersContent | undefined {
  const since = sinceNow(updates.flatMap((u) => under(u.content, 'listing.since')));
  if (since === undefined) return undefined;
  const last = updates.at(-1)!, head = { key: 'listing.since', item: '', value: updates.flatMap((u) => under(u.content, 'listing.since')).at(-1)!, block: last.height };
  const from = since === null || since > last.height ? [] : updates.filter((u) => u.height >= since);
  const { offers } = addUp(from.flatMap((u) => under(u.content, 'listing.offer').map((value) => ({ value, height: u.height }))), since, kindOfParent(parent, 'verustest'));
  return {
    since: since ?? 0, block: last.height, updates: from.length, refused: offers.length ? null : 'update_open',
    values: [head, ...offers.map((o) => ({ key: 'listing.offer', item: o.id, value: o.hex, block: Math.max(...from.filter((u) => under(u.content, 'listing.offer').includes(o.hex)).map((u) => u.height)) }))],
  } as OffersContent;
}

/** Junction41's answer to a transaction that its node doesn't take. */
export const rejected = (detail?: string) => ({ status: 400, body: { error: { code: 'TX_REJECTED', message: 'Transaction rejected by the network', ...(detail && { detail }) } } });
/** Another program with the same key writes this on the VerusID now. */
export function writesToo(answers: Record<string, unknown>, key: { address: string; wif: string }, content: Content): void {
  const ask = (at: string, ...args: unknown[]) => (answers[at] as (...given: unknown[]) => { body: any })(...args).body.data;
  const identityData = ask('GET /v1/me/identity/raw', undefined, undefined, { 'X-J41-Client': 'sovagent-sdk/2.27.0', 'X-J41-Reads': 'offers-1' }) as RawIdentityData;
  const coins = { txid: '33'.repeat(32), vout: 0, satoshis: 5_000_000, address: key.address };
  ask('POST /v1/tx/broadcast', { rawhex: buildIdentityUpdateTx({ wif: key.wif, identityData, utxos: [coins], vdxfAdditions: content, expiryHeight: identityData.blockHeight + 100 }) });
}

const refuses = (message: string) => ({ status: 409, body: { error: { code: 'KEY_NAMES_TOO_NEW', message } } });
/**
 * Junction41's answers about it. `updates`: what each of its updates wrote, the oldest first, each a block after the other. They are made by the SDK's own writer, as
 * those of every program are, and what a tool sends out is the next one. The answer about the VerusID is refused as Junction41 refuses it.
 */
export function answersAbout(name: string, key: { address: string; wif: string }, updates: Content[] = []): Record<string, unknown> {
  const first = identityOf(name, key.address), { identityaddress: _, ...json } = first, coins = { txid: '22'.repeat(32), vout: 0, satoshis: 5_000_000, address: key.address };
  const chain: Update[] = [{ height: HEIGHT - 100, txid: '11'.repeat(32), scriptHex: IdentityScript.fromIdentity(Identity.fromJson(json)).toBuffer().toString('hex'), content: {} }];
  let tip = HEIGHT;
  const now = () => {
    const { height: _height, txid, scriptHex, content } = chain.at(-1)!;
    return { identity: identityOf(name, key.address, content), txid, blockHeight: tip, prevOutput: { txid, vout: 0, scriptHex, value: 0 } };
  };
  const take = (hex: string, height: number) => {
    const tx = transaction(hex), scriptHex = tx.outs[0].script.toString('hex');
    chain.push({ height, txid: tx.getId(), scriptHex, content: identityInOutput(scriptHex).toJson().contentmultimap as Content });
    return tx.getId();
  };
  for (const vdxfAdditions of updates) take(buildIdentityUpdateTx({ wif: key.wif, identityData: now() as RawIdentityData, utxos: [coins], vdxfAdditions, expiryHeight: HEIGHT + 100 }), chain.at(-1)!.height + 1);
  return {
    'GET /v1/me/identity/raw': (_body: unknown, _query: unknown, headers: Record<string, string>) => {
      const data = now(), content = contentOf(chain, data.identity.parent), [, major, minor] = /^sovagent-sdk\/(\d+)\.(\d+)/.exec(headers['X-J41-Client'] ?? '') ?? [];
      if (kindOfParent(data.identity.parent, 'verustest') && !(Number(major) > 2 || Number(minor) >= 27)) return refuses('This program doesn\'t know the parents.');
      if (content && !(headers['X-J41-Reads'] ?? '').split(' ').includes('offers-1')) return refuses('This program doesn\'t read offers.');
      return { body: { data: { ...data, ...(content && { content }) } } };
    },
    'GET /v1/tx/info': () => ({ body: { data: { blockHeight: tip, chain: 'VRSCTEST' } } }),
    'GET /v1/tx/utxos': { address: key.address, utxos: [coins] },
    // As a node does: an update that isn't made from the newest one spends what is spent already.
    'POST /v1/tx/broadcast': (body: { rawhex: string }) => {
      const spends = transaction(body.rawhex).ins.map((one: { hash: Buffer }) => Buffer.from(one.hash).reverse().toString('hex'));
      if (!spends.includes(chain.at(-1)!.txid)) return rejected('-26 - 18: bad-txns-inputs-spent');
      return { body: { data: { txid: take(body.rawhex, ++tip) } } };
    },
  };
}

const transaction = (hex: string) => utxolib.Transaction.fromHex(hex, utxolib.networks.verustest);
type Posted = { at: string; body: any }[];
const sentIn = (posted: Posted) => posted.filter((p) => p.at === 'POST /v1/tx/broadcast').map(({ body }) => transaction(body.rawhex));
export const txidsIn = (posted: Posted): string[] => sentIn(posted).map((tx) => tx.getId());
/** What stands on the VerusID once the transactions that were sent are in a block, one after the other. */
export const writtenBy = (posted: Posted): Content[] => sentIn(posted).map((tx) => identityInOutput(tx.outs[0].script.toString('hex')).toJson().contentmultimap as Content);
