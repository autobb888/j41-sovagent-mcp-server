// No test reaches the real ~/.j41, however it is started: with and without NODE_ENV=test, by the runner or as a plain program.
import { it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (file: string) => JSON.stringify(pathToFileURL(path.join(root, 'src', file)).href);
let base: string, home: string;

/** Whatever this server writes there, and what became of it. */
const WRITES = `
  import { generateKeypair } from ${JSON.stringify(import.meta.resolve('@junction41/sovagent-sdk'))};
  import * as list from ${src('allowlist.ts')};
  import { reservePayment } from ${src('spend-gate.ts')};
  import { keepKey } from ${src('key-files.ts')};
  const said = [];
  const does = (work) => { try { said.push(work()); } catch (err) { said.push(err.message); } };
  does(() => list.getAllowlistPath());
  does(() => list.sendsPath());
  does(() => list.loadAllowlist());
  does(() => list.loadAllowlist(process.env.HOME + '/.j41/financial-allowlist.json'));
  does(() => list.addHire(undefined, 'job', { seller: 'R', amount: 1 }));
  does(() => list.addHire(process.env.HOME + '/.j41/financial-allowlist.json', 'job', { seller: 'R', amount: 1 }));
  does(() => new list.RateLimiter({}, list.sendsPath).recordSend('job', 1));
  does(() => reservePayment([{ address: 'R', amount: 1 }], null, new list.RateLimiter({}, list.sendsPath)));
  does(() => keepKey({ ...generateKeypair('verustest'), network: 'verustest' }));
  console.log('SAID ' + JSON.stringify(said));
`;
const HOW_MANY = 9;

/** Runs `file` with a home that stands for the real one: it isn't in the temp folder of the program. */
function run(file: string, args: string[], env: Record<string, string> = {}): { said: string[]; kept: string[] } {
  fs.rmSync(path.join(home, '.j41'), { recursive: true, force: true });
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NODE_|J41_)/.test(name)));
  const out = spawnSync(process.execPath, ['--import', 'tsx', ...args, path.join(base, file)],
    { cwd: root, encoding: 'utf8', env: { ...clean, HOME: home, TMPDIR: path.join(base, 'temp'), ...env } });
  const line = /SAID (.*)/.exec(out.stdout);
  assert.ok(line, out.stdout + out.stderr);
  return { said: JSON.parse(line[1]), kept: fs.existsSync(path.join(home, '.j41')) ? fs.readdirSync(path.join(home, '.j41')) : [] };
}

before(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-folder-'));
  home = path.join(base, 'home');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(base, 'temp'));
  fs.writeFileSync(path.join(base, 'writes.test.mjs'), WRITES);
  fs.writeFileSync(path.join(base, 'program.mjs'), 'import fs from "node:fs"; import { getAllowlistPath } from ' + src('allowlist.ts') + '; console.log("SAID " + JSON.stringify([getAllowlistPath()]));');
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

const ways: [string, string[], Record<string, string>][] = [
  ['by its name, with the runner', ['--test'], {}],
  ['by its name, with the runner, all files in one program', ['--test', '--experimental-test-isolation=none'], {}],
  ['by its name, without the runner', [], {}],
  ['with another folder named, but without NODE_ENV=test', ['--test'], { J41_ALLOWLIST_PATH: '/elsewhere/list.json', J41_MCP_KEYS_DIR: '/elsewhere/keys' }],
  ['with NODE_ENV=test, and no folder of its own', ['--test'], { NODE_ENV: 'test' }],
];
for (const [how, args, env] of ways) {
  it(`a test started ${how} is told so, and leaves nothing in ~/.j41`, () => {
    const { said, kept } = run('writes.test.mjs', args, env);
    assert.deepEqual(kept, []);
    assert.equal(said.length, HOW_MANY);
    for (const s of said) assert.match(String(s), /this is a test.*temp folder/i);
  });
}

it('a test with a home in the temp folder works there', () => {
  const own = path.join(base, 'temp', 'home');
  fs.mkdirSync(own);
  const { said } = run('writes.test.mjs', ['--test'], { HOME: own });
  assert.equal(said[0], path.join(own, '.j41', 'financial-allowlist.json'));
  assert.deepEqual(fs.readdirSync(path.join(own, '.j41')).filter((f) => !f.startsWith('mcp-keys')).sort(), ['financial-allowlist.json', 'mcp-sends.json']);
});

it('the server itself has its files in ~/.j41, whatever a launcher names', () => {
  const { said } = run('program.mjs', [], { J41_ALLOWLIST_PATH: '/elsewhere/list.json' });
  assert.deepEqual(said, [path.join(home, '.j41', 'financial-allowlist.json')]);
});
