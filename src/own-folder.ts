// ~/.j41, where this server keeps the payment list, what was sent, and new keys. Whoever writes or reads there gets the path here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { J41Error } from '@junction41/sovagent-sdk';

/** NODE_ENV=test, or the test runner of Node.js (its own program, and the one it starts for a file), or a test file run as a program. */
const isTest = (): boolean => process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT !== undefined
  || process.execArgv.includes('--test') || /\.test\.[cm]?[jt]s$/.test(process.argv[1] ?? '');

/** The path without links, as far as it exists. */
function real(p: string): string {
  try { return fs.realpathSync(p); } catch { return path.dirname(p) === p ? p : path.join(real(path.dirname(p)), path.basename(p)); }
}

/** Gives the path back. In a test only if it is in the temp folder: no test may touch the files of whoever runs it. */
export function allowed(p: string): string {
  if (!isTest()) return p;
  const inTemp = path.relative(real(os.tmpdir()), real(path.resolve(p)));
  if (inTemp && inTemp.split(path.sep)[0] !== '..' && !path.isAbsolute(inTemp)) return p;
  throw new J41Error(`This is a test, and ${p} is not in the temp folder, so nothing was read or written there. The test has to name a folder of its own: ` +
    'NODE_ENV=test with J41_ALLOWLIST_PATH and J41_MCP_KEYS_DIR, or a HOME in the temp folder.', 'TEST_OUTSIDE_TEMP', 500);
}

/** A file or folder in ~/.j41. */
export const inOwnFolder = (name: string): string => allowed(path.join(os.homedir(), '.j41', name));
