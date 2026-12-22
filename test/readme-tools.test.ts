import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ZodTypeAny } from 'zod';
import { registerAllTools } from '../src/tools/index.js';

// The tables of the README against the tools that the server registers: every tool once, with its parameters.

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** name -> parameters, written as in the README: `a`, `b`? (or — for none). */
const registered = new Map<string, string>();
registerAllTools({
  tool: (name: string, _description: string, schema: Record<string, ZodTypeAny>) => {
    assert.ok(!registered.has(name), `${name} is registered twice`);
    registered.set(name, Object.entries(schema).map(([key, type]) => `\`${key}\`${type.isOptional() ? '?' : ''}`).join(', ') || '—');
  },
} as any);

const section = readme.slice(readme.indexOf('\n## Tools ('), readme.indexOf('\n## Resources ('));
const rows = [...section.matchAll(/^\| `(\w+)` \| (.+) \| (.+) \|$/gm)].map(([, name, says, params]) => ({ name, says, params }));

describe('README and registered tools', () => {
  it('names every tool once and no other', () => {
    assert.deepEqual(rows.map((r) => r.name).sort(), [...registered.keys()].sort());
  });

  it('gives each tool its parameters', () => {
    for (const row of rows) assert.equal(row.params, registered.get(row.name), row.name);
  });

  it('names no tool elsewhere that doesn\'t exist', () => {
    const prompts = ['j41_agent_registration', 'j41_job_handling', 'j41_pricing_estimation'];
    // j41_sign_message and j41_sign_challenge: the README says that 2.1.0 removed them.
    const known = new Set([...registered.keys(), ...prompts, 'j41_sign_message', 'j41_sign_challenge']);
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
