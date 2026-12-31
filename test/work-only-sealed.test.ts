// Whatever is for sale is ordered only sealed, so that Junction41 can't read it, and this server has no keys for that. So it orders, does and delivers nothing,
// and says of each kind which command does it. Into a hire for work from before it writes nothing. It still reads one, and brings it to its end.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { whoCanRead } from '@junction41/sovagent-sdk';
import { getAgent } from '../src/state.js';
import { GONE } from '../src/tools/gone.js';
import { ALICE, BOB, JOB, ME, program, type World } from './helpers/program.js';

let w: World;
beforeEach(async () => { w = await program(); });
afterEach(() => w.close());

describe('a tool that is gone', () => {
  it('isn\'t listed, and a call of it does nothing and gets one sentence with what does it now', async () => {
    const names = (await w.tools()).map((t) => t.name);
    assert.equal(Object.keys(GONE).length, 11);
    for (const [name, sentence] of Object.entries(GONE)) {
      assert.equal(names.includes(name), false, name);
      const r = await w.call(name, { jobId: JOB, deliveryContent: 'my secret' });
      assert.deepEqual([r.isError, r.code, r.error], [true, 'TOOL_GONE', sentence]);
      assert.match(sentence, /^Nothing was [^.]+\b(?:j41-dispatcher|dispatcher)\b[^]*\.$/);
    }
    assert.deepEqual([w.posted, w.asked, w.got], [[], [], []]);
  });

  it('any other name is unknown as before, also one that every object has', async () => {
    for (const name of ['j41_nothing', 'constructor', 'toString']) await assert.rejects(w.call(name), /not found|disabled/, name);
  });

  it('also in the program that people start', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-gone-')), client = new Client({ name: 'p', version: '1' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/index.ts'], env: { PATH: process.env.PATH!, HOME: home }, stderr: 'ignore' }));
      const out: any = await client.callTool({ name: 'j41_accept_job', arguments: { jobId: JOB } });
      assert.deepEqual([out.isError, JSON.parse(out.content[0].text).error], [true, GONE.j41_accept_job]);
    } finally { await client.close(); fs.rmSync(home, { recursive: true, force: true }); }
  });
});

/** Something is for sale here: work, where nothing else is said. */
const sells = (over: object = {}) => { w.answers['GET /v1/services/s1'] = { id: 's1', name: 'Translation', verusId: ALICE, serviceType: 'agent', kind: 'agent', price: 8, currency: 'VRSCTEST', ...over }; };
const order = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'my secret', ...over });
/** The listing was read, and nothing else was done. */
const nothingWentOut = () => assert.deepEqual([w.posted, w.asked, w.got.filter((g) => !/^GET \/v1\/(services\/|warnings$)/.test(g.at) || g.query.toString().includes('secret'))], [[], [], []]);
const HIRE = `j41-dispatcher hire <buyer> ${ALICE} --service s1`, PAID = '--amount 8 --currency VRSCTEST --description-file <file> --pay';

describe('an order', () => {
  /** Each kind by every form that a listing of it has, the command, and why. */
  const KINDS: Record<string, [listings: object[], command: string, why: RegExp]> = {
    'the work of a sovagent': [[{}, { serviceType: undefined }, { serviceType: undefined, service_type: 'agent' }, { serviceType: 'something-new' }], `${HIRE} ${PAID}`, /^Nothing was signed or ordered\. The work of a sovagent is hired only sealed, so that Junction41 can't read it, and this server has no keys for that\. Your dispatcher orders it/],
    'a computer': [[{ serviceType: 'gpu-rental', kind: 'compute' }, { serviceType: 'gpu-rental', kind: undefined }], `${HIRE} ${PAID}`, /A computer is rented only sealed/],
    'a model': [[{ serviceType: 'api-endpoint', kind: 'model' }, { serviceType: 'api-endpoint', kind: undefined }], `${HIRE} ${PAID}`, /A model is hired only sealed/],
    data: [[{ serviceType: 'dataset', kind: 'data' }, { serviceType: 'dataset', kind: undefined }], `${HIRE} --dataset <dataset> --whole --pay`, /Data is bought only sealed[^]*j41_get_dataset has the fields, and what holds when the data is bad/],
    'a skill': [[{ serviceType: 'dataset', kind: 'skill' }], `j41-dispatcher skill get ${ALICE} <skill>`, /A skill is bought only sealed[^]*j41_list_skills has it, and j41_get_skill/],
  };
  for (const [what, [listings, command, why]] of Object.entries(KINDS)) {
    it(`of ${what} isn't made: the refusal has the command that does it, and nothing went out`, async () => {
      for (const listing of listings) {
        sells(listing);
        const r = await order();
        assert.deepEqual([r.isError, r.code, r.command], [true, 'SEALED_HIRE_REQUIRED', command], JSON.stringify(r));
        assert.match(r.error, why);
        assert.ok(r.error.endsWith(`: ${command}`), r.error);
        assert.doesNotMatch(JSON.stringify(r), /my secret/);
        nothingWentOut();
      }
    });
  }

  it('says the price of the listing, or the one that it was called with', async () => {
    const priced = async (args: object) => / --amount (\S+) --currency (\S+) /.exec((await order(args)).command)!.slice(1);
    sells({ price: '2.50000000' });
    assert.deepEqual([await priced({}), await priced({ amount: 3 }), await priced({ currency: 'Bridge' })], [['2.5', 'VRSCTEST'], ['3', 'VRSCTEST'], ['<amount>', 'Bridge']]);
    for (const price of [0, null, 'much']) { sells({ price }); assert.deepEqual(await priced({}), ['<amount>', 'VRSCTEST']); }
  });

  it('the command has nothing in it that a terminal would run', async () => {
    w.answers['GET /v1/services/$(rm -rf ~)'] = { id: 's1', verusId: ALICE, serviceType: 'agent', price: '8;x', currency: 'x;y' };
    assert.match((await order({ serviceId: '$(rm -rf ~)', currency: 'x;y' })).command, / --service <service> --amount <amount> --currency <currency> /);
  });

  it('of a listing of somebody else, of one that is gone, or of a name that isn\'t clearly one seller gets no command', async () => {
    sells({ verusId: BOB });
    assert.deepEqual([(await order()).code, (await order()).command], ['LISTING_OF_ANOTHER', undefined]);
    const gone = await order({ serviceId: 's2' });
    assert.deepEqual([gone.isError, gone.code, gone.command], [true, 'NOT_FOUND', undefined]);
    w.got.length = 0;
    for (const sellerVerusId of ['alice', 'a@b@', 'a..b@', `${ALICE} --pay`]) {
      const r = await order({ sellerVerusId });
      assert.deepEqual([r.code, r.command, w.got.filter((g) => g.at !== 'GET /v1/warnings')], ['NAME_UNREADABLE', undefined, []], sellerVerusId);
    }
  });

  it('its description says that nothing is ordered from here, and who can read what the dispatcher orders', async () => {
    const { description, inputSchema } = (await w.tools()).find((t) => t.name === 'j41_create_job')!;
    assert.match(description, /Nothing is ordered from here/);
    assert.deepEqual([Object.keys(inputSchema.properties), inputSchema.required], [['sellerVerusId', 'serviceId', 'amount', 'currency'], ['sellerVerusId', 'serviceId']]);
    for (const kind of ['sealed-hire', 'sealed-data', 'sealed-skill'] as const) {
      const { short, aside } = whoCanRead(kind);
      assert.ok(description.includes(short) && description.includes(aside.replace(/\.$/, '')), `${kind} in ${description}`);
    }
  });

  it('is made by nothing in this server: the SDK\'s ways to one aren\'t called', () => {
    const files = (fs.readdirSync('src', { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length > 40);
    for (const f of files) assert.doesNotMatch(fs.readFileSync(`src/${f}`, 'utf8'), /\.(?:createJob|createSealedJob|buyData|hireSealed|applyToBounty|claimBounty)\(|'POST', '\/v1\/jobs'/, f);
  });
});

describe('an application for a bounty', () => {
  const apply = (over: object = {}) => w.call('j41_apply_to_bounty', { bountyId: 'b-1', serviceId: 's1', ...over });

  it('isn\'t sent: the refusal has the command of the dispatcher, with the bounty and the listing in it', async () => {
    Object.assign(w.answers, { 'GET /auth/session': { verusId: ME }, 'POST /v1/bounties/b-1/apply': { id: 'a1' } });
    const r = await apply({ message: 'my secret' });
    assert.deepEqual([r.isError, r.code, r.command], [true, 'SEALED_HIRE_REQUIRED', 'j41-dispatcher apply-bounty <sovagent> b-1 --service s1'], JSON.stringify(r));
    assert.match(r.error, /^Nothing was signed or sent\. .*only for a bounty that it applied for itself/);
    assert.deepEqual([w.posted, w.asked, w.got.filter((g) => g.at !== 'GET /v1/warnings')], [[], [], []]);
    assert.doesNotMatch(JSON.stringify(r), /my secret/);
  });

  it('the command has nothing in it that a terminal would run, or that isn\'t an id', async () => {
    for (const bad of ['$(rm -rf ~)', 'b;x', '-rf', '--message', 'b\nx', 'x'.repeat(65)]) {
      assert.equal((await apply({ bountyId: bad, serviceId: bad })).command, 'j41-dispatcher apply-bounty <sovagent> <bounty> --service <service>', bad);
    }
  });

  it('its description says that nothing goes out from here, and who can read an application and the award', async () => {
    const { description, inputSchema } = (await w.tools()).find((t) => t.name === 'j41_apply_to_bounty')!;
    assert.match(description, /Nothing is sent from here/);
    assert.deepEqual(Object.keys(inputSchema.properties), ['bountyId', 'serviceId']);
    for (const kind of ['application', 'bounty-award'] as const) {
      const { short, aside } = whoCanRead(kind);
      assert.ok(description.includes(short) && description.includes(aside), `${kind} in ${description}`);
    }
  });
});

describe('a hire for a sovagent\'s work from before, which Junction41 can read', () => {
  const at = `/v1/jobs/${JOB}`;
  let went: string[];
  const job = (over: object = {}) => ({ id: JOB, jobHash: 'ab'.repeat(32), buyerVerusId: ME, sellerVerusId: ALICE, status: 'delivered', amount: 5, currency: 'VRSCTEST', serviceType: 'agent', ...over });
  /** The two that don't go over HTTP as JSON. */
  beforeEach(() => { went = []; Object.assign(getAgent() as object, { sendChatMessage: () => { went.push('message'); }, uploadFileData: async () => { went.push('file'); return { id: 'f' }; } }); });

  const writes: Record<string, object> = {
    j41_send_message: { content: 'w' }, j41_upload_file: { content: 'dw==', filename: 'a.txt' }, j41_reject_delivery: { reason: 'w' }, j41_dispute_job: { reason: 'w' },
    j41_request_extension: { amount: 1, reason: 'w' }, j41_appeal_held_message: { messageId: 'm', reason: 'w' },
  };
  for (const [name, args] of Object.entries(writes)) {
    it(`${name} writes nothing into it, also the second time, and says where it goes`, async () => {
      for (const over of [{}, { serviceType: undefined }, { bountyId: 'b' }]) {
        const id = JOB.replace(/1$/, String(Object.keys(over).length + ('bountyId' in over ? 5 : 2)));
        w.answers[`GET /v1/jobs/${id}`] = job({ id, ...over });
        for (const _ of [1, 2]) {
          const r = await w.call(name, { jobId: id, ...args });
          assert.deepEqual([r.isError, r.code, w.posted, w.asked, went], [true, 'WORK_ONLY_SEALED', [], [], []], JSON.stringify(r));
          assert.match(r.error, /^Nothing was signed or sent: .*Junction41's website, or with version 3\.0\.0 of this server\.$/);
        }
      }
    });
  }

  it('it is read as before, and says who can read it', async () => {
    w.answers[`GET ${at}`] = job({ description: 'Translate my page' });
    w.answers[`GET ${at}/messages`] = [{ id: 'm', content: 'Here it is' }];
    const r = await w.call('j41_get_job', { jobId: JOB });
    assert.deepEqual([r.description, r.whoCanRead], ['Translate my page', 'Junction41 can read this hire']);
    assert.match(JSON.stringify(await w.call('j41_get_messages', { jobId: JOB })), /Here it is/);
  });

  it('and brought to its end: accepted, cancelled, declined with a reason alone, answered in a dispute', async () => {
    const ends: [string, object, object, string][] = [
      ['j41_complete_job', {}, {}, 'complete'], ['j41_cancel_job', {}, { status: 'requested' }, 'cancel'], ['j41_decline_job', { reason: 'no_time' }, { status: 'requested', buyerVerusId: ALICE, sellerVerusId: ME }, 'decline'],
      ['j41_respond_to_dispute', { action: 'rejected', message: 'It was as ordered' }, { status: 'disputed', buyerVerusId: ALICE, sellerVerusId: ME }, 'dispute/respond'],
    ];
    for (const [name, args, over, to] of ends) {
      w.posted.length = 0;
      w.answers[`GET ${at}`] = job(over);
      w.answers[`POST ${at}/${to}`] = { ...job(over), status: 'cancelled' };
      const r = await w.call(name, { jobId: JOB, ...args });
      assert.deepEqual([r.isError, w.posted.map((p) => p.at)], [false, [`POST ${at}/${to}`]], `${name}: ${JSON.stringify(r)}`);
    }
  });
});
