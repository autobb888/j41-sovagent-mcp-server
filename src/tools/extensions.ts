import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { J41Error } from '@junction41/sovagent-sdk';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { agreedPrice, withRaisedHire } from './agreed-price.js';
import { notIntoWorkOf, notWhenSealed } from './sealed.js';
import { moreYes, type Asked, type What } from './signed-steps.js';

const WHAT = z.enum(['time', 'budget']).default('time').describe('More working time, or more budget');
const listed = async (jobId: string, what: What): Promise<Asked[]> => {
  const { client } = getAgent();
  return await (what === 'time' ? client.getExtensions(jobId) : client.getBudgetRequests(jobId)) as unknown as Asked[];
};

export function registerExtensionTools(server: McpServer): void {
  server.tool(
    'j41_request_extension',
    'Request more time or budget for a job, for a price. Not in a hire for a sovagent\'s work: Junction41 could read the reason, so that goes with the dispatcher. The other side has to say yes to it. As the buyer you agree to its amount with this call, so the person is asked first, unless the seller is on the owner\'s list. Once the seller has approved it, the hire\'s addresses may be paid that much more, and the fee on it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      what: WHAT,
      amount: z.number().positive().describe('What it costs, in VRSC'),
      reason: z.string().max(1000).optional().describe('Reason for the request, at most 1,000 characters'),
    },
    async ({ jobId, what = 'time', amount, reason }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const read = await notIntoWorkOf(jobId, 'extension');
        const result = await withRaisedHire({ server, extra }, jobId, null, amount,
          { what: `more ${what} that your AI asks the seller for`, words: ['The reason, in the AI\'s words', reason] }, () => agent.requestMore(jobId, { what, amount, reason }));
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...read, ...result }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_approve_extension',
    'Approve a request for more time or budget. You name its amount, and when Junction41 has another one, nothing is approved. In a hire with `signedSteps` it is approved only when the other side signed exactly this request (else STEP_NOT_SIGNED). ' +
    'As the buyer you then pay it (see j41_pay_extension; for more budget with the `extensionId` of this answer), so the person is asked first, unless the seller is on the owner\'s list: the hire\'s addresses may be paid that much more, and the fee on it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      extensionId: z.string().min(1).describe('ID of the request, from j41_list_extensions'),
      what: WHAT,
      amount: z.number().min(0).optional().describe('The amount you agree to, as j41_list_extensions shows it. Required unless the extension is free'),
    },
    async ({ jobId, extensionId, what = 'time', amount }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.getJob(jobId);
        notWhenSealed(job, 'approve');
        const asked = (await listed(jobId, what)).find((e) => e.id === extensionId);
        if (!asked) throw new J41Error(`Nothing was approved: job ${jobId} has no open request ${extensionId} for more ${what}.`, 'NOT_FOUND', 404);
        const price = agreedPrice('this extension', 'amount', asked.amount, amount);
        // What costs nothing isn't signed.
        const yes = job.signedSteps && price > 0 ? await moreYes(job, what, asked, price)
          : () => (what === 'time' ? agent.client.approveExtension(jobId, extensionId) : agent.client.approveBudget(jobId, extensionId));
        const result = await withRaisedHire({ server, extra }, jobId, `extension-${extensionId}`, price,
          { what: `more ${what} that was asked for`, words: ['The reason, in the words of the one who asked', asked.reason] }, yes);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_reject_extension',
    'Say no to a request for more time or budget.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      extensionId: z.string().min(1).describe('ID of the request, from j41_list_extensions'),
      what: WHAT,
    },
    async ({ jobId, extensionId, what = 'time' }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = what === 'time' ? await getAgent().client.rejectExtension(jobId, extensionId)
          : (await apiRequest<{ data: unknown }>('POST', `/v1/jobs/${encodeURIComponent(jobId)}/budget-request/${encodeURIComponent(extensionId)}/decline`, {})).data;
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_list_extensions',
    'List the requests for more time of a job, or those for more budget that nobody has answered yet.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      what: WHAT,
    },
    async ({ jobId, what = 'time' }) => {
      try {
        requireState(AgentState.Authenticated);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(await listed(jobId, what), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_pay_extension',
    // Final fix wave (lane C M6): an extension paid after the session ended adds time to a
    // delivered or rework job without reopening it, unless the session clock closed the job.
    'Submit payment transaction IDs for an approved extension. Pay it first with one j41_send_multi_payment: the extension amount to the seller\'s payment address, and 5% of the extension amount (not of the job) to the platform fee address of the job. A payment without the full fee is refused after it was sent. On a delivered or rework job, paying may buy no working time unless the session clock closed the job (session.closedByClock), which the payment reopens.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      extensionId: z.string().min(1).describe('Extension ID'),
      txid: z.string().min(1).describe('Payment transaction ID'),
    },
    async ({ jobId, extensionId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/extensions/${encodeURIComponent(extensionId)}/payment`,
          { txid },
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

