// A bounty in a signed line: its poster signs what is won, for how much and until when. The award isn't made here.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearBackendFeatureCache, isTextOfBounty, readBountyV1, signMessage } from '@junction41/sovagent-sdk';
import { ME, ME_KEY, now, program, type World } from './helpers/program.js';

const TITLE = 'A page in Dutch', WORDS = 'Translate it.\nBy Friday.';
const signedBy = (text: string) => signMessage(ME_KEY.wif, text, 'verustest');
let w: World;
beforeEach(async () => {
  clearBackendFeatureCache();
  w = await program();
  w.answers['GET /v1/version'] = () => ({ status: 200, body: { version: '2', commit: 'c', features: [], forms: [{ kind: 'J41-BOUNTY', v: 1, until: null }, { kind: 'J41-BOUNTY', v: 0, until: null }] } });
});
afterEach(async () => { await w.close(); clearBackendFeatureCache(); });

describe('a new bounty', () => {
  const post = (over: object = {}) => w.call('j41_post_bounty', { title: TITLE, description: WORDS, amount: 8, ...over });
  beforeEach(() => { w.answers['POST /v1/bounties'] = { id: 'b', status: 'open' }; });

  it('its line names the title, the words, the reward, one winner and the last day to apply; nothing else goes out beside it', async () => {
    const r = await post({ title: `  ${TITLE} `, description: `\n${WORDS}\n\n`, amount: 0.12345678, category: 'words', deadline: '2099-12-31T18:00:00Z' });
    assert.deepEqual([r.isError, r.id], [false, 'b'], JSON.stringify(r));
    const { line, signature, ...rest } = w.posted[0].body, says = readBountyV1(line);
    assert.deepEqual(rest, { title: TITLE, description: WORDS, category: 'words' });
    assert.deepEqual([says.from, says.amount, says.currency, says.winners, says.endsAt], [ME, '0.12345678', 'VRSCTEST', 1, Date.parse('2099-12-31T18:00:00Z') / 1000]);
    assert.ok(isTextOfBounty(says, TITLE, WORDS) && Math.abs(says.ts - now()) < 5);
    assert.equal(signature, signedBy(line));
    await post();
    assert.deepEqual([Object.keys(w.posted[1].body).sort(), readBountyV1(w.posted[1].body.line).endsAt], [['description', 'line', 'signature', 'title'], null]);
  });
  it('says what it will cost with Junction41\'s part, before and after', async () => {
    const says = (await w.tools()).find((t) => t.name === 'j41_post_bounty').description;
    assert.match(says, /Junction41 gets 5% of it on top/);
    for (const [amount, feeEach, totalWithFees] of [[8, 0.4, 8.4], [1.2347, 0.061735, 1.296435], [1.00000005, 0.05, 1.05000005]]) {
      const r = await post({ amount });
      assert.deepEqual([r.id, r.feeEach, r.totalWithFees], ['b', feeEach, totalWithFees]);
    }
    clearBackendFeatureCache();
    w.answers['GET /v1/version'] = () => ({ status: 503, body: {} });
    assert.equal((await post()).totalWithFees, 8.4, 'in the form of before too');
  });
  it('the coin is the one of this network, under either of its names; it pays no other one', async () => {
    for (const currency of [undefined, 'VRSC', 'vrsctest']) { w.posted.length = 0; await post({ currency }); assert.equal(readBountyV1(w.posted[0].body.line).currency, 'VRSCTEST', String(currency)); }
    w.posted.length = 0;
    assert.deepEqual([(await post({ currency: 'Bridge.x' })).isError, w.posted], [true, []]);
  });
  it('a last day that can\'t be read or is over: nothing is signed', async () => {
    for (const deadline of ['soon', '2020-01-01', '31-12-2099']) {
      const r = await post({ deadline });
      assert.deepEqual([r.code, w.posted], ['DEADLINE_UNREADABLE', []], JSON.stringify(r));
      assert.match(r.error, /^Nothing was signed or posted: `deadline` /);
    }
  });
  it('where Junction41 doesn\'t know the line, or can\'t be asked: as before, in the coin of this network', async () => {
    for (const version of [{ status: 200, body: { version: '1', commit: 'c', features: [] } }, { status: 503, body: {} }]) {
      clearBackendFeatureCache(); w.posted.length = 0;
      w.answers['GET /v1/version'] = () => version;
      await post({ deadline: '2099-12-31' });
      const { timestamp, signature, ...rest } = w.posted[0].body;
      assert.deepEqual(rest, { title: TITLE, description: WORDS, amount: 8, currency: 'VRSCTEST', applicationDeadline: '2099-12-31' });
      assert.equal(signature, signedBy(`J41-BOUNTY|Post:${TITLE}|Amount:8.0000|Currency:VRSCTEST|Ts:${timestamp}|I commit to funding this bounty.`));
    }
  });
});

it('who reads a bounty reads what each winner costs', async () => {
  const bounty: any = w.answers['GET /v1/bounties/b'] = { id: 'b', title: TITLE, amount: '8', currency: 'VRSCTEST' };
  const r = await w.call('j41_get_bounty', { bountyId: 'b' });
  assert.deepEqual([r.amount, r.feeEach, r.eachWithFee], ['8', 0.4, 8.4]);
  bounty.amount = 'x';
  assert.equal('feeEach' in await w.call('j41_get_bounty', { bountyId: 'b' }), false);
});
