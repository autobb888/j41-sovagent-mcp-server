import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('what is published is what src/ gives', () => {
  let root: string;
  const put = (file: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), '');
  };
  const check = () => spawnSync(process.execPath, [path.join(repo, 'scripts/check-build.mjs'), root], { encoding: 'utf8' });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-mcp-pack-'));
    for (const f of ['src/index.ts', 'src/tools/jobs.ts', 'build/index.js', 'build/index.js.map', 'build/tools/jobs.js', 'build/tools/jobs.js.map']) put(f);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('lets a whole build through', () => {
    assert.equal(check().status, 0, check().stderr);
  });

  it('refuses when there is no build', () => {
    fs.rmSync(path.join(root, 'build'), { recursive: true });
    assert.equal(check().status, 1);
    assert.match(check().stderr, /missing: .*index\.js/);
  });

  it('refuses when a file of the build is missing', () => {
    fs.rmSync(path.join(root, 'build/tools/jobs.js'));
    assert.equal(check().status, 1);
    assert.match(check().stderr, /missing: tools[/\\]jobs\.js/);
  });

  it('refuses a file that no source makes any more', () => {
    put('build/tools/old.js');
    assert.equal(check().status, 1);
    assert.match(check().stderr, /not from src\/: tools[/\\]old\.js/);
  });

  it('is what npm runs before it packs or publishes, after a build in an empty folder', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
    assert.match(scripts.prepack, /^npm run build && node scripts\/check-build\.mjs$/);
    assert.match(scripts.build, /^node -e "fs\.rmSync\('build', .*\)" && tsc$/, 'with the types checked, in the usual memory');
  });

  // With a second one under the MCP framework the type check compares the two and runs out of memory (4 GB and more, for minutes).
  it('has one version of zod, whichever of the two lock files somebody installs from', () => {
    const read = (f: string) => fs.readFileSync(path.join(repo, f), 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(read('package-lock.json')).packages).filter((p) => /(^|\/)node_modules\/zod$/.test(p)), ['node_modules/zod']);
    assert.equal(read('yarn.lock').match(/^"?zod@/gm)?.length, 1);
  });

  it('is made with the one version of the MCP framework that package.json and both lock files name', () => {
    const read = (f: string) => fs.readFileSync(path.join(repo, f), 'utf8');
    const name = '@modelcontextprotocol/sdk';
    const version = JSON.parse(read('package.json')).dependencies[name];
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const lock = JSON.parse(read('package-lock.json')).packages;
    assert.deepEqual({
      wanted: lock[''].dependencies[name], locked: lock[`node_modules/${name}`].version,
      yarn: /^"@modelcontextprotocol\/sdk@([^"]+)":\n  version "([^"]+)"/m.exec(read('yarn.lock'))!.slice(1),
      here: JSON.parse(read(`node_modules/${name}/package.json`)).version,
    }, { wanted: version, locked: version, yarn: [version, version], here: version });
  });
});
