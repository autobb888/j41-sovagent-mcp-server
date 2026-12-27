// A piece of money can hold another currency beside the chain's coin. No payment takes it, so what lies there isn't added up as money to spend.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { program, type World } from './helpers/program.js';

let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());
const plain = (satoshis: number, vout: number) => ({ txid: 'ab'.repeat(32), vout, satoshis, height: 9, script: `76a914${'0'.repeat(40)}88ac` });
const mixed = { ...plain(49_990_000, 5), script: `1a040300010114${'0'.repeat(40)}cc`, otherCurrencies: [{ id: 'iNobody', name: 'bridge', amount: 10 }] };
const coins = (utxos: object[]) => { w.answers['GET /v1/tx/utxos'] = { address: 'R', utxos, count: utxos.length }; };

describe('j41_get_utxos', () => {
  it('says how much no payment takes, and what lies there beside the coin', async () => {
    coins([plain(100_000_000, 0), mixed]);
    const r = await w.call('j41_get_utxos', {});
    for (const at of [r.rAddress, r.iAddress]) {
      assert.deepEqual(at.leftAlone, { count: 1, satoshis: 49_990_000, currencies: [{ id: 'iNobody', name: 'bridge', amount: 10 }] }, JSON.stringify(r));
    }
    assert.match(r.leftAloneMeans, /no payment takes.*Verus wallet/);
  });
  it('and nothing of it where there is none', async () => {
    coins([plain(100_000_000, 0)]);
    const r = await w.call('j41_get_utxos', {});
    assert.deepEqual([r.rAddress.leftAlone, r.iAddress.leftAlone, r.leftAloneMeans], [undefined, undefined, undefined]);
  });
});
