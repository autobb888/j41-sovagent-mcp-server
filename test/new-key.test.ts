import { it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keypairFromWIF } from '@junction41/sovagent-sdk';
import { registerIdentityTools } from '../src/tools/identity.js';
import { registerAgentTools } from '../src/tools/agent.js';
import { getIdentityInfo, getState, resetAgent, AgentState } from '../src/state.js';
import './helpers/own-folder.js';

// The key of j41_generate_keypair used to stay in memory, where no tool read it: whoever registered an identity to its
// address had lost that identity.
const tools: Record<string, any> = {};
const server = { tool: (name: string, _d: string, _s: unknown, handler: any) => { tools[name] = handler; } } as any;
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-keys-'));
let dir = '';
let n = 0;

before(() => { registerIdentityTools(server); registerAgentTools(server); });
beforeEach(() => { resetAgent(); dir = path.join(base, String(++n)); process.env.J41_MCP_KEYS_DIR = dir; });
before(() => { delete process.env.J41_WIF; });
after(() => { resetAgent(); delete process.env.J41_MCP_KEYS_DIR; fs.rmSync(base, { recursive: true, force: true }); });

const make = async (network = 'verustest') => JSON.parse((await tools.j41_generate_keypair({ network })).content[0].text);
const init = (args: object) => tools.j41_init_agent({ network: 'verustest', ...args });

it('a new key is in a file that only its owner can read, before its address is given out', async () => {
  const made = await make();
  const file = path.join(dir, `${made.address}.json`);
  assert.equal(made.keyFile, file);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(keypairFromWIF(kept.wif, 'verustest').address, made.address);
  assert.ok(!JSON.stringify(made).includes(kept.wif), 'the answer must not hold the key');
});

it('an agent starts with the kept key when only its address is named, also after a restart', async () => {
  const made = await make();
  resetAgent();
  const out = await init({ address: made.address });
  assert.ok(!out.isError, out.content[0].text);
  assert.equal(getState(), AgentState.Initialized);
  assert.equal(getIdentityInfo()!.address, made.address);
  assert.ok(!out.content[0].text.includes(JSON.parse(fs.readFileSync(made.keyFile, 'utf8')).wif));
});

it('a key that cannot be kept is not given out', async () => {
  fs.writeFileSync(dir, 'a file where the folder should be');
  const out = await tools.j41_generate_keypair({ network: 'verustest' });
  assert.equal(out.isError, true);
  assert.doesNotMatch(out.content[0].text, /\bR[1-9A-HJ-NP-Za-km-z]{33}\b/);
});

it('no key, an unknown address, another network and a path instead of an address are refused', async () => {
  const none = await init({});
  assert.equal(none.isError, true);
  assert.match(none.content[0].text, /J41_WIF/);
  assert.match(none.content[0].text, /address/);
  const unknown = await init({ address: 'RAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  assert.equal(unknown.isError, true);
  const made = await make('verus');
  const other = await init({ address: made.address, network: 'verustest' });
  assert.equal(other.isError, true);
  assert.match(other.content[0].text, /made for verus/);
  const escape = await init({ address: '../../etc/passwd' });
  assert.equal(escape.isError, true);
  assert.equal(getState(), AgentState.Uninitialized);
});
