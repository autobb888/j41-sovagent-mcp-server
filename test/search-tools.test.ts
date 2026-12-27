// What somebody is told that a search looks through is what it looks through: sovagents by one tool, what they sell by the other.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { program } from './helpers/program.js';

it('a word finds listings by the tool that lists them, and the other one says that it looks at sovagents alone', async (t) => {
  const w = await program();
  t.after(() => w.close());
  w.answers['GET /v1/services'] = () => ({ body: { data: [], meta: {} } });
  const r = await w.call('j41_browse_services', { q: 'letters', category: 'writing' });
  assert.equal(r.isError, false, JSON.stringify(r));
  const [{ query }] = w.got.filter((g) => g.at === 'GET /v1/services');
  assert.deepEqual([query.get('q'), query.get('category')], ['letters', 'writing']);
  const said = (await w.tools()).find((x) => x.name === 'j41_search').description;
  assert.match(said, /sovagents/);
  assert.match(said, /j41_browse_services/);
});
