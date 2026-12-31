// Which Junction41 the server talks to and with which key is the owner's setting. What the AI says in a call changes neither,
// and the change of a payment goes to the key's own address. All of it over the protocol, as a program asks; only the network is replaced.
import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { AgentState, getIdentityInfo, getRateLimiter, getState, resetAgent } from '../src/state.js';
import { registerAllTools } from '../src/tools/index.js';
import './helpers/own-folder.js';
import { PLATFORM_KEYS, PLATFORM_KEYS_PATH, signedLogin } from './helpers/signed-login.js';

const ofSdk = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'));
const { Transaction, address: base58, networks } = ofSdk('@bitgo/utxo-lib');
const { Identity, IdentityScript } = ofSdk('verus-typescript-primitives');
const { buildP2IDScript } = ofSdk('./tx/payment.js');

const key = generateKeypair('verustest');
const NAME = 'shop.agentplatform@';
const OWN = iAddressOf(NAME, 'verustest')!;
const strangers = () => base58.toBase58Check(crypto.randomBytes(20), 102) as string;
const PAYEE = generateKeypair('verustest').address;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-own-'));
const settings = ['J41_API_URL', 'J41_WIF', 'J41_MCP_KEYS_DIR', 'J41_ALLOWLIST_PATH'];
const was = Object.fromEntries(settings.map((n) => [n, process.env[n]]));
const realFetch = globalThis.fetch;
const client = new Client({ name: 'test', version: '1' });
let hosts: Set<string>;
let coins: object[];
let broadcast: string[];
let onChain: string; // the name of the identity that Junction41 gives as this one's
let registered: { identity: string; iAddress: string } | null;

/** An identity of this key, as `/v1/me/identity/raw` has it. The output is the chain's; the name beside it is only said. */
const PARENT = iAddressOf('agentplatform@', 'verustest')!;
function identityOf(name: string) {
  const identity = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [key.address], parent: PARENT, name, contentmap: {}, contentmultimap: {},
    revocationauthority: OWN, recoveryauthority: OWN, systemid: iAddressOf('vrsctest@', 'verustest'), timelock: 0,
  };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  return { identity, prevOutput: { txid: '22'.repeat(32), vout: 0, scriptHex, value: 0 }, blockHeight: 1000, txid: '22'.repeat(32) };
}

const call = async (name: string, args: object = {}) => {
  const out: any = await client.callTool({ name, arguments: args as Record<string, unknown> });
  return { isError: out.isError === true, text: out.content[0].text as string };
};
const said = async (name: string, args: object = {}) => JSON.parse((await call(name, args)).text);

before(async () => {
  const server = new McpServer({ name: 'test', version: '1' });
  registerAllTools(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  globalThis.fetch = (async (u: string, init: any = {}) => {
    const url = new URL(u);
    hosts.add(url.host);
    const plain = (answer: unknown, headers = {}) => new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    const json = (data: unknown, headers = {}) => plain({ data }, headers);
    const body = init.body ? JSON.parse(init.body) : undefined;
    switch (url.pathname) {
      case '/auth/consent/challenge': return json(signedLogin(url.origin));
      case PLATFORM_KEYS_PATH: return json(PLATFORM_KEYS);
      case '/auth/consent/verify': return json({ success: true, identityAddress: OWN, identityName: 'shop.agentplatform' }, { 'set-cookie': 'verus_session=s; Path=/' });
      case '/v1/me/identity/raw': return json(identityOf(onChain));
      case '/v1/tx/utxos': return json({ utxos: coins });
      case '/v1/me/jobs': return json([]);
      case '/v1/tx/info': return json({ blockHeight: 1000 });
      case '/v1/tx/broadcast': broadcast.push(body.rawhex); return json({ txid: Transaction.fromHex(body.rawhex, networks.verustest).getId() });
      case '/v1/onboard': return plain(body.signature ? { onboardId: 'o1', status: 'pending' } : { status: 'challenge', challenge: 'sign this', token: 't', identity: registered!.identity });
      case '/v1/onboard/status/o1': return plain({ status: 'registered', ...registered });
      default: return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: url.pathname } }), { status: 404 });
    }
  }) as typeof fetch;
});
beforeEach(() => {
  resetAgent();
  for (const n of settings) delete process.env[n];
  process.env.J41_MCP_KEYS_DIR = path.join(dir, 'keys');
  process.env.J41_ALLOWLIST_PATH = path.join(fs.mkdtempSync(path.join(dir, 'list-')), 'financial-allowlist.json');
  fs.writeFileSync(process.env.J41_ALLOWLIST_PATH, JSON.stringify({ permanent: [], operator: [{ address: PAYEE, label: 'x' }], active_jobs: [] }));
  hosts = new Set(); coins = []; broadcast = []; registered = null; onChain = 'shop';
  getRateLimiter().resume();
});
after(async () => {
  await client.close();
  resetAgent();
  globalThis.fetch = realFetch;
  for (const n of settings) if (was[n] === undefined) delete process.env[n]; else process.env[n] = was[n];
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('which Junction41', () => {
  it('is the one of the owner\'s setting', async () => {
    Object.assign(process.env, { J41_API_URL: 'https://my-own.example.test:8443', J41_WIF: key.wif });
    assert.ok(!(await call('j41_init_agent', { identityName: NAME })).isError);
    assert.equal((await said('j41_authenticate')).status, 'authenticated');
    await call('j41_get_chain_info');
    assert.deepEqual([...hosts], ['my-own.example.test:8443']);
  });

  it('is api.junction41.io without a setting', async () => {
    process.env.J41_WIF = key.wif;
    await call('j41_init_agent', { identityName: NAME });
    assert.equal((await said('j41_authenticate')).status, 'authenticated');
    assert.deepEqual([...hosts], ['api.junction41.io']);
  });

  it('isn\'t taken from the call: that gets a clear answer and starts nothing', async () => {
    process.env.J41_WIF = key.wif;
    const out = await call('j41_init_agent', { apiUrl: 'https://not-junction41.example.test', identityName: NAME });
    assert.ok(out.isError);
    assert.equal(JSON.parse(out.text).code, 'ARGUMENT_GONE');
    assert.match(out.text, /J41_API_URL/);
    assert.equal(getState(), AgentState.Uninitialized);
    assert.equal(hosts.size, 0);
  });

  it('a setting that is no web address is said to be one, and nothing starts', async () => {
    Object.assign(process.env, { J41_API_URL: 'junction41', J41_WIF: key.wif });
    const out = await call('j41_init_agent', { identityName: NAME });
    assert.ok(out.isError);
    assert.match(out.text, /J41_API_URL/);
    assert.equal(getState(), AgentState.Uninitialized);
  });
});

describe('which key', () => {
  it('isn\'t taken from the call: that gets a clear answer, without the key in it', async () => {
    const out = await call('j41_init_agent', { wif: key.wif, identityName: NAME });
    assert.ok(out.isError);
    assert.equal(JSON.parse(out.text).code, 'ARGUMENT_GONE');
    assert.match(out.text, /J41_WIF/);
    assert.match(out.text, /j41_generate_keypair/);
    assert.ok(!out.text.includes(key.wif));
    assert.equal(getState(), AgentState.Uninitialized);
  });

  it('no tool has an argument for a key or for the address of Junction41', async () => {
    const { tools } = await client.listTools();
    const names = tools.flatMap((t) => Object.keys(t.inputSchema.properties ?? {}).map((p) => `${t.name}.${p}`));
    assert.deepEqual(names.filter((n) => /\.(wif|key|privateKey|secretKey|apiUrl)$/i.test(n)), []);
  });

  it('is the one of the owner\'s setting, or the kept one that the call names', async () => {
    process.env.J41_WIF = key.wif;
    assert.equal((await said('j41_init_agent')).address, key.address);
    const made = await said('j41_generate_keypair', { network: 'verustest' });
    assert.equal((await said('j41_init_agent', { address: made.address })).address, made.address);
    assert.equal((await said('j41_init_agent', { address: key.address })).address, key.address, 'the address of the setting');
  });

  it('a setting that is no key is said to be one, without what stands in it', async () => {
    process.env.J41_WIF = 'not-a-key-at-all';
    const out = await call('j41_init_agent');
    assert.ok(out.isError);
    assert.match(out.text, /J41_WIF/);
    assert.ok(!out.text.includes('not-a-key-at-all'));
  });

  it('a kept file that holds the key of another address isn\'t used', async () => {
    const made = await said('j41_generate_keypair', { network: 'verustest' });
    fs.writeFileSync(made.keyFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(made.keyFile, 'utf8')), wif: key.wif }));
    const out = await call('j41_init_agent', { address: made.address });
    assert.ok(out.isError, out.text);
    assert.equal(getState(), AgentState.Uninitialized);
  });
});

describe('whose i-address', () => {
  beforeEach(() => { process.env.J41_WIF = key.wif; });

  it('follows from the name', async () => {
    assert.equal((await said('j41_init_agent', { identityName: NAME })).iAddress, OWN);
    assert.equal((await said('j41_init_agent', { identityName: NAME, iAddress: OWN })).iAddress, OWN);
  });

  it('another one than the name\'s is refused', async () => {
    const out = await call('j41_init_agent', { identityName: NAME, iAddress: strangers() });
    assert.ok(out.isError, out.text);
    assert.equal(JSON.parse(out.text).code, 'NAME_ADDRESS_DIFFERS');
    assert.equal(getState(), AgentState.Uninitialized);
  });

  it('after registering, the server knows the new name and its i-address', async () => {
    registered = { identity: 'shop.agentplatform@', iAddress: OWN };
    await call('j41_init_agent');
    assert.equal((await said('j41_register_identity', { name: 'shop', kind: 'agent' })).status, 'registered');
    assert.equal(getIdentityInfo()?.identityName, 'shop.agentplatform@');
    assert.equal(getIdentityInfo()?.iAddress, OWN);
    const status = await said('j41_get_agent_status');
    assert.deepEqual([status.identityName, status.iAddress, status.address], ['shop.agentplatform@', OWN, key.address]);
  });

  it('the change of a payment goes to the key\'s own address, also when all coins lie on the i-address', async () => {
    const script = (a: string) => buildP2IDScript(a).toString('hex');
    coins = [{ txid: '11'.repeat(32), vout: 0, address: OWN, satoshis: 50e8, height: 10, script: script(OWN) }];
    await call('j41_init_agent', { identityName: NAME });
    await call('j41_authenticate');
    const paid = await call('j41_send_currency', { to: PAYEE, amount: 0.0001 });
    assert.ok(!paid.isError, paid.text);
    const outs = Transaction.fromHex(broadcast[0], networks.verustest).outs;
    const to = outs.map((o: any) => { try { return base58.fromOutputScript(o.script, networks.verustest); } catch { return o.script.toString('hex'); } });
    assert.deepEqual(to, [PAYEE, key.address]);
  });

  it('a change of the profile is written on the identity of the name, and on no other one of the same key', async () => {
    coins = [{ txid: '11'.repeat(32), vout: 0, address: key.address, satoshis: 1e8, height: 10 }];
    await call('j41_init_agent', { identityName: NAME });
    await call('j41_authenticate');
    const change = () => call('j41_update_profile', { fieldsToUpdate: { description: 'new' } });
    onChain = 'another';
    const refused = await change();
    assert.ok(refused.isError, refused.text);
    assert.match(refused.text, /Nothing was written/);
    assert.deepEqual(broadcast, []);
    onChain = 'shop';
    const done = await change();
    assert.ok(!done.isError, done.text);
    assert.equal(broadcast.length, 1);
  });
});
