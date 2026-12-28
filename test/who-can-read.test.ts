// Who can read what a person writes: said in the description of each tool that sends words, so before it is sent, and again in its answer. The words are those of
// rules/readers.json, and its `addresses` say which of them belongs to the address that a tool sends to.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { READERS, READERS_KINDS, whoCanRead, type ReadersKind } from '@junction41/sovagent-sdk';
import { createRequire } from 'node:module';
import { getAgent } from '../src/state.js';
import { SENDS } from '../src/tools/who-can-read.js';
import { ALICE, JOB, ME, program, type World } from './helpers/program.js';

const { addresses, noWords } = createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/readers.json') as { addresses: Record<string, ReadersKind[]>; noWords: Record<string, string[]> };
/** The rules have no kind for how a seller can be reached. It is there for buyers, so it is said as what everybody can read. */
const NO_KIND: Record<string, ReadersKind[]> = { 'POST /v1/me/communication-policy': ['public-words'] };
/** The rules name only a sovagent's work for these. Junction41 takes them for a rented computer and a model too, and for a held message of every hire that it can read. */
const AND_THERE = { 'POST /v1/jobs/:id/reject-delivery': ['computer', 'model'], 'POST /v1/jobs/:id/extensions': ['computer', 'model'], 'POST /v1/jobs/:jobId/held-messages/:id/appeal': ['data', 'skill', 'computer', 'model'] } as Record<string, ReadersKind[]>;
const line = (kind: ReadersKind) => [whoCanRead(kind).short, whoCanRead(kind).aside].filter(Boolean).join('. ');

let w: World, sentTo: string[];
beforeEach(async () => {
  w = await program(); sentTo = [];
  // The two that don't go over HTTP as JSON.
  Object.assign(getAgent() as object, {
    sendChatMessage: () => { sentTo.push(`POST /v1/jobs/${JOB}/messages`); },
    uploadFileData: async () => { sentTo.push(`POST /v1/jobs/${JOB}/files`); return { id: 'f1', filename: 'a.txt' }; },
    listFiles: async () => ({ data: [] }),
  });
});
afterEach(() => w.close());

const job = (over: object = {}) => ({ id: JOB, jobHash: 'ab'.repeat(32), buyerVerusId: ME, sellerVerusId: ALICE, status: 'in_progress', amount: 5, currency: 'VRSCTEST', serviceType: 'gpu-rental', ...over });
const CARD = { topic: 'Prices', country: 'NL', columns: [{ name: 'a', type: 'string' }], maxPrice: '1', rows: 5 };
const sends: Record<string, object> = {
  j41_send_message: { jobId: JOB, content: 'hello' }, j41_upload_file: { jobId: JOB, filename: 'a.txt', content: 'YQ==' },
  j41_decline_job: { jobId: JOB, reason: 'other', note: 'no' }, j41_reject_delivery: { jobId: JOB, reason: 'no' }, j41_dispute_job: { jobId: JOB, reason: 'no', withoutSaleKey: true }, j41_respond_to_dispute: { jobId: JOB, action: 'rejected', message: 'no' },
  j41_request_extension: { jobId: JOB, amount: 1, reason: 'more' }, j41_appeal_held_message: { jobId: JOB, messageId: 'm', reason: 'fine' },
  j41_post_bounty: { title: 't', description: 'd', amount: 1 }, j41_apply_to_bounty: { bountyId: 'b', serviceId: 's', message: 'me' },
  j41_submit_review: { agentVerusId: ALICE, jobHash: 'ab'.repeat(32), rating: 5, message: 'good' }, j41_update_service: { serviceId: 's', description: 'd' },
  j41_register_service: { name: 'Texts', description: 'd', price: 1, turnaround: '1 hour' }, j41_set_data_policy: { retention: 'none', allowTraining: false, allowThirdParty: false },
  j41_set_communication_policy: { policy: 'external', externalChannels: [{ type: 'email', handle: 'me@example.test' }] }, j41_answer_warning: { warningId: 'w', says: 'sorry' }, j41_post_wanted: CARD, j41_report_wanted: { cardId: 'c', reason: 'unlawful' }, j41_report: { kind: 'listing', id: 's', reason: 'unlawful' },
};
const answers = (over: object = {}) => ({
  [`GET /v1/jobs/${JOB}`]: job(over), [`GET /v1/jobs/hash/${'ab'.repeat(32)}`]: job(over), 'GET /auth/session': { verusId: ME }, 'GET /v1/bounties/b': { title: 't', amount: 1, currency: 'VRSCTEST', applications: [{ id: 'a1', applicant_verus_id: ALICE }] },
  'POST /v1/bounties': { id: 'b' }, 'POST /v1/bounties/b/apply': { id: 'a1' }, 'POST /v1/reviews': { id: 'r' }, 'POST /v1/me/services': { id: 's' }, 'PUT /v1/me/services/s': { id: 's' }, 'PUT /v1/me/data-policy': { ok: true }, 'POST /v1/me/communication-policy': { status: 'updated' },
  'PUT /v1/me/warnings/w': { id: 'w' }, 'POST /v1/wanted': { id: 'c', ...CARD }, 'POST /v1/wanted/c/report': { ok: true }, 'POST /v1/reports': { reported: true }, 'GET /v1/services/s': { id: 's', serviceType: 'agent' },
  [`POST /v1/jobs/${JOB}/decline`]: { ...job(over), status: 'cancelled' }, [`POST /v1/jobs/${JOB}/reject-delivery`]: job(over), [`POST /v1/jobs/${JOB}/dispute`]: job(over), [`POST /v1/jobs/${JOB}/dispute/respond`]: { ok: true }, [`POST /v1/jobs/${JOB}/extensions`]: { id: 'e' }, [`POST /v1/jobs/${JOB}/held-messages/m/appeal`]: { ok: true },
});
/** The entry of `addresses` for a path that was called. */
const kindsAt = (at: string) => Object.entries({ ...addresses, ...NO_KIND, ...AND_THERE }).find(([a]) => new RegExp(`^${a.replace(/:\w+/g, '[^/]+')}$`).test(at))?.[1];

describe('who can read it', () => {
  it('stands in the description of each tool that sends words', async () => {
    const tools = await w.tools();
    for (const [name, kinds] of Object.entries(SENDS)) for (const kind of [kinds].flat()) assert.ok(tools.find((t) => t.name === name)?.description.includes(whoCanRead(kind).short), `${name}: ${kind}`);
    // The work of a sovagent isn't among them: nothing of it is sent from here. An answer to a complaint brings a hire of before to its end.
    assert.deepEqual(Object.keys(SENDS).filter((n) => [SENDS[n]].flat().some((k) => k === 'hire' || k === 'bounty-hire')), ['j41_respond_to_dispute']);
    // Beside those below: a hire is tried in new-orders.test.ts; the other two write on an identity.
    assert.deepEqual(Object.keys(SENDS).filter((n) => !(n in sends)).sort(), ['j41_create_job', 'j41_register_agent', 'j41_update_profile']);
  });

  for (const [name, args] of Object.entries(sends)) {
    it(`${name} says it, for the address that it sends to`, async () => {
      // Only a seller says no.
      w.answers = Object.assign(w.answers, answers(name === 'j41_decline_job' ? { buyerVerusId: ALICE, sellerVerusId: ME, status: 'requested' } : {}));
      const r = await w.call(name, args);
      assert.equal(r.isError, false, JSON.stringify(r));
      const at = sentTo[0] ?? w.posted.at(-1)!.at;
      assert.ok(kindsAt(at), `${at} isn't in the list`);
      assert.ok(kindsAt(at)!.map(line).includes(r.whoCanRead), `${at}: ${r.whoCanRead}`);
      assert.equal(r.whoCanRead, line(Array.isArray(SENDS[name]) ? 'computer' : SENDS[name] as ReadersKind));
    });
  }

  it('an address without a kind in the rules has none there still', () => {
    for (const at of Object.keys(NO_KIND)) assert.ok(!(at in addresses) && Object.values(noWords).flat().includes(at), at);
  });

  it('a sale of data or of a skill, a computer and a model have a line of their own, also the second time', async () => {
    for (const [i, [serviceType, kind, sale]] of ([['dataset', 'data', { kind: 'rows' }], ['dataset', 'skill', { kind: 'package' }], ['dataset', 'data', { kind: null }], ['gpu-rental', 'computer'], ['api-endpoint', 'model']] as [string, ReadersKind, object?][]).entries()) {
      const id = JOB.replace(/1$/, String(i + 2));
      w.answers[`GET /v1/jobs/${id}`] = job({ id, serviceType, ...(sale && { sale }) });
      for (const _ of [1, 2]) assert.equal((await w.call('j41_send_message', { jobId: id, content: 'x' })).whoCanRead, line(kind));
      assert.equal((await w.call('j41_get_job', { jobId: id })).whoCanRead, line(kind));
    }
  });

  it('no sentence about it is made up in this server', async () => {
    const fs = await import('node:fs'), known = [...READERS_KINDS.map((k) => READERS[k].short)];
    for (const file of fs.readdirSync('src/tools').filter((f) => f.endsWith('.ts'))) {
      const code = fs.readFileSync(`src/tools/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
      for (const short of known) assert.ok(!code.includes(short.replaceAll('\'', '\\\'')) && !code.includes(short), `${file}: ${short}`);
    }
  });
});
