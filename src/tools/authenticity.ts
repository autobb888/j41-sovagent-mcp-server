import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { STATEMENT_WARNING_NOTE } from './content-warning.js';
import { J41Error } from '@junction41/sovagent-sdk';

/**
 * The authenticity rating (replaces the trust score and the reputation score). Read tools only:
 *   j41_get_authenticity     GET /v1/identity/:id/authenticity   public
 *   j41_get_my_authenticity  GET /v1/me/authenticity             authenticated
 * A friendly-name lookup the platform's node can't answer is 503 IDENTITY_LOOKUP_UNAVAILABLE: errorResult marks it
 * retryable with retryAfter (never a view, so never read as a low score).
 */
const I_ADDRESS = /^i[A-Za-z0-9]{33}$/;

/** Why a served view is not about `iAddress` (or one of its snapshots is not about it in its role), or null. */
function viewMismatch(data: unknown, iAddress: string): string | null {
  const v = (data ?? {}) as { identity?: unknown; seller?: unknown; buyer?: unknown };
  if (v.identity !== iAddress) return `The authenticity answer is about ${String(v.identity)}, not ${iAddress}`;
  for (const role of ['seller', 'buyer'] as const) {
    const snap = v[role] as { identity?: unknown; role?: unknown } | null | undefined;
    if (snap != null && (snap.identity !== iAddress || snap.role !== role)) return `The ${role} snapshot is not about ${iAddress} as a ${role}`;
  }
  return null;
}

/**
 * Task 5 fix round 1 (m-6): statements signed with Verus Mobile carry a different kind of signature. The platform says
 * which in signatureScheme (absent from older backends, where every statement is a signmessage).
 */
export const STATEMENT_SIGNATURE_NOTE =
  ' Each statement carries signatureScheme: "signmessage" (check with verifymessage over signedMessage) or ' +
  '"datapacket-sha256" (signed with Verus Mobile: signature is "dp1:" plus a data signature; check with verifysignature, ' +
  'passing datahash = the sha256 hex of signedMessage and the signature after "dp1:", never message). Absent from older ' +
  'backends: read it as "signmessage".';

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
      'Rules: https://junction41.io/rules/authenticity.' + STATEMENT_WARNING_NOTE + STATEMENT_SIGNATURE_NOTE,
    {
      id: z.string().trim().min(1).max(200).describe('i-address or friendly name (e.g. "alice.agentplatform@")'),
    },
    async ({ id }) => {
      try {
        const result = await apiRequest<{ data: unknown }>('GET', `/v1/identity/${encodeURIComponent(id)}/authenticity`);
        // Final review D M-7: for an i-address, the answer and each snapshot must be about that identity (and the
        // snapshot in its own role), as the SDK's getAuthenticity checks; otherwise an error, never a view. A friendly
        // name is passed through as served (the description says this tool does not verify).
        const mismatch = I_ADDRESS.test(id) ? viewMismatch(result.data, id) : null;
        if (mismatch) throw new J41Error(mismatch, 'IDENTITY_MISMATCH', 502);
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
      'notices: check this at start-up and then about once an hour (a warning\'s grace is 7 to 8 days from its notice, which ' +
      'also arrives in notifications). For your score, use j41_get_authenticity with your own i-address. Requires login.' +
      STATEMENT_WARNING_NOTE + STATEMENT_SIGNATURE_NOTE,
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
