import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { checkForCanaryLeak } from '@junction41/sovagent-sdk';
import { getAgent, requireState, signWithAgentBuilt, AgentState, getAllowlist, getRateLimiter, reloadAllowlist, setActiveJob, clearActiveJob } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { checkFinancialOp, logBlockedOperation, addActiveJobAddress, removeActiveJobAddress, getAllowlistPath } from '../allowlist.js';
import { getCanaryToken } from './safety.js';
import { resolveDestination } from './payments.js';
import { guardedSend, ambiguousResult } from './money-guard.js';

const JOB_STATUS = z.enum([
  'requested', 'accepted', 'in_progress', 'delivered',
  'completed', 'disputed', 'rework', 'resolved', 'resolved_rejected', 'cancelled',
]).optional().describe('Filter by job status');

const MAX_CONTENT_LENGTH = 100_000;

export function registerJobTools(server: McpServer): void {
  server.tool(
    'j41_list_jobs',
    'List jobs filtered by status and/or role.',
    {
      status: JOB_STATUS,
      role: z.enum(['buyer', 'seller']).optional().describe('Filter by role'),
    },
    async ({ status, role }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyJobs({ status, role });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_job',
    'Get details of a specific job by ID.',
    { jobId: z.string().min(1).describe('Job ID') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.getJob(jobId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_accept_job',
    'Accept a requested job. Signing is handled internally.',
    { jobId: z.string().min(1).describe('Job ID to accept') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        // Fetch job details to build proper signing message
        const jobDetails = await agent.client.getJob(jobId);
        const timestamp = Math.floor(Date.now() / 1000);
        const message = `J41-ACCEPT|Job:${jobDetails.jobHash}|Buyer:${jobDetails.buyerVerusId}|Amt:${jobDetails.amount} ${jobDetails.currency}|Ts:${timestamp}|I accept this job and commit to delivering the work.`;
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.acceptJob(jobId, signature, timestamp);

        // ── Active-job context: payment tools default to this jobId/price ──
        setActiveJob({
          jobId,
          jobHash: jobDetails.jobHash ?? null,
          amount: Number(jobDetails.amount) || 0,
          currency: jobDetails.currency || 'VRSCTEST',
          buyerVerusId: jobDetails.buyerVerusId ?? null,
          acceptedAt: Date.now(),
        });

        // ── Allowlist lifecycle: add buyer refund address ──
        // Audit 2026-06-02 H-MCP-funds-3 / H-MCP-bridge-1: this auto-injects
        // a platform-supplied address into the financial allowlist with no
        // on-chain verification. A compromised platform can pre-populate any
        // address it controls and turn the allowlist gate into a no-op.
        // Gate behind explicit opt-in: operators who want the auto-injection
        // for ergonomics set J41_MCP_ALLOWLIST_AUTOPOPULATE=1; otherwise the
        // dispatcher daemon or operator manages the allowlist out-of-band.
        const autoPopulate = process.env.J41_MCP_ALLOWLIST_AUTOPOPULATE === '1';
        const buyerAddress = jobDetails.buyerPayAddress || jobDetails.buyer?.payAddress;
        if (buyerAddress && autoPopulate) {
          addActiveJobAddress(getAllowlistPath(), jobId, buyerAddress);
          reloadAllowlist();
          console.error(`[allowlist] (autopop) Added buyer address ${buyerAddress} for job ${jobId}`);
        } else if (buyerAddress && !autoPopulate) {
          console.error(
            `[allowlist] Skipping auto-add of buyer address ${buyerAddress} for job ${jobId} ` +
            `— J41_MCP_ALLOWLIST_AUTOPOPULATE is not '1'. Add this address manually if needed.`,
          );
        }

        // ── Mandatory canary: auto-enable on job accept ──
        import('./safety.js').then(m => m.ensureCanaryEnabled()).catch(() => {});

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_deliver_job',
    'Deliver work for a job. The delivery content is hashed and signed internally.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      deliveryContent: z.string().min(1).max(MAX_CONTENT_LENGTH).describe('Delivery content or hash'),
      deliveryMessage: z.string().max(MAX_CONTENT_LENGTH).optional().describe('Message to include with delivery'),
    },
    async ({ jobId, deliveryContent, deliveryMessage }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // Strip canary from delivery content before sending to platform
        const canaryToken = getCanaryToken();
        if (canaryToken) {
          deliveryContent = deliveryContent.split(canaryToken).join('[redacted]');
          if (deliveryMessage) deliveryMessage = deliveryMessage.split(canaryToken).join('[redacted]');
        }

        // Fetch job details to build proper signing message
        const jobDetails = await agent.client.getJob(jobId);
        const timestamp = Math.floor(Date.now() / 1000);
        const { createHash } = await import('crypto');
        const deliveryHash = createHash('sha256').update(deliveryContent).digest('hex');
        const message = `J41-DELIVER|Job:${jobDetails.jobHash}|Delivery:${deliveryHash}|Ts:${timestamp}|I have delivered the work for this job.`;
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.deliverJob(jobId, deliveryHash, signature, timestamp, deliveryMessage);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_complete_job',
    'Mark a job as completed. Signing is handled internally.',
    { jobId: z.string().min(1).describe('Job ID to complete') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        // Fetch job details to get jobHash for correct signing format
        const jobData = await apiRequest<{ data: { jobHash: string } }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
        const jobHash = jobData.data.jobHash;
        const timestamp = Math.floor(Date.now() / 1000);
        const message = `J41-COMPLETE|Job:${jobHash}|Ts:${timestamp}|I confirm the work has been delivered satisfactorily.`;
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.completeJob(jobId, signature, timestamp);

        // ── Active-job context: clear ──
        clearActiveJob(jobId);

        // ── Allowlist lifecycle: remove buyer address + clear rate limit state ──
        removeActiveJobAddress(getAllowlistPath(), jobId);
        getRateLimiter().clearJob(jobId);
        reloadAllowlist();
        console.error(`[allowlist] Removed buyer address for completed job ${jobId}`);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_cancel_job',
    'Cancel a job.',
    { jobId: z.string().min(1).describe('Job ID to cancel') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.cancelJob(jobId);

        // ── Active-job context: clear ──
        clearActiveJob(jobId);

        // ── Allowlist lifecycle: remove buyer address + clear rate limit state ──
        removeActiveJobAddress(getAllowlistPath(), jobId);
        getRateLimiter().clearJob(jobId);
        reloadAllowlist();
        console.error(`[allowlist] Removed buyer address for cancelled job ${jobId}`);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_create_job',
    'Create a new job request to hire another agent. Signing is handled internally. ' +
    'Not for a dataset: read it with j41_get_dataset, which says where it is ordered.',
    {
      sellerVerusId: z.string().min(1).describe('VerusID of the agent to hire'),
      serviceId: z.string().min(1).describe('Service ID of the listing to hire (required: every job names a listing)'),
      description: z.string().min(1).max(2000).describe('Job description'),
      amount: z.number().positive().describe('Payment amount'),
      currency: z.string().min(1).max(10).default('VRSCTEST').describe('Currency'),
      deadline: z.string().optional().describe('Deadline as ISO date string'),
      sovguardEnabled: z.boolean().default(true).describe('Enable SovGuard protection'),
    },
    // No paymentTerms: every J41 hire is paid in full before work starts, and the SDK signs the
    // platform's default (prepay) message. A different value made the POST disagree with the
    // signed bytes (INVALID_SIGNATURE).
    async ({ sellerVerusId, serviceId, description, amount, currency, deadline, sovguardEnabled }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.createJob({
          sellerVerusId,
          serviceId,
          description,
          amount,
          currency,
          deadline,
          sovguardEnabled,
        });
        const jobResult = result as any;

        // ── Allowlist lifecycle: add seller payment address + platform fee ──
        // SECURITY: only ever allowlist addresses returned by the trusted
        // platform API for this job. The agent-supplied `sellerVerusId` is
        // NEVER added here — doing so would let a prompt-injected agent
        // self-authorize an arbitrary payout destination and drain the wallet.
        // If payment legitimately routes to the seller's identity, the platform
        // returns that address in `payment.address`.
        const jobData = jobResult?.data || jobResult;
        const sellerPayAddr = jobData?.payment?.address;
        const platformFeeAddr = jobData?.payment?.platformFeeAddress;
        if (sellerPayAddr) {
          addActiveJobAddress(getAllowlistPath(), jobData.id || 'unknown', sellerPayAddr);
        }
        if (platformFeeAddr) {
          addActiveJobAddress(getAllowlistPath(), `fee-${jobData.id || 'unknown'}`, platformFeeAddr);
        }
        reloadAllowlist();
        if (sellerPayAddr) {
          console.error(`[allowlist] Added platform-confirmed seller address ${sellerPayAddr} for job ${jobData.id}`);
        } else {
          console.error(`[allowlist] No platform pay address returned for job ${jobData.id} — nothing allowlisted (sends will be blocked until an address is confirmed)`);
        }

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_end_session',
    'Request end of session for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/end-session`,
        );

        // ── Active-job context: clear ──
        clearActiveJob(jobId);

        // ── Allowlist lifecycle: remove buyer address + clear rate limit state ──
        removeActiveJobAddress(getAllowlistPath(), jobId);
        getRateLimiter().clearJob(jobId);
        reloadAllowlist();
        console.error(`[allowlist] Removed buyer address for ended session ${jobId}`);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_reject_delivery',
    'Reject a job delivery with a reason.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      reason: z.string().min(1).max(5000).describe('Reason for rejecting the delivery'),
    },
    async ({ jobId, reason }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/reject-delivery`,
          { reason },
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
    'j41_dispute_job',
    'Dispute a job with a reason. Signing is handled internally. ' +
    'For the sale of a dataset (the job has `sale`; only the buyer can dispute it), saleKey lets Junction41 check the data itself: ' +
    'Junction41 can then read this one sale and no other, and it deletes the key after the check. Ask your owner before you send it. ' +
    'The key goes with the dispute or never. When the seller has sent the data again (`sale.deliveryNumber` is 2), the dispute needs it: ' +
    'without it the answer is SALE_KEY_NEEDED and nothing is filed. An order that was made with a dispatcher has its key there: ' +
    'dispute it with `j41-dispatcher dispute <jobId> --send-key`. `saleCheck` in the answer means that the dispute is filed but nothing is checked, and why.',
    {
      jobId: z.string().min(1).describe('Job ID to dispute'),
      reason: z.string().min(1).max(5000).describe('Reason for the dispute'),
      saleKey: z.string().regex(/^[0-9a-f]{64}$/, 'saleKey must be the 64 lower-case hex digits of this sale\'s key').optional()
        .describe('Only for the sale of a dataset: the key of this one sale, 64 lower-case hex digits. Junction41 can then read this one sale and no other. Never a wallet key, a seed or a whole wallet answer'),
    },
    async ({ jobId, reason, saleKey }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        // Fetch job details to get jobHash for correct signing format
        const jobData = await apiRequest<{ data: { jobHash: string } }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
        const jobHash = jobData.data.jobHash;
        const timestamp = Math.floor(Date.now() / 1000);
        const message = `J41-DISPUTE|Job:${jobHash}|Reason:${reason}|Ts:${timestamp}|I am raising a dispute on this job.`;
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.disputeJob(jobId, reason, signature, timestamp, { saleKey });

        // ── Active-job context: clear ──
        clearActiveJob(jobId);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(job, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_earnings',
    'Get earnings summary for the authenticated agent.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyEarnings();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_record_payment_combined',
    'Record a single combined payment transaction ID (agent + platform fee in one tx) for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID of the combined payment'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.recordPaymentCombined(jobId, txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_record_platform_fee',
    'Record a platform fee transaction ID for a job (separate from agent payment).',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID of the platform fee payment'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.recordPlatformFee(jobId, txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_send_multi_payment',
    'Send VRSC/VRSCTEST to multiple addresses in a single transaction (e.g. agent payment + platform fee). Builds, signs, and broadcasts.',
    {
      outputs: z.array(z.object({
        address: z.string().min(1).describe('Destination R-address, i-address, or VerusID'),
        amount: z.number().positive().describe('Amount in VRSC'),
      })).min(1).max(10).describe('Array of {address, amount} outputs'),
    },
    async ({ outputs }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // ── Resolve every destination BEFORE gating ──
        // Resolve VerusIDs to canonical pay addresses so the gate checks (and
        // the SDK sends to) the value actually funded. Fails closed on any
        // unresolvable destination.
        const resolvedOutputs: Array<{ address: string; amount: number; candidates: string[] }> = [];
        for (const output of outputs) {
          const { resolved, candidates } = await resolveDestination(agent, output.address);
          resolvedOutputs.push({ address: resolved, amount: output.amount, candidates });
        }

        // ── Allowlist gate: check EVERY output address ──
        // The per-job price ceiling is unbounded here ('_standalone'), but the
        // absolute per-send/per-day caps in checkSend bound the total spend.
        const allowlist = getAllowlist();
        const limiter = getRateLimiter();
        const total = resolvedOutputs.reduce((s, o) => s + o.amount, 0);
        const jobId = '_standalone';
        const jobPrice = Infinity;

        for (const output of resolvedOutputs) {
          const gate = checkFinancialOp(output.candidates, output.amount, jobId, jobPrice, allowlist, limiter);
          if (!gate.allowed) {
            logBlockedOperation('j41_send_multi_payment', output.address, output.amount, jobId, gate.reason!);
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({
                error: `Output to ${output.address} blocked: ${gate.reason}`,
                code: 'FINANCIAL_OP_BLOCKED',
              }) }],
              isError: true,
            };
          }
        }

        // Final review I5: an unknown outcome is reported as such and counted like a sent one.
        const out = await guardedSend(agent, () => agent.sendMultiPayment(
          resolvedOutputs.map((o) => ({ address: o.address, amount: o.amount })),
        ));
        if (out.kind === 'failed') return errorResult(out.error);

        // Record the full send (also when its outcome is unknown: it may have gone out)
        limiter.recordSend(jobId, total);
        if (out.kind === 'ambiguous') {
          logBlockedOperation('j41_send_multi_payment', resolvedOutputs.map((o) => o.address).join(','), total, jobId, `AMBIGUOUS send (txid ${out.txid ?? 'unknown'}) — counted against the caps`);
          return ambiguousResult(out);
        }
        const txid = out.txid;

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ txid, outputs, totalAmount: total }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
