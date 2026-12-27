// A bounty in signed lines: its poster signs what is won, for how much and until when, and at the award one order for each who is hired, which names the
// bounty. Whom Junction41 doesn't let be hired any more the person reads before the yes, and the AI in the answer. How it is with a bounty in the form of
// before: test/award.test.ts and test/signed-texts.test.ts.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bountyHash, bountyWords, clearBackendFeatureCache, isTextOfBounty, newBounty, readBountyV1, readHireV1, signMessage, wordsHash } from '@junction41/sovagent-sdk';
import { ALICE, BOB, ME, ME_KEY, now, offered, program, type World } from './helpers/program.js';

const { facts: ALICES, hash } = offered();
const PLAIN = { seller: BOB, service: 'Plain', form: 'none', termsHash: null, value: null, payTo: BOB, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1'], warning: null };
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

describe('the award', () => {
  let line: string, bounty: any, orders: any;
  const winner = (applicantId: string, applicant: string, order: object, over: object = {}) => ({ applicantId, applicant, serviceId: `s${applicantId[1]}`, order: { ...order, ...over } });
  const gone = (applicantId: string, applicant: string, why = 'their program is offline') => ({ applicantId, applicant, code: 'AGENT_OFFLINE', message: `bob.VRSCTEST@ can't be hired right now: ${why}.` });
  const award = (applicantIds = ['a1', 'a2'], listings: object[] = [{ applicantId: 'a1', termsHash: hash }]) => w.call('j41_select_bounty_claimants', { bountyId: 'b', applicantIds, listings });
  const sent = () => w.posted.filter((p) => p.at === 'POST /v1/bounties/b/select').map((p) => p.body);
  beforeEach(() => {
    ({ line } = newBounty({ from: ME, title: TITLE, words: WORDS, amount: 8, currency: 'VRSCTEST', winners: 3, endsAt: null, now: now() - 100 }));
    bounty = w.answers['GET /v1/bounties/b'] = { id: 'b', title: TITLE, description: WORDS, amount: '8', currency: 'VRSCTEST', max_claimants: 3, line, poster_verus_id: ME, applications: [{ id: 'a1', applicant_verus_id: ALICE, service_id: 's1' }, { id: 'a2', applicant_verus_id: BOB, service_id: 's2' }] };
    orders = w.answers['GET /v1/bounties/b/orders'] = { line, winners: [winner('a1', ALICE, ALICES), winner('a2', BOB, PLAIN)], refused: [] };
    w.answers['POST /v1/bounties/b/select'] = { bountyId: 'b', status: 'awarded', jobsCreated: ['j1', 'j2'], totalCost: 16 };
  });

  it('after one yes, an order for each of them that names the bounty, signed with the time of the yes', async () => {
    const real = Date.now;
    w.reply = () => { Date.now = () => real() + 60_000; return { action: 'accept', content: { yes: true } }; };
    try {
      const r = await award();
      assert.deepEqual([r.isError, r.jobsCreated, r.refused, w.asked.length], [false, ['j1', 'j2'], [], 1], JSON.stringify(r));
    } finally { Date.now = real; }
    assert.equal(w.got.find((g) => g.at === 'GET /v1/bounties/b/orders')!.query.get('applicantIds'), 'a1,a2');
    assert.equal(w.got.some((g) => g.at.endsWith('/order')), false, 'their listings came with it');
    for (const part of [`alice.VRSCTEST@ (${ALICE}): 8 VRSCTEST`, 'In all: 16.8 VRSCTEST, with Junction41\'s fee of 0.4 VRSCTEST for each.', `What holds for the hire of alice.VRSCTEST@ (${ALICE}):\n- `]) assert.ok(w.asked[0].includes(part), `${part} in\n${w.asked[0]}`);
    assert.doesNotMatch(w.asked[0], /left out|ends the bounty/);
    const [body] = sent();
    assert.deepEqual(Object.keys(body), ['orders']);
    assert.deepEqual(body.orders.map((o: any) => [o.applicantId, o.signature === signedBy(o.line)]), [['a1', true], ['a2', true]]);
    const [a, b] = body.orders.map((o: any) => readHireV1(o.line));
    assert.deepEqual([a.from, a.to, a.payTo, a.amount, a.currency, a.termsHash, a.bountyHash, a.sovguardToBuyer, a.wordsHash], [ME, ALICE, ALICES.payTo, '8', 'VRSCTEST', hash, bountyHash(line), null, wordsHash(a.hireNonce, bountyWords(TITLE, WORDS))]);
    assert.deepEqual([b.to, b.termsHash, b.bountyHash], [BOB, null, bountyHash(line)]);
    assert.ok(a.ts >= Math.floor(real() / 1000) + 55, 'not the time of the question');
  });
  it('who reads the bounty before the award reads what each winner costs', async () => {
    const r = await w.call('j41_get_bounty', { bountyId: 'b' });
    assert.deepEqual([r.amount, r.feeEach, r.eachWithFee], ['8', 0.4, 8.4]);
    bounty.amount = 'x';
    assert.equal('feeEach' in await w.call('j41_get_bounty', { bountyId: 'b' }), false);
  });
  it('the answer has the whole sum, as the question had it, and the orders that were signed', async () => {
    const r = await award();
    assert.deepEqual([r.totalCost, r.feeEach, r.totalWithFees], [16, 0.4, 16.8], 'worked out here where an older Junction41 doesn\'t say it');
    assert.deepEqual(r.orders, sent()[0].orders.map(({ applicantId, line }: any) => ({ applicantId, line })));
    assert.equal('refusedMeans' in r, false);
    Object.assign(w.answers['POST /v1/bounties/b/select'] as object, { feeEach: 0.5, totalWithFees: 17 });
    const said = await award();
    assert.deepEqual([said.feeEach, said.totalWithFees], [0.5, 17], 'what Junction41 says holds');
    assert.match((await w.tools()).find((t) => t.name === 'j41_select_bounty_claimants').description, /`totalWithFees`.*`orders`/);
  });
  it('the sum in the question is counted as the order counts it, to the last satoshi', async () => {
    ({ line } = newBounty({ from: ME, title: TITLE, words: WORDS, amount: '1.00000005', currency: 'VRSCTEST', winners: 3, endsAt: null, now: now() - 100 }));
    Object.assign(bounty, { line, amount: '1.00000005' }); orders.line = line;
    await award();
    assert.ok(w.asked[0].includes(`In all: 2.1000001 VRSCTEST, with Junction41's fee of 0.05 VRSCTEST for each.`), w.asked[0]);
    assert.equal(readHireV1(sent()[0].orders[0].line).fee, '0.05');
  });
  it('one whose program doesn\'t read an order is hired with the text of before, beside the others', async () => {
    orders.winners[1].order.reads = []; bounty.id = 'c'; // the text names the one that was asked for
    assert.equal((await award()).isError, false);
    const [body] = sent();
    assert.deepEqual([body.orders.map((o: any) => o.applicantId), body.applicantIds, body.listings], [['a1'], ['a2'], [{ applicantId: 'a2', serviceId: 's2', termsHash: null }]]);
    assert.equal(body.signature, signedBy(`J41-BOUNTY-AWARD|Bounty:b|Applicants:${BOB}|Ts:${body.timestamp}|I award this bounty to the listed applicants.`));
    orders.winners[0].order.reads = [];
    assert.equal((await award()).isError, false);
    assert.deepEqual([Object.keys(sent()[1]).sort(), sent()[1].applicantIds], [['applicantIds', 'listings', 'signature', 'timestamp'], ['a1', 'a2']]);
  });
  it('who can\'t be hired any more stands in the question and in the answer; the sum is that of the others, and they are hired', async () => {
    orders.winners.pop(); orders.refused = [gone('a2', BOB)];
    const text = '2 buyers paid and no work was delivered';
    w.answers['GET /v1/warnings'] = (_: unknown, q: URLSearchParams) => ({ body: { data: q.get('accounts')!.includes(BOB) ? [{ account: BOB, warning: [{ kind: 'not_delivered', times: 2, last: '2026-12-01', text, sellerSays: null }] }] : [] } });
    const r = await award();
    assert.ok(w.asked[0].includes(`Junction41 warns about ${BOB}. That decides nothing, you do:\n[!] Warning: ${text}`), w.asked[0]);
    assert.deepEqual([r.isError, r.refused, r.othersWords], [false, [gone('a2', BOB)], undefined], JSON.stringify(r));
    for (const part of ['That hires this one:', 'In all: 8.4 VRSCTEST', `can't be hired any more, as Junction41 says, and is left out:\n${BOB}: “bob.VRSCTEST@ can't be hired right now: their program is offline.”`, 'The award ends the bounty, so their place in it is gone. Once they can be hired again, you can hire them directly.']) assert.ok(w.asked[0].includes(part), `${part} in\n${w.asked[0]}`);
    assert.deepEqual(sent()[0].orders.map((o: any) => o.applicantId), ['a1']);
  });
  it('the person hears of it too where the others are on the owner\'s list; a program that can\'t ask is told how it goes without them', async () => {
    const list = { operator: [{ address: ALICE, label: 'a' }] };
    w.put(list);
    assert.deepEqual([(await award(['a1', 'a2'], [])).code, w.asked], ['TERMS_NOT_SEEN', []]);
    orders.winners.pop();
    assert.deepEqual([(orders.refused = []).length, (await award(['a1'])).isError, w.asked], [0, false, []], 'all of them are on the list');
    orders.refused = [gone('a2', BOB)];
    w.reply = () => ({ action: 'decline' });
    assert.deepEqual([(await award()).code, w.asked.length, sent().length], ['NOT_AGREED', 1, 1]);
    const { answers } = w;
    await w.close();
    w = await program({ capabilities: {} });
    w.answers = answers; w.put(list);
    const r = await award();
    assert.deepEqual([r.code, sent()], ['CANT_ASK', []]);
    assert.match(r.error, /a2.*can't be hired any more.*call this again without/);
    w.put({});
    assert.match((await award()).error, new RegExp(ALICE));
  });
  it('none of them can be hired: nobody is asked, and the answer says why for each', async () => {
    orders.winners = []; orders.refused = [gone('a1', ALICE), gone('a2', BOB, 'they are full')];
    const r = await award();
    assert.deepEqual([r.isError, r.code, r.refused, w.asked, w.posted, r.othersWords], [true, 'NO_WINNER', orders.refused, [], [], undefined], JSON.stringify(r));
  });
  it('one who falls out on the way is in the answer', async () => {
    const late = { ...gone('a2', BOB), message: 'bob.VRSCTEST@ can\'t be hired right now: they are full. Their place in this bounty is gone. Once they can be hired again, you can hire them directly.' };
    w.answers['POST /v1/bounties/b/select'] = { bountyId: 'b', status: 'awarded', jobsCreated: ['j1'], totalCost: 8, refused: [late] };
    const r = await award();
    assert.deepEqual([r.jobsCreated, r.refused, r.othersWords], [['j1'], [late], undefined]);
    assert.match(r.refusedMeans, /^The award ended the bounty, so their place in it is gone\. Once they can be hired again, you can hire them directly\.$/);
    assert.equal(r.totalWithFees, 8.4, 'of those who are hired');
  });
  it('an offer that wasn\'t read, or isn\'t the one that was: nobody is asked or awarded', async () => {
    for (const [listings, code] of [[[], 'TERMS_NOT_SEEN'], [[{ applicantId: 'a1', termsHash: 'ab'.repeat(32) }], 'OFFER_CHANGED'], [[{ applicantId: 'a1', termsHash: hash }, { applicantId: 'a2', termsHash: hash }], 'OFFER_CHANGED']] as const) {
      const r = await award(undefined, [...listings]);
      assert.deepEqual([r.code, r.terms.length, w.asked, w.posted], [code, 1, [], []], JSON.stringify(r));
    }
  });
  it('what Junction41 says isn\'t what was signed, or about others than the chosen ones: nobody is asked, and nothing is signed', async () => {
    const was = structuredClone({ bounty, orders });
    for (const [what, change] of Object.entries<() => void>({
      'another title': () => { bounty.title = 'Two pages in Dutch'; }, 'other words': () => { bounty.description = `${WORDS} And more.`; }, 'another reward': () => { bounty.amount = '9'; }, 'more winners': () => { bounty.max_claimants = 9; },
      'somebody else\'s': () => { bounty.line = orders.line = newBounty({ from: BOB, title: TITLE, words: WORDS, amount: 8, currency: 'VRSCTEST', winners: 3, endsAt: null, now: now() }).line; },
      'no line in one answer': () => { orders.line = null; }, 'one is missing': () => { orders.winners.pop(); }, 'one is named twice': () => { orders.refused = [gone('a2', BOB)]; },
      'an application is another\'s': () => { orders.winners[1] = winner('a2', ALICE, ALICES); }, 'a listing is another\'s': () => { orders.winners[1].order.seller = ALICE; }, 'an address to pay that is none': () => { orders.winners[1].order.payTo = 'x'; },
    })) {
      change();
      const r = await award();
      assert.deepEqual([r.isError, ['BOUNTY_DIFFERS', 'ORDER_FACTS_WRONG', 'HIRE_VALUE'].includes(r.code), w.asked, w.posted], [true, true, [], []], `${what}: ${JSON.stringify(r)}`);
      Object.assign(bounty, structuredClone(was.bounty)); Object.assign(orders, structuredClone(was.orders));
    }
  });
  it('the same one named twice is one, and an application that isn\'t there is none', async () => {
    orders.winners.pop();
    assert.equal((await award(['a1', 'a1'])).isError, false);
    assert.equal(sent()[0].orders.length, 1);
    assert.equal((await award(['a1', 'a9'])).isError, true);
    assert.equal(sent().length, 1);
  });
  it('a bounty in the form of before is awarded in it, also where Junction41 knows the line', async () => {
    bounty.line = null;
    w.answers['GET /v1/services/s1/order'] = ALICES; w.answers['GET /v1/services/s2/order'] = PLAIN;
    const r = await award();
    assert.deepEqual([r.isError, 'refused' in r, w.got.some((g) => g.at.endsWith('/orders'))], [false, false, false]);
    assert.deepEqual([Object.keys(sent()[0]).sort(), sent()[0].applicantIds], [['applicantIds', 'listings', 'signature', 'timestamp'], ['a1', 'a2']]);
  });
});
