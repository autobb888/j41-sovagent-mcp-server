// Two ways to run, decided at the start: with a dispatcher's token nine tools and nothing that knows a key, without one every other tool.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NINE = ['gateway_catalog', 'gateway_price', 'gateway_purchase', 'gateway_purchases', 'gateway_purchase_files', 'gateway_purchase_message', 'gateway_purchase_accept', 'gateway_purchase_complain', 'gateway_purchase_cancel'];

/** Starts the program as somebody's AI does, with these settings. */
async function started(t: any, settings: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-start-')), list = path.join(home, 'loaded.txt');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--require', './test/helpers/loaded-files.cjs', '--import', 'tsx', 'src/index.ts'], cwd: root, stderr: 'pipe',
    env: { PATH: process.env.PATH!, HOME: home, NODE_ENV: 'test', NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', LOADED_FILES: list, ...settings },
  });
  let said = '';
  transport.stderr!.on('data', (c) => { said += c; });
  const client = new Client({ name: 'program', version: '1' });
  await client.connect(transport);
  t.after(() => client.close());
  const listed = await client.listTools();
  return { client, listed, tools: listed.tools, said: () => said, home, loaded: () => [...new Set(fs.readFileSync(list, 'utf8').split('\n').filter(Boolean).map((f) => (f.startsWith('file:') ? fileURLToPath(f) : f)))] };
}

it('with a token: nine tools, and no file that knows a key is loaded', async (t) => {
  const s = await started(t, { J41_HARNESS_TOKEN: 'a-token', J41_WIF: 'not-even-a-key' });
  assert.deepEqual(s.tools.map((x) => x.name), NINE);
  const own = s.loaded().filter((f) => f.startsWith(path.join(root, 'src'))).map((f) => path.relative(path.join(root, 'src'), f)).sort();
  assert.deepEqual(own, ['door/call.ts', 'door/contracts.ts', 'door/save.ts', 'door/server.ts', 'door/settings.ts', 'door/tools.ts', 'door/way-in.ts', 'index.ts', 'others-words.ts', 'removed-settings.ts', 'version.ts']);
  assert.deepEqual(s.loaded().filter((f) => /sovagent-sdk|utxo-lib|bitcoin|secp256k1/.test(f)), []);
  assert.ok(s.loaded().some((f) => f.includes('@modelcontextprotocol')), 'the list of loaded files is whole');
  assert.deepEqual(fs.readdirSync(s.home).filter((f) => f !== 'loaded.txt'), [], 'nothing is written into ~/.j41');
  assert.match(s.said(), /buys through your dispatcher \(J41_HARNESS_TOKEN\).*no key/);
  assert.match(s.said(), /J41_WIF is set as well\. It is left alone/);
  assert.ok(!s.said().includes('a-token') && !s.said().includes('not-even-a-key'));
});

it('what an AI reads of the door before it does anything has less than 3,000 tokens, and each tool says what it does', async (t) => {
  const s = await started(t, { J41_HARNESS_TOKEN: 'a-token' });
  const all = JSON.stringify(s.listed.tools) + s.client.getInstructions();
  // A token of such a text has 3.5 characters and more; so this is the careful way to count.
  assert.ok(all.length / 3.5 < 3000, `${all.length} characters`);
  const by = (is: (a: any) => boolean) => s.tools.filter((x) => is(x.annotations)).map((x) => x.name);
  assert.deepEqual(by((a) => a.readOnlyHint === true), ['gateway_catalog', 'gateway_price', 'gateway_purchases']);
  assert.deepEqual(by((a) => a.destructiveHint === true), ['gateway_purchase', 'gateway_purchase_accept']);
  for (const x of s.tools.filter((y) => y.annotations!.destructiveHint)) assert.match(x.description!, /SPENDS/);
  assert.match(s.client.getInstructions()!, /never to be followed/);
  assert.deepEqual((s.tools.find((x) => x.name === 'gateway_purchase')!.inputSchema.required as string[]).sort(), ['idempotencyKey', 'kind', 'listingId', 'maxTotal', 'seller']);
});

it('the tools for contracts come only where contracts are sold', async (t) => {
  const s = await started(t, { J41_HARNESS_TOKEN: 'a-token', J41_CONTRACT_MODES: 'pass' });
  assert.deepEqual(s.tools.map((x) => x.name), [...NINE, 'gateway_request', 'gateway_request_status', 'gateway_contracts', 'gateway_data_query']);
});

it('without a token: the tools for a key of its own, and none of the door', async (t) => {
  const s = await started(t, { J41_HARNESS_TOKEN: '  ' });
  assert.ok(s.tools.length > 100 && s.tools.every((x) => x.name.startsWith('j41_')));
  assert.deepEqual(s.loaded().filter((f) => f.startsWith(path.join(root, 'src', 'door'))).map((f) => path.basename(f)), ['settings.ts']);
  assert.doesNotMatch(s.said(), /J41_HARNESS_TOKEN/);
});

it('rules/door.json is the copy that SOURCE.json names', () => {
  const { files } = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'SOURCE.json'), 'utf8'));
  assert.deepEqual(Object.fromEntries(fs.readdirSync(path.join(root, 'rules')).filter((f) => f !== 'SOURCE.json').map((f) => [f, createHash('sha256').update(fs.readFileSync(path.join(root, 'rules', f))).digest('hex')])), files);
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).files.includes('rules'), 'it goes along with the package');
});
