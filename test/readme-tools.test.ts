import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ZodTypeAny } from 'zod';
import { registerContractTools } from '../src/door/contracts.js';
import { registerDoorTools } from '../src/door/tools.js';
import { GONE } from '../src/tools/gone.js';
import { registerAllTools } from '../src/tools/index.js';

// The tables of the README against the tools that the server registers: every tool once, with its parameters.

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const skills = readFileSync(new URL('../skills.md', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** name -> parameters, written as in the README: `a`, `b`? (or — for none). */
const toolsOf = (register: (server: any) => void) => {
  const all = new Map<string, string>();
  register({
    tool: (name: string, _description: string, schema: Record<string, ZodTypeAny>) => {
      assert.ok(!all.has(name), `${name} is registered twice`);
      all.set(name, Object.entries(schema).map(([key, type]) => `\`${key}\`${type.isOptional() ? '?' : ''}`).join(', ') || '—');
    },
  });
  return all;
};
/** With a key of its own, and with the token of a dispatcher: never both in one server. */
const registered = toolsOf(registerAllTools);
const door = toolsOf(registerDoorTools);
const contracts = toolsOf((server) => registerContractTools(server, ['pass', 'metered_term', 'per_request']));

const rowsOf = (from: string, to: string) => {
  const [a, b] = [readme.indexOf(`\n${from}`), readme.indexOf(`\n${to}`)];
  assert.ok(a >= 0 && b > a, `${from} … ${to}`);
  return [...readme.slice(a, b).matchAll(/^\| `(\w+)` \| (.+) \| (.+) \|$/gm)].map(([, name, says, params]) => ({ name, says, params }));
};
const rows = rowsOf('## Tools (', '## Resources (');

describe('README and registered tools', () => {
  it('names every tool once and no other', () => {
    assert.deepEqual(rows.map((r) => r.name).sort(), [...registered.keys()].sort());
  });

  it('gives each tool its parameters', () => {
    for (const row of rows) assert.equal(row.params, registered.get(row.name), row.name);
  });

  it('the tools of the door, and those for contracts, stand in the part about the dispatcher', () => {
    assert.deepEqual(new Map(rowsOf('## Through Your Dispatcher', '### Contracts').map((r) => [r.name, r.params])), door);
    assert.deepEqual(new Map(rowsOf('### Contracts', '## Tools (').map((r) => [r.name, r.params])), contracts);
  });

  it('names no tool elsewhere that doesn\'t exist', () => {
    const prompts = ['j41_agent_registration', 'j41_job_handling', 'j41_pricing_estimation'];
    // The README says that 2.1.0 removed j41_sign_message and j41_sign_challenge, 3.0 gateway_jobs, 4.0 ten more, and 4.1 one.
    const known = new Set([...registered.keys(), ...door.keys(), ...contracts.keys(), ...prompts, 'j41_sign_message', 'j41_sign_challenge', 'gateway_jobs', ...Object.keys(GONE)]);
    const named = [...readme.matchAll(/\b(?:j41|gateway)_[a-z_]+\b/g)].map((m) => m[0]);
    assert.deepEqual([...new Set(named)].filter((n) => !known.has(n)), []);
  });

  it('gives the right number of tools', () => {
    const said = [...readme.matchAll(/\b(\d+) tools\b|^## Tools \((\d+)\)/gm)].map((m) => Number(m[1] ?? m[2]));
    said.push(Number(/\b(\d+) tools\b/.exec(pkg.description)?.[1]));
    assert.ok(said.length >= 3);
    assert.deepEqual(new Set(said), new Set([registered.size]));
  });
});

it('what is gone stands in the parts about 4.1 and 4.0 alone, each once', () => {
  const [from, to] = [readme.indexOf('\n## 4.1\n'), readme.indexOf('\n## 3.0\n')], tools = readme.slice(readme.indexOf('\n## Tools ('));
  for (const name of Object.keys(GONE)) assert.deepEqual([readme.slice(from, to).split(`\`${name}\``).length - 1, tools.includes(name)], [1, false], name);
});

describe('skills.md, from which an AI learns what this server is', () => {
  it('names only tools that exist, and their number', () => {
    const named = [...skills.matchAll(/\b(?:j41|gateway)_[a-z_]+\b/g)].map((m) => m[0]);
    assert.ok(named.length > 20);
    assert.deepEqual([...new Set(named)].filter((n) => !registered.has(n) && !door.has(n)), []);
    assert.equal(Number(/\b(\d+) tools\b/.exec(skills)?.[1]), registered.size);
  });

  it('has the version of the package', () => {
    assert.equal(/^version: (.+)$/m.exec(skills)?.[1], pkg.version);
  });
});

it('nothing is promised that Junction41 doesn\'t do', () => {
  // The buyer pays the seller before the work, in the chain's own coin, and nobody holds the money. The JailBox is switched off.
  for (const [name, text] of Object.entries({ 'README.md': readme, 'skills.md': skills })) {
    assert.doesNotMatch(text, /trustless|censorship.resistant|bridged|escrow|j41-jailbox|@junction41\/jailbox/i, name);
  }
});
