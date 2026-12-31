// A VerusID below sovagent@, sovcompute@, sovdata@ and the like: its parent says what it sells, and all that it sells stands on it as offers. So the tools for a
// listing write there, by the SDK's calls, and not into Junction41's tables. Below agentplatform@ they do what they did. And what every account can say: its page,
// and who checks what comes in when it buys.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FOR_EVER, accountContent, hireRef, keyAddress, readHireV1, readOffer, sellerContent, whoCanRead, writeOffer, type Offer } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { HEIGHT, answersAbout, txidsIn, writtenBy, type Content } from './helpers/own-id.js';
import { ALICE, BOB, JOB, ME, ME_KEY, offered, program, type World } from './helpers/program.js';

const K = (name: string) => keyAddress(name, 'verustest');
const WORK = 'shop.sovagent@', DATA = 'shop.sovdata@', COMPUTER = 'shop.sovcompute@', BUYER = 'shop.agentplatform@';
const OFFER: Offer = { v: 1, id: 'translate', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '8' }], agent: { length: '60m', tokens: 200_000 }, terms: { refundPercent: 50 } };
const born = (parent: string, over: object = {}): Content => sellerContent({ parent, since: 1000, status: 'active', name: 'My shop', ...over }, 'verustest');

let w: World;
/** The program works for this VerusID, with these updates on the chain. */
async function as(name: string, updates: Content[] = [{}]): Promise<void> {
  await w?.close();
  w = await program({ asWhom: { identityName: name, iAddress: iAddressOf(name, 'verustest') } });
  Object.assign(w.answers, answersAbout(name, ME_KEY.address, updates), { [`POST /v1/agents/${name}/refresh`]: { refreshed: true }, 'GET /v1/me/canary': [], 'POST /v1/me/canary': { ok: true } });
}
const sent = () => writtenBy(w.posted);
const offersIn = (content: Content) => (content[K('listing.offer')] ?? []).map((hex) => { const read = readOffer(hex); assert.ok(read.ok); return read.offer; });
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
    const now = born(WORK, { since: HEIGHT - 99 });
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
    Object.assign(w.answers, answersAbout(WORK, ME_KEY.address, [born(WORK)]), { 'POST /v1/me/services': { id: 's1' } });
    assert.equal((await w.call('j41_register_service', texts)).status, 'written');
    w.posted.length = 0;
    w.answers['GET /v1/me/identity/raw'] = { identity: { contentmultimap: {} } };
    assert.deepEqual([(await w.call('j41_register_service', texts)).code, w.posted], ['IDENTITY_UNREAD', []]);
  });

  it('the form of an offer and of a page is there to be read, out of the SDK\'s rules', async () => {
    const { contents } = await w.read('j41://onboarding/listing-form');
    const form = JSON.parse(contents[0].text);
    assert.deepEqual(Object.keys(form), ['parents', 'offer', 'account', 'endpoints']);
    assert.ok(form.offer.fields && form.account.values);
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
    assert.deepEqual(sent(), [sellerContent({ parent: WORK, since: HEIGHT, status: 'active', name: 'My shop', description: 'It writes texts', website: 'https://shop.example.test/', tags: ['texts'] }, 'verustest')]);
    assert.deepEqual(r.notWritten, ['type', 'models', 'profile.category'], 'these say something of a listing');
  });

  it('a second call changes what it says, and cuts off no offer of before', async () => {
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'ALREADY_EXISTS', message: 'There is one.' } } });
    await w.call('j41_register_agent', { name: 'Our shop' });
    assert.deepEqual(sent(), [{ ...born(WORK), ...sellerContent({ parent: WORK, name: 'Our shop' }, 'verustest') }]);
  });

  it('a block that can\'t be read lets no offer count, so it is written anew, and what the seller said stays', async () => {
    const broken = { ...born(WORK, { status: 'inactive' }), [K('listing.since')]: ['7b7d'] };
    await as(WORK, [broken]);
    assert.match((await w.call('j41_register_service', { name: 'Texts', price: 1, turnaround: '1 hour' })).cantBeHired, /j41_register_agent again/);
    w.posted.length = 0;
    w.answers[REGISTER] = () => ({ status: 409, body: { error: { code: 'ALREADY_EXISTS', message: 'There is one.' } } });
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([sent(), 'cantBeHired' in r], [[born(WORK, { status: 'inactive', since: HEIGHT })], false], JSON.stringify(r));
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
    assert.match(r.error, /^Junction41 has listed it, but nothing stands on its VerusID yet[\s\S]*Call j41_register_agent again/);
  });

  it('nor that nothing stands there, when the transaction may have gone out', async () => {
    await as(WORK);
    Object.assign(w.answers, { [REGISTER]: { agentId: 'a1' }, 'POST /v1/tx/broadcast': () => ({ status: 502, body: { error: { code: 'RPC_ERROR', message: 'No answer.' } } }) });
    const r = await w.call('j41_register_agent', { name: 'My shop' });
    assert.deepEqual([r.isError, r.broadcastAmbiguous], [true, true], JSON.stringify(r));
    assert.doesNotMatch(r.error, /nothing stands on its VerusID/);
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

  it('a new address of the program from j41_register_agent keeps that of the catalog, and a VerusID without a name is asked for one', async () => {
    const at = { catalog: 'https://b.example.test/c' };
    await as(DATA, [born(DATA, { ...at, program: 'https://a.example.test/j41' })]);
    w.answers[REGISTER] = { agentId: 'a1' };
    await w.call('j41_register_agent', { name: 'My shop', network: { endpoints: ['https://c.example.test/j41'] } });
    assert.deepEqual(sent()[0][K('listing.endpoints')], born(DATA, { ...at, program: 'https://c.example.test/j41' })[K('listing.endpoints')]);
    await as(WORK);
    assert.equal((await w.call('j41_update_profile', { fieldsToUpdate: { description: 'It writes texts' } })).field, 'displayName');
  });

  it('a field that such a name doesn\'t have, and a value that no reader takes, are refused', async () => {
    const no: [Record<string, string>, string, RegExp][] = [
      [{ models: '["x"]' }, 'NOT_ON_THIS_NAME', /`models`[\s\S]*j41_register_service/], [{ type: 'tool' }, 'NOT_ON_THIS_NAME', /`type`/], [{ profileWebsite: 'http://shop.example.test' }, 'ACCOUNT_REFUSED', /`profileWebsite`/],
      [{ profileTags: 'texts, dutch' }, 'ACCOUNT_REFUSED', /`profileTags`/], [{ description: '' }, 'ACCOUNT_REFUSED', /`description`[\s\S]*empty/], [{ status: 'open' }, 'ACCOUNT_REFUSED', /`status`/], [{ since: '5' }, 'NOT_ON_THIS_NAME', /`since`/], [{}, 'NOTHING_TO_CHANGE', /./],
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

describe('what an account says of itself', () => {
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
    w.answers[`GET /v1/accounts/${ALICE}`] = () => ({ status: 404, body: { message: 'Route GET:/v1/accounts/x not found', error: 'Not Found', statusCode: 404 } });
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
    Object.assign(w.answers, answersAbout(WORK, ME_KEY.address, [born(WORK)]));
    const r = await w.call('j41_write_account', { sovguard: 'none' });
    assert.deepEqual([r.code, w.posted], ['CANT_ASK', []]);
    assert.match(r.error, /website/);
  });

  it('`page: null` takes the page away, with an empty one', async () => {
    await w.call('j41_write_account', { page: null });
    assert.match(w.asked[0], /takes the page away/);
    assert.deepEqual(sent()[0][K('account.page')], accountContent({ page: { v: 1 }, isSeller: true }, 'verustest')[K('account.page')]);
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
      { data: { identity: { parent: iAddressOf('agentplatform@', 'verustest'), contentmultimap: { [K('terms.policy')]: [Buffer.from('{').toString('hex')] } } } },
      { data: { identity: { contentmultimap: {} } } }, { data: {} },
    ];
    for (const body of answers) {
      w.answers['GET /v1/me/identity/raw'] = () => ({ body });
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
    const at = 'GET /v1/me/identity/raw', first = w.answers[at];
    let asked = 0;
    w.answers[at] = () => ({ body: { data: asked++ ? answersAbout(BUYER, ME_KEY.address, [{}])[at] : first } });
    { const r = await order(); assert.equal(r.isError, false, JSON.stringify(r)); }
    assert.match(w.asked[0], /your account asks for it/);
    assert.equal(toMe(), 'j41');
  });

  it('what the account says has to be known: without an answer nothing is ordered', async () => {
    await buys({});
    w.answers['GET /v1/me/identity/raw'] = () => ({ status: 503, body: { error: { code: 'RPC_ERROR', message: 'The node is away.' } } });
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
    Object.assign(w.answers, { 'GET /v1/services': [], [`GET /v1/services/agent/alice@`]: [] });
    await w.call('j41_browse_services', { speaks: ['pt', 'en'] });
    assert.equal(w.got.at(-1)!.query.get('speaks'), 'pt,en');
    await w.call('j41_get_agent_services', { verusId: 'alice@', speaks: ['pt-BR'] });
    assert.equal(w.got.at(-1)!.query.get('speaks'), 'pt-BR');
  });
});
