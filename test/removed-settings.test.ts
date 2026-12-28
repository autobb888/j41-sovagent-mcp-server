import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { warnRemovedSettings } from '../src/removed-settings.js';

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
});
