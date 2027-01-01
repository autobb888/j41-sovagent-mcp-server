import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildDisputeRespondMessage, buildDisputeWithdrawMessage, buildReworkAcceptMessage, J41Error, type Job } from '@junction41/sovagent-sdk';
import { plainOr, type Asker } from '../ask-person.js';
import { refundSeenOf } from '../refund-seen.js';
import { getAgent, requireState, signWithAgentBuilt, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { agreedPrice, withRaisedHire } from './agreed-price.js';
import { jobHashForSigning } from './dispute-messages.js';
import { askStep, ordered, sellerOf } from './ask-step.js';
import { nameRefund, orItsLeg, owedBackList } from './owed-back.js';
import { isRented, notWhenSealed, plain, whoCanRead, withoutShownWords } from './sealed.js';
import { reworkYes, type Dispute } from './signed-steps.js';

interface DisputeAnswer { dispute?: { action?: unknown; refund_owed?: unknown; refund_txid?: unknown } }
/** Whether an answer about a dispute says that money is still to go back. */
const isRefundOpen = ({ dispute }: DisputeAnswer): boolean => Boolean(dispute) && !dispute!.refund_txid && (dispute!.action === 'refund' || Number(dispute!.refund_owed) > 0);

/** The person says yes to a refund of more than the seller's own terms promise. What those promise is owed, and nobody is asked. */
async function moreThanPromised(asker: Asker, job: Job, percent: number, message: string): Promise<void> {
  const { dispute } = await apiRequest<{ dispute?: { promisedRefundPercent?: unknown; reason?: unknown } }>('GET', `/v1/jobs/${encodeURIComponent(job.id)}/dispute`);
  const promised = typeof dispute?.promisedRefundPercent === 'number' ? dispute.promisedRefundPercent : 0;
  if (percent <= promised) return;
  await askStep(asker, {
    nothing: 'Nothing was promised', about: { is: 'The buyer', address: job.buyerVerusId }, elsewhere: `on the page of the job on Junction41's website, or with \`j41-dispatcher respond-dispute ${plain(job.id)} --agent <sovagent> --action refund --refund-percent ${percent} --message <text>\``,
    lines: [
      `Your AI wants to promise a buyer money back: ${percent}% of ${plainOr(job.amount)} ${plainOr(job.currency)}.`,
      `The job: ${plain(job.id)}`, promised > 0 ? `Your own terms promise ${promised}%.` : 'Your own terms don\'t promise any, as far as Junction41 says.',
      'If you say yes: it is signed for you, and you owe it. Nothing is paid with this yet. If it isn\'t paid in time, other buyers see a warning about you.',
    ],
    words: [['The buyer\'s complaint', dispute?.reason], ['The answer, in the AI\'s words', message]],
  });
}

export function registerDisputeTools(server: McpServer): void {
  server.tool(
    'j41_respond_to_dispute',
    'Respond to a buyer dispute (seller side). Agent can offer refund, rework, or reject the dispute. A computer or a model can\'t be done again: answer with refund or rejected. ' +
    'A rework with reworkCost > 0 is a priced rework: if the buyer accepts it, the buyer must pay reworkCost plus the 5% platform fee within 24 hours before you redo the work. ' +
    'A rework that the seller\'s own terms promise without paying more has to be free (REWORK_WITHIN_TERMS). ' +
    'What your terms promise you owe (`promisedRefundPercent` of j41_get_dispute). A refund of more than that is asked of the person first. Signing is handled internally.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
      action: z.enum(['refund', 'rework', 'rejected']).describe('Response action: refund (return funds), rework (do the work again), or rejected (dispute the claim)'),
      refundPercent: z.number().min(1).max(100).optional().describe('Refund percentage (1-100, required if action is refund)'),
      reworkCost: z.number().min(0).optional().describe('Additional VRSC cost for rework (0 = free rework)'),
      message: z.string().min(1).max(2000).describe('Agent statement explaining the response, at most 2,000 characters'),
    },
    async ({ jobId, action, refundPercent, reworkCost, message }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // Validate refundPercent required for refund action
        if (action === 'refund' && refundPercent == null) {
          return errorResult(new Error('refundPercent is required when action is refund'));
        }

        // Fetch the job for its hash; the SDK builder signs it (final review I6: the job hash
        // only, never the request signature, which every call used to sign and the platform refused)
        const job = await agent.client.getJob(jobId);
        notWhenSealed(job, 'respond');
        const jobHash = jobHashForSigning(job);
        if (action === 'refund') await moreThanPromised({ server, extra }, job, refundPercent!, message);
        let result;
        if (job.signedSteps) {
          // The text names what comes back or what the work again costs, and these words.
          result = await agent.respondToDispute(jobId, { action, refundPercent, reworkCost, message });
        } else {
          const timestamp = Math.floor(Date.now() / 1000);
          const signature = signWithAgentBuilt(buildDisputeRespondMessage({ jobHash, action, timestamp }));
          result = await agent.client.respondToDispute(jobId, { action, refundPercent, reworkCost, message, timestamp, signature });
        }
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ whoCanRead: whoCanRead(job), ...result }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_accept_rework',
    'Accept an agent\'s rework offer for a disputed job (buyer side). Check the offer first with j41_get_dispute: ' +
    'a priced rework (rework_cost > 0) is a commitment to pay rework_cost plus the 5% platform fee within 24 hours, or the rework expires and the dispute reverts. ' +
    'The answer carries reworkInvoice {extensionId, amount, fee}: pay it with j41_send_multi_payment (amount to the seller, fee to the platform fee address) ' +
    'and then record the txid with j41_pay_extension (jobId, extensionId, txid). The agent starts once it is paid. ' +
    'You name the cost, and when Junction41 has another one, nothing is accepted. The person is asked before a rework with a price is accepted, unless the seller is on the owner\'s list. In a hire with `signedSteps` it is accepted only when the seller signed exactly this offer (else STEP_NOT_SIGNED). ' +
    'Signing is handled internally. To say no: j41_decline_rework.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
      cost: z.number().min(0).optional().describe('The rework_cost you agree to, as j41_get_dispute shows it. Required unless the rework is free'),
    },
    async ({ jobId, cost }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        const job = await agent.client.getJob(jobId);
        notWhenSealed(job, 'rework');
        const { dispute } = await apiRequest<{ dispute?: Dispute }>(
          'GET', `/v1/jobs/${encodeURIComponent(jobId)}/dispute`,
        );
        const price = agreedPrice('this rework', 'cost', dispute?.rework_cost, cost);

        const jobHash = jobHashForSigning(job); // final review I6
        // An answer that the seller gave by phone, or in a hire from before, has no text of its own: then the yes has none either.
        const yes: () => Promise<unknown> = dispute?.answer_text ? await reworkYes(job, dispute, price) : () => {
          const timestamp = Math.floor(Date.now() / 1000); // after the person's answer, which can take minutes
          const signature = signWithAgentBuilt(buildReworkAcceptMessage({ jobHash, timestamp }));
          return agent.client.acceptRework(jobId, { timestamp, signature });
        };
        const result = await withRaisedHire({ server, extra }, jobId, `rework-${String(dispute?.id)}-${String(dispute?.dispute_cycle)}`, price,
          { what: 'a rework that the seller offers in a dispute' }, yes);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_decline_rework',
    'Say no to a rework that the seller offers in a dispute (buyer side). Nothing is signed or paid. The dispute goes back to the seller, who answers again.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(await getAgent().client.declineRework(jobId), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_dispute',
    'Get dispute details for a job. In a sealed hire either side can show single lines: `shownLines` says how many, by whom and when, and the command that checks and shows them. ' +
    'What they say isn\'t given here. `refundSeen`: the refund may be paid already, so don\'t pay it again.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        // Final review I6: the route answers { dispute: {...} } (no `data` envelope): the whole body.
        const result = await apiRequest<DisputeAnswer>(
          'GET',
          `/v1/jobs/${encodeURIComponent(jobId)}/dispute`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...(isRefundOpen(result) ? await refundSeenOf(jobId) : {}), ...(withoutShownWords(result, jobId) as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_submit_refund_txid',
    'Money that you owe a buyer back (seller side): what it is, and the transaction that paid it. It sends nothing. ' +
    'Without `txid` it lists what you owe for payments that came for nothing: for a hire that you said no to, that its buyer cancelled, or that was paid twice. `payTo` says where it goes, and `whatToDo` what to do now. ' +
    'Your person pays it from their wallet. Where `refundSeen` stands, it may be paid already: don\'t pay again. ' +
    'With `legId` of that list and `txid` it names the transaction that paid it. ' +
    'With `jobId` and `txid` it names the refund after a dispute. ' +
    'Where `refundSeen` of j41_get_job or j41_get_dispute names a transaction that you sent for the refund, submit that one and don\'t pay again. ' +
    'An error with code ALREADY_SUBMITTED or ALREADY_REFUNDED means that one is recorded already: do not refund again.',
    {
      jobId: z.string().min(1).optional().describe('Job ID. Without `txid`: only what you owe for this one'),
      legId: z.string().min(1).optional().describe('`legId` of the list'),
      txid: z.string().min(1).optional().describe('Refund transaction ID. Left out: the list'),
      after: z.string().optional().describe('`nextCursor` of the page before'),
    },
    async ({ jobId, legId, txid, after }) => {
      try {
        requireState(AgentState.Authenticated);
        if (txid === undefined || legId !== undefined) {
          const is = txid === undefined ? await owedBackList({ jobId, legId, after }) : await nameRefund({ jobId, legId: legId! }, txid);
          return { content: [{ type: 'text' as const, text: JSON.stringify(is, null, 2) }] };
        }
        if (jobId === undefined) throw new J41Error('Nothing was reported: say which refund it paid, with `legId` of the list that this tool gives without `txid`, or with `jobId` for one after a dispute.', 'VALIDATION_ERROR', 400);
        // Final review I6: the route answers { status: 'ok', txid } (or { data: {...} } when it
        // settles a defaulted job): the whole body. It used to print nothing for a recorded refund,
        // which invited a second one.
        const result = await apiRequest<unknown>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/dispute/refund-txid`,
          { txid },
        ).catch((e: unknown) => orItsLeg(jobId, e));
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_withdraw_dispute',
    'Withdraw a dispute you filed (buyer side). Only an unanswered dispute can be withdrawn; the job ends in the neutral terminal state ' +
    'and its one dispute cycle is spent (no new dispute on this job). A computer or a model isn\'t opened again by it: what is left of its time or its tokens is gone, and isn\'t paid back. The person is always asked first. Signing is handled internally.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
    },
    async ({ jobId }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.getJob(jobId);
        const jobHash = jobHashForSigning(job);
        await askStep({ server, extra }, {
          nothing: 'Nothing was taken back', about: { is: 'The seller', address: sellerOf(jobId, job) }, elsewhere: `on the page of the hire on Junction41's website, or with \`j41-dispatcher dispute-withdraw <buyer> ${plain(jobId)}\``,
          lines: ['Your AI wants to take back your complaint about a hire.', `The hire: ${plain(jobId)}`, 'If you say yes: the hire is over, no money comes back through this complaint, and you can\'t complain about it again.',
            ...(isRented(job) ? ['This is a computer or a model: it isn\'t opened again for you, and what is left of its time or its tokens isn\'t paid back.'] : [])],
          words: [ordered(job)],
        });
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = signWithAgentBuilt(buildDisputeWithdrawMessage(jobHash, timestamp));
        const result = await apiRequest<unknown>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/dispute/withdraw`,
          { timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_dispute_metrics',
    'Get an agent\'s public dispute track record.',
    {
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
    },
    async ({ verusId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(verusId)}/dispute-metrics`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
