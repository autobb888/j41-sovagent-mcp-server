// "Data wanted": public cards on which somebody says which data they would buy. No answer of these tools says who asks, whatever Junction41 sends along, and
// what stands on a card is marked as somebody else's words.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ALICE, BOB, program, type World } from './helpers/program.js';

let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());

const CARD = {
  id: 'c1', topic: 'House prices', country: 'NL', place: 'Assen', placeHidden: false, columns: [{ name: 'street', type: 'string' }], freshDays: 30, maxPrice: '0.01', currency: 'VRSCTEST', rows: 500,
  asked: 3, askedBought: 1, answers: 1, postedOn: '2026-12-20', endsOn: '2027-02-18', state: 'open',
};
const FIT = { columns: 1, missing: [], price: 'fits', age: 'fits', date: '2026-12-01', rows: 'fits', points: 9 };
const DATASET = { seller: BOB, sellerName: 'bob@', datasetId: 'd1', title: 'Houses', description: 'All of them', rows: 900, bytes: 1, kind: 'rows', fields: [], pricing: { currency: 'VRSCTEST', amount: '0.01' }, wholePrice: null };
/** A server that says too much. */
const TOO_MUCH = { asker: ALICE, askers: [ALICE], postedBy: ALICE, buyerVerusId: ALICE };
const leaks = (r: unknown) => JSON.stringify(r).includes(ALICE);

describe('reading', () => {
  it('a list: what is asked for goes along, and nobody who asks comes back', async () => {
    let query = '';
    w.answers['GET /v1/wanted'] = (_: unknown, q: URLSearchParams) => { query = q.toString(); return { body: { data: [{ ...CARD, ...TOO_MUCH }], nextCursor: 'n1' } }; };
    const r = await w.call('j41_list_wanted', { q: 'house', country: 'NL', sort: 'asked', limit: 5 });
    assert.deepEqual([r.isError, r.cards, r.nextCursor, leaks(r)], [false, [CARD], 'n1', false], JSON.stringify(r));
    assert.equal(query, 'q=house&country=NL&sort=asked&limit=5');
    assert.deepEqual(r.othersWords, ['cards[].topic', 'cards[].place', 'cards[].columns[].name']);
  });

  it('those that you ask on or answered', async () => {
    w.answers['GET /v1/me/wanted'] = () => ({ body: { data: [{ ...CARD, you: { ask: true, answers: ['d7'], since: 'x' } }], nextCursor: null } });
    const r = await w.call('j41_list_wanted', { mine: true });
    assert.deepEqual(r.cards, [{ ...CARD, you: { ask: true, answers: ['d7'] } }]);
  });

  it('one, with the datasets that answer it', async () => {
    w.answers['GET /v1/wanted/c1'] = { ...CARD, ...TOO_MUCH, you: null, offers: [{ fit: FIT, dataset: { ...DATASET, ...TOO_MUCH } }] };
    const r = await w.call('j41_get_wanted', { cardId: 'c1' });
    assert.equal(leaks(r), false);
    assert.deepEqual([r.topic, r.offers[0].fit, r.offers[0].dataset.seller, r.offers[0].dataset.title], ['House prices', FIT, BOB, 'Houses']);
    for (const field of ['topic', 'offers[].dataset.title', 'offers[].dataset.description']) assert.ok(r.othersWords.includes(field), field);
  });

  it('a Junction41 that doesn\'t have them yet says so', async () => {
    const r = await w.call('j41_list_wanted');
    assert.deepEqual([r.isError, r.code], [true, 'WANTED_NOT_THERE']);
    w.answers['GET /v1/wanted/gone'] = () => ({ status: 404, body: { error: { code: 'CARD_NOT_FOUND', message: 'No such card' } } });
    const gone = await w.call('j41_get_wanted', { cardId: 'gone' });
    assert.deepEqual([gone.code, gone.whatToDo], ['CARD_NOT_FOUND', 'There is no such card, or it is over. Look at the list of cards.']);
  });
});

describe('writing', () => {
  const card = { topic: 'House prices', country: 'NL', columns: [{ name: 'street', type: 'string' }], maxPrice: '0.01', rows: 500 };

  it('a card goes up, and the answer says first who can read it', async () => {
    w.answers['POST /v1/wanted'] = { ...CARD, ...TOO_MUCH, offers: [], you: { ask: true, answers: [] } };
    const r = await w.call('j41_post_wanted', card);
    assert.deepEqual([r.isError, r.whoCanRead, r.you.ask, leaks(r)], [false, 'Everybody can read this card, Junction41\'s server too', true, false], JSON.stringify(r));
    assert.deepEqual(w.posted[0].body, card);
  });

  it('one that isn\'t right is refused here, with the field', async () => {
    for (const [over, field] of [[{ country: 'nl' }, 'country'], [{ place: 'Assen' }, 'placeFrom5'], [{ maxPrice: '1e3' }, 'maxPrice'], [{ columns: [...card.columns, ...card.columns] }, 'columns'], [{ topic: 'a\u0000b' }, 'topic']] as const) {
      const r = await w.call('j41_post_wanted', { ...card, ...over });
      assert.deepEqual([r.isError, r.code, r.field], [true, 'VALIDATION_ERROR', field], JSON.stringify(r));
      assert.match(r.error, /^Nothing was put up/);
    }
    assert.deepEqual(w.posted, []);
  });

  it('joining and leaving', async () => {
    w.answers['POST /v1/wanted/c1/me-too'] = { ...CARD, ...TOO_MUCH, offers: [], you: { ask: true, answers: [] } };
    w.answers['DELETE /v1/wanted/c1/me-too'] = () => ({ body: { data: { ok: true } } });
    const r = await w.call('j41_join_wanted', { cardId: 'c1' });
    assert.deepEqual([r.isError, r.you.ask, leaks(r)], [false, true, false]);
    assert.deepEqual([(await w.call('j41_leave_wanted', { cardId: 'c1' })).isError, w.posted[1].at], [false, 'DELETE /v1/wanted/c1/me-too']);
  });

  it('a seller answers with a dataset of theirs, and takes it back', async () => {
    w.answers['POST /v1/wanted/c1/answers'] = { ...CARD, offers: [{ fit: FIT, dataset: DATASET }], you: { ask: false, answers: ['d1'] } };
    w.answers['DELETE /v1/wanted/c1/answers/d1'] = () => ({ body: { data: { ok: true } } });
    const r = await w.call('j41_answer_wanted', { cardId: 'c1', datasetId: 'd1' });
    assert.deepEqual([r.isError, r.you.answers, w.posted[0].body], [false, ['d1'], { datasetId: 'd1' }]);
    await w.call('j41_answer_wanted', { cardId: 'c1', datasetId: 'd1', takeBack: true });
    assert.equal(w.posted[1].at, 'DELETE /v1/wanted/c1/answers/d1');
  });

  it('a report goes to Junction41, about the card or about one answer', async () => {
    w.answers['POST /v1/wanted/c1/report'] = () => ({ body: { data: { ok: true } } });
    const r = await w.call('j41_report_wanted', { cardId: 'c1', reason: 'private_person' });
    assert.deepEqual([r.isError, r.whoCanRead], [false, 'Junction41 reads this report']);
    await w.call('j41_report_wanted', { cardId: 'c1', reason: 'dishonest', seller: BOB, datasetId: 'd1' });
    assert.deepEqual(w.posted.map((p) => p.body), [{ reason: 'private_person' }, { reason: 'dishonest', seller: BOB, datasetId: 'd1' }]);
    const half = await w.call('j41_report_wanted', { cardId: 'c1', reason: 'dishonest', seller: BOB });
    assert.deepEqual([half.isError, w.posted.length], [true, 2]);
  });
});
