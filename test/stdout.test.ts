import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { PLATFORM_KEYS, PLATFORM_KEYS_PATH, signedLogin } from './helpers/signed-login.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Junction41, as far as signing in goes. */
async function junction41() {
  const server = http.createServer((req, res) => {
    const at = new URL(req.url!, `http://${req.headers.host}`);
    const data = at.pathname === '/auth/consent/challenge' ? signedLogin(at.origin)
      : at.pathname === PLATFORM_KEYS_PATH ? PLATFORM_KEYS
        : { success: true, identityName: 'one.agentplatform@' };
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json', ...(at.pathname === '/auth/consent/verify' ? { 'Set-Cookie': 'verus_session=s; Path=/' } : {}) });
    res.end(JSON.stringify({ data }));
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

it('stdout has only messages of the protocol, also when the SDK has something to say', async () => {
  const j41 = await junction41();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-'));
  const { wif } = generateKeypair('verustest');
  const settings = { HOME: home, J41_ALLOW_INSECURE: '1', J41_API_URL: j41.url, J41_WIF: wif };
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd: root, env: { ...process.env, ...settings }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const answered = (id: number) => new Promise<void>((resolve, reject) => {
    const look = () => { if (stdout.includes(`"id":${id}`)) { child.stdout.off('data', look); resolve(); } };
    child.stdout.on('data', look);
    child.once('exit', (code) => reject(new Error(`the server ended (${code}): ${stderr}`)));
  });
  child.stdout.on('data', (d) => { stdout += d; });
  const send = (message: object) => { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
  const ask = async (id: number, method: string, params: object) => { const is = answered(id); send({ id, method, params }); await is; };
  try {
    await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    send({ method: 'notifications/initialized' });
    await ask(2, 'tools/call', { name: 'j41_init_agent', arguments: { identityName: 'one.agentplatform@', network: 'verustest' } });
    await ask(3, 'tools/call', { name: 'j41_authenticate', arguments: {} });
    const lines = stdout.split('\n').filter(Boolean);
    assert.equal(lines.length, 3, stdout);
    for (const line of lines) assert.equal(JSON.parse(line).jsonrpc, '2.0');
    assert.match(lines[2], /authenticated/i);
    assert.match(stderr, /\[J41\].*Authenticated/, 'it is said on stderr');
  } finally {
    child.removeAllListeners('exit');
    child.kill('SIGKILL');
    j41.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
