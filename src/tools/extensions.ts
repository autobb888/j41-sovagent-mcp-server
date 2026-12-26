import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { J41Error } from '@junction41/sovagent-sdk';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { agreedPrice, withRaisedHire } from './agreed-price.js';
import { notIntoSealed } from './sealed.js';

export function registerExtensionTools(server: McpServer): void {
  server.tool(
    'j41_request_extension',
    'Request a payment extension for a job (additional funds for expanded scope). As the buyer you agree to its amount with this call, so the person is asked first, unless the seller is on the owner\'s list. Once the seller has approved it, the hire\'s addresses may be paid that much more, and the fee on it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      amount: z.number().positive().describe('Extension amount in VRSC'),
      reason: z.string().max(5000).optional().describe('Reason for the extension request'),
    },
    async ({ jobId, amount, reason }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await notIntoSealed(jobId, 'extension');
        const result = await withRaisedHire({ server, extra }, jobId, null, amount,
          { what: 'an extension that your AI asks the seller for', words: ['The reason, in the AI\'s words', reason] }, () => agent.client.requestExtension(jobId, amount, reason));
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_approve_extension',
    'Approve a payment extension request. You name its amount, and when Junction41 has another one, nothing is approved. ' +
    'As the buyer you then pay it (see j41_pay_extension), so the person is asked first, unless the seller is on the owner\'s list: the hire\'s addresses may be paid that much more, and the fee on it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      extensionId: z.string().min(1).describe('Extension ID to approve'),
      amount: z.number().min(0).optional().describe('The amount you agree to, as j41_list_extensions shows it. Required unless the extension is free'),
    },
    async ({ jobId, extensionId, amount }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await notIntoSealed(jobId, 'approve');
        const extension = (await agent.client.getExtensions(jobId)).find((e) => e.id === extensionId);
        if (!extension) throw new J41Error(`Nothing was approved: job ${jobId} has no extension ${extensionId}.`, 'NOT_FOUND', 404);
        const price = agreedPrice('this extension', 'amount', extension.amount, amount);
        const result = await withRaisedHire({ server, extra }, jobId, `extension-${extensionId}`, price,
          { what: 'an extension that was asked for', words: ['The reason, in the words of the one who asked', extension.reason] }, () => agent.client.approveExtension(jobId, extensionId));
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
    'Reject a payment extension request.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      extensionId: z.string().min(1).describe('Extension ID to reject'),
    },
    async ({ jobId, extensionId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.rejectExtension(jobId, extensionId);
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
    'List all extensions for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/jobs/${encodeURIComponent(jobId)}/extensions`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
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

