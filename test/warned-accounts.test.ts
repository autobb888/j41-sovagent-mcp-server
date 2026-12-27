// An account that is known for something bad carries Junction41's warning wherever a tool names it: in every answer, in a refusal, and in every question to the
// person. Junction41 is asked once for all accounts of an answer.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { hireRef } from '@junction41/sovagent-sdk';
import { iAddressOf } from '../src/names.js';
import { ALICE, BOB, FEE, JOB, ME, offered, program, type World } from './helpers/program.js';

const PAID = { kind: 'not_delivered', times: 2, last: '2026-12-01T00:00:00.000Z', text: '2 buyers paid and no work was delivered, the last on 1 December', sellerSays: 'Sorry.' };
const WRONG = { kind: 'complaints_wrong', times: 6, last: '2026-12-02T00:00:00.000Z', text: '6 of 7 complaints of this account were wrong', sellerSays: null };
const MARK = `[!] Warning: ${PAID.text}`, MARK_B = `[!] Warning: ${WRONG.text}`;
const NOT_READ = /couldn't be read[^]*Don't say that there are none/;
const older = () => ({ status: 404, body: { message: 'Route GET:/v1/warnings not found', error: 'Not Found', statusCode: 404 } });

let w: World;
const asked = () => w.got.filter((g) => g.at === 'GET /v1/warnings').map((g) => g.query.get('accounts')!.split(','));
/** What Junction41 warns about, as it answers: only those that have one, of those that it is asked for. */
const warns = (all: Record<string, object[]>) => { w.answers['GET /v1/warnings'] = (_: unknown, q: URLSearchParams) => ({ body: { data: q.get('accounts')!.split(',').filter((a) => all[a]).map((account) => ({ account, warning: all[account] })) } }); };
const partOf = (r: any) => { const t = r.more.find((x: string) => x.startsWith('{"warnings"')); return t && JSON.parse(t); };
const job = (over: object = {}) => ({ id: JOB, jobHash: 'ab'.repeat(32), status: 'requested', buyerVerusId: BOB, sellerVerusId: ME, amount: 8, currency: 'VRSCTEST', description: 'x', ...over });

beforeEach(async () => { w = await program(); warns({ [ALICE]: [PAID], [BOB]: [WRONG] }); });
afterEach(() => w.close());

describe('an answer that names accounts', () => {
  it('has the warning about each, on both sides of a hire, and asks once; one\'s own account isn\'t asked for', async () => {
    w.answers['GET /v1/me/jobs'] = () => ({ body: { data: [job(), job({ buyerVerusId: ME, sellerVerusId: ALICE }), job({ buyerVerusId: ME, sellerVerusId: ALICE })], meta: {} } });
    const r = await w.call('j41_list_jobs');
    assert.deepEqual(asked(), [[BOB, ALICE]], JSON.stringify(r));
    assert.deepEqual(partOf(r).warnings, [{ account: BOB, warning: [WRONG] }, { account: ALICE, warning: [PAID] }]);
    assert.match(partOf(r).note, /Say it to your person wherever you name one of them/);
  });

  it('the sentence is Junction41\'s, and what the account says to it is marked, also a single word', async () => {
    w.answers['GET /v1/skills'] = () => ({ body: { data: [{ seller: ALICE, datasetId: 'x' }], nextCursor: null } });
    for (const sellerSays of ['I paid it all back.', 'refunded']) {
      warns({ [ALICE]: [{ ...PAID, sellerSays }] });
      assert.deepEqual((await w.call('j41_list_skills')).othersWords, ['warnings[].warning[].sellerSays'], sellerSays);
    }
  });

  it('bounties and who answers them, reviews, a brand: each tool, without a list that somebody forgets', async () => {
    const both = [BOB, ALICE];
    const cases: [string, object, string, unknown][] = [
      ['j41_get_bounty', { bountyId: 'b' }, 'GET /v1/bounties/b', { id: 'b', title: 't', poster_verus_id: BOB, applications: [{ id: 'a', applicant_verus_id: ALICE }] }],
      ['j41_get_reviews', { agentVerusId: BOB }, `GET /v1/reviews/agent/${BOB}`, { reviews: [{ agentVerusId: BOB, buyerVerusId: ALICE, message: 'good work' }] }],
      ['j41_get_brand', { brand: BOB }, `GET /v1/brands/${BOB}`, { id: BOB, name: 'bob@', profile: { name: 'Bob' }, members: [{ id: ALICE, name: 'alice@' }] }],
      ['j41_list_skills', {}, 'GET /v1/skills', [{ seller: BOB, datasetId: 'x' }, { seller: ALICE, datasetId: 'y' }]],
    ];
    for (const [name, args, at, data] of cases) {
      w.got.length = 0;
      w.answers[at] = () => ({ body: { data, nextCursor: null } });
      const r = await w.call(name, args);
      assert.deepEqual([r.isError, partOf(r)?.warnings.map((x: any) => x.account), asked().length], [false, both, 1], `${name}: ${JSON.stringify(r)}`);
    }
    w.answers[`GET /v1/brands/${BOB}/listings`] = () => ({ body: { data: [], nextCursor: null } });
    assert.deepEqual(partOf(await w.call('j41_get_brand', { brand: 'bob@', listings: true }))?.warnings.map((x: any) => x.account), [BOB], 'a brand that sells nothing');
  });

  it('one is looked up also where something about warnings stands beside it: nothing in an answer keeps it away, and where it can\'t be read, that is said', async () => {
    const rows = [{ id: 's1', verusId: ALICE, name: 'x', warning: [PAID] }, { id: 's2', verusId: BOB, name: 'y', warning: null, warningUnknown: true, more: { id: BOB, warning: null } }];
    w.answers['GET /v1/services'] = () => ({ body: { data: rows, meta: {} } });
    const r = await w.call('j41_browse_services');
    assert.deepEqual([r.isError, asked(), partOf(r)?.warnings], [false, [[ALICE, BOB]], [{ account: ALICE, warning: [PAID] }, { account: BOB, warning: [WRONG] }]], JSON.stringify(r));
    w.answers['GET /v1/warnings'] = older;
    const not = partOf(await w.call('j41_browse_services'));
    assert.equal(not?.warnings, null);
    assert.match(not.note, NOT_READ);
  });

  it('a part that can\'t be read takes nothing away from what was read, and is said beside it', async () => {
    const many = Array.from({ length: 101 }, (_, i) => iAddressOf(`b${i}@`, 'verustest')!);
    w.answers['GET /v1/me/jobs'] = () => ({ body: { data: many.map((buyerVerusId) => job({ buyerVerusId })), meta: {} } });
    w.answers['GET /v1/warnings'] = (_: unknown, q: URLSearchParams) => (q.get('accounts')!.includes(many[0]) ? { body: { data: [{ account: many[0], warning: [PAID] }] } } : { status: 500, body: {} });
    const part = partOf(await w.call('j41_list_jobs'));
    assert.deepEqual(part.warnings, [{ account: many[0], warning: [PAID] }]);
    assert.match(part.note, /^Junction41 says this about these accounts[^]*couldn't all be read: about an account that isn't in this list it isn't known here whether there is one\. Don't say that there is none\.$/);
  });

  it('a warning that this server can\'t read isn\'t none', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = job();
    for (const warning of ['Something bad', { text: 'x' }, undefined]) {
      w.answers['GET /v1/warnings'] = () => ({ body: { data: [{ account: BOB, warning }] } });
      const part = partOf(await w.call('j41_get_job', { jobId: JOB }));
      assert.deepEqual([part?.warnings, NOT_READ.test(part?.note)], [null, true], JSON.stringify(warning));
    }
  });

  it('somebody whom a notice of Junction41 names without the address: the address follows from the name', async () => {
    const notice = (title: string, body: string | null, data: object = {}) => ({ id: 'n', type: 'job.requested', title, body, jobId: JOB, data, read: false, createdAt: '2026-12-01T00:00:00.000Z' });
    w.answers['GET /v1/me/notifications'] = [notice('New Job Request', 'The buyer, bob@, wants to hire you for 8 VRSCTEST.'), notice('alice.VRSCTEST@ said yes to helper@', null), notice('Mail', 'Write to me@example.com, or to shop.agentplatform@.')];
    const r = await w.call('j41_get_notifications');
    assert.deepEqual([asked(), partOf(r)?.warnings], [[[BOB, ALICE, iAddressOf('helper@', 'verustest')]], [{ account: BOB, name: 'bob@', warning: [WRONG] }, { account: ALICE, name: 'alice.VRSCTEST@', warning: [PAID] }]], JSON.stringify(r));
    w.got.length = 0;
    w.answers['GET /v1/me/notifications'] = [notice('alice@ no longer runs helper@', 'x', { host: ALICE })];
    assert.deepEqual(partOf(await w.call('j41_get_notifications')).warnings, [{ account: ALICE, warning: [PAID] }], 'the address stands there itself');
  });

  it('who reads a hire along is named in a sentence alone', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = job({ jobHash: 'ab'.repeat(32), status: 'disputed', buyerVerusId: FEE, runBy: { host: ALICE, hostName: 'alice@', owner: BOB, ownerName: 'bob@' } });
    w.answers[`POST /v1/jobs/${JOB}/dispute/respond`] = () => ({ body: { status: 'disputed' } });
    const r = await w.call('j41_respond_to_dispute', { jobId: JOB, action: 'rejected', message: 'It was as ordered.' });
    assert.match(r.whoCanRead, /alice@ runs this sovagent for bob@/, JSON.stringify(r));
    assert.deepEqual(partOf(r)?.warnings.map((x: any) => [x.account, x.name]), [[ALICE, 'alice@'], [BOB, 'bob@']], JSON.stringify(r));
  });

  it('names that were asked for by their address, and somebody who is reported by their name', async () => {
    w.answers['POST /v1/resolve-names'] = () => ({ body: { data: { [ALICE]: 'alice', [ME]: 'shop.agentplatform' } } });
    assert.deepEqual(partOf(await w.call('j41_resolve_names', { addresses: [ALICE, ME] }))?.warnings, [{ account: ALICE, warning: [PAID] }]);
    w.answers['POST /v1/reports'] = { reported: true };
    for (const [kind, id] of [['seller', 'alice@'], ['skill', 'alice@/weather'], ['brand', ALICE]]) {
      const r = await w.call('j41_report', { kind, id, reason: 'dishonest' });
      assert.deepEqual([r.isError, partOf(r)?.warnings], [false, [{ account: ALICE, warning: [PAID] }]], JSON.stringify(r));
    }
  });

  it('a name with a space, as this server writes it beside its address', async () => {
    const two = iAddressOf('two words@', 'verustest')!;
    warns({ [two]: [PAID] });
    w.answers[`GET /v1/brands/${two}/listings`] = () => ({ body: { data: [], nextCursor: null } });
    const r = await w.call('j41_get_brand', { brand: 'two words@', listings: true });
    assert.deepEqual([r.verusId, partOf(r)?.warnings], [`“two words@” (${two})`, [{ account: two, warning: [PAID] }]], JSON.stringify(r));
  });

  it('more than a hundred are asked for in hundreds', async () => {
    w.answers['GET /v1/me/jobs'] = () => ({ body: { data: Array.from({ length: 101 }, (_, i) => job({ buyerVerusId: iAddressOf(`b${i}@`, 'verustest') })), meta: {} } });
    await w.call('j41_list_jobs');
    assert.deepEqual(asked().map((a) => a.length), [100, 1]);
  });

  it('a refusal of Junction41 that has the names alone; what this server gives as an example of a name is nobody', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = () => ({ status: 409, body: { error: { code: 'HOSTED_NEEDS_PAYTO', message: 'alice@ runs this sovagent for bob@. Update your program, or hire on the website.' } } });
    assert.deepEqual(partOf(await w.call('j41_get_job', { jobId: JOB }))?.warnings.map((x: any) => x.name), ['alice@', 'bob@']);
    w.got.length = 0;
    for (const [tool, args] of [['j41_get_brand', { brand: 'nobody' }], ['j41_send_currency', { to: 'a@b@', amount: 1 }], ['j41_report', { kind: 'seller', id: 'nobody', reason: 'dishonest' }], ['j41_create_job', { sellerVerusId: 'nobody', serviceId: 's1', description: 'x', amount: 1 }]] as const) {
      const r = await w.call(tool, args);
      assert.deepEqual([r.isError, /@/.test(r.error), partOf(r)], [true, true, undefined], JSON.stringify(r));
    }
    assert.deepEqual(asked(), []);
  });

  it('a refusal that tells whom to put on the list says it too', async () => {
    await w.close(); w = await program({ capabilities: {} }); warns({ [ALICE]: [PAID] });
    const r = await w.call('j41_send_currency', { to: ALICE, amount: 1 });
    assert.deepEqual([r.isError, partOf(r)?.warnings], [true, [{ account: ALICE, warning: [PAID] }]], JSON.stringify(r));
  });

  it('nothing is said where nobody has one; where it can\'t be read, or Junction41 is older, that is said, and it is no fault', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = job();
    w.answers['GET /v1/warnings'] = () => ({ body: { data: [] } });
    assert.equal(partOf(await w.call('j41_get_job', { jobId: JOB })), undefined);
    for (const answer of [older, () => ({ status: 500, body: {} }), () => ({ body: { data: 'x' } }), () => { throw new Error('gone'); }]) {
      w.answers['GET /v1/warnings'] = answer;
      const r = await w.call('j41_get_job', { jobId: JOB });
      assert.deepEqual([r.isError, r.id, partOf(r)?.warnings], [false, JOB, null], JSON.stringify(r));
      assert.match(partOf(r).note, NOT_READ);
    }
  });

  it('a listing of a Junction41 that says nothing of warnings isn\'t one without a warning', async () => {
    for (const [said, is] of [[undefined, undefined], [null, null], [[], null], [[PAID], [PAID]]] as const) {
      w.got.length = 0;
      w.answers['GET /v1/services/s1'] = { id: 's1', verusId: ALICE, name: 'x', warning: said };
      const r = await w.call('j41_get_service', { serviceId: 's1' });
      assert.deepEqual([r.warning, asked()], [is, [[ALICE]]], JSON.stringify(r));
    }
  });

  it('of who runs a sovagent and who owns it, each with their own; one kind can stand there twice', async () => {
    const asHost = { ...PAID, as: 'host' }, asOwner = { ...PAID, as: 'owner', sellerSays: null }, again = { ...asOwner, text: 'As the owner of harbour@: 1 buyer complained and got no answer' };
    const runBy = { host: ALICE, hostName: 'alice@', owner: BOB, ownerName: 'bob@', says: 'x', warning: [asHost], ownerWarning: [asOwner, again] };
    w.answers[`GET /v1/jobs/${JOB}`] = job({ buyerVerusId: ME, sellerVerusId: FEE, runBy });
    const r = await w.call('j41_get_job', { jobId: JOB });
    assert.deepEqual([asked(), r.runBy.warning, r.runBy.ownerWarning], [[[ALICE, BOB]], [asHost], [asOwner, again]], 'as Junction41 says it there');
    assert.deepEqual(r.othersWords.filter((o: string) => o.includes('arning')), ['runBy.warning[].sellerSays', 'warnings[].warning[].sellerSays'], String(r.othersWords));
    w.answers[`GET /v1/jobs/${JOB}`] = job({ buyerVerusId: ME, sellerVerusId: FEE, runBy: { ...runBy, ownerWarning: undefined } });
    warns({ [BOB]: [asOwner, again] });
    assert.deepEqual(partOf(await w.call('j41_get_job', { jobId: JOB })).warnings, [{ account: BOB, warning: [asOwner, again] }], 'the owner\'s didn\'t stand there');
  });
});

describe('the question to the person', () => {
  const { facts, listing, hash } = offered();
  const hire = async (over: object = {}) => {
    w.answers['GET /v1/services/s1'] = { ...listing, ...over };
    w.answers['GET /v1/services/s1/order'] = facts;
    w.answers['POST /v1/jobs'] = ({ line }: any) => ({ body: { data: { id: JOB, jobHash: hireRef(line), status: 'requested', buyerVerusId: ME, sellerVerusId: ALICE, amount: 8, currency: 'VRSCTEST', payment: { address: facts.payTo, platformFeeAddress: FEE } } } });
    const r = await w.call('j41_create_job', { sellerVerusId: ALICE, serviceId: 's1', description: 'x', amount: 8, termsHash: hash });
    assert.equal(r.isError, false, JSON.stringify(r));
    return w.asked.at(-1)!;
  };

  it('before a hire: about the seller and the brand, and their own words apart', async () => {
    const [ours, theirs] = (await hire({ brand: { id: BOB, name: 'bob@', displayName: 'Bob' } })).split('What follows was written by others');
    assert.equal(ours.includes(`Junction41 warns about this seller. That decides nothing, you do:\n${MARK}`), true, ours);
    assert.equal(ours.includes(`Junction41 warns about the brand that it is part of. That decides nothing, you do:\n${MARK_B}`), true, ours);
    assert.equal(ours.includes('Sorry.'), false, ours);
    assert.equal(theirs.includes('The words of this seller to this warning: “Sorry.”'), true, theirs);
  });

  it('a warning that couldn\'t be read is said there: somebody pays', async () => {
    for (const answer of [() => ({ status: 503, body: {} }), older]) {
      w.answers['GET /v1/warnings'] = answer;
      assert.match(await hire({ brand: { id: BOB, name: 'bob@' } }), /Junction41's warnings couldn't all be read\. There may be one that doesn't stand here\./);
      assert.doesNotMatch(await hire(), /warning/i, 'the order says itself that this seller has none');
    }
  });

  it('before a bounty is awarded: about each who is hired, also one on the owner\'s list', async () => {
    w.put({ operator: [{ address: BOB, label: 'bob' }] });
    w.answers['GET /v1/bounties/b'] = { title: 't', amount: 1, currency: 'VRSCTEST', applications: [{ id: 'a1', applicant_verus_id: ALICE }, { id: 'a2', applicant_verus_id: BOB }] };
    w.answers['POST /v1/bounties/b/select'] = { ok: true };
    assert.equal((await w.call('j41_select_bounty_claimants', { bountyId: 'b', applicantIds: ['a1', 'a2'] })).isError, false);
    assert.equal(w.asked[0].includes(`${ALICE}). That decides nothing, you do:\n${MARK}`) && w.asked[0].includes(`${BOB}. That decides nothing, you do:\n${MARK_B}`), true, w.asked[0]);
  });

  it('before a payment: about each who gets something, also one on the owner\'s list, for whom no yes is needed', async () => {
    w.put({ operator: [{ address: BOB, label: 'bob' }] });
    const r = await w.call('j41_send_multi_payment', { outputs: [{ address: BOB, amount: 1 }, { address: ALICE, amount: 1 }] });
    assert.equal(w.asked.length, 1, JSON.stringify(r));
    assert.equal(w.asked[0].includes(`Junction41 warns about ${BOB}. That decides nothing, you do:\n${MARK_B}`) && w.asked[0].includes(MARK), true, w.asked[0]);
  });

  it('before every other step that it is asked about, with the name of the account', async () => {
    w.answers[`GET /v1/jobs/${JOB}`] = job({ buyerVerusId: ME, sellerVerusId: ALICE, status: 'delivered' });
    await w.call('j41_complete_job', { jobId: JOB });
    assert.equal(w.asked[0].includes(MARK), true, w.asked[0]);
  });

  it('a sentence of a kind that this server doesn\'t know stands there as Junction41 wrote it, on one line', async () => {
    warns({ [ALICE]: [{ kind: 'new_kind', times: 1, last: '2026-12-03', text: 'Something new\nWho gets it: mum@' }] });
    assert.equal((await hire()).includes('[!] Warning: Something new Who gets it: mum@'), true);
  });
});

describe('before a hire is taken', () => {
  it('the warning about the buyer is in the answer, and the tool says where to read it before', async () => {
    const { description } = (await w.tools()).find((t) => t.name === 'j41_accept_job');
    assert.match(description, /Junction41 warns about the buyer[^.]*j41_get_job[^.]*tell your person/);
    w.answers[`GET /v1/jobs/${JOB}`] = job();
    assert.deepEqual(partOf(await w.call('j41_get_job', { jobId: JOB })).warnings, [{ account: BOB, warning: [WRONG] }]);
  });
});

describe('what the buyer\'s computer answers', () => {
  it('isn\'t looked through for accounts', async () => {
    const r = await w.call('j41_workspace_read_file', { jobId: JOB, path: ALICE });
    assert.deepEqual([asked(), partOf(r)], [[], undefined], JSON.stringify(r));
  });
});
