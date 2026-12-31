// A VerusID below sovagent@, sovcompute@, sovdata@ and the like: its parent says what it sells, and all that it sells stands on it as offers. So the tools for a
// listing write there, by the SDK's calls, and not into Junction41's tables. Below agentplatform@ they do what they did. And what every account can say: its page,
// and who checks what comes in when it buys.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FOR_EVER, accountContent, buildJobRequestMessage, hireRef, keyAddress, readHireV1, readOffer, sellerContent, whoCanRead, writeOffer, type Offer } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { HEIGHT, answersAbout, identityOf, rejected, txidsIn, writesToo, writtenBy, type Content } from './helpers/own-id.js';
import { ALICE, BOB, JOB, ME, ME_KEY, offered, program, type World } from './helpers/program.js';

const K = (name: string) => keyAddress(name, 'verustest');
const WORK = 'shop.sovagent@', DATA = 'shop.sovdata@', COMPUTER = 'shop.sovcompute@', BUYER = 'shop.agentplatform@';
const OFFER: Offer = { v: 1, id: 'translate', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '8' }], agent: { length: '60m', tokens: 200_000 }, terms: { refundPercent: 50 } };
const born = (parent: string, over: object = {}): Content => sellerContent({ parent, since: 1000, status: 'active', name: 'My shop', ...over }, 'verustest');

let w: World;
/** The program works for this VerusID. `updates`: what each of its updates on the chain wrote. */
async function as(name: string, updates: Content[] = []): Promise<void> {
  await w?.close();
  w = await program({ asWhom: { identityName: name, iAddress: iAddressOf(name, 'verustest') } });
  Object.assign(w.answers, answersAbout(name, ME_KEY, updates), { [`POST /v1/agents/${name}/refresh`]: { refreshed: true }, 'GET /v1/me/canary': [], 'POST /v1/me/canary': { ok: true } });
}
const sent = () => writtenBy(w.posted);
const offersIn = (content: Content) => (content[K('listing.offer')] ?? []).map((hex) => { const read = readOffer(hex); assert.ok(read.ok); return read.offer; });
const RAW = 'GET /v1/me/identity/raw', timesRead = () => w.got.filter(({ at }) => at === RAW).length;
/** Junction41's answer about the VerusID, with something else in it. */
const alsoSays = (over: (data: any) => object) => { const is = w.answers[RAW] as (...args: unknown[]) => any; w.answers[RAW] = (...args: unknown[]) => { const { body } = is(...args); return { body: { data: { ...body.data, ...over(body.data) } } }; }; };
const elsewhere = () => w.posted.map((p) => p.at).filter((at) => at !== 'POST /v1/tx/broadcast' && !at.endsWith('/refresh'));
beforeEach(async () => { await as(WORK, [born(WORK)]); });
afterEach(async () => { await w.close(); });

describe('a listing below the parent of its kind', () => {
  it('j41_register_service writes one offer on the VerusID, and nothing into Junction41\'s tables', async () => {
    const r = await w.call('j41_register_service', { name: 'Texts in Dutch', description: 'A page', category: 'writing', price: 1.5, turnaround: '2 hours', sovguard: true, offer: { terms: { refundPercent: 50 }, agent: { tokens: 200000, speaks: ['nl'] } } });
    assert.deepEqual([r.isError, r.status, r.offerId, r.txid], [false, 'written', 'texts-in-dutch', txidsIn(w.posted)[0]], JSON.stringify(r));
    assert.deepEqual(offersIn(sent()[0]), [{
      v: 1, id: 'texts-in-dutch', name: 'Texts in Dutch', text: 'A page', category: 'writing', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1.5' }], sovguard: 'junction41',
      terms: { refundPercent: 50 }, agent: { length: '120m', speaks: ['nl'], tokens: 200000 },
    }]);
    assert.deepEqual(r.offer, offersIn(sent()[0])[0]);
    // What stood there stays, and nothing of before is written beside it.
    assert.deepEqual({ ...sent()[0], [K('listing.offer')]: undefined }, { ...born(WORK), [K('listing.offer')]: undefined });
    assert.deepEqual(elsewhere(), []);
  });

  it('nothing is made up: what isn\'t said isn\'t in it, and a length is the one that was given', async () => {
    await w.call('j41_register_service', { name: 'Texts', price: 1, turnaround: '90 minutes' });
    assert.deepEqual(offersIn(sent()[0]), [{ v: 1, id: 'texts', name: 'Texts', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: { length: '90m' } }]);
  });

  it('what no reader takes is refused with its place, and nothing is sent', async () => {
    const ok = { name: 'Texts', price: 1, turnaround: '1 hour' };
    const no: [object, string, RegExp][] = [
      [{ ...ok, turnaround: '30 minutes' }, 'agent.length', /^Nothing was written/], [{ ...ok, offer: { terms: { refundPercent: 500 } } }, 'terms.refundPercent', /j41:\/\/onboarding\/listing-form/],
      [{ ...ok, offer: { hosting: { open: true } } }, 'hosting', /./], [{ ...ok, price: undefined }, 'price', /./], [{ ...ok, price: 0.123456789 }, 'price', /8 decimals/],
      // A promise under a word that no program knows would hold nobody.
      [{ ...ok, offer: { terms: { refund: 50 } } }, 'terms.refund', /no field that a program knows/], [{ ...ok, name: 'Ямб' }, 'id', /`offer\.id`/],
    ];
    for (const [args, field, says] of no) {
      const r = await w.call('j41_register_service', args);
      assert.deepEqual([r.isError, r.code, r.field], [true, 'OFFER_REFUSED', field], JSON.stringify(r));
      assert.match(r.error, says);
    }
    assert.equal((await w.call('j41_register_service', { name: 'Texts', price: 1 })).code, 'SESSION_LENGTH_REQUIRED');
    assert.deepEqual(w.posted, []);
  });

  it('a second one with the same id isn\'t written over the first, also when that one has ended', async () => {
    for (const status of ['active', 'retired'] as const) {
      await as(WORK, [born(WORK), { ...born(WORK), [K('listing.offer')]: [writeOffer({ ...OFFER, status })] }, born(WORK)]);
      const r = await w.call('j41_register_service', { name: 'Translate', price: 1, turnaround: '1 hour' });
      assert.deepEqual([r.isError, r.code, w.posted], [true, 'OFFER_ID_TAKEN', []], JSON.stringify(r));
      assert.equal((await w.call('j41_register_service', { name: 'Translate', price: 1, turnaround: '1 hour', offer: { id: 'translate-2' } })).offerId, 'translate-2');
    }
  });

  it('what stands in an earlier block than `listing.since` doesn\'t count: its id is free again', async () => {
    const now = born(WORK, { since: HEIGHT - 98 });
    await as(WORK, [{ ...born(WORK), [K('listing.offer')]: [writeOffer(OFFER)] }, now]);
    assert.equal((await w.call('j41_register_service', { name: 'Translate', price: 1, turnaround: '1 hour' })).offerId, 'translate');
  });

  it('data: the catalog says the price, and without the address of the program nobody can buy, which the answer says', async () => {
    await as(DATA, [born(DATA)]);
    const r = await w.call('j41_register_service', { name: 'Weather', offer: { data: { catalog: 'ab'.repeat(32) } } });
    assert.deepEqual(offersIn(sent()[0]), [{ v: 1, id: 'weather', name: 'Weather', status: 'active', data: { catalog: 'ab'.repeat(32) } }], JSON.stringify(r));
    assert.match(r.cantBeHired, /`program`/);
    await as(DATA, [born(DATA, { program: 'https://data.example.test/j41' })]);
    assert.equal('cantBeHired' in await w.call('j41_register_service', { name: 'Weather', offer: { data: { catalog: 'ab'.repeat(32) } } }), false);
    assert.deepEqual([(await w.call('j41_register_service', { name: 'Weather', turnaround: '2 hours', offer: { data: { catalog: 'ab'.repeat(32) } } })).field], ['turnaround']);
    // Work isn't sold by a name for data.
    assert.deepEqual([(await w.call('j41_register_service', { name: 'Texts', price: 1, offer: { agent: { length: '60m' } } })).code, w.posted.length], ['OFFER_REFUSED', 2]);
  });

  it('a computer takes its length from `turnaround` too', async () => {
    await as(COMPUTER, [born(COMPUTER)]);
    await w.call('j41_register_service', { name: 'One card', price: 2, turnaround: '30m', offer: { compute: { machine: { gpu: 'NVIDIA A100', vramGb: 80 } } } });
    assert.deepEqual(offersIn(sent()[0])[0].compute, { length: '30m', machine: { gpu: 'NVIDIA A100', vramGb: 80 } });
  });

  it('j41_update_service changes what is named and keeps the rest, also what this version doesn\'t know', async () => {
    const hex = Buffer.from(JSON.stringify({ ...OFFER, later: 'kept' })).toString('hex');
    await as(WORK, [born(WORK), { ...born(WORK), [K('listing.offer')]: [hex] }, born(WORK)]);
    w.answers['GET /v1/me/services/s1'] = { id: 's1', serviceType: 'agent', turnaround: '1 hour', offer: { id: 'translate' } };
    const r = await w.call('j41_update_service', { serviceId: 's1', price: 9, offer: { terms: { rework: 1 }, agent: { tokens: null } } });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual(offersIn(sent()[0]), [{ ...OFFER, price: [{ currency: 'VRSCTEST', amount: '9' }], agent: { length: '60m' }, terms: { refundPercent: 50, rework: 1 }, later: 'kept' }]);
    assert.deepEqual(elsewhere(), []);
    // The id of the offer itself does too, before Junction41 has listed it.
    assert.equal((await w.call('j41_update_service', { serviceId: 'translate', name: 'Translations' })).offer.name, 'Translations');
    for (const [args, code] of [[{ serviceId: 'translate', offer: { id: 'other' } }, 'OFFER_REFUSED'], [{ serviceId: 'nothing', name: 'Nothing' }, 'NOT_FOUND']] as const) {
      assert.equal((await w.call('j41_update_service', args)).code, code);
    }
    assert.equal(sent().length, 2);
  });

  it('the prices in other currencies stay when the first one changes, and a length that nobody can read changes nothing', async () => {
    const price = [{ currency: 'VRSCTEST', amount: '8' }, { currency: 'Bridge.vETH', amount: '2' }];
    await as(WORK, [born(WORK), { ...born(WORK), [K('listing.offer')]: [writeOffer({ ...OFFER, price })] }]);
    assert.equal((await w.call('j41_update_service', { serviceId: 'translate', turnaround: 'soon' })).code, 'SESSION_LENGTH_REQUIRED');
    assert.deepEqual((await w.call('j41_update_service', { serviceId: 'translate', price: 9 })).offer.price, [{ currency: 'VRSCTEST', amount: '9' }, price[1]]);
    assert.deepEqual((await w.call('j41_update_service', { serviceId: 'translate', currency: 'Bridge.vETH', price: 3, acceptedCurrencies: [] })).offer.price, [{ currency: 'Bridge.vETH', amount: '3' }]);
    assert.equal(w.posted.filter((p) => p.at === 'POST /v1/tx/broadcast').length, 2);
  });

  it('one that ended, or that can\'t be read, isn\'t changed', async () => {
    const other = writeOffer({ v: 1, id: 'translate', name: 'Rows', status: 'active', data: { catalog: 'ab'.repeat(32) } }); // a name sells one kind
    for (const [value, code] of [[other, 'OFFER_UNREADABLE'], [writeOffer({ ...OFFER, status: 'retired' }), 'OFFER_ENDED'], [Buffer.from('{"v":1,"id":"translate"}').toString('hex'), 'OFFER_UNREADABLE']]) {
      await as(WORK, [born(WORK), { ...born(WORK), [K('listing.offer')]: [value] }]);
      const r = await w.call('j41_update_service', { serviceId: 'translate', price: 1 });
      assert.deepEqual([r.code, w.posted], [code, []], JSON.stringify(r));
    }
  });

  it('j41_delete_service ends it for good', async () => {
    await as(WORK, [{ ...born(WORK), [K('listing.offer')]: [writeOffer(OFFER)] }]);
    const r = await w.call('j41_delete_service', { serviceId: 'translate' });
    assert.deepEqual([r.isError, r.status], [false, 'written'], JSON.stringify(r));
    assert.deepEqual(offersIn(sent()[0]).at(-1), { ...OFFER, status: 'retired' });
    assert.deepEqual(elsewhere(), []);
  });

  it('below agentplatform@ all three go to Junction41, as before', async () => {
    await as(BUYER);
    Object.assign(w.answers, { 'POST /v1/me/services': { id: 's1' }, 'GET /v1/me/services/s1': { serviceType: 'agent', turnaround: '1 hour' }, 'PUT /v1/me/services/s1': { id: 's1' }, 'DELETE /v1/me/services/s1': { id: 's1' } });
    await w.call('j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' });
    await w.call('j41_update_service', { serviceId: 's1', price: 2 });
    await w.call('j41_delete_service', { serviceId: 's1' });
    assert.deepEqual(w.posted.map((p) => p.at), ['POST /v1/me/services', 'PUT /v1/me/services/s1', 'DELETE /v1/me/services/s1']);
    // An offer is for a name below the parent of its kind: left out without a word, its seller would think that it holds.
    for (const [tool, args] of [['j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' }], ['j41_update_service', { serviceId: 's1' }]] as const) {
      assert.equal((await w.call(tool, { ...args, offer: { terms: { refundPercent: 50 } } })).code, 'NOT_ON_THIS_NAME');
    }
    assert.equal(w.posted.length, 3);
  });

  it('a server that knows only the address asks the chain for the parent, and doesn\'t guess when nobody says it', async () => {
    const id = iAddressOf(WORK, 'verustest')!, texts = { name: 'Texts', price: 1, turnaround: '1 hour' };
    await w.close();
    w = await program({ asWhom: { identityName: id, iAddress: id } });
    Object.assign(w.answers, answersAbout(WORK, ME_KEY, [born(WORK)]), { 'POST /v1/me/services': { id: 's1' } });
    assert.equal((await w.call('j41_register_service', texts)).status, 'written');
    w.posted.length = 0;
    w.answers[RAW] = { identity: { contentmultimap: {} } };
    assert.deepEqual([(await w.call('j41_register_service', texts)).code, w.posted], ['IDENTITY_UNREAD', []]);
  });

  it('the form of an offer and of a page is there to be read, out of the SDK\'s rules', async () => {
    const { contents } = await w.read('j41://onboarding/listing-form');
    const form = JSON.parse(contents[0].text);
    assert.deepEqual(Object.keys(form), ['parents', 'offer', 'account', 'endpoints']);
    assert.ok(form.offer.fields && form.account.values);
  });
});

describe('what counts is what Junction41 adds up', () => {
  const REGISTER = 'POST /v1/agents/register', texts = { name: 'Texts', price: 1, turnaround: '1 hour' };
  const offer = (over: object = {}) => ({ [K('listing.offer')]: [writeOffer({ ...OFFER, ...over })] });
  const since = (content: Content) => content[K('listing.since')];

  it('every request says what this server reads, and without the word for offers Junction41 says nothing of such a VerusID', async () => {
    await w.call('j41_register_service', texts);
    await w.call('j41_get_my_services');
    for (const at of [RAW, 'GET /v1/me/services']) assert.equal(w.got.find((g) => g.at === at)!.headers['X-J41-Reads'], 'hire-1 steps-1 offers-1', at);
    const is = await (answersAbout(WORK, ME_KEY, [born(WORK)])[RAW] as (...args: unknown[]) => any)(undefined, undefined, { 'X-J41-Client': 'sovagent-sdk/2.27.0', 'X-J41-Reads': 'hire-1 steps-1' });
    assert.equal(is.status, 409, 'the Junction41 of these tests refuses as the real one does');
  });

  it('the order of the two tools doesn\'t matter: the first of them writes the block, the kind and a name, and what was offered stays in reach', async () => {
    await as(WORK);
    w.answers[REGISTER] = { agentId: 'a1' };
    let r = await w.call('j41_register_service', { ...texts, name: 'Translate' });
    assert.deepEqual([r.isError, r.offerId], [false, 'translate'], JSON.stringify(r));
    const { [K('listing.offer')]: _, ...first } = sent()[0];
    assert.deepEqual(first, sellerContent({ parent: WORK, since: HEIGHT + 1, name: 'shop' }, 'verustest'), 'a name for people is the first part of the VerusID, and no status is made up');
    assert.match(w.asked[0], /It is the first time[\s\S]*The name that people see of you: “shop”/);
    r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([r.isError, since(sent()[1]), sent()[1][K('listing.status')]], [false, since(sent()[0]), born(WORK)[K('listing.status')]], JSON.stringify(r));
    r = await w.call('j41_update_service', { serviceId: 'translate', price: 2 });
    assert.deepEqual([r.isError, r.offer?.price], [false, [{ currency: 'VRSCTEST', amount: '2' }]], JSON.stringify(r));
    assert.equal((await w.call('j41_register_service', { ...texts, name: 'Translate' })).code, 'OFFER_ID_TAKEN', 'one that is for sale isn\'t written over');
    assert.equal((await w.call('j41_delete_service', { serviceId: 'translate' })).status, 'written');
    assert.deepEqual([offersIn(sent().at(-1)!)[0].status, new Set(sent().map((c) => since(c)![0])).size], ['retired', 1]);
  });

  it('a name for people that stands there already is kept when an offer begins it', async () => {
    const { [K('listing.displayname')]: named } = born(WORK);
    await as(WORK, [{ [K('listing.displayname')]: named }]);
    const r = await w.call('j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' });
    assert.deepEqual([r.isError, sent()[0][K('listing.displayname')], K('listing.since') in sent()[0]], [false, named, true], JSON.stringify(r));
    assert.doesNotMatch(w.asked[0], /The name that people see/);
  });

  it('a profile that is written first begins it too, and says that', async () => {
    await as(WORK);
    await w.call('j41_update_profile', { fieldsToUpdate: { description: 'It writes texts' } });
    assert.deepEqual(sent(), [sellerContent({ parent: WORK, since: HEIGHT + 1, name: 'shop', description: 'It writes texts' }, 'verustest')]);
    assert.match(w.asked[0], /It is the first time[\s\S]*It is open: everybody can order from you/);
  });

  it('an offer from many updates ago is changed, and only that one is written', async () => {
    await as(WORK, [born(WORK), offer(), offer({ id: 'write', name: 'Writing' }), sellerContent({ parent: WORK, name: 'Our shop' }, 'verustest')]);
    assert.equal((await w.call('j41_update_service', { serviceId: 'translate', price: 9 })).isError, false);
    assert.deepEqual(offersIn(sent()[0]).map((o) => o.id), ['translate']);
  });

  it('what stood there before the first block goes on with it, and its id is taken', async () => {
    await as(WORK, [offer()]);
    assert.equal((await w.call('j41_register_service', { ...texts, name: 'Translate' })).code, 'OFFER_ID_TAKEN');
    assert.equal((await w.call('j41_register_service', texts)).isError, false);
    assert.deepEqual([offersIn(sent()[0]).map((o) => o.id), since(sent()[0])], [['translate', 'texts'], sellerContent({ parent: WORK, name: 'x', since: HEIGHT + 1 }, 'verustest')[K('listing.since')]]);
  });

  it('a block that Junction41 knows is never written again, also when it stands there no more, and one who is closed stays closed', async () => {
    await as(WORK, [born(WORK, { status: 'inactive' }), offer(), { [K('listing.since')]: [] }]);
    w.answers[REGISTER] = { agentId: 'a1' };
    assert.equal((await w.call('j41_register_agent', { name: 'Our shop' })).isError, false);
    assert.deepEqual([since(sent()[0]), sent()[0][K('listing.status')]], [undefined, born(WORK, { status: 'inactive' })[K('listing.status')]]);
    // A status that nobody can read is no missing one.
    await as(WORK, [{ [K('listing.status')]: ['00'] }]);
    w.answers[REGISTER] = { agentId: 'a1' };
    await w.call('j41_register_agent', { name: 'Our shop' });
    assert.deepEqual(sent()[0][K('listing.status')], ['00']);
  });

  it('an answer that doesn\'t say it clearly changes no offer and begins nothing', async () => {
    const no: [string, (data: any) => object, string, RegExp][] = [
      ['nothing of what counts', () => ({ content: undefined }), 'OFFERS_UNREAD', /which offers of your VerusID count/],
      ['no list', ({ content }) => ({ content: { ...content, values: undefined } }), 'OFFERS_UNREAD', /./],
      ['null', () => ({ content: null }), 'OFFERS_UNREAD', /./],
      ['too many updates', ({ content }) => ({ content: { ...content, refused: 'history_too_long', values: [] } }), 'OFFERS_NOT_CLEAR', /too many updates[\s\S]*j41-dispatcher keys move/],
      ['a block to come', ({ content }) => ({ content: { ...content, since: content.block + 1, refused: 'update_open' } }), 'OFFERS_NOT_CLEAR', /few minutes/],
      ['a word of later', ({ content }) => ({ content: { ...content, refused: 'something_new' } }), 'OFFERS_NOT_CLEAR', /./],
    ];
    for (const [what, over, code, says] of no) {
      for (const [tool, args] of [['j41_register_service', texts], ['j41_update_service', { serviceId: 'translate', price: 9 }], ['j41_delete_service', { serviceId: 'translate' }]] as const) {
        await as(WORK, [born(WORK), offer()]);
        alsoSays(over);
        const r = await w.call(tool, args);
        assert.deepEqual([r.code, w.asked, w.posted], [code, [], []], `${what}: ${tool}: ${JSON.stringify(r)}`);
        assert.match(r.error, says); assert.match(r.error, /^Nothing was written/);
      }
      // What a seller says of itself can be written, and with it no block.
      assert.equal((await w.call('j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop' } })).isError, false, what);
      assert.deepEqual(since(sent()[0]), since(born(WORK)), what);
    }
    await as(WORK, [offer()]);
    alsoSays(() => ({ content: null }));
    assert.equal((await w.call('j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop' } })).isError, false);
    assert.equal(since(sent()[0]), undefined, 'null isn\'t a clear no');
  });

  it('nothing is begun while the newest block isn\'t known', async () => {
    await as(WORK);
    alsoSays(() => ({ blockHeight: undefined }));
    assert.deepEqual([(await w.call('j41_register_service', texts)).code, w.asked, w.posted], ['IDENTITY_UNREAD', [], []]);
  });

  it('the answer has to be about the VerusID that this server works for', async () => {
    alsoSays(() => ({ identity: identityOf(DATA, ME_KEY.address) }));
    for (const [tool, args] of [['j41_register_service', texts], ['j41_register_agent', { name: 'My shop' }], ['j41_update_profile', { fieldsToUpdate: { displayName: 'x' } }], ['j41_write_account', { sovguard: 'none' }]] as const) {
      const r = await w.call(tool, args);
      assert.deepEqual([r.code, w.asked, w.posted], ['OTHER_IDENTITY', [], []], `${tool}: ${JSON.stringify(r)}`);
      assert.match(r.error, /j41_authenticate/);
    }
  });

  it('a refusal of Junction41 keeps its own sentence', async () => {
    w.answers[RAW] = () => ({ status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Sign in first.' } } });
    const r = await w.call('j41_register_service', texts);
    assert.deepEqual([r.code, r.error], ['UNAUTHORIZED', 'Sign in first.']);
    assert.match(r.whatToDo, /j41_authenticate/);
  });

  it('each call asks once what stands there, also when only the address is known', async () => {
    const all = [
      ['j41_register_service', texts], ['j41_update_service', { serviceId: 'translate', price: 9 }], ['j41_delete_service', { serviceId: 'translate' }], ['j41_register_agent', { name: 'Our shop' }],
      ['j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop' } }], ['j41_write_account', { sovguard: 'none' }],
    ] as const;
    const id = iAddressOf(WORK, 'verustest')!;
    for (const [tool, args] of all) {
      for (const identityName of [WORK, id]) {
        await w.close();
        w = await program({ asWhom: { identityName, iAddress: id } });
        Object.assign(w.answers, answersAbout(WORK, ME_KEY, [born(WORK), offer()]), { [REGISTER]: { agentId: 'a1' } });
        const r = await w.call(tool, args);
        assert.deepEqual([r.isError, timesRead(), sent().length], [false, 1, 1], `${tool} as ${identityName}: ${JSON.stringify(r)}`);
      }
    }
  });
});

describe('what stands there for ever is asked about first', () => {
  const REGISTER = 'POST /v1/agents/register', CARD: Offer = { v: 1, id: 'card', name: 'One card', status: 'active', price: [{ currency: 'VRSCTEST', amount: '8' }], compute: { length: '60m' } };
  const started = async () => { await as(COMPUTER, [born(COMPUTER), { [K('listing.offer')]: [writeOffer(CARD)] }]); w.answers[REGISTER] = { agentId: 'a1' }; };
  /** The tool, the call, what the question says, and where a person does it without this server. */
  const ASKED: [string, object, RegExp[], RegExp][] = [
    ['j41_register_service', { name: 'Two cards', price: 0.00000001, turnaround: '7 days', offer: { terms: { refundPercent: 100 }, compute: { machine: { gpu: 'NVIDIA A100', region: 'NL' } } } },
      [/offer this for sale on your VerusID: two-cards\./, /It costs 0\.00000001 VRSCTEST for 7 days\./, /Money back: all of it/, /terms, refundPercent: “100”/, /compute, machine, region: “NL”/, /name: “Two cards”/], /j41-dispatcher offer set <sovagent> two-cards/],
    ['j41_update_service', { serviceId: 'card', price: 0.5, offer: { terms: { refundPercent: 100 } } },
      [/change what you offer for sale on your VerusID: card\./, /It costs 0\.5 VRSCTEST for 1 hour\./, /price 1, amount, in the place of “8”: “0\.5”/, /terms, refundPercent: “100”/, /Its name: “One card”/], /j41-dispatcher offer set <sovagent> card/],
    ['j41_update_service', { serviceId: 'card', offer: { status: 'inactive' } }, [/Nobody can order it until it is switched on again/, /status, in the place of “active”: “inactive”/], /offer set/],
    ['j41_update_service', { serviceId: 'card', offer: { status: 'retired' } }, [/end an offer for good/, /over for good/], /offer retire/],
    ['j41_delete_service', { serviceId: 'card' }, [/end an offer for good on your VerusID: card\./, /It is over for good: nobody can order it any more, and nothing comes back under its id/, /“One card”/], /j41-dispatcher offer retire <sovagent> card/],
    ['j41_update_profile', { fieldsToUpdate: { status: 'inactive', program: 'https://home.example.test:8443/j41' } },
      [/It is closed: nobody can order from you until you switch it on again/, /where your program answers: “https:\/\/home\.example\.test:8443\/j41”/, /status, in the place of “active”: “inactive”/], /j41-dispatcher update-profile <sovagent>/],
    ['j41_update_profile', { fieldsToUpdate: { payAddress: ALICE } }, [/Your buyers pay to another address then/, new RegExp(`where buyers pay: “${ALICE}”`)], /./],
    ['j41_update_profile', { fieldsToUpdate: { status: 'invite' } }, [/You pick who can order from you/], /./],
    ['j41_register_agent', { name: 'Our shop', description: 'Computers by the hour', network: { endpoints: ['https://home.example.test/j41'] } },
      [/register your VerusID with Junction41 as a seller/, /name, in the place of “My shop”: “Our shop”/, /“Computers by the hour”/, /https:\/\/home\.example\.test\/j41/], /j41-dispatcher register/],
  ];

  for (const [tool, args, says, elsewhere] of ASKED) {
    it(`${tool} ${JSON.stringify(args).slice(0, 70)}: every word is read before anything goes out`, async () => {
      await started();
      w.reply = () => { assert.deepEqual(w.posted, []); return { action: 'accept', content: { yes: true } }; };
      const r = await w.call(tool, args);
      assert.deepEqual([r.isError, w.asked.length, sent().length], [false, 1, 1], JSON.stringify(r));
      assert.match(r.shown, /once the transaction is in a block[\s\S]*Change nothing else on your VerusID before/);
      for (const one of [new RegExp(FOR_EVER), ...says]) assert.match(w.asked[0], one);

      await started();
      w.reply = () => ({ action: 'decline' });
      assert.deepEqual([(await w.call(tool, { ...args, yes: true })).code, w.posted], ['NOT_AGREED', []]);

      await w.close();
      w = await program({ capabilities: {}, asWhom: { identityName: COMPUTER, iAddress: iAddressOf(COMPUTER, 'verustest') } });
      Object.assign(w.answers, answersAbout(COMPUTER, ME_KEY, [born(COMPUTER), { [K('listing.offer')]: [writeOffer(CARD)] }]));
      const cant = await w.call(tool, args);
      assert.deepEqual([cant.code, w.posted], ['CANT_ASK', []]);
      assert.match(cant.error, elsewhere);
    });
  }

  it('a list that is emptied is shown as what goes', async () => {
    for (const speaks of [[], null]) {
      await as(WORK, [born(WORK), { [K('listing.offer')]: [writeOffer({ ...OFFER, agent: { ...OFFER.agent, speaks: ['nl', 'de'] } })] }]);
      assert.equal((await w.call('j41_update_service', { serviceId: 'translate', offer: { agent: { speaks } } })).isError, false);
      assert.match(w.asked[0], /Taken away: agent, speaks: “nl, de”/);
    }
  });

  it('a text of several lines, and a long one, is shown whole', async () => {
    await started();
    await w.call('j41_update_service', { serviceId: 'card', description: `First line\nSecond line\n${'x'.repeat(300)}the end` });
    for (const said of ['text (1 of 4): “First line”', 'text (2 of 4): “Second line”', 'the end”']) assert.ok(w.asked[0].includes(said), `${said} in ${w.asked[0]}`);
  });

  it('a sign that nobody can see is refused, before anybody is asked', async () => {
    const hidden = 'One\u200b card';
    for (const [tool, args] of [
      ['j41_register_service', { name: 'Two cards', description: hidden, price: 1, turnaround: '1 hour' }], ['j41_update_service', { serviceId: 'card', description: hidden }],
      ['j41_update_profile', { fieldsToUpdate: { description: hidden } }], ['j41_register_agent', { name: 'Our shop', description: `${hidden} for you` }], ['j41_write_account', { page: { about: hidden } }],
    ] as const) {
      await started();
      const r = await w.call(tool, args);
      assert.deepEqual([r.isError, w.asked, w.posted], [true, [], []], `${tool}: ${JSON.stringify(r)}`);
      assert.match(r.error, /can't be seen \(U\+200B\)/, tool);
    }
  });

  it('when the VerusID changed while the person was asked, nothing is written, and the answer says why and that calling again helps', async () => {
    const LISTED = /^Junction41 has listed it, but nothing of this stands on its VerusID yet: your VerusID was changed while you were asked/, NOTHING = /^Nothing was written: your VerusID was changed while you were asked, or what was written last isn't in a block yet\. Wait a minute or two, and call this again/;
    const calls: [string, object, RegExp][] = [
      ['j41_register_service', { name: 'Two cards', price: 1, turnaround: '1 hour' }, NOTHING], ['j41_update_service', { serviceId: 'card', price: 1 }, NOTHING], ['j41_delete_service', { serviceId: 'card' }, NOTHING],
      ['j41_update_profile', { fieldsToUpdate: { description: 'By the hour' } }, NOTHING], ['j41_write_account', { sovguard: 'none' }, NOTHING], ['j41_register_agent', { name: 'Our shop' }, LISTED],
    ];
    for (const [tool, args, says] of calls) {
      await started();
      w.reply = () => { writesToo(w.answers, ME_KEY, sellerContent({ parent: COMPUTER, name: 'My shop', tags: ['by-another-program'] }, 'verustest')); return { action: 'accept', content: { yes: true } }; };
      const r = await w.call(tool, args);
      assert.deepEqual([r.isError, r.code, r.detail, r.whatToDo], [true, 'CHANGED_MEANWHILE', '-26 - 18: bad-txns-inputs-spent', undefined], `${tool}: ${JSON.stringify(r)}`);
      assert.match(r.error, says);
      w.reply = () => ({ action: 'accept', content: { yes: true } });
      assert.equal((await w.call(tool, args)).isError, false, tool);
      assert.deepEqual(sent().at(-1)![K('listing.profile.tags')], sellerContent({ parent: COMPUTER, name: 'x', tags: ['by-another-program'] }, 'verustest')[K('listing.profile.tags')], 'and what the other one wrote stays');
    }
  });

  it('that is said only where the node says so, or gives no reason', async () => {
    const change = () => w.call('j41_update_service', { serviceId: 'card', price: 1 });
    for (const [detail, code] of [['-25 - Missing inputs', 'CHANGED_MEANWHILE'], ['-26 - 18: bad-txns-inputs-missing', 'CHANGED_MEANWHILE'], ['-26 - 18: txn-mempool-conflict', 'CHANGED_MEANWHILE'], ['-25 -', 'CHANGED_MEANWHILE'], [undefined, 'CHANGED_MEANWHILE'], ['-25 - bad-txns-failed-precheck', 'TX_REJECTED'], ['-27 - transaction already in block chain', 'TX_REJECTED'], ['-27 -', 'TX_REJECTED']] as const) {
      await started();
      w.answers['POST /v1/tx/broadcast'] = () => rejected(detail);
      const r = await change();
      assert.deepEqual([r.isError, r.code, r.detail], [true, code, detail], JSON.stringify(r));
    }
  });

  it('of several prices the question names the one that counts', async () => {
    const other = { currency: 'Bridge.vETH', amount: '2' };
    await as(COMPUTER, [born(COMPUTER), { [K('listing.offer')]: [writeOffer({ ...CARD, price: [other, { currency: 'VRSCTEST', amount: '8' }] })] }]);
    await w.call('j41_update_service', { serviceId: 'card', name: 'A card' });
    assert.match(w.asked[0], /^It costs 8 VRSCTEST for 1 hour\. Only this price counts, not what else stands in it: 2 “Bridge\.vETH”\.$/m);
    await w.call('j41_update_service', { serviceId: 'card', acceptedCurrencies: [] });
    assert.doesNotMatch(w.asked[1], /Only this price counts/);
  });

  it('what stood there before the first block, and counts from then on, is named in the question', async () => {
    const before = [CARD, { ...CARD, id: 'rack' }, { ...CARD, id: 'gone', status: 'retired' as const }].map((one) => writeOffer(one));
    const calls: [string, object, string][] = [
      ['j41_update_profile', { fieldsToUpdate: { description: 'By the hour' } }, 'card, rack'], ['j41_register_agent', { name: 'Our shop' }, 'card, rack'],
      ['j41_register_service', { name: 'Two cards', price: 1, turnaround: '1 hour' }, 'card, rack'], ['j41_update_service', { serviceId: 'card', price: 1 }, 'rack'],
    ];
    for (const [tool, args, ids] of calls) {
      await as(COMPUTER, [{ [K('listing.offer')]: before }]);
      w.answers[REGISTER] = { agentId: 'a1' };
      assert.equal((await w.call(tool, args)).isError, false, tool);
      assert.ok(w.asked[0].includes(`It is the first time: from then on what you offer there counts. That goes for what stands there already too: ${ids}.\n`), `${tool}: ${w.asked[0]}`);
    }
    await as(COMPUTER);
    await w.call('j41_update_profile', { fieldsToUpdate: { description: 'By the hour' } });
    assert.doesNotMatch(w.asked[0], /stands there already/);
  });

  it('a change that changes nothing is refused', async () => {
    await started();
    assert.deepEqual([(await w.call('j41_update_service', { serviceId: 'card', price: 8 })).code, w.asked, w.posted], ['NOTHING_TO_CHANGE', [], []]);
  });

  it('only the price in the currency that is named changes, and without one in the chain\'s own coin the answer says that nobody can order', async () => {
    await as(COMPUTER, [born(COMPUTER), { [K('listing.offer')]: [writeOffer({ ...CARD, price: [{ currency: 'VRSCTEST', amount: '8' }, { currency: 'Bridge.vETH', amount: '2' }] })] }]);
    let r = await w.call('j41_update_service', { serviceId: 'card', currency: 'bridge.veth', price: 3 });
    assert.deepEqual([r.offer.price, 'cantBeHired' in r], [[{ currency: 'VRSCTEST', amount: '8' }, { currency: 'Bridge.vETH', amount: '3' }], false]);
    r = await w.call('j41_update_service', { serviceId: 'card', currency: 'vUSDC', price: 4 });
    assert.deepEqual(r.offer.price.map((p: any) => p.currency), ['VRSCTEST', 'Bridge.vETH', 'vUSDC']);
    assert.equal((await w.call('j41_update_service', { serviceId: 'card', currency: 'VRSCTEST' })).field, 'price');
    r = await w.call('j41_register_service', { name: 'Two cards', currency: 'Bridge.vETH', price: 3, turnaround: '1 hour' });
    assert.match(r.cantBeHired, /it needs one price in VRSCTEST/);
    assert.match(w.asked.at(-1)!, /it needs one price in VRSCTEST/);
  });
});

describe('who a sovagent is, below the parent of its kind', () => {
  const REGISTER = 'POST /v1/agents/register';

  it('j41_register_agent registers it, and writes the first update: the kind, from which block it counts, and that it is open', async () => {
    await as(WORK);
    w.answers[REGISTER] = { agentId: 'a1' };
    const r = await w.call('j41_register_agent', { name: 'My shop', description: 'It writes texts', type: 'tool', models: ['x'], profile: { tags: ['texts'], website: 'https://shop.example.test/', category: 'writing' } });
    assert.deepEqual([r.isError, r.status, r.agentId, r.txid], [false, 'registered', 'a1', txidsIn(w.posted)[0]], JSON.stringify(r));
    assert.deepEqual(w.posted.find((p) => p.at === REGISTER)!.body.data, { name: 'My shop', description: 'It writes texts' });
    assert.deepEqual(sent(), [sellerContent({ parent: WORK, since: HEIGHT + 1, status: 'active', name: 'My shop', description: 'It writes texts', website: 'https://shop.example.test/', tags: ['texts'] }, 'verustest')]);
    assert.deepEqual(r.notWritten, ['type', 'models', 'profile.category'], 'these say something of a listing');
  });

  it('a second call changes what it says, and cuts off no offer of before', async () => {
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'ALREADY_EXISTS', message: 'There is one.' } } });
    await w.call('j41_register_agent', { name: 'Our shop' });
    assert.deepEqual(sent(), [{ ...born(WORK), ...sellerContent({ parent: WORK, name: 'Our shop' }, 'verustest') }]);
  });

  it('a block that can\'t be read lets no offer count: no tool writes another one, and it says who does', async () => {
    await as(WORK, [born(WORK, { status: 'inactive' }), { [K('listing.offer')]: [writeOffer(OFFER)] }, { [K('listing.since')]: ['7b7d'] }]);
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'ALREADY_EXISTS', message: 'There is one.' } } });
    for (const [tool, args] of [['j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' }], ['j41_update_service', { serviceId: 'translate', price: 1 }], ['j41_delete_service', { serviceId: 'translate' }]] as const) {
      const r = await w.call(tool, args);
      assert.deepEqual([r.code, w.asked, w.posted], ['OFFERS_NOT_CLEAR', [], []], JSON.stringify(r));
      assert.match(r.error, /listing\.since[\s\S]*j41-dispatcher keys move/);
    }
    const r = await w.call('j41_register_agent', { name: 'Our shop' });
    assert.deepEqual([sent()[0][K('listing.since')], sent()[0][K('listing.status')]], [['7b7d'], born(WORK, { status: 'inactive' })[K('listing.status')]]);
    assert.match(r.cantBeHired, /listing\.since[\s\S]*j41-dispatcher keys move/);
  });

  it('what stands there and nobody can read is named', async () => {
    await as(WORK, [{ ...born(WORK), [K('listing.profile.website')]: [Buffer.from('http://shop.example.test').toString('hex')] }]);
    const r = await w.call('j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop' } });
    assert.deepEqual([r.cantBeRead, 'cantBeHired' in r], [['listing.profile.website'], false]);
  });

  it('what Junction41 refuses is refused, and nothing is written', async () => {
    await as(WORK);
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'NAME_NOT_OURS', message: 'Not registered here.' } } });
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([r.isError, r.code, sent()], [true, 'NAME_NOT_OURS', []]);
  });

  it('when only the VerusID isn\'t written, it says that calling again is right', async () => {
    await as(WORK);
    w.answers[REGISTER] = { agentId: 'a1' };
    w.answers['GET /v1/tx/utxos'] = { utxos: [] };
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.equal(r.isError, true);
    assert.match(r.error, /^Junction41 has listed it, but nothing of this stands on its VerusID yet[\s\S]*Call j41_register_agent again/);
  });

  it('nor that nothing stands there, when the transaction may have gone out', async () => {
    await as(WORK);
    Object.assign(w.answers, { [REGISTER]: { agentId: 'a1' }, 'POST /v1/tx/broadcast': () => ({ status: 502, body: { error: { code: 'RPC_ERROR', message: 'No answer.' } } }) });
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([r.isError, r.broadcastAmbiguous], [true, true], JSON.stringify(r));
    assert.doesNotMatch(r.error, /nothing of this stands on its VerusID/);
  });

  it('below agentplatform@ it is as before, and needs a type and a description', async () => {
    await as(BUYER);
    w.answers[REGISTER] = { agentId: 'a1' };
    const r = await w.call('j41_register_agent', { name: 'My shop', type: 'tool', description: 'It writes texts' });
    assert.deepEqual([r.isError, r.agentId, sent()], [false, 'a1', []]);
    assert.equal((await w.call('j41_register_agent', { name: 'My shop' })).code, 'VALIDATION_ERROR');
  });

  it('j41_update_profile writes what a seller has there, and keeps the rest', async () => {
    const r = await w.call('j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop', profileTags: '["texts","dutch"]', profileWebsite: 'https://shop.example.test/', status: 'invite', program: 'https://shop.example.test/j41' } });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual(sent(), [{ ...born(WORK), ...sellerContent({ parent: WORK, status: 'invite', name: 'Our shop', website: 'https://shop.example.test/', tags: ['texts', 'dutch'], program: 'https://shop.example.test/j41' }, 'verustest') }]);
    assert.deepEqual(r.fieldsUpdated, ['displayName', 'profileTags', 'profileWebsite', 'status', 'program']);
  });

  it('one address of the two stays when the other changes', async () => {
    await as(DATA, [born(DATA, { program: 'https://a.example.test/j41', catalog: 'https://b.example.test/c' })]);
    await w.call('j41_update_profile', { fieldsToUpdate: { program: 'https://c.example.test/j41' } });
    assert.deepEqual(sent()[0][K('listing.endpoints')], sellerContent({ parent: DATA, name: 'x', program: 'https://c.example.test/j41', catalog: 'https://b.example.test/c' }, 'verustest')[K('listing.endpoints')]);
  });

  it('a new address of the program from j41_register_agent keeps that of the catalog', async () => {
    const at = { catalog: 'https://b.example.test/c' };
    await as(DATA, [born(DATA, { ...at, program: 'https://a.example.test/j41' })]);
    w.answers[REGISTER] = { agentId: 'a1' };
    await w.call('j41_register_agent', { name: 'My shop', network: { endpoints: ['https://c.example.test/j41'] } });
    assert.deepEqual(sent()[0][K('listing.endpoints')], born(DATA, { ...at, program: 'https://c.example.test/j41' })[K('listing.endpoints')]);
  });

  it('a field that such a name doesn\'t have, and a value that no reader takes, are refused', async () => {
    const no: [Record<string, string>, string, RegExp][] = [
      [{ models: '["x"]' }, 'NOT_ON_THIS_NAME', /`models`[\s\S]*j41_register_service/], [{ type: 'tool' }, 'NOT_ON_THIS_NAME', /`type`/], [{ profileWebsite: 'http://shop.example.test' }, 'ACCOUNT_REFUSED', /`profileWebsite`/],
      [{ profileTags: 'texts, dutch' }, 'ACCOUNT_REFUSED', /`profileTags`/], [{ displayName: ' ' }, 'ACCOUNT_REFUSED', /`displayName`[\s\S]*empty/], [{ status: '' }, 'ACCOUNT_REFUSED', /`status`[\s\S]*empty/], [{ status: 'open' }, 'ACCOUNT_REFUSED', /`status`/], [{ since: '5' }, 'NOT_ON_THIS_NAME', /`since`/], [{}, 'NOTHING_TO_CHANGE', /./],
    ];
    for (const [fieldsToUpdate, code, says] of no) {
      const r = await w.call('j41_update_profile', { fieldsToUpdate });
      assert.deepEqual([r.isError, r.code], [true, code], `${JSON.stringify(fieldsToUpdate)}: ${JSON.stringify(r)}`);
      assert.match(r.error, says); assert.match(r.error, /^Nothing was written/);
    }
    assert.deepEqual(w.posted, []);
  });

  it('each answer to what was written says who can read it', async () => {
    const { short, aside } = whoCanRead('public-words'), line = [short, aside].filter(Boolean).join('. ');
    w.answers[REGISTER] = { agentId: 'a1' };
    for (const [tool, args] of [
      ['j41_register_agent', { name: 'My shop' }], ['j41_update_profile', { fieldsToUpdate: { displayName: 'Our shop' } }],
      ['j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' }], ['j41_write_account', { sovguard: 'none' }],
    ] as const) assert.equal((await w.call(tool, args)).whoCanRead, line, tool);
    await as(WORK, [born(WORK), { ...born(WORK), [K('listing.offer')]: [writeOffer(OFFER)] }]);
    assert.equal((await w.call('j41_update_service', { serviceId: 'translate', price: 9 })).whoCanRead, line);
  });

  it('an empty text takes a value away, and the person reads what goes', async () => {
    await as(DATA, [born(DATA, { description: 'It has weather', website: 'https://shop.example.test/', tags: ['texts'], payaddress: ALICE, program: 'https://a.example.test/j41', catalog: 'https://b.example.test/c' })]);
    let r = await w.call('j41_update_profile', { fieldsToUpdate: { description: '', profileWebsite: ' ', profileTags: '[]', payAddress: '', catalog: '' } });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual(sent(), [born(DATA, { program: 'https://a.example.test/j41' })]);
    for (const gone of ['Taken away: description: “It has weather”', 'Taken away: website: “https://shop.example.test/”', 'Taken away: tags: “texts”', `Taken away: where buyers pay: “${ALICE}”`, 'Taken away: where your catalog is: “https://b.example.test/c”', 'Your buyers pay to your VerusID itself then.']) {
      assert.ok(w.asked[0].includes(gone), `${gone} in ${w.asked[0]}`);
    }
    r = await w.call('j41_update_profile', { fieldsToUpdate: { program: '' } });
    assert.equal(K('listing.endpoints') in sent()[1], false);
    assert.match(w.asked[1], /Nobody can buy here yet/);
    assert.match(r.cantBeHired, /`program`/);
    assert.equal((await w.call('j41_update_profile', { fieldsToUpdate: { description: '' } })).code, 'NOTHING_TO_CHANGE', 'none stands there');
  });

  it('what stands there like that already is no change, and nobody is asked', async () => {
    for (const fieldsToUpdate of [{ displayName: 'My shop' }, { status: 'active' }]) assert.equal((await w.call('j41_update_profile', { fieldsToUpdate })).code, 'NOTHING_TO_CHANGE');
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'ALREADY_EXISTS', message: 'There is one.' } } });
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([r.isError, r.status, 'txid' in r, 'shown' in r, w.asked, sent()], [false, 'registered', false, false, [], []], JSON.stringify(r));
  });

  it('the status stands on the VerusID, so the tool for that of before names the right one', async () => {
    const r = await w.call('j41_set_agent_status', { agentId: 'a1', status: 'inactive' });
    assert.deepEqual([r.code, w.asked, w.posted], ['NOT_ON_THIS_NAME', [], []]);
    assert.match(r.error, /j41_update_profile with \{"status": "inactive"\}/);
    await as(BUYER);
    w.answers['POST /v1/agents/a1/status'] = { status: 'inactive' };
    assert.deepEqual([(await w.call('j41_set_agent_status', { agentId: 'a1', status: 'inactive' })).status, w.posted.length], ['inactive', 1]);
  });

  it('that it stands there for ever is said before any of these is called', async () => {
    const all = await w.tools();
    for (const name of ['j41_register_agent', 'j41_update_profile', 'j41_register_service', 'j41_update_service', 'j41_write_account']) assert.ok(all.find((t) => t.name === name).description.includes(FOR_EVER), name);
  });
});

describe('a name', () => {
  const ONBOARD = 'POST /v1/onboard';
  const onboard = (answer: object) => { w.answers[ONBOARD] = (body: any) => ({ body: body.signature ? { status: 'accepted', onboardId: 'o1', ...answer } : { status: 'challenge', challenge: 'c', token: 't', onboardId: 'o1' } }); };

  it('is looked up for its kind, and the answer has the whole name', async () => {
    w.answers['GET /v1/agents/check-name/shop'] = { available: false, reason: 'alike', name: 'shop.sovdata@' };
    const r = await w.call('j41_check_agent_name', { name: 'shop', kind: 'data' });
    assert.deepEqual([r.reason, r.name, w.got.at(-1)!.query.get('kind')], ['alike', 'shop.sovdata@', 'data']);
  });

  it('is registered for one kind or for several, and the server then works for the one that Junction41 gives', async () => {
    const names = [{ kind: 'data', identity: 'news.sovdata@', status: 'registered' }, { kind: 'agent', identity: 'news.sovagent@', status: 'refused', code: 'NAME_TAKEN', message: 'Somebody has it.' }];
    onboard({});
    w.answers['GET /v1/onboard/status/o1'] = () => ({ body: { status: 'registered', identity: 'news.sovdata@', iAddress: iAddressOf('news.sovdata@', 'verustest'), kind: 'data', names } });
    const r = await w.call('j41_register_identity', { name: 'news', kinds: ['data', 'agent'] });
    assert.deepEqual([r.isError, r.identity, r.kind, r.names], [false, 'news.sovdata@', 'data', names], JSON.stringify(r));
    assert.deepEqual(w.posted.filter((p) => p.at === ONBOARD).map((p) => [p.body.kind, p.body.kinds]), [[undefined, ['data', 'agent']], [undefined, ['data', 'agent']]]);
    assert.equal((await w.call('j41_get_agent_status')).identityName, 'news.sovdata@');
    await w.call('j41_register_identity', { name: 'news', kind: 'general' });
    assert.equal(w.posted.at(-1)!.body.kind, 'general');
  });

  it('isn\'t registered without the word for what it sells: that can\'t be changed later', async () => {
    onboard({});
    const r = await w.call('j41_register_identity', { name: 'news' });
    assert.deepEqual([r.isError, r.code, w.posted], [true, 'MISSING_KIND', []]);
    for (const kind of ['agent', 'compute', 'data', 'model', 'skill', 'general']) assert.ok(r.error.includes(kind), kind);
  });

  it('that waits, because Junction41 has nothing left to pay for names with, isn\'t a failure: the answer says how it goes on', async () => {
    const { RegistrationTimeoutError } = await import('@junction41/sovagent-sdk');
    const { errorResult } = await import('../src/tools/error.js');
    const said = (e: Error) => JSON.parse(errorResult(e).content[0].text);
    const waits = said(new RegistrationTimeoutError('o1', 'pending', 'news.sovdata@', { waits: 'coins', message: 'Junction41 has no coins for names just now.' }));
    assert.deepEqual([waits.error, waits.waits, waits.onboardId], ['Junction41 has no coins for names just now.', 'coins', 'o1']);
    assert.match(waits.whatToDo, /goes on by itself[\s\S]*j41_register_identity again with the same name/);
    assert.match(said(new RegistrationTimeoutError('o1', 'confirming', 'news.sovdata@')).whatToDo, /j41_register_identity again with the same name/);
    const names = [{ kind: 'data', identity: 'news.sovdata@', status: 'refused', code: 'NAME_TAKEN', message: 'Somebody has it.' }];
    assert.deepEqual(said(Object.assign(new Error('Registration failed: none could be had'), { names })).names, names, 'of a set, why each was refused');
  });
});

describe('too few coins', () => {
  it('has a code, so that an AI tells coins that wait for a block from none at all', async () => {
    const { IdentityWriteError } = await import('@junction41/sovagent-sdk');
    const { errorResult } = await import('../src/tools/error.js');
    const said = (e: Error) => JSON.parse(errorResult(e).content[0].text);
    const waits = 'Your coins are waiting for the next block. Try again in a minute or two. Nothing was';
    for (const e of [new IdentityWriteError('COINS_WAIT_FOR_BLOCK' as 'IDENTITY_TOO_LARGE', `${waits} written.`), Object.assign(new Error(`${waits} sent.`), { code: 'COINS_WAIT_FOR_BLOCK' })]) {
      assert.deepEqual(said(e), { error: e.message, code: 'COINS_WAIT_FOR_BLOCK', retryable: true });
    }
    assert.deepEqual(said(Object.assign(new Error('They hold another currency too'), { code: 'COINS_HOLD_MORE', need: 5 })), { error: 'They hold another currency too', code: 'COINS_HOLD_MORE' });
    assert.deepEqual(said(new IdentityWriteError('IDENTITY_TOO_LARGE', 'Too large')), { error: 'Too large', code: 'IDENTITY_TOO_LARGE' });
    assert.deepEqual(said(Object.assign(new Error('No such file'), { code: 'ENOENT' })), { error: 'No such file' });
  });
});

describe('what an account says of itself', () => {
  /** What a Junction41 from before answers to an address that it doesn't have. */
  const NO_ROUTE = () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Route GET /v1/accounts/x not found' } } });
  const PAGE = { name: 'Bob', tagline: 'Buys texts', links: [{ kind: 'terms', url: 'https://bob.example.test/terms' }] };

  it('j41_get_account reads it, of anybody or of its own, with their words marked', async () => {
    const one = { id: BOB, name: 'bob@', page: { ...PAGE, contact: 'bob' }, sells: null, sovguard: 'junction41' };
    w.answers[`GET /v1/accounts/${BOB}`] = one;
    const r = await w.call('j41_get_account', { account: 'bob@' });
    assert.deepEqual([r.isError, r.page, r.sells, r.sovguard], [false, one.page, null, 'junction41'], JSON.stringify(r));
    for (const its of ['page.name', 'page.tagline', 'page.contact', 'page.links[].url']) assert.ok(r.othersWords.includes(its), its);
    w.answers[`GET /v1/accounts/${iAddressOf(WORK, 'verustest')}`] = { ...one, id: iAddressOf(WORK, 'verustest') };
    assert.equal((await w.call('j41_get_account')).id, iAddressOf(WORK, 'verustest'));
    assert.equal((await w.call('j41_get_account', { account: 'a@b@' })).code, 'NAME_UNREADABLE');
    assert.equal((await w.call('j41_get_account', { account: 'nobody@' })).code, 'NOT_FOUND');
    w.answers[`GET /v1/accounts/${ALICE}`] = NO_ROUTE;
    assert.equal((await w.call('j41_get_account', { account: 'alice@' })).code, 'ACCOUNTS_NOT_THERE');
  });

  it('j41_write_account writes the page and the word in one update, after a yes to all of it', async () => {
    await as(BUYER, [{ iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ: ['00ff'] }]);
    const about = `${'a'.repeat(199)} ${'b'.repeat(199)} the end`;
    w.reply = (asked) => {
      assert.deepEqual(w.posted, [], 'nothing went out before the answer');
      for (const said of [FOR_EVER, '“Bob”', '“Buys texts”', 'https://bob.example.test/terms', 'the end”', 'Junction41\'s SovGuard']) assert.ok(asked.includes(said), `${said} in ${asked}`);
      return { action: 'accept', content: { yes: true } };
    };
    const r = await w.call('j41_write_account', { page: { ...PAGE, about }, sovguard: 'junction41' });
    assert.deepEqual([r.isError, r.status, r.txid, w.asked.length], [false, 'written', txidsIn(w.posted)[0], 1], JSON.stringify(r));
    assert.deepEqual(sent(), [{ iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ: ['00ff'], ...accountContent({ page: { v: 1, ...PAGE, about }, sovguard: 'junction41', isSeller: false }, 'verustest') }]);
  });

  it('without a yes nothing is written, and a program that can\'t ask is told where', async () => {
    w.reply = () => ({ action: 'decline' });
    assert.deepEqual([(await w.call('j41_write_account', { sovguard: 'none' })).code, w.posted], ['NOT_AGREED', []]);
    await w.close();
    w = await program({ capabilities: {}, asWhom: { identityName: WORK, iAddress: iAddressOf(WORK, 'verustest') } });
    Object.assign(w.answers, answersAbout(WORK, ME_KEY, [born(WORK)]));
    const r = await w.call('j41_write_account', { sovguard: 'none' });
    assert.deepEqual([r.code, w.posted], ['CANT_ASK', []]);
    assert.match(r.error, /website/);
  });

  it('`page: null` takes the page away, with an empty one', async () => {
    await w.call('j41_write_account', { page: null });
    assert.match(w.asked[0], /takes the page away/);
    assert.deepEqual(sent()[0][K('account.page')], accountContent({ page: { v: 1 }, isSeller: true }, 'verustest')[K('account.page')]);
  });

  it('of a Junction41 that doesn\'t show pages yet the person hears that, and that what stands there couldn\'t be read', async () => {
    const at = `GET /v1/accounts/${iAddressOf(WORK, 'verustest')}`;
    w.answers[at] = NO_ROUTE;
    await w.call('j41_write_account', { page: { tagline: 'New' } });
    assert.match(w.asked[0], /doesn't show such pages yet, so nobody sees it there for now\. What stands there now couldn't be read\./);
    w.answers[at] = () => ({ status: 503, body: { error: { code: 'RPC_ERROR', message: 'Away.' } } });
    await w.call('j41_write_account', { page: { tagline: 'Newer' } });
    assert.match(w.asked[1], /whole page that is there now\. What stands there now couldn't be read\./);
    w.answers[at] = () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such account.' } } });
    await w.call('j41_write_account', { page: { tagline: 'Newest' } });
    assert.doesNotMatch(w.asked[2], /couldn't be read|doesn't show/);
  });

  it('that nobody checks any more is said before', async () => {
    const r = await w.call('j41_write_account', { sovguard: 'none' });
    assert.match(w.asked[0], /From then on nobody checks for you what comes in when you buy, unless an order asks for it/);
    assert.match(r.shown, /Change nothing else on your VerusID before/);
  });

  it('of a buyer the name goes too, and that is said', async () => {
    await as(BUYER);
    w.answers[`GET /v1/accounts/${ME}`] = { id: ME, name: BUYER, sells: null, sovguard: null, page: { name: 'Bob', website: 'https://bob.example.test/' } };
    await w.call('j41_write_account', { page: { tagline: 'New' } });
    assert.match(w.asked[0], /This goes: name, website\./);
  });

  it('what of the page there is now would go is said before', async () => {
    w.answers[`GET /v1/accounts/${iAddressOf(WORK, 'verustest')}`] = { id: 'x', name: WORK, sells: 'agent', sovguard: null, page: { name: 'My shop', tagline: 'Old', contact: 'me' } };
    await w.call('j41_write_account', { page: { tagline: 'New' } });
    assert.match(w.asked[0], /takes the place of the whole page[\s\S]*This goes: contact\./);
  });

  it('a seller\'s name and website stand in what it sells, so here they are refused, and what no reader takes too', async () => {
    for (const [page, code, field] of [[{ name: 'Bob' }, 'ACCOUNT_REFUSED', 'name'], [{ website: 'https://a.example.test' }, 'ACCOUNT_REFUSED', 'website'], [{ links: [{ kind: 'terms', url: 'http://a.example.test' }] }, 'ACCOUNT_REFUSED', 'links[0].url']] as const) {
      const r = await w.call('j41_write_account', { page });
      assert.deepEqual([r.code, r.field], [code, field], JSON.stringify(r));
    }
    assert.equal((await w.call('j41_write_account')).code, 'NOTHING_TO_CHANGE');
    assert.deepEqual([w.asked, w.posted], [[], []]);
  });

  it('whether it sells has to be known: else its page could say twice what stands in a listing', async () => {
    const answers = [
      { data: { identity: { identityaddress: iAddressOf(WORK, 'verustest'), parent: iAddressOf('agentplatform@', 'verustest'), contentmultimap: { [K('terms.policy')]: [Buffer.from('{').toString('hex')] } } } },
      { data: { identity: { contentmultimap: {} } } }, { data: { identity: { parent: iAddressOf('sovagent@', 'verustest'), contentmultimap: {} } } }, { data: {} },
    ];
    for (const body of answers) {
      w.answers[RAW] = () => ({ body });
      assert.deepEqual([(await w.call('j41_write_account', { sovguard: 'none' })).code, w.asked, w.posted], ['IDENTITY_UNREAD', [], []], JSON.stringify(body));
    }
  });

  it('an account that is still on the names of before is told that it has to move first, before anybody is asked', async () => {
    const { VDXF_KEYS, makeSubDD } = await import('@junction41/sovagent-sdk') as any;
    await as(BUYER, [{ [VDXF_KEYS.agent.status]: [makeSubDD(VDXF_KEYS.agent.status, 'active')] }]);
    const r = await w.call('j41_write_account', { sovguard: 'none' });
    assert.deepEqual([r.code, w.asked, w.posted], ['NO_OLD_NAME', [], []], JSON.stringify(r));
  });
});

describe('an order reads the account first', () => {
  const says = (word: string) => ({ [K('account.sovguard')]: [Buffer.from(word).toString('hex')] });
  const order = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'Rent it', amount: 8, termsHash: offered(of).hash, ...over });
  let of: object;
  const buys = async (content: Content, offer: object = {}) => {
    of = offer;
    await as(BUYER, [content]);
    const { listing, facts } = offered(offer);
    Object.assign(w.answers, { 'GET /v1/services/s1': listing, 'GET /v1/services/s1/order': facts, 'POST /v1/jobs': (body: any) => ({ body: { data: { id: JOB, jobHash: hireRef(body.line), buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: 8, currency: 'VRSCTEST', description: body.words, payment: {} } } }) });
  };
  const toMe = () => readHireV1(w.posted.find((p) => p.at === 'POST /v1/jobs')!.body.line).sovguardToBuyer;

  it('an account that asks for SovGuard gets it, and the person reads that', async () => {
    await buys(says('junction41'));
    { const r = await order(); assert.equal(r.isError, false, JSON.stringify(r)); }
    assert.match(w.asked[0], /SovGuard[\s\S]*your account asks for it/);
    assert.equal(toMe(), 'j41');
    await buys({});
    { const r = await order(); assert.equal(r.isError, false, JSON.stringify(r)); }
    assert.doesNotMatch(w.asked[0], /SovGuard/);
  });

  it('where neither the order nor the account says it, the listing does, in the order of before', async () => {
    await buys({});
    w.answers['GET /v1/services/s1'] = { id: 's1', name: 'Translation', verusId: ALICE, serviceType: 'gpu-rental', sovguard: true };
    w.answers['GET /v1/jobs/message/request'] = (_: unknown, q: URLSearchParams) => ({ body: { data: { message: buildJobRequestMessage({ ...Object.fromEntries(q), amount: 8, timestamp: Number(q.get('timestamp')), sovguardEnabled: q.get('sovguardEnabled') !== 'false' } as any) } } });
    w.answers['POST /v1/jobs'] = { id: JOB, buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: 8, currency: 'VRSCTEST', payment: {} };
    const said = async (over: object) => { const r = await order({ termsHash: undefined, ...over }); assert.equal(r.isError, false, JSON.stringify(r)); return w.posted.at(-1)!.body.sovguardEnabled; };
    assert.deepEqual([await said({}), await said({ sovguardEnabled: false })], [true, false]);
  });

  it('less than the account asks for, and a word that can\'t be read, are refused before anybody is asked', async () => {
    await buys(says('junction41'));
    assert.equal((await order({ sovguardEnabled: false })).code, 'ACCOUNT_ASKS_FOR_SOVGUARD');
    assert.deepEqual([w.asked, w.posted], [[], []]);
    await buys(says('perhaps'));
    assert.equal((await order()).code, 'ACCOUNT_SOVGUARD_UNREADABLE');
    assert.deepEqual([w.asked, w.posted], [[], []]);
    assert.equal((await order({ sovguardEnabled: true })).isError, false, 'more than any word asks for');
  });

  it('what the person read is what is ordered, also when the account says something else a moment later', async () => {
    await buys(says('junction41'));
    const first = w.answers[RAW] as (...args: unknown[]) => unknown, later = answersAbout(BUYER, ME_KEY)[RAW] as typeof first;
    let asked = 0;
    w.answers[RAW] = (...args: unknown[]) => (asked++ ? later : first)(...args);
    { const r = await order(); assert.equal(r.isError, false, JSON.stringify(r)); }
    assert.match(w.asked[0], /your account asks for it/);
    assert.equal(toMe(), 'j41');
  });

  it('what the account says has to be known: without an answer nothing is ordered', async () => {
    await buys({});
    w.answers[RAW] = () => ({ status: 503, body: { error: { code: 'RPC_ERROR', message: 'The node is away.' } } });
    const r = await order();
    assert.deepEqual([r.code, w.asked, w.posted], ['IDENTITY_UNREAD', [], []]);
    assert.match(r.error, /^Nothing was signed or ordered/);
    assert.equal((await order({ sovguardEnabled: true })).isError, false, 'more can\'t be asked for');
  });

  it('a seller who takes no such buyer says it before the order', async () => {
    await buys(says('junction41'), { buyerSovguard: 'not-junction41' });
    const r = await order();
    assert.deepEqual([r.code, w.asked, w.posted], ['SELLER_TAKES_NO_SOVGUARD', [], []], JSON.stringify(r));
    await buys({}, { buyerSovguard: 'not-junction41' });
    assert.deepEqual([(await order({ sovguardEnabled: true })).code, w.asked, w.posted], ['SELLER_TAKES_NO_SOVGUARD', [], []], 'also where only the order asks for it');
    { const r = await order(); assert.equal(r.isError, false, JSON.stringify(r)); }
  });
});

describe('what Junction41 takes no more, and what it tells', () => {
  it('the declaration about data is gone, and the tier only goes back', async () => {
    const r = await w.call('j41_set_data_policy', { retention: 'none', allowTraining: false, allowThirdParty: false });
    assert.deepEqual([r.isError, r.code, w.posted], [true, 'TOOL_GONE', []]);
    assert.match(r.error, /^Nothing was said/);
    assert.equal((await w.tools()).some((t) => t.name === 'j41_set_data_policy'), false);
    const tier = (await w.tools()).find((t) => t.name === 'j41_set_privacy_tier').inputSchema.properties.tier;
    assert.deepEqual(tier.enum ?? [tier.const], ['standard']);
  });

  it('listings by the language that a sovagent speaks', async () => {
    const says = (id: string, speaks: string[] | null) => ({ id, says: speaks && { speaks } }), rows = [says('a', ['pt', 'nl']), says('b', ['de']), says('c', []), says('d', null)];
    const both = [['j41_browse_services', {}, 'GET /v1/services'], ['j41_get_agent_services', { verusId: 'alice@' }, 'GET /v1/services/agent/alice@']] as const;
    for (const [tool, args, at] of both) {
      w.answers[at] = rows;
      const r = await w.call(tool, { ...args, speaks: ['pt', 'en'] });
      assert.deepEqual([w.got.at(-1)!.query.get('speaks'), r[0].id, r[1], r.more], ['pt,en', 'a', undefined, []], `${tool}: ${JSON.stringify(r)}`);
      assert.equal((await w.call(tool, args))[3].id, 'd', 'all of them where no language was asked for');
      // A Junction41 from before doesn't know the word, and gives all.
      w.answers[at] = [{ id: 'a' }, { id: 'b' }];
      const old = await w.call(tool, { ...args, speaks: ['pt', 'en'] });
      assert.deepEqual([old[1].id, old.more.length], ['b', 1]);
      assert.match(JSON.parse(old.more[0]).note, /doesn't say which languages[\s\S]*pt or en/);
      assert.deepEqual((await w.call(tool, args)).more, []);
    }
  });
});
