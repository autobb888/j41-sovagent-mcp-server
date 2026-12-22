import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { warnRemovedSettings } from '../src/removed-settings.js';
import { registerJobTools } from '../src/tools/jobs.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

const NAME = 'J41_MCP_ALLOWLIST_AUTOPOPULATE';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Starts the server with a HOME of its own and gives what it wrote until it was ready. */
async function start(env: Record<string, string>): Promise<{ stdout: string; stderr: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-'));
  const { [NAME]: _, ...clean } = process.env;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: root, env: { ...clean, HOME: home, ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  try {
    await new Promise<void>((resolve, reject) => {
      child.stderr.on('data', (d) => { stderr += d; if (stderr.includes('running on stdio')) resolve(); });
      child.on('exit', (code) => reject(new Error(`the server ended (${code}): ${stderr}`)));
      child.on('error', reject);
    });
  } finally {
    child.removeAllListeners('exit');
    child.kill('SIGKILL');
    fs.rmSync(home, { recursive: true, force: true });
  }
  return { stdout, stderr };
}

describe('settings that are gone', () => {
  it('tells once that the setting is gone and what to do instead', () => {
    const lines: string[] = [];
    warnRemovedSettings({ [NAME]: '1' }, (l) => lines.push(l));
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0], /\n/);
    assert.match(lines[0], /J41_MCP_ALLOWLIST_AUTOPOPULATE.*gone.*financial-allowlist\.json/);
  });

  it('says nothing to those who don\'t set it', () => {
    const lines: string[] = [];
    warnRemovedSettings({}, (l) => lines.push(l));
    assert.deepEqual(lines, []);
  });

  it('is told at the start of the server, on stderr only', async () => {
    const { stdout, stderr } = await start({ [NAME]: '1' });
    assert.equal(stderr.split('\n').filter((l) => l.includes(NAME)).length, 1);
    assert.equal(stdout, '');
    assert.ok(!(await start({})).stderr.includes(NAME));
  });

  it('accepting a job puts no address on the list, whatever the platform names', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-'));
    const list = path.join(home, 'allowlist.json');
    fs.writeFileSync(list, JSON.stringify({ permanent: [], operator: [], active_jobs: [] }));
    const before = { list: process.env.J41_ALLOWLIST_PATH, name: process.env[NAME], fetch: globalThis.fetch };
    process.env.J41_ALLOWLIST_PATH = list; // read in tests only (NODE_ENV=test)
    process.env[NAME] = '1';
    const job = { id: 'job-1', jobHash: 'ab'.repeat(16), buyerVerusId: 'iBuyer', amount: 1, currency: 'VRSCTEST',
      buyerPayAddress: 'RNamedByThePlatform', buyer: { payAddress: 'RNamedByThePlatform' } };
    let accepted = false;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      if (init.method === 'POST' && String(url).endsWith('/accept')) accepted = true;
      return new Response(JSON.stringify({ data: job }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
    try {
      initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest' });
      setState(AgentState.Authenticated);
      let accept: (args: any) => Promise<any> = async () => assert.fail('not registered');
      registerJobTools({ tool: (name: string, _d: string, _s: unknown, handler: typeof accept) => { if (name === 'j41_accept_job') accept = handler; } } as any);
      const out = await accept({ jobId: 'job-1' });
      assert.ok(!out.isError, out.content[0].text);
      assert.ok(accepted);
      assert.deepEqual(JSON.parse(fs.readFileSync(list, 'utf8')).active_jobs, []);
    } finally {
      resetAgent();
      globalThis.fetch = before.fetch;
      if (before.list === undefined) delete process.env.J41_ALLOWLIST_PATH; else process.env.J41_ALLOWLIST_PATH = before.list;
      if (before.name === undefined) delete process.env[NAME]; else process.env[NAME] = before.name;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
