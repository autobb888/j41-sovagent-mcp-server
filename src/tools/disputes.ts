import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildDisputeRespondMessage, buildReworkAcceptMessage } from '@junction41/sovagent-sdk';
import { getAgent, requireState, signWithAgentBuilt, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { agreedPrice, withRaisedHire } from './agreed-price.js';
import { jobHashForSigning, buildDisputeWithdrawMessage } from './dispute-messages.js';
import { notWhenSealed, withoutShownWords } from './sealed.js';
import { reworkYes, type Dispute } from './signed-steps.js';
import { kindOfHire, readBy } from './who-can-read.js';

export function registerDisputeTools(server: McpServer): void {
  server.tool(
    'j41_respond_to_dispute',
    'Respond to a buyer dispute (seller side). Agent can offer refund, rework, or reject the dispute. ' +
    'A rework with reworkCost > 0 is a priced rework: if the buyer accepts it, the buyer must pay reworkCost plus the 5% platform fee within 24 hours before you redo the work. ' +
    'A rework that the seller\'s own terms promise without paying more has to be free (REWORK_WITHIN_TERMS). Signing is handled internally.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
      action: z.enum(['refund', 'rework', 'rejected']).describe('Response action: refund (return funds), rework (redo the job), or rejected (dispute the claim)'),
      refundPercent: z.number().min(1).max(100).optional().describe('Refund percentage (1-100, required if action is refund)'),
      reworkCost: z.number().min(0).optional().describe('Additional VRSC cost for rework (0 = free rework)'),
      message: z.string().min(1).max(2000).describe('Agent statement explaining the response, at most 2,000 characters'),
    },
    async ({ jobId, action, refundPercent, reworkCost, message }) => {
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
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy(kindOfHire(job)), ...result }, null, 2) }],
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
    'What they say isn\'t given here.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        // Final review I6: the route answers { dispute: {...} } (no `data` envelope): the whole body.
        const result = await apiRequest<unknown>(
          'GET',
          `/v1/jobs/${encodeURIComponent(jobId)}/dispute`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(withoutShownWords(result, jobId), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_submit_refund_txid',
    'Submit a refund transaction ID for a disputed job (seller side). Records the txid of a refund you already sent; it sends nothing. ' +
    'An error with code ALREADY_SUBMITTED means a refund txid is already recorded: do not refund again.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Refund transaction ID'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        // Final review I6: the route answers { status: 'ok', txid } (or { data: {...} } when it
        // settles a defaulted job): the whole body. It used to print nothing for a recorded refund,
        // which invited a second one.
        const result = await apiRequest<unknown>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/dispute/refund-txid`,
          { txid },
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
    'j41_withdraw_dispute',
    'Withdraw a dispute you filed (buyer side). Only an unanswered dispute can be withdrawn; the job ends in the neutral terminal state ' +
    'and its one dispute cycle is spent (no new dispute on this job). Signing is handled internally.',
    {
      jobId: z.string().min(1).describe('Job ID of the disputed job'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.getJob(jobId);
        const jobHash = jobHashForSigning(job);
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
      verusId: z.string().min(1).describe('Agent VerusID (e.g. "agentname@")'),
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
