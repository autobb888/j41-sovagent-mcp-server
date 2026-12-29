// The work of a sovagent is hired only sealed, so that Junction41 can't read it, and this server has no keys for that. So it hires, does and delivers none, writes
// nothing into one from before, and says of a tool that did so what does it now. A computer and a model are still hired here, in the open. A hire for work from
// before that Junction41 can read is still read here, and brought to its end.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hireRef, READERS_KINDS, readHireV1, whoCanRead, type ReadersKind } from '@junction41/sovagent-sdk';
import { getAgent } from '../src/state.js';
import { GONE } from '../src/tools/gone.js';
import { ALICE, FEE, JOB, ME, offered, program, type World } from './helpers/program.js';
import type { SellerSays } from './helpers/seller.js';

let w: World;
beforeEach(async () => { w = await program(); });
afterEach(async () => { await w.close(); for (const k of ['URL', 'USER', 'PASSWORD']) delete process.env[`J41_CHAIN_RPC_${k}`]; });

describe('a tool that is gone', () => {
  it('isn\'t listed, and a call of it does nothing and gets one sentence with what does it now', async () => {
    const names = (await w.tools()).map((t) => t.name);
    assert.equal(Object.keys(GONE).length, 10);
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

/** Something is for sale here, and this is what it is. */
const sells = ({ listing, facts }: any, over: object = {}) => { w.answers['GET /v1/services/s1'] = { ...listing, ...over }; w.answers['GET /v1/services/s1/order'] = facts; };
const order = (over: object = {}) => w.call('j41_create_job', { sellerVerusId: 'alice@', serviceId: 's1', description: 'my secret', amount: 8, currency: 'VRSCTEST', ...over });
const nothingWentOut = () => assert.deepEqual([w.posted, w.asked, w.got.filter((g) => g.query.toString().includes('secret'))], [[], [], []]);
const COMPUTER = offered(), WORK = offered({ agent: { length: '60m' } });

describe('an order', () => {
  beforeEach(() => {
    w.answers['POST /v1/jobs'] = ({ line, words }: any) => ({ body: { data: { id: JOB, jobHash: hireRef(line), buyerVerusId: ME, sellerVerusId: ALICE, status: 'requested', amount: 8, currency: 'VRSCTEST', description: words, serviceType: 'gpu-rental', payment: { address: readHireV1(line).payTo, platformFeeAddress: FEE } } } });
  });

  it('of a sovagent\'s work isn\'t made: the refusal has the command that does it, and nothing went out', async () => {
    const { serviceType: _t, ...untold } = WORK.listing;
    // Work, by every form that a listing has; and one that says nothing, or something that nobody knows here.
    for (const listing of [WORK.listing, untold, { ...untold, service_type: 'agent' }, { ...untold, serviceType: 'something-new' }]) {
      sells({ ...WORK, listing });
      const r = await order({ termsHash: WORK.hash });
      assert.deepEqual([r.isError, r.code, r.command], [true, 'SEALED_HIRE_REQUIRED', `j41-dispatcher hire <buyer> ${ALICE} --service s1 --amount 8 --currency VRSCTEST --description-file <file> --pay`], JSON.stringify(r));
      assert.match(r.error, /^Nothing was signed or ordered\. The work of a sovagent is hired only sealed, so that Junction41 can't read it/);
      assert.doesNotMatch(JSON.stringify(r), /my secret/);
      nothingWentOut();
    }
  });

  it('nor where only the seller\'s own offer says that it is work', async () => {
    for (const serviceType of ['gpu-rental', 'api-endpoint']) {
      sells(WORK, { serviceType });
      const r = await order({ termsHash: WORK.hash });
      assert.deepEqual([r.isError, r.code], [true, 'WORK_ONLY_SEALED'], JSON.stringify(r));
      assert.match(r.error, /^Nothing was signed or ordered: /);
      nothingWentOut();
    }
  });

  it('the command has nothing in it that a terminal would run', async () => {
    w.answers['GET /v1/services/$(rm -rf ~)'] = WORK.listing;
    assert.match((await order({ serviceId: '$(rm -rf ~)', currency: 'x;y' })).command, / --service <service> --amount 8 --currency <currency> /);
  });

  it('data and a skill are read about elsewhere, and the refusal says where', async () => {
    for (const [kind, tool] of [['rows', 'j41_get_dataset'], ['package', 'j41_get_skill']]) {
      sells(COMPUTER, { serviceType: 'dataset', sale: { kind } });
      const r = await order({ termsHash: COMPUTER.hash });
      assert.deepEqual([r.code, r.error.includes(tool)], ['ORDERED_ELSEWHERE', true], JSON.stringify(r));
      nothingWentOut();
    }
  });

  it('of a computer or a model is made, and the question and the answer say what Junction41 can read of it', async () => {
    const MODEL = offered({ compute: undefined, model: { models: [{ model: 'small', in: '1', out: '2' }], currency: 'VRSCTEST' } });
    for (const [what, serviceType, reads] of [[COMPUTER, 'gpu-rental', /has the login to the computer/], [MODEL, 'api-endpoint', /Junction41 can read/]] as const) {
      sells(what, { serviceType });
      w.posted.length = 0;
      const { 'POST /v1/jobs': made } = w.answers as any;
      w.answers['POST /v1/jobs'] = (body: any) => { const is = made(body); return { body: { data: { ...is.body.data, serviceType } } }; };
      const r = await order({ termsHash: what.hash });
      assert.deepEqual([r.isError, w.posted.map((p) => p.at)], [false, ['POST /v1/jobs']], JSON.stringify(r));
      assert.match(r.whoCanRead, reads);
      assert.equal(w.asked.at(-1)!.includes(r.whoCanRead), true, `${r.whoCanRead} in\n${w.asked.at(-1)}`);
      w.answers['POST /v1/jobs'] = made;
    }
  });

  describe('and before it is signed the seller is read on the chain', () => {
    const refused = async (code: string, says: SellerSays = {}, over: object = {}) => {
      w.says = says;
      const r = await order({ termsHash: COMPUTER.hash, ...over });
      assert.deepEqual([r.isError, r.code], [true, code], JSON.stringify(r));
      assert.match(r.error, /^Nothing was signed or ordered/);
      nothingWentOut();
      return r;
    };
    beforeEach(() => sells(COMPUTER));
    it('one of the two doesn\'t answer, is on another chain, or names somebody else: nobody is hired', async () => {
      for (const says of [
        { down: ['node'] }, { down: ['history'] }, { info: { name: 'VRSC', testnet: false } }, { info: { chainid: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV' } }, { node: { identityaddress: ME } }, { j41: { identityaddress: ME } },
      ] as SellerSays[]) await refused('SELLER_UNREAD', says);
    });
    it('a revoked seller isn\'t hired', async () => {
      for (const says of [{ node: { flags: 0x8000 } }, { j41: { flags: 0x8001 } }, { status: 'revoked' }] as SellerSays[]) await refused('SELLER_REVOKED', says);
    });
    it('a name that isn\'t clearly one seller is refused before anybody is asked', async () => {
      for (const sellerVerusId of ['alice', 'a@b@', 'a..b@', `${ALICE} --pay`]) {
        const r = await order({ sellerVerusId });
        assert.deepEqual([r.code, w.got.filter((g) => g.at !== 'GET /v1/warnings')], ['NAME_UNREADABLE', []], sellerVerusId);
      }
    });
    it('the settings of the node: https, or this computer, and never shown again', async () => {
      for (const [url, why] of [['http://node.example/', /https/], ['nonsense', /isn't an address/], ['https://me:hunter22@node.example/', /J41_CHAIN_RPC_USER/]] as [string, RegExp][]) {
        process.env.J41_CHAIN_RPC_URL = url;
        const r = await refused('SELLER_UNREAD');
        assert.match(r.error, why);
        assert.doesNotMatch(JSON.stringify(r), /hunter22|node\.example/);
      }
      delete process.env.J41_CHAIN_RPC_URL;
      process.env.J41_CHAIN_RPC_PASSWORD = 'hunter22';
      assert.doesNotMatch(JSON.stringify(await refused('SELLER_UNREAD')), /hunter22/);
    });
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
    // The award has a line of its own in the rules from SDK 2.24 on. Before that nothing is said in its place.
    for (const kind of ['application', 'bounty-award'].filter((k) => (READERS_KINDS as readonly string[]).includes(k)) as ReadersKind[]) {
      const { short, aside } = whoCanRead(kind);
      assert.ok(description.includes(short) && description.includes(aside), `${kind} in ${description}`);
    }
    assert.doesNotMatch(description, /bounty-award|undefined/);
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
