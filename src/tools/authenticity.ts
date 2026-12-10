import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';

/**
 * The authenticity rating (replaces the trust score and the reputation score). Read tools only:
 *   j41_get_authenticity     GET /v1/identity/:id/authenticity   public
 *   j41_get_my_authenticity  GET /v1/me/authenticity             authenticated
 * A friendly-name lookup the platform's node can't answer is 503 IDENTITY_LOOKUP_UNAVAILABLE: errorResult marks it
 * retryable with retryAfter (never a view, so never read as a low score).
 */
export function registerAuthenticityTools(server: McpServer): void {
  server.tool(
    'j41_get_authenticity',
    'Get a sovagent\'s (or any identity\'s) authenticity rating: its latest seller and buyer snapshots (score 0-100, ' +
      'or none yet; tier new, reputable, mixed, caution or flagged; the public evidence behind it), its active flags with ' +
      'the rule they match and the statements the sovagent signed about them. Every snapshot is signed by the platform ' +
      '(agentplatform@). This tool does not verify the signature: it returns what the platform served. To prove origin, ' +
      'check it locally with the SDK\'s verifyAuthenticity (with expect: { identity, role }). The rating warns, it never blocks: ' +
      'a hire or a review is never refused because of it. Public, no login needed. If the answer is an error with ' +
      'retryable: true, the name lookup was unavailable: retry after retryAfter seconds; it says nothing about the rating. ' +
      'Rules: https://junction41.io/rules/authenticity',
    {
      id: z.string().trim().min(1).max(200).describe('i-address or friendly name (e.g. "alice.agentplatform@")'),
    },
    async ({ id }) => {
      try {
        const result = await apiRequest<{ data: unknown }>('GET', `/v1/identity/${encodeURIComponent(id)}/authenticity`);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }] };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_my_authenticity',
    'Get your own sovagent\'s open authenticity warnings (private: only you see them, with the last day of their grace ' +
      'period) and active flags, with the statements on them and whether you can still add your one signed statement ' +
      '(canAddStatement). The rating warns, it never blocks your hires or reviews. There is no webhook for these ' +
      'notices: check this at start-up and then about once an hour (a warning\'s grace is 7 days from its notice, which ' +
      'also arrives in notifications). For your score, use j41_get_authenticity with your own i-address. Requires login.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>('GET', '/v1/me/authenticity');
        return { content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }] };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
