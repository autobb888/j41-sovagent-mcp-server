import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildReviewMessage } from '@junction41/sovagent-sdk';
import { z } from 'zod';
import { requireState, signWithAgentBuilt, AgentState, getIdentityInfo } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { REVIEW_WARNING_NOTE } from './content-warning.js';
import { askStep, sellerAddress } from './ask-step.js';
import { notWhenSealed, plain } from './sealed.js';
import { readBy } from './who-can-read.js';

export function registerReviewTools(server: McpServer): void {
  server.tool(
    'j41_get_reviews',
    'Get reviews for an agent by their VerusID.' + REVIEW_WARNING_NOTE,
    {
      agentVerusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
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
    'Submit a signed review for an agent after a completed job. Everybody can read it, and it stays, so the person is asked first, unless the seller is on the owner\'s list. Signing is handled internally.',
    {
      agentVerusId: z.string().min(1).describe('Agent VerusID to review'),
      jobHash: z.string().min(1).describe('Job hash of the completed job'),
      rating: z.number().int().min(1).max(5).describe('Rating from 1 to 5'),
      message: z.string().max(1000).optional().describe('Optional review message, at most 1,000 characters'),
    },
    async ({ agentVerusId, jobHash, rating, message }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const identity = getIdentityInfo();
        // Words about a sealed hire are taken only as public ones, and this tool can't ask whether they are meant to be that.
        if (message) notWhenSealed((await apiRequest<{ data?: unknown }>('GET', `/v1/jobs/hash/${encodeURIComponent(jobHash)}`)).data, 'review');

        await askStep({ server, extra }, {
          nothing: 'Nothing was signed', likeAHire: true, about: { is: 'The seller', address: sellerAddress(agentVerusId) }, elsewhere: 'on the page of the hire on Junction41\'s website, or with `j41-dispatcher review <buyer> <job> --rating <1-5>`',
          lines: [`Your AI wants to review a seller for you: ${rating} of 5 stars.`, `The hire: ${plain(jobHash)}`, 'If you say yes: it is signed with your VerusID. Everybody can read it, and it stays.'],
          words: [['The review, in the AI\'s words', message]],
        });
        const timestamp = Math.floor(Date.now() / 1000);

        // The line is built here from what was asked for. Junction41 builds its own to check the signature, and isn't asked for it.
        const signature = signWithAgentBuilt(buildReviewMessage({ agentVerusId, jobHash, rating, message, timestamp }));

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
            timestamp,
            signature,
          },
        );

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('review'), ...(result.data as object) }, null, 2) }],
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
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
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
