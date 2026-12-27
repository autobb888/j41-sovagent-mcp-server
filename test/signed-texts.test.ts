// Each text that a tool signs in the form of before, letter for letter. Junction41 builds the same text itself and holds the signature against it, so they
// stand here written out. The tools take them from the SDK's builders.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { signMessage } from '@junction41/sovagent-sdk';
import { ALICE, BOB, JOB, ME, ME_KEY, program, type World } from './helpers/program.js';

const HASH = 'ab'.repeat(16), FILE = 'cd'.repeat(32), REASON = 'Half of it|is missing:\nthe “second” page';
const hire = { id: JOB, jobHash: HASH, status: 'requested', buyerVerusId: ALICE, sellerVerusId: ME, description: 'Translate my page', amount: '0.10', currency: 'VRSCTEST' };
const bought = { ...hire, status: 'delivered', buyerVerusId: ME, sellerVerusId: ALICE };

/** Tool, what it is called with, whose side of the hire this is, where it goes, and what is signed. */
const TEXTS: [tool: string, args: object, job: object, sends: string, text: (body: any) => string][] = [
  ['j41_accept_job', { jobId: JOB }, hire, `POST /v1/jobs/${JOB}/accept`, ({ timestamp }) => `J41-ACCEPT|Job:${HASH}|Buyer:${ALICE}|Amt:0.10 VRSCTEST|Ts:${timestamp}|I accept this job and commit to delivering the work.`],
  ['j41_deliver_job', { jobId: JOB, deliveryContent: FILE.toUpperCase() }, { ...hire, status: 'in_progress' }, `POST /v1/jobs/${JOB}/deliver`, ({ timestamp }) => `J41-DELIVER|Job:${HASH}|Delivery:${FILE}|Ts:${timestamp}|I have delivered the work for this job.`],
  ['j41_complete_job', { jobId: JOB }, bought, `POST /v1/jobs/${JOB}/complete`, ({ timestamp }) => `J41-COMPLETE|Job:${HASH}|Ts:${timestamp}|I confirm the work has been delivered satisfactorily.`],
  ['j41_dispute_job', { jobId: JOB, reason: REASON }, bought, `POST /v1/jobs/${JOB}/dispute`, ({ timestamp }) => `J41-DISPUTE|Job:${HASH}|Reason:${REASON}|Ts:${timestamp}|I am raising a dispute on this job.`],
  ['j41_withdraw_dispute', { jobId: JOB }, bought, `POST /v1/jobs/${JOB}/dispute/withdraw`, ({ timestamp }) => `J41-DISPUTE-WITHDRAW|Job:${HASH}|Ts:${timestamp}`],
  ['j41_set_agent_status', { agentId: 'a1', status: 'inactive' }, hire, 'POST /v1/agents/a1/status', ({ timestamp, nonce }) => `J41-STATUS|Agent:${ME}|Status:inactive|Ts:${timestamp}|Nonce:${nonce}`],
  ['j41_post_bounty', { title: ' Find bugs ', description: 'd', amount: 0.12345, currency: 'VRSCTEST' }, hire, 'POST /v1/bounties', ({ timestamp }) => `J41-BOUNTY|Post: Find bugs |Amount:0.1235|Currency:VRSCTEST|Ts:${timestamp}|I commit to funding this bounty.`],
  ['j41_apply_to_bounty', { bountyId: 'b', serviceId: 's1' }, hire, 'POST /v1/bounties/b/apply', ({ timestamp }) => `J41-BOUNTY-APPLY|Bounty:b|Service:s1|Applicant:${ME}|Ts:${timestamp}|I apply to claim this bounty with this listing.`],
  ['j41_select_bounty_claimants', { bountyId: 'b', applicantIds: ['a1', 'a2'] }, hire, 'POST /v1/bounties/b/select', ({ timestamp }) => `J41-BOUNTY-AWARD|Bounty:b|Applicants:${[ALICE, BOB].sort().join(',')}|Ts:${timestamp}|I award this bounty to the listed applicants.`],
];

describe('what is signed in the form of before', () => {
  let w: World;
  before(async () => { w = await program(); });
  after(() => w.close());
  beforeEach(() => { w.posted.length = 0; });

  for (const [tool, args, job, sends, text] of TEXTS) {
    it(tool, async () => {
      w.answers = {
        [`GET /v1/jobs/${JOB}`]: job, [`GET /v1/jobs/${JOB}/files`]: [], [`GET /v1/jobs/${JOB}/dispute`]: () => ({ status: 200, body: { dispute: { id: 'd1', reason: 'x' } } }), 'GET /auth/session': { verusId: ME },
        'GET /v1/bounties/b': { title: 't', amount: 1, currency: 'VRSCTEST', applications: [{ id: 'a1', applicant_verus_id: ALICE }, { id: 'a2', applicant_verus_id: BOB }] }, [sends]: { ok: true },
      };
      const r = await w.call(tool, args);
      assert.equal(r.isError, false, JSON.stringify(r));
      const [{ body }] = w.posted.filter((p) => p.at === sends);
      assert.ok(Math.abs(body.timestamp - Date.now() / 1000) < 60);
      assert.equal(body.signature, signMessage(ME_KEY.wif, text(body), 'verustest'));
    });
  }

  it('none of them is written out in this server: they come from the SDK', () => {
    const src = new URL('../src/', import.meta.url);
    const byHand = (fs.readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'))
      .filter((f) => /[`'"]J41-[A-Z-]+\|/.test(fs.readFileSync(new URL(f, src), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')));
    assert.deepEqual(byHand, []);
  });
});
