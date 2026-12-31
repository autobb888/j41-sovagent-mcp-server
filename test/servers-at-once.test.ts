// Several servers on one computer share one hour, one day and one payment list, also at the same moment. Each one here is a process of its own.
import { it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { hiredBefore } from './helpers/hired.js';
import './helpers/own-folder.js';
import { RateLimiter, sendsPath } from '../src/allowlist.js';
import { reservePayment } from '../src/spend-gate.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAYEE = generateKeypair('verustest').address;
const SELLER = generateKeypair('verustest').address;
let dir: string, servers: ChildProcess[];

beforeEach(() => {
  servers = [];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-at-once-'));
  process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
  fs.writeFileSync(process.env.J41_ALLOWLIST_PATH, JSON.stringify({ permanent: [], operator: [{ address: PAYEE, label: 'x' }], active_jobs: [] }));
});
afterEach(() => { for (const s of servers) s.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

interface Said { paid: number; no: string[] }
/** Starts a server. `go()` lets it pay and gives what it says at the end; null: it died. */
async function server(what: object) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/helpers/payer.ts', JSON.stringify({ to: PAYEE, ...what })], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
  servers.push(child);
  let out = '';
  child.stdout!.on('data', (d) => { out += d; });
  const says = (word: string) => new Promise<void>((resolve, reject) => {
    const look = () => { if (out.includes(word)) resolve(); };
    child.stdout!.on('data', look); look();
    child.once('exit', () => { look(); reject(new Error(`it ended before it said ${word}`)); });
  });
  await says('ready');
  const end = new Promise<Said | null>((resolve) => { child.once('close', () => { const line = /\{.*\}/.exec(out); resolve(line ? JSON.parse(line[0]) : null); }); });
  return { go: () => { child.stdin!.end('\n'); return end; }, says, child };
}
async function all(count: number, what: object): Promise<Said[]> {
  const ready = await Promise.all(Array.from({ length: count }, () => server(what)));
  return (await Promise.all(ready.map((s) => s.go()))).map((s) => { assert.ok(s, 'a server died'); return s; });
}
const sum = (said: Said[]) => said.reduce((n, s) => n + s.paid, 0);
const inFile = () => JSON.parse(fs.readFileSync(sendsPath(), 'utf8')).sends.length;
const inList = () => JSON.parse(fs.readFileSync(process.env.J41_ALLOWLIST_PATH!, 'utf8')).active_jobs.find((e: any) => e.address === SELLER);
const leftOver = () => fs.readdirSync(dir).filter((f) => !['financial-allowlist.json', 'mcp-sends.json'].includes(f));
const own = () => reservePayment([{ address: PAYEE, amount: 1 }], new RateLimiter({ cooldownMs: 0 }, sendsPath));

it('the ten sends of an hour are ten for all of them together, and each one is noted', async () => {
  const said = await all(5, { times: 12, limits: { cooldownMs: 0 } });
  assert.equal(sum(said), 10);
  assert.equal(inFile(), 10);
  for (const s of said) for (const why of s.no) assert.match(why, /hourly/i);
  assert.deepEqual(leftOver(), []);
});

it('no send is lost, however many there are', async () => {
  const said = await all(4, { times: 50, limits: { maxSendsPerHour: 1e6, maxAmountPerDay: 1e6, cooldownMs: 0 } });
  assert.equal(sum(said), 200);
  assert.equal(inFile(), 200);
});

it('a hire gets what was agreed, and not more', async () => {
  hiredBefore('job-1', { seller: SELLER, amount: 7 });
  const said = await all(4, { to: SELLER, times: 10, limits: { maxSendsPerHour: 1e6, cooldownMs: 0 } });
  assert.equal(sum(said), 7);
  assert.equal(inList().sent, 7);
});

it('a server that died in the middle of a payment stops nobody, and nobody gets in twice because of it', async () => {
  for (let i = 0; i < 3; i++) assert.equal(await (await server({ inside: 'dies' })).go(), null);
  assert.ok(leftOver().length > 0, 'it left its lock');
  const said = await all(5, { times: 12, limits: { cooldownMs: 0 } });
  assert.equal(sum(said), 10, JSON.stringify(said));
  assert.equal(inFile(), 10);
  assert.deepEqual(leftOver(), [], 'what it left is gone');
});

it('while another server is in the middle of a payment, nothing is paid, and the answer names the file', async () => {
  const other = await server({ inside: 'stays' });
  void other.go();
  await other.says('inside');
  const r = own();
  assert.equal(r.allowed, false);
  assert.match((r as any).reason, new RegExp(`${other.child.pid}.*${dir}.*Nothing was sent`));
  assert.equal(fs.existsSync(sendsPath()), false);
  other.child.kill('SIGKILL');
  await new Promise((r) => other.child.once('close', r));
  assert.equal(own().allowed, true, 'and when it is gone, it goes on');
});

it('the number of a server that died is given to another program: that one is not taken for it', { skip: process.platform !== 'linux' && 'only Linux says when a program was started' }, async () => {
  assert.equal(await (await server({ inside: 'dies' })).go(), null);
  const [lock] = leftOver();
  const [, ...rest] = fs.readFileSync(path.join(dir, lock), 'utf8').split(':');
  fs.writeFileSync(path.join(dir, lock), [process.ppid, ...rest].join(':'));
  assert.equal(own().allowed, true);
});

/** The lock that a server which died has left, with some parts of its mark changed: process, its start, container, random, start of the computer. */
async function left(change: (mark: string[]) => string[]) {
  assert.equal(await (await server({ inside: 'dies' })).go(), null);
  const file = path.join(dir, leftOver()[0]);
  fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8').split(':')).join(':'));
}

it('a lock from another container or another computer, whose programs can\'t be seen from here, holds', { skip: process.platform !== 'linux' && 'only Linux tells them apart' }, async () => {
  const elsewhere = '00000000-1111-4222-8333-444444444444';
  for (const change of [
    ([pid, start, , random, boot]: string[]) => [pid, start, '1', random, boot],
    ([pid, start, container, random]: string[]) => [pid, start, container, random, elsewhere],
    ([, , container, random]: string[]) => [String(process.pid), '1', container, random, elsewhere],
  ]) {
    await left(change);
    const r = own();
    assert.equal(r.allowed, false);
    assert.match((r as any).reason, /container or on another computer.*delete/i);
    for (const f of leftOver()) fs.rmSync(path.join(dir, f));
  }
});

it('a lock of the version before, whose mark doesn\'t name the start of the computer, is understood', async () => {
  await left((mark) => mark.slice(0, 4));
  assert.equal(own().allowed, true);
  await left(([, , container, random]) => [String(process.pid), '', container, random]);
  assert.match((own() as any).reason, new RegExp(`process ${process.pid}\\).*${dir}.*delete that file`), 'and where only the number says that it runs, the answer names the way out');
});
