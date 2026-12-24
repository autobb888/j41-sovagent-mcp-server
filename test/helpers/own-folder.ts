// For each test that makes the server write: a folder of its own in the temp folder. Import it, and the file runs by its name alone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-own-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.NODE_ENV = 'test';
process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
process.env.J41_MCP_KEYS_DIR = path.join(dir, 'mcp-keys');
