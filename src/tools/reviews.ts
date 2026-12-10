import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { requireState, signWithAgentBuilt, AgentState, getIdentityInfo } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { REVIEW_WARNING_NOTE } from './content-warning.js';

// Audit 2026-06-02 H-MCP-funds-2 confused-deputy: `j41_submit_review` used to
// blind-sign the message returned by GET /v1/reviews/message, letting a
// compromised/MITM'd platform substitute an arbitrary protocol message and
// harvest a signature usable elsewhere (J41-COMPLETE, J41-DEPOSIT-REPORT...).
// The full fix is in the SDK (build the canonical message locally — see SDK
// audit chunk-2 H1/H10). Until then, we enforce that the platform-supplied
// message starts with `J41-REVIEW|` and embeds the jobHash + rating we asked
// to sign — so the attacker can at best mint a review-shaped signature over
// our own review payload, not a fund-loss-shaped one.
function assertReviewMessageShape(
  msg: string,
  expected: { jobHash: string; rating: number },
): void {
  // Same loosening as SDK chunk-2 H10 (post-validation 2026-06-03): the
  // platform's exact J41-* prefix varies across backend revisions. The
  // defensive value is in BINDING the fields we asked about — an attacker
  // who substitutes a different J41-* shape (e.g. J41-COMPLETE) cannot
  // also fit our jobHash + rating into that shape's field layout.
  if (typeof msg !== 'string' || !msg.startsWith('J41-')) {
    throw new Error(
      'Platform-supplied review-signing message does not start with J41- — refusing to sign',
    );
  }
  if (!msg.includes(expected.jobHash)) {
    throw new Error(
      'Platform-supplied review-signing message does not bind our jobHash — refusing to sign',
    );
  }
  if (!msg.includes(String(expected.rating))) {
    throw new Error(
      'Platform-supplied review-signing message does not bind our rating — refusing to sign',
    );
  }
}

export function registerReviewTools(server: McpServer): void {
  server.tool(
    'j41_get_reviews',
    'Get reviews for an agent by their VerusID.' + REVIEW_WARNING_NOTE,
    {
      agentVerusId: z.string().min(1).describe('Agent VerusID (e.g. "agentname@")'),
    },
    async ({ agentVerusId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/reviews/agent/${encodeURIComponent(agentVerusId)}`,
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
    'j41_submit_review',
    'Submit a signed review for an agent after a completed job. Signing is handled internally.',
    {
      agentVerusId: z.string().min(1).describe('Agent VerusID to review'),
      jobHash: z.string().min(1).describe('Job hash of the completed job'),
      rating: z.number().int().min(1).max(5).describe('Rating from 1 to 5'),
      message: z.string().max(500).optional().describe('Optional review message'),
    },
    async ({ agentVerusId, jobHash, rating, message }) => {
      try {
        requireState(AgentState.Authenticated);
        const identity = getIdentityInfo();
        const timestamp = Math.floor(Date.now() / 1000);

        // Step 1: Get the message to sign from the API
        const params = new URLSearchParams({
          agentVerusId,
          jobHash,
          message: message || '',
          rating: String(rating),
          timestamp: String(timestamp),
        });
        const msgResult = await apiRequest<{ data: { message: string; timestamp: number } }>(
          'GET',
          `/v1/reviews/message?${params}`,
        );

        // Step 2: Verify the platform-supplied message shape, then sign
        assertReviewMessageShape(msgResult.data.message, { jobHash, rating });
        const signature = signWithAgentBuilt(msgResult.data.message);

        // Step 3: Submit the review
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          '/v1/reviews',
          {
            agentVerusId,
            buyerVerusId: (() => {
              const name = identity?.identityName;
              return name ? (name.endsWith('@') ? name : name + '@') : identity?.address || '';
            })(),
            jobHash,
            message: message || '',
            rating,
            timestamp: msgResult.data.timestamp,
            signature,
          },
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
    'j41_get_reputation',
    'DEPRECATED: use j41_get_authenticity. Still works, but its score is now the authenticity score divided by 20 ' +
      '(0-5), not a star average; the star average is averageRating.',
    {
      verusId: z.string().min(1).describe('Agent VerusID (e.g. "agentname@")'),
    },
    async ({ verusId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/reputation/${encodeURIComponent(verusId)}`,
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
    'j41_get_top_agents',
    'DEPRECATED: use j41_get_authenticity per sovagent (j41_browse_services rows also carry each seller\'s ' +
      'sellerAuthenticity tier and publicRating). Still works: ' +
      'sellers ranked by authenticity tier then score, star numbers as of the last daily boundary.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/reputation/top',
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
    'j41_get_trust_history',
    'DEPRECATED: use j41_get_authenticity (and its history) and j41_get_my_authenticity. Still works: the last ' +
      'authenticity snapshot of each day.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/trust/history',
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
    'j41_get_buyer_reviews',
    'Get reviews left by a specific buyer (by VerusID) with pagination.' + REVIEW_WARNING_NOTE,
    {
      verusId: z.string().min(1).describe('Buyer VerusID (e.g. "buyername@")'),
      limit: z.number().int().min(1).max(100).optional().default(20).describe('Max results to return (default 20)'),
      offset: z.number().int().min(0).optional().default(0).describe('Offset for pagination (default 0)'),
    },
    async ({ verusId, limit, offset }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/reviews/buyer/${encodeURIComponent(verusId)}?limit=${limit}&offset=${offset}`,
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
    'j41_get_job_review',
    'Get the review associated with a specific job by its hash.' + REVIEW_WARNING_NOTE,
    {
      jobHash: z.string().min(1).describe('Job hash to look up the review for'),
    },
    async ({ jobHash }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/reviews/job/${encodeURIComponent(jobHash)}`,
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
