// A name as the receiver of money: through the tools' handlers, with the real list file. What Junction41 answers is made up
// here; the pairs of a name and its i-address are real ones, taken from the chain earlier. Nothing is sent.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeypair } from '@junction41/sovagent-sdk';
import * as state from '../src/state.js';
import { iAddressOf } from '../src/names.js';
import { isAddressAllowed } from '../src/allowlist.js';
import { registerPaymentTools } from '../src/tools/payments.js';
import { registerJobTools } from '../src/tools/jobs.js';
import { person, lookedUp } from './helpers/person.js';
import { sellerAnswer, SELLER_KEY } from './helpers/seller.js';
import { asHired } from './helpers/hire.js';
import { noSales } from './helpers/no-sales.js';
import './helpers/own-folder.js';

const ALICE = 'i5f5njYtso65186mo5WHMkRme9YG6hrZE2'; // alice@ on testnet
const SUB = 'i3pFWKrbubd3QUT5XapcDbWjvrX5DtPacd'; // alice.agentplatform@: somebody else
const kp = generateKeypair('verustest');
const ELSEWHERE = generateKeypair('verustest').address; // where Junction41 would send the money
const MINE = generateKeypair('verustest').address;
const FEE = generateKeypair('verustest').address;
const TXID = 'ab'.repeat(32);

const tools = new Map<string, any>();
const program = person(false); // it can't ask: only who is on the list gets something
const server = { server: program.server, tool: (name: string, _d: string, _s: unknown, handler: any) => { tools.set(name, handler); } } as any;
registerPaymentTools(server); registerJobTools(server);

type Answer = { status?: number; body: unknown };
let dir: string, file: string, realFetch: typeof fetch;
let sent: { address: string; amount: number }[], asked: string[], hired: object;
let identity: (name: string) => Answer;

const call = async (name: string, args: any) => JSON.parse((await tools.get(name)(args)).content[0].text);
const list = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const put = (over: any) => fs.writeFileSync(file, JSON.stringify({ permanent: [], operator: [], active_jobs: [], ...over }));
const mine = (...addresses: string[]) => put({ operator: addresses.map((address) => ({ address, label: 'x' })) });
const pay = (to: string, amount = 1) => call('j41_send_currency', { to, amount });
const payAll = (...outputs: [string, number][]) => call('j41_send_multi_payment', { outputs: outputs.map(([address, amount]) => ({ address, amount })) });
const start = (network: 'verus' | 'verustest') => {
  state.initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair(network).wif, network, iAddress: ALICE });
  state.setState(state.AgentState.Authenticated);
  const agent = state.getAgent() as any;
  agent.login = async () => 'tok';
  agent.sendCurrency = async (address: string, amount: number) => { sent.push({ address, amount }); return TXID; };
  agent.sendMultiPayment = async (outputs: any[]) => { sent.push(...outputs); return TXID; };
  agent.transferFunds = async () => TXID;
};
const registered = (iaddress: unknown): Answer => ({ body: { data: { iaddress, name: 'whatever@', primaryAddresses: [MINE], minimumSignatures: 1 } } });

let now = Date.now();
const realNow = Date.now;
beforeEach(() => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-names-'));
  file = process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
  now += 86_400_000 * 2; Date.now = () => now; // the limits in memory have forgotten the test before
  sent = []; asked = [];
  identity = (name) => registered(name.includes('@') ? iAddressOf(name, state.getNetwork()) : name);
  program.can = false;
  start('verustest');
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => {
    const about = sellerAnswer(url, init) ?? (url.includes('/v1/services/') ? lookedUp(url) : noSales(url));
    if (about) return about;
    const p = new URL(url).pathname;
    asked.push(decodeURIComponent(p));
    const keys = /^\/v1\/identity\/([^/]+)\/keys$/.exec(p);
    const a: Answer = keys ? identity(decodeURIComponent(keys[1])) : p === '/v1/jobs/job-1' ? { body: { data: hired } } : { body: { data: { address: ELSEWHERE, iAddress: ELSEWHERE } } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
});
afterEach(() => {
  Date.now = realNow; globalThis.fetch = realFetch;
  state.resetAgent();
  delete process.env.J41_ALLOWLIST_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the i-address of a name, worked out here', () => {
  for (const [name, network, address] of [
    ['alice@', 'verustest', ALICE],
    ['agentplatform@', 'verustest', 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW'],
    ['alice.agentplatform@', 'verustest', SUB],
    ['alice.agentplatform.VRSCTEST@', 'verustest', SUB],
    ['alice.agentplatform', 'verustest', SUB],
    ['ALICE.AgentPlatform@', 'verustest', SUB],
    ['  alice.agentplatform@ \n', 'verustest', SUB],
    ['Bootstrap Release@', 'verustest', 'iGfiYubNH8vYL9fVqeDPj18vSDKZYsiduT'],
    ['VRSCTEST@', 'verustest', 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'],
    ['Verus Coin Foundation Releases@', 'verus', 'iDgthkrZ1BeF7rKRrPRYoPVe1UCvu8fioi'],
    ['VRSC@', 'verus', 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV'],
  ] as const) {
    it(`${JSON.stringify(name)} on ${network}`, () => assert.equal(iAddressOf(name, network), address));
  }

  it('what isn\'t clearly one full name has none', () => {
    for (const s of ['', '@', '.', '.@', 'a@b@', '@alice', 'alice@agentplatform', 'alice..agentplatform@', 'alice.agentplatform.@', '.alice@', 'alice @', 'alice. agentplatform@']) {
      assert.equal(iAddressOf(s, 'verustest'), null, JSON.stringify(s));
    }
    assert.equal(iAddressOf('alice@', undefined as any), null, 'without a network');
  });
});

describe('a payment to a name', () => {
  for (const part of ['permanent', 'operator']) {
    it(`goes to its i-address, not where Junction41 would send it (${part})`, async () => {
      put({ [part]: [{ address: 'alice@', label: 'x' }] });
      assert.deepEqual(await pay('alice@'), { txid: TXID, to: 'alice@', address: ALICE, amount: 1 });
      assert.deepEqual(sent, [{ address: ALICE, amount: 1 }]);
      assert.deepEqual(asked, ['/v1/identity/alice@/keys'], 'one question, and not for an address to pay');
    });
  }

  it('the list may hold the name or the i-address, and so may the payment', async () => {
    for (const entry of ['alice.agentplatform@', ' Alice.AgentPlatform.vrsctest@ ', SUB]) {
      for (const to of ['alice.agentplatform@', ' ALICE.agentplatform.VRSCTEST@', SUB]) {
        mine(entry);
        const before = fs.readFileSync(file, 'utf8');
        sent = []; now += 31_000;
        assert.equal((await pay(to)).txid, TXID, `${entry} / ${to}`);
        assert.deepEqual(sent, [{ address: SUB, amount: 1 }]);
        assert.equal(fs.readFileSync(file, 'utf8'), before, 'the file stays as it is');
      }
    }
  });

  it('several receivers at once, by name and by address', async () => {
    mine('alice@', SUB, MINE);
    const r = await payAll(['alice@', 1], ['alice.agentplatform@', 2], [MINE, 3]);
    assert.deepEqual(sent, [{ address: ALICE, amount: 1 }, { address: SUB, amount: 2 }, { address: MINE, amount: 3 }]);
    assert.deepEqual(r.outputs, [{ to: 'alice@', address: ALICE, amount: 1 }, { to: 'alice.agentplatform@', address: SUB, amount: 2 }, { address: MINE, amount: 3 }]);
  });

  it('the network decides which identity it is', async () => {
    mine('alice@');
    start('verus');
    await pay('alice@');
    assert.deepEqual(sent.map((s) => s.address), [iAddressOf('alice@', 'verus')]);
    assert.notEqual(sent[0].address, ALICE);
    now += 31_000;
    assert.equal((await pay(ALICE)).code, 'FINANCIAL_OP_BLOCKED');
  });

  it('a name that isn\'t on the list gets nothing, also when Junction41 calls it a listed one', async () => {
    mine('alice@');
    assert.equal((await pay('alice.agentplatform@')).code, 'FINANCIAL_OP_BLOCKED');
    identity = () => registered(ALICE);
    assert.equal((await pay('alice.agentplatform@')).code, 'NAME_ADDRESS_DIFFERS');
    assert.deepEqual(sent, []);
  });

  it('a name that only looks like a listed one is another name', async () => {
    mine('kate@');
    const kelvin = '\u212Aate@'; // JavaScript makes a small k of its first letter, Verus doesn't
    assert.equal(kelvin.toLowerCase(), 'kate@');
    assert.equal((await pay(kelvin)).code, 'FINANCIAL_OP_BLOCKED');
    assert.deepEqual(sent, []);
  });

  it('an entry that is no full name lets nobody through, and the others still count', async () => {
    mine('alice..agentplatform@', 'a@b@', 'alice@');
    assert.equal((await pay(SUB)).code, 'FINANCIAL_OP_BLOCKED');
    assert.equal((await pay('alice@')).txid, TXID);
  });
});

describe('nothing is sent to a name unless Junction41 confirms the identity', () => {
  const no = (status: number, code?: string): Answer => ({ status, body: code ? { error: { code, message: 'the reason' } } : { message: 'x' } });
  const cases: [string, () => Answer, string, RegExp][] = [
    ['nobody has registered it', () => no(404, 'NOT_FOUND'), 'NAME_NOT_REGISTERED', /no identity.*alice@.*spelling/i],
    ['it is revoked', () => no(410, 'IDENTITY_REVOKED'), 'NAME_REVOKED', /alice@.*revoked/i],
    ['it has another i-address there', () => registered(SUB), 'NAME_ADDRESS_DIFFERS', /another i-address.*network/i],
    ['its node doesn\'t answer', () => no(503, 'RPC_UNAVAILABLE'), 'NAME_NOT_CHECKED', /alice@.*the reason/i],
    ['a 404 doesn\'t speak of the identity', () => no(404), 'NAME_NOT_CHECKED', /alice@/i],
    ['a 410 doesn\'t speak of the identity', () => no(410), 'NAME_NOT_CHECKED', /alice@/i],
    ['there is no connection', () => { throw new TypeError('fetch failed'); }, 'NAME_NOT_CHECKED', /fetch failed/],
    ['the answer has no i-address', () => registered(undefined), 'NAME_NOT_CHECKED', /alice@/],
    ['the answer is empty', () => ({ body: {} }), 'NAME_NOT_CHECKED', /alice@/],
    ['the answer is null', () => ({ body: null }), 'NAME_NOT_CHECKED', /alice@/],
  ];
  for (const [what, answer, code, message] of cases) {
    it(what, async () => {
      mine('alice@', MINE);
      identity = answer;
      for (const r of [await pay('alice@'), await payAll([MINE, 1], ['alice@', 1])]) {
        assert.equal(r.code, code, JSON.stringify(r));
        assert.match(r.error, /^Nothing was sent/);
        assert.match(r.error, message);
        assert.doesNotMatch(r.error, /i[1-9A-HJ-NP-Za-km-z]{33}/, 'no address that could be paid without the check');
      }
      assert.deepEqual(sent, []);
      assert.equal((await pay(MINE)).txid, TXID, 'and nothing was counted: no pause');
    });
  }

  it('what isn\'t clearly one full name isn\'t even asked for', async () => {
    mine('alice@');
    for (const to of ['alice@evil@', 'alice.agentplatform.@', 'alice@agentplatform']) {
      assert.equal((await pay(to)).code, 'NAME_UNREADABLE', to);
    }
    assert.deepEqual([sent, asked], [[], []]);
  });

  it('an address that is written out is paid without a question', async () => {
    mine('alice@', MINE);
    assert.equal((await pay(ALICE)).txid, TXID);
    now += 31_000;
    assert.equal((await pay(MINE)).txid, TXID);
    assert.deepEqual(asked, []);
  });
});

describe('a hire is paid at the address of its invoice', () => {
  const hire = async (address: string) => {
    hired = asHired({ id: 'job-1', amount: 4, payment: { address, platformFeeAddress: FEE } });
    (state.getAgent() as any).createJob = async () => hired;
    await call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'd', amount: 4, currency: 'VRSCTEST', sovguardEnabled: true });
  };
  beforeEach(() => { put({}); program.can = true; });

  it('by the seller\'s name when that is the same address, and it counts for the hire', async () => {
    await hire(ALICE);
    assert.equal((await payAll(['alice@', 4], [FEE, 0.2])).txid, TXID);
    assert.deepEqual(sent, [{ address: ALICE, amount: 4 }, { address: FEE, amount: 0.2 }]);
    assert.deepEqual(list().active_jobs.map((e: any) => [e.address, e.sent]), [[ALICE, 4], [FEE, 0.2]]);
  });

  it('another pay address is paid as it is written, and not by the seller\'s name', async () => {
    await hire(SELLER_KEY.address);
    const r = await payAll(['alice@', 4], [FEE, 0.2]);
    assert.equal(r.code, 'FINANCIAL_OP_BLOCKED');
    assert.match(r.error, /address of its invoice/);
    assert.deepEqual(sent, []);
    assert.equal((await payAll([SELLER_KEY.address, 4], [FEE, 0.2])).txid, TXID);
    assert.deepEqual(sent.map((s) => s.address), [SELLER_KEY.address, FEE]);
  });
});

describe('your own i-address', () => {
  it('may be on the list by its name too', async () => {
    const move = () => call('j41_transfer_funds', { direction: 'to-identity', amount: 1 });
    mine('alice.agentplatform@');
    assert.equal((await move()).code, 'FINANCIAL_OP_BLOCKED');
    mine('Alice@');
    assert.equal((await move()).txid, TXID);
    start('verus'); // there the name is somebody else's, and the address isn't the name's
    assert.equal((await move()).code, 'FINANCIAL_OP_BLOCKED');
  });
});

describe('isAddressAllowed', () => {
  it('takes the address that the money goes to: a name was not worked out, so it is refused', () => {
    const own = { permanent: [], operator: [{ address: 'alice@', label: 'x' }], active_jobs: [] };
    assert.equal(isAddressAllowed(own, ALICE, 'verustest'), true);
    assert.equal(isAddressAllowed(own, ALICE, 'verus'), false);
    assert.equal(isAddressAllowed(own, 'alice@', 'verustest'), false);
  });
});
