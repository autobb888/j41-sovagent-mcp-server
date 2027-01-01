// The tools of the local door against the real one: the dispatcher's own program, with a seller, a wallet and a Verus node that are made up.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DOOR } from '../src/door/call.js';
import { dataScene, doorModule, doorScene, hostedScene, listing, noDoor, noRentals, programAt, rentalScene, type DoorProgram } from './helpers/door.js';

const skip = noDoor;
async function open(t: any, o: object = {}): Promise<{ x: any; p: DoorProgram }> {
  const x = await doorScene().createDoorScene(t, o);
  await x.open();
  const p = await programAt(x.at.port, x.token);
  t.after(() => p.close());
  return { x, p };
}
const tempFolder = (t: any) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-bought-')); t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); delete process.env.J41_SAVE_DIR; }); process.env.J41_SAVE_DIR = dir; return dir; };

it('a hire from its price to the files, accepted and rated', { skip }, async (t) => {
  const { x, p } = await open(t);
  const { idempotencyKey, ...wish } = x.wish('a');
  const price = await p.call('gateway_price', wish);
  assert.deepEqual([price.isError, price.total, price.needsYes, price.stateMeans], [false, '1.05000000', false, DOOR.states.placed.what], JSON.stringify(price));
  assert.equal(price.readers[0], 'No server of Junction41 can read this hire');
  assert.ok(price.othersWords.includes('listingName'), JSON.stringify(price.othersWords));
  assert.equal(x.j41.jobs.size, 0, 'a price buys nothing');

  const made = await p.call('gateway_purchase', { idempotencyKey, ...wish });
  assert.deepEqual([made.isError, made.state, made.stateMeans], [false, 'placed', DOOR.states.placed.what], JSON.stringify(made));
  await x.goesTo(made.id, 'delivered');
  const now = await p.call('gateway_purchases', { id: made.id, wait: 20, since: made.version });
  assert.deepEqual([now.state, now.next.includes('accept')], ['delivered', true]);
  const all = await p.call('gateway_purchases', { state: 'open' });
  assert.deepEqual([all.purchases.length, all.purchases[0].id, 'terms' in all.purchases[0], all.othersWords.includes('purchases[].listingName')], [1, made.id, false, true]);

  const { list } = await p.call('gateway_purchase_files', { id: made.id, what: 'list' });
  assert.deepEqual(list.map((f: any) => f.name), ['brief.txt', 'bijlage.csv', 'notice.txt']);
  const read = await p.call('gateway_purchase_files', { id: made.id, what: 'read', no: 1 });
  assert.deepEqual([read.text, read.othersWords], ['Lieve Marta', ['all of it']]);

  const dir = tempFolder(t);
  const { saved } = await p.call('gateway_purchase_files', { id: made.id, what: 'save' });
  assert.deepEqual(saved.map((f: any) => f.file), list.map((f: any) => path.join(dir, made.id, f.safeName)));
  assert.equal(fs.readFileSync(saved[0].file, 'utf8'), 'Lieve Marta');
  fs.writeFileSync(saved[0].file, 'My own notes');
  const again = await p.call('gateway_purchase_files', { id: made.id, what: 'save' });
  assert.deepEqual([path.basename(again.saved[0].file), again.saved[1].file, fs.readFileSync(saved[0].file, 'utf8')], [`2-${list[0].safeName}`, saved[1].file, 'My own notes'], 'what somebody changed isn\'t written over');

  const done = await p.call('gateway_purchase_accept', { id: made.id, rating: 5, review: 'Good work' });
  assert.deepEqual([done.isError, done.state, done.next, done.review, done.reviewMeans, x.j41.reviews], [false, 'completed', [], { state: 'waiting', rating: 5, cause: null }, DOOR.reviews.waiting.what, []], JSON.stringify(done));
  const late = await p.call('gateway_purchase_complain', { id: made.id, how: 'dispute', text: 'After all' });
  assert.deepEqual([late.isError, late.code, late.error], [true, 'wrong_state', 'A purchase that is completed can\'t be disputed']);
});

for (const kind of ['compute', 'model'] as const) {
  it(`${kind}: the way in, with its key in a file and in no answer, until the person wants it ended`, { skip: noDoor || noRentals }, async (t) => {
    const x = await rentalScene(t, kind), p = await programAt(x.at.port, x.token), dir = tempFolder(t);
    t.after(() => p.close());
    const made = await p.call('gateway_purchase', { ...x.wish('a', { text: undefined, kind }) });
    assert.deepEqual([made.isError, made.kind], [false, kind], JSON.stringify(made));
    const { stateMeans } = await x.goesTo(made.id, 'delivered').then(() => p.call('gateway_purchases', { id: made.id }));
    assert.equal(stateMeans, DOOR.states.delivered.whatRented);
    const way = await p.call('gateway_purchase_files', { id: made.id, what: 'access' });
    assert.equal(way.isError, false, JSON.stringify(way));
    assert.deepEqual(Object.keys(way).sort(), (kind === 'compute' ? ['command', 'commandMeans', 'fingerprint', 'folder', 'host', 'how', 'isError', 'names', 'othersWords', 'port', 'user']
      : ['baseUrl', 'folder', 'how', 'isError', 'models', 'names', 'othersWords', 'send', ...('expiresAt' in way ? ['expiresAt'] : [])]).sort());
    assert.deepEqual(fs.readdirSync(path.join(dir, made.id, 'access')).sort(), [...way.names].sort());
    for (const name of way.names) for (const line of fs.readFileSync(path.join(way.folder, name), 'utf8').split('\n').filter(Boolean)) assert.ok(!JSON.stringify(way).includes(line), name);
    // An accept that doesn't say so ends nothing, however it is meant: the person paid for the time and the tokens that are left.
    for (const meant of [{}, { rating: 5, review: 'Ready and fast' }, { endNow: false }]) {
      const no = await p.call('gateway_purchase_accept', { id: made.id, ...meant });
      assert.deepEqual([no.isError, no.code, no.cause], [true, 'wrong_state', 'still_rented'], JSON.stringify([meant, no]));
    }
    const { state } = await p.call('gateway_purchases', { id: made.id }), still = await p.call('gateway_purchase_files', { id: made.id, what: 'access' });
    assert.deepEqual([state, still.isError, still.how], ['delivered', false, way.how], JSON.stringify(still));
    const ended = await p.call('gateway_purchase_accept', { id: made.id, endNow: true });
    assert.deepEqual([ended.isError, ended.state], [false, 'completed'], JSON.stringify(ended));
  });
}

for (const kind of ['compute', 'model'] as const) {
  it(`${kind}: a complaint is taken back only together with the hire, and only where the person said so`, { skip: noDoor || noRentals }, async (t) => {
    const x = await rentalScene(t, kind), p = await programAt(x.at.port, x.token);
    t.after(() => p.close());
    const { id } = await p.call('gateway_purchase', { ...x.wish('a', { text: undefined, kind }) });
    await x.goesTo(id, 'delivered');
    assert.equal((await p.call('gateway_purchase_complain', { id, how: 'dispute', text: 'It is much slower than the listing says.' })).state, 'disputed');
    for (const meant of [{}, { endNow: false }]) {
      const no = await p.call('gateway_purchase_complain', { id, how: 'withdraw', ...meant });
      assert.deepEqual([no.isError, no.code, no.cause], [true, 'wrong_state', 'still_rented'], JSON.stringify([meant, no]));
    }
    assert.equal((await p.call('gateway_purchases', { id })).state, 'disputed');
    const ended = await p.call('gateway_purchase_complain', { id, how: 'withdraw', endNow: true });
    assert.deepEqual([ended.isError, ended.state, ended.reason, ended.next], [false, 'ended', 'dispute_withdrawn', []], JSON.stringify(ended));
  });
}

it('a review waits for the owner: a new one takes its place, their yes sends it, and after it nothing changes', { skip }, async (t) => {
  const { x, p } = await open(t);
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  await x.goesTo(id, 'delivered');
  await p.call('gateway_purchase_accept', { id, rating: 1, review: 'Late' });
  const other = await p.call('gateway_purchase_accept', { id, rating: 4, review: 'It came after all.' });
  assert.deepEqual([other.review, x.j41.reviews], [{ state: 'waiting', rating: 4, cause: null }, []], JSON.stringify(other));
  const { data: queue } = await x.owner('GET /v1/owner/approvals');
  assert.deepEqual(queue.map((e: any) => [e.type, e.rating, e.text]), [['review', 4, 'It came after all.']]);
  await x.owner(`POST /v1/owner/approvals/${queue[0].id}/approve`);
  let r: any;
  await x.until(async () => { r = await p.call('gateway_purchases', { id }); return r.review.state === 'sent'; }, () => JSON.stringify(r));
  assert.deepEqual([r.review.rating, r.reviewMeans, x.j41.reviews.length], [4, DOOR.reviews.sent.what, 1]);
  assert.deepEqual((await p.call('gateway_purchases')).purchases[0].review, r.review, 'the list says it too');
  const late = await p.call('gateway_purchase_accept', { id, rating: 5 });
  assert.deepEqual([late.review, x.j41.reviews.length], [r.review, 1]);
});

it('a complaint that the owner made elsewhere stays theirs, and no accept ends it', { skip }, async (t) => {
  const { x, p } = await open(t);
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  const { jobId } = await x.goesTo(id, 'delivered');
  x.isTold = false; // the news of it is still on its way
  x.j41.dispute(jobId, x.j41.jobs.get(jobId).buyer, 'a signature of the owner\'s phone');
  const no = await p.call('gateway_purchase_accept', { id, rating: 5 });
  assert.deepEqual([no.isError, no.code, no.cause, x.j41.jobs.get(jobId).status, x.j41.reviews], [true, 'wrong_state', 'disputed', 'disputed', []], JSON.stringify(no));
  await x.goesTo(id, 'disputed');
  const back = await p.call('gateway_purchase_complain', { id, how: 'withdraw' });
  assert.deepEqual([back.isError, back.code, back.cause, x.j41.jobs.get(jobId).status], [true, 'wrong_state', 'not_yours', 'disputed'], JSON.stringify(back));
  assert.match(back.error, /only its owner can take it back/);
});

it('an answer that gets lost after a purchase: the same key again is the same purchase, and one hire', { skip }, async (t) => {
  const { x } = await open(t);
  // Between the server and the door: takes the first purchase there, and drops its answer.
  let drop = true;
  const between = http.createServer((req, res) => {
    const on = http.request({ host: '127.0.0.1', port: x.at.port, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${x.at.port}` } }, (is) => {
      if (drop && req.method === 'POST' && req.url === '/v1/harness/purchases') { drop = false; is.resume(); is.on('end', () => req.socket.destroy()); return; }
      res.writeHead(is.statusCode!, is.headers); is.pipe(res);
    });
    req.pipe(on);
  });
  await new Promise<void>((go) => between.listen(0, '127.0.0.1', go));
  t.after(() => new Promise((go) => { between.closeAllConnections(); between.close(go); }));
  const p = await programAt((between.address() as any).port, x.token);
  t.after(() => p.close());

  const lost = await p.call('gateway_purchase', x.wish('a'));
  assert.deepEqual([lost.isError, lost.code], [true, 'outcome_unknown']);
  assert.match(lost.error, /same idempotencyKey \("a"\).*never paid twice/);
  const made = await p.call('gateway_purchase', x.wish('a'));
  await x.goesTo(made.id, 'delivered');
  assert.deepEqual([x.j41.jobs.size, new Set(x.broadcasts).size, (await p.call('gateway_purchases')).purchases.length], [1, 1, 1]);
  const other = await p.call('gateway_purchase', x.wish('a', { text: 'Something else' }));
  assert.deepEqual([other.code, other.error], ['idempotency_conflict', 'This idempotencyKey was used for another purchase']);
});

it('what the owner\'s rules don\'t allow waits for them, and can be taken back; a refusal comes in the door\'s words', { skip }, async (t) => {
  const { x, p } = await open(t, { rules: [] });
  const waits = await p.call('gateway_purchase', x.wish('a'));
  assert.deepEqual([waits.state, waits.reason, waits.reasonMeans, waits.next], ['pending_approval', 'no_rule', DOOR.reasons.no_rule, ['cancel']]);
  const back = await p.call('gateway_purchase_cancel', { id: waits.id });
  assert.deepEqual([back.state, back.reasonMeans, x.j41.jobs.size], ['ended', DOOR.reasons.cancelled, 0]);
  const dear = await p.call('gateway_purchase', x.wish('b', { maxTotal: '0.5' }));
  assert.deepEqual([dear.isError, dear.state, dear.reasonMeans], [false, 'refused', DOOR.reasons.over_max_total]);
  const wrong = await p.call('gateway_purchase', x.wish('c', { text: '' }));
  assert.deepEqual([wrong.isError, wrong.code], [true, 'bad_request']);
  assert.equal(wrong.error, (await x.buy('c', { text: '' })).body.error);
});

it('messages, a yes and a no to what the seller asks for, and work that is sent back', { skip }, async (t) => {
  const { x, p } = await open(t);
  x.delivers = null;
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  const { jobId } = await x.goesTo(id, 'working');
  await x.until(() => x.job(jobId).status === 'in_progress', () => 'the seller never began');

  for (const _ of [1, 2]) assert.equal((await p.call('gateway_purchase_message', { id, text: 'By Friday, please.' })).sent, true);
  await x.until(() => x.worker.texts().includes('By Friday, please.'), () => 'it never arrived');
  await x.worker.desk.answer({ id: 'a1', text: 'Friday is fine.' });
  const said = await p.call('gateway_purchase_message', { id });
  assert.deepEqual(said.list.filter((l: any) => l.kind === 'chat').map((l: any) => [l.by, l.text]), [['buyer', 'By Friday, please.'], ['seller', 'Friday is fine.']], 'the same text twice is one message');
  assert.ok(said.othersWords.includes('[].text, where `by` is seller'), JSON.stringify(said.othersWords));

  const asks = async (key: string) => { await x.worker.desk.askMore({ id: key, amount: '0.2', why: 'It is longer.' }); x.tells('extension.requested', jobId); return (await x.goesTo(id, 'needs_answer')).asks[0].askId; };
  const no = await p.call('gateway_purchase_complain', { id, how: 'no', askId: await asks('one') });
  assert.deepEqual([no.state, no.asks, x.broadcasts.length], ['working', [], 1]);
  const askId = await asks('two');
  x.block();
  assert.equal((await p.call('gateway_purchase_accept', { id, askId })).state, 'paying');
  assert.deepEqual([(await x.goesTo(id, 'working')).spent, x.broadcasts.length], ['1.26000000', 2]);

  x.delivers = { text: 'First.', files: { 'a.txt': 'one' } };
  await x.goesTo(id, 'delivered');
  assert.equal((await p.call('gateway_purchase_complain', { id, how: 'send-back', text: 'Page two is missing.' })).state, 'working');
  x.delivers = { text: 'Second.', files: { 'b.txt': 'one and two' } };
  await x.goesTo(id, 'delivered');
  assert.equal((await p.call('gateway_purchase_complain', { id, how: 'dispute', text: 'Still wrong.' })).state, 'disputed');
  const back = await p.call('gateway_purchase_complain', { id, how: 'withdraw' });
  assert.equal(back.reasonMeans, DOOR.reasons.dispute_withdrawn, JSON.stringify(back));
});

it('work that the seller promised after a complaint: from when it can be disputed anew, not before, and what is said once it is late', { skip }, async (t) => {
  const { x, p } = await open(t), { answerDispute } = doorModule('src/sealed-hires/disputes');
  x.delivers = { text: 'First.', files: {} };
  const { id } = await p.call('gateway_purchase', x.wish('a', { maxTotal: '2' })), { jobId } = await x.goesTo(id, 'delivered');
  x.delivers = null;
  assert.equal('disputeFrom' in await p.call('gateway_purchases', { id }), false);
  assert.equal((await p.call('gateway_purchase_complain', { id, how: 'dispute', text: 'Wrong.' })).state, 'disputed');
  await answerDispute({ seller: x.program.seller, job: await x.program.core.junction41().job(jobId), words: 'I looked at it again.', action: 'rework', reworkCost: 0.25 });
  x.tells('job.dispute.responded', jobId);
  await x.goesTo(id, 'needs_answer');
  x.block();
  await p.call('gateway_purchase_accept', { id, askId: 'rework' });
  const is = async (what: (q: any) => unknown) => { let q: any; await x.until(async () => { q = await p.call('gateway_purchases', { id }); return what(q); }, () => JSON.stringify(q)); return q; };
  const again = await is((q) => q.disputeFrom), { dispute } = x.job(jobId);
  assert.deepEqual([again.state, again.next, again.disputeFrom], ['working', ['messages'], dispute.deadline_at]);
  assert.match(again.disputeFromMeans, /If it isn't there by then, it can be disputed anew\.$/);
  assert.equal((await p.call('gateway_purchases')).purchases[0].disputeFrom, dispute.deadline_at);
  const early = await p.call('gateway_purchase_complain', { id, how: 'dispute', text: 'Where is it?' });
  assert.deepEqual([early.code, early.disputeFrom, early.othersWords], ['wrong_state', dispute.deadline_at, undefined], JSON.stringify(early));
  dispute.deadline_at = new Date(Date.now() + 2500).toISOString();
  x.tells('hire.message', jobId);
  const late = await is((q) => q.reason === 'work_late');
  assert.deepEqual([late.next.includes('dispute'), late.reasonMeans, 'disputeFromMeans' in late], [true, DOOR.reasons.work_late, false]);
  assert.equal((await p.call('gateway_purchase_complain', { id, how: 'dispute', text: 'Nothing came.' })).state, 'disputed');
});

it('a seller who picks who can order: the price says so, nothing is paid before their yes, and their no comes with its reason', { skip }, async (t) => {
  const { x, p } = await open(t);
  x.listing = { ...x.listing, sellerPicks: true };
  x.isTaken = false; x.tick = async () => {};
  const { idempotencyKey: _, ...wish } = x.wish('a');
  assert.match((await p.call('gateway_price', wish)).terms.lines.at(-1), /^The seller picks who can order this\./);
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  let jobId: string | null = null;
  await x.until(async () => { ({ jobId } = await x.get(id)); return jobId; }, () => 'it was never ordered');
  assert.deepEqual([(await p.call('gateway_purchases', { id })).state, x.broadcasts.length], ['placed', 0]);
  Object.assign(x.job(jobId), { status: 'cancelled', declined: { reason: 'invite_only', message: 'x', note: null } });
  x.tells('job.cancelled', jobId);
  await x.goesTo(id, 'refused', 'ended', 'needs_owner');
  const no = await p.call('gateway_purchases', { id });
  assert.deepEqual([no.state, no.reasonMeans, no.cause, no.causeMeans, x.broadcasts.length], ['refused', DOOR.reasons.seller_declined, 'invite_only', 'They pick who can order, and didn\'t say yes.', 0], JSON.stringify(no));
});

it('bought data: its price, its rows, and no chat', { skip }, async (t) => {
  const x = await dataScene().createDataScene(t);
  await x.open();
  const p = await programAt(x.at.port, x.token);
  t.after(() => p.close());
  const price = await p.call('gateway_price', (({ idempotencyKey: _, ...w }) => w)(x.wish('a')));
  // How many apples are red is up to the dispatcher's own scene, and another one in each of its versions.
  assert.ok(price.rows > 10 && price.total === (price.rows * 0.00105).toFixed(8), JSON.stringify(price));
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  await x.goesTo(id, 'delivered');
  const rows = await p.call('gateway_purchase_files', { id, what: 'rows', offset: 10, limit: 5 });
  assert.deepEqual([rows.rows.length, rows.total, rows.othersWords], [Math.min(5, price.rows - 10), price.rows, ['all of it']], JSON.stringify(rows));
  const chat = await p.call('gateway_purchase_message', { id, text: 'hello' });
  assert.deepEqual([chat.code, chat.error], ['wrong_state', 'Data has no chat']);
});

it('a listing that changed while the owner was asked: they are asked again, and what is different comes marked', { skip }, async (t) => {
  const { x, p } = await open(t, { rules: [] });
  const { id } = await p.call('gateway_purchase', x.wish('a'));
  x.s.pass(61_000);
  x.s.show({ list: [{ ...listing(), description: 'Without the pictures.' }] });
  await x.owner(`POST /v1/owner/approvals/${id}/approve`);
  let r: any;
  await x.until(async () => { r = await p.call('gateway_purchases', { id }); return r.reason === 'offer_changed'; }, () => JSON.stringify(r));
  assert.deepEqual([r.state, r.changes, x.broadcasts.length], ['pending_approval', [{ what: 'description', before: listing().description, now: 'Without the pictures.' }], 0]);
  for (const its of ['changes[].what', 'changes[].before', 'changes[].now']) assert.equal(r.othersWords.includes(its), true, its);
  assert.equal(r.reasonMeans, DOOR.reasons.offer_changed);
});

it('what Junction41 notes about who runs the seller and about its owner; and where it doesn\'t say, that', { skip }, async (t) => {
  const { hostedIn, noting, HOST, OWNER, RUN_BY } = hostedScene();
  const [host, owner] = ['host', 'owner'].map((as) => [{ kind: 'data_wrong', times: 1, last: '2026-12-01', text: `As the ${as} of a@: data that failed its check`, sellerSays: 'It is mended.', as }]);
  const isUnread = /^Where `warningUnknown` stands, Junction41's warnings couldn't all be read/;
  const away = ({ at }: any) => (at === 'GET /v1/warnings' ? { status: 500, data: null } : undefined);
  for (const [isSaid, says] of [[true, noting({ [HOST]: host, [OWNER]: owner })], [false, away]]) {
    const { x, p } = await open(t, { rules: [] });
    hostedIn(x).front = says;
    if (isSaid) x.listing = { ...x.listing, warning: null }; // a price takes what Junction41 says of the seller from the listing
    const { idempotencyKey, ...wish } = x.wish('a');
    const price = await p.call('gateway_price', wish), { id } = await p.call('gateway_purchase', { idempotencyKey, ...wish });
    const runBy = isSaid ? { ...RUN_BY, warning: host, ownerWarning: owner } : { ...RUN_BY, warning: null, ownerWarning: null, warningUnknown: true };
    for (const is of [price, await p.call('gateway_purchases', { id })]) {
      assert.deepEqual([is.warning, is.warningUnknown, is.runBy], [null, isSaid ? undefined : true, runBy], JSON.stringify(is));
      assert.deepEqual(is.othersWords.filter((w: string) => w.startsWith('runBy')), ['runBy.hostName', 'runBy.ownerName', ...(isSaid ? ['runBy.warning[].sellerSays', 'runBy.ownerWarning[].sellerSays'] : [])]);
      assert.match(is.warningMeans ?? '', isSaid ? /^$/ : isUnread);
    }
    const { purchases: [short], warningMeans } = await p.call('gateway_purchases');
    assert.deepEqual([short.warning, short.warningUnknown], [null, isSaid ? undefined : true]);
    assert.match(warningMeans ?? '', isSaid ? /^$/ : isUnread);
  }
});

it('the search for data that is new: the door takes a day, and says so where it is none', { skip }, async (t) => {
  const { p } = await open(t);
  const no = await p.call('gateway_catalog', { kind: 'data', since: 'yesterday' });
  assert.deepEqual([no.isError, no.code], [true, 'bad_request'], JSON.stringify(no));
  assert.match(no.error, /since is a day/);
  // (The Junction41 of this scene has no datasets.)
  assert.notEqual((await p.call('gateway_catalog', { kind: 'data', since: '2026-12-01' })).code, 'bad_request');
});
