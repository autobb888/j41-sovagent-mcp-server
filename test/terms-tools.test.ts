// What a seller promises and what they don't, Junction41's warning about a seller, and what both sides do about one.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rulesOfToday } from '../src/tools/before-hire.js';
import { ALICE, JOB, ME, offered, program, type World } from './helpers/program.js';

let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());

describe('j41_get_service', () => {
  const get = () => w.call('j41_get_service', { serviceId: 's1' });
  const WARNING = [{ kind: 'not_delivered', times: 2, last: '2026-12-01', text: '2 buyers paid and no work was delivered', sellerSays: 'Sorry' }];

  it('an offer: first what the seller promises, out of their own bytes, and the hash to order it with', async () => {
    const offer = offered({ agent: { length: '60m' }, terms: { refundPercent: 0, complainHours: 48 } });
    // The hash of a listing's contract terms is another thing, and what Junction41 says of the terms isn't used.
    w.answers['GET /v1/services/s1'] = { ...offer.listing, termsHash: 'ab'.repeat(32), termsLines: ['Money back: all of it.'], givesNothingBack: false, warning: WARNING };
    const r = await get();
    assert.deepEqual([r.order, r.givesNothingBack, r.termsLines[0], r.termsLines.includes('You can complain up to 48 hours after a delivery.')],
      [{ termsHash: offer.hash }, true, 'No money back, even if nothing is delivered.', true]);
    assert.deepEqual(r.warning, WARNING);
    assert.deepEqual(Object.keys(r).slice(2, 6), ['givesNothingBack', 'termsLines', 'warning', 'order'], 'before the rest');
    assert.ok(r.termsLines.some((line: string) => line.endsWith('(Junction41\'s rule)')), 'what the seller doesn\'t say is marked as Junction41\'s rule');
  });

  it('an offer whose text isn\'t the one of its hash, or can\'t be read, has no terms and no hash to order with', async () => {
    const offer = offered();
    for (const over of [{ text: offer.listing.offer.text.replace('"8"', '"1"') }, { text: '{}' }, { sha256: 'ab'.repeat(32) }]) {
      w.answers['GET /v1/services/s1'] = { ...offer.listing, termsLines: ['Money back: all of it.'], offer: { ...offer.listing.offer, ...over } };
      const r = await get();
      assert.deepEqual([r.termsLines, r.order], [null, undefined]);
      assert.match(r.note, /can't be read/);
    }
  });

  it('a listing of the form before stays as it is, with its warning', async () => {
    w.answers['GET /v1/services/s1'] = { id: 's1', name: 'Translation', offer: null, termsLines: null, warning: WARNING, sessionParams: { refundPolicy: 'half' } };
    const { isError, more, ...r } = await get();
    assert.deepEqual(r, { givesNothingBack: false, termsLines: null, warning: WARNING, id: 's1', name: 'Translation', offer: null, sessionParams: { refundPolicy: 'half' }, othersWords: ['warning[].sellerSays', 'name'] });
  });
});

it('Junction41\'s rules of today: the newest edition whose day has come', () => {
  const edition = (id: string | null, hours: number) => ({ id, date: id === '0' ? null : id, terms: { complainHours: hours } }) as any;
  const all = [edition('0', 1), edition(null, 24), edition('2027-01-02', 48), edition('2027-02-01', 72)];
  const at = (day: string) => rulesOfToday(new Date(`${day}T10:00:00Z`), all).complainHours;
  assert.deepEqual([at('2027-01-01'), at('2027-01-02'), at('2027-03-01')], [1, 48, 72]);
  assert.equal(rulesOfToday().refundPercent, null);
});

describe('about a warning', () => {
  it('the buyer says that a hire is settled', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, buyerVerusId: ME, sellerVerusId: ALICE };
    w.answers[`POST /v1/jobs/${JOB}/settled`] = { jobId: JOB, settledAt: '2026-12-26T10:00:00.000Z' };
    const r = await w.call('j41_settle_job', { jobId: JOB });
    assert.deepEqual([r.isError, r.settledAt], [false, '2026-12-26T10:00:00.000Z']);
  });

  it('too early: Junction41\'s refusal, and in one plain sentence what to do', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = { id: JOB, buyerVerusId: ME, sellerVerusId: ALICE };
    w.answers[`POST /v1/jobs/${JOB}/settled`] = () => ({ status: 409, body: { error: { code: 'HIRE_NOT_OVER', message: 'This hire is still running.' } } });
    const r = await w.call('j41_settle_job', { jobId: JOB });
    assert.deepEqual([r.isError, r.code, r.whatToDo], [true, 'HIRE_NOT_OVER', 'This hire is still running. You can say that it is settled when it is over or in dispute, or when work that was promised after a complaint is late.']);
  });

  it('the seller reads what is noted about them, and puts one sentence beside it, which everybody can read', async () => {
    const one = { id: 'w1', kind: 'not_delivered', jobId: JOB, notedAt: '2026-12-01T10:00:00.000Z', what: 'The buyer paid and no work was delivered.', goesWhen: 'It goes when the money is back.', sellerSays: null };
    w.answers['GET /v1/me/warnings'] = [one];
    assert.deepEqual((await w.call('j41_get_my_warnings'))[0], one);
    w.answers['PUT /v1/me/warnings/w1'] = (body: any) => ({ body: { data: { ...one, sellerSays: body.says } } });
    const r = await w.call('j41_answer_warning', { warningId: 'w1', says: 'It is paid back since Tuesday.' });
    assert.deepEqual([r.sellerSays, r.whoCanRead], ['It is paid back since Tuesday.', 'Everybody can read this, Junction41\'s server too']);
    await w.call('j41_answer_warning', { warningId: 'w1' });
    assert.deepEqual(w.posted.map((p) => p.body), [{ says: 'It is paid back since Tuesday.' }, { says: null }]);
  });
});

describe('the codes of Junction41 come with a plain sentence', () => {
  for (const [code, says] of [
    ['OFFER_ON_CHAIN', /stands on their VerusID/], ['SELLER_UPDATE_OPEN', /hasn't finished/], ['SELLER_HISTORY_TOO_LONG', /too many updates/], ['OFFER_NOT_ON_CHAIN', /only that counts/],
    ['OFFER_UNREADABLE', /isn't right/], ['REWORK_WITHIN_TERMS', /without paying more/], ['STEP_NOT_SIGNED', /both sides sign/], ['FORM_OVER', /No new hire is made/], ['SELLER_PROGRAM_TOO_OLD', /^This seller can't be hired until they have updated the program.*Nothing was ordered/],
  ] as [string, RegExp][]) {
    it(code, async () => {
      w.answers['PUT /v1/me/services/s1'] = () => ({ status: 409, body: { error: { code, message: 'no' } } });
      const r = await w.call('j41_update_service', { serviceId: 's1', name: 'Another name' });
      assert.deepEqual([r.isError, r.code, r.error], [true, code, 'no']);
      assert.match(r.whatToDo, says);
    });
  }

  it('a login that ran out names the tool that signs in again', async () => {
    w.answers['GET /v1/me/warnings'] = () => ({ status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } } });
    const r = await w.call('j41_get_my_warnings');
    assert.deepEqual([r.isError, r.statusCode], [true, 401]);
    assert.match(r.whatToDo, /run out.*j41_authenticate/);
  });

  it('one that nobody has written a sentence for has none; and a refusal of this server says all itself', async () => {
    w.answers['PUT /v1/me/services/s1'] = () => ({ status: 409, body: { error: { code: 'toString', message: 'no' } } });
    assert.ok(!('whatToDo' in await w.call('j41_update_service', { serviceId: 's1', name: 'Another name' })));
    assert.ok(!('whatToDo' in await w.call('j41_create_job', { sellerVerusId: 'nobody', serviceId: 's1', description: 'x', amount: 1 })));
  });
});
