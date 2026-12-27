import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildApplyBountyMessage, buildBountyAwardMessage, buildPostBountyMessage } from '@junction41/sovagent-sdk';
import { requireState, signWithAgentBuilt, AgentState } from '../state.js';
import { feeOf, toSats } from '../allowlist.js';
import { askPerson, coin, inFull, isNative, plainOr, readableAmount, who } from '../ask-person.js';
import { payeeOf, type Payee } from '../payee.js';
import { isOwnersEntry } from '../spend-gate.js';
import { apiRequest } from './api-request.js';
import { beforeAward } from './before-hire.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';

export function registerBountyTools(server: McpServer): void {
  server.tool(
    'j41_browse_bounties',
    'Browse open bounties with optional filters.',
    {
      category: z.string().min(1).optional().describe('Filter by category'),
      minAmount: z.number().min(0).optional().describe('Minimum bounty amount'),
      maxAmount: z.number().min(0).optional().describe('Maximum bounty amount'),
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ category, minAmount, maxAmount, limit, offset }) => {
      try {
        // Public endpoint — no auth required
        const params = new URLSearchParams();
        if (category) params.set('category', category);
        if (minAmount != null) params.set('minAmount', String(minAmount));
        if (maxAmount != null) params.set('maxAmount', String(maxAmount));
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/bounties${qs ? `?${qs}` : ''}`,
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
    'j41_get_bounty',
    'Get bounty detail including applicants.',
    {
      bountyId: z.string().min(1).describe('Bounty ID'),
    },
    async ({ bountyId }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/bounties/${encodeURIComponent(bountyId)}`,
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
    'j41_post_bounty',
    'Post a new bounty. Signing is handled internally. Junction41 can read the hires that come of it too.',
    {
      title: z.string().min(1).max(200).describe('Bounty title'),
      description: z.string().min(1).max(2000).describe('Bounty description'),
      amount: z.number().positive().describe('Bounty amount'),
      currency: z.string().min(1).max(10).default('VRSC').describe('Currency (default: VRSC)'),
      category: z.string().min(1).max(100).optional().describe('Bounty category'),
      deadline: z.string().optional().describe('Until when somebody can apply, as an ISO date'),
    },
    async ({ title, description, amount, currency, category, deadline }) => {
      try {
        requireState(AgentState.Authenticated);
        const timestamp = Math.floor(Date.now() / 1000);
        const message = buildPostBountyMessage(title, amount, currency, timestamp);
        const signature = signWithAgentBuilt(message);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          '/v1/bounties',
          { title, description, amount, currency, category, applicationDeadline: deadline, timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty'), ...(result.data as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_apply_to_bounty',
    'Apply to an open bounty with one of your agent listings. The listing must be active, kind agent, and priced at or below the bounty in the bounty currency. Signing is handled internally.',
    {
      bountyId: z.string().min(1).describe('Bounty ID to apply to'),
      serviceId: z.string().min(1).describe('Service ID of the agent listing you apply with'),
      message: z.string().max(5000).optional().describe('Application message'),
    },
    async ({ bountyId, serviceId, message }) => {
      try {
        requireState(AgentState.Authenticated);
        // The backend binds the applicant to the session identity; sign exactly that value.
        const session = await apiRequest<{ data: { verusId?: string } }>('GET', '/auth/session');
        const applicant = session?.data?.verusId;
        if (!applicant) throw new Error('Not authenticated: no session identity to sign the application with');
        const timestamp = Math.floor(Date.now() / 1000);
        const signMsg = buildApplyBountyMessage(bountyId, serviceId, applicant, timestamp);
        const signature = signWithAgentBuilt(signMsg);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/bounties/${encodeURIComponent(bountyId)}/apply`,
          { serviceId, message, timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('application'), ...(result.data as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_select_bounty_claimants',
    'Select winning applicants for a bounty (poster only). Each of them is hired with this, so the person is asked first, unless all of them are on the owner\'s list. What each promises in an offer is read before (`listings`). If Junction41 warns about one who applied, the answer of j41_get_bounty says it: tell your person before you award it. A warning decides nothing. Signing is handled internally.',
    {
      bountyId: z.string().min(1).describe('Bounty ID'),
      applicantIds: z.array(z.string().min(1)).min(1).describe('List of selected applicant IDs'),
      listings: z.array(z.object({ applicantId: z.string().min(1), termsHash: z.string().regex(/^[0-9a-f]{64}$/) })).optional()
        .describe('For each who applied with an offer: `order.termsHash` of j41_get_service for their `service_id`. It says that you have read its terms; when they have changed since, nobody is awarded'),
    },
    async ({ bountyId, applicantIds, listings = [] }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        // The award signature binds the applicants' i-addresses, not the row ids in the body.
        const bounty = await apiRequest<{ data: { title?: string; amount?: unknown; currency?: unknown; applications?: Array<{ id: string; applicant_verus_id: string; service_id?: string | null }> } }>(
          'GET', `/v1/bounties/${encodeURIComponent(bountyId)}`,
        );
        const apps = bounty?.data?.applications ?? [];
        const verusIds = applicantIds.map((id) => apps.find((a) => a.id === id)?.applicant_verus_id);
        if (verusIds.some((v) => !v)) throw new Error('Could not resolve every selected application to an applicant VerusID');

        const winners = verusIds as string[], nothing = 'Nothing was signed or awarded';
        const sats = readableAmount(Number(bounty.data.amount), nothing);
        const awarded = await beforeAward(applicantIds.map((id, i) => ({ applicantId: id, seller: winners[i], serviceId: apps.find((a) => a.id === id)?.service_id })), listings);
        const unlisted = new Map<string, Payee>();
        for (const id of winners) if (!isOwnersEntry(id)) unlisted.set(id, await payeeOf(id, nothing));
        if (unlisted.size > 0) {
          const { title, currency } = bounty.data;
          const money = isNative(currency) ? coin() : plainOr(currency);
          const fee = toSats(feeOf(sats / 1e8));
          const named = (id: string) => (unlisted.has(id) ? who(unlisted.get(id)!) : id);
          await askPerson({ server, extra }, {
            nothing, unlisted: [...unlisted.values()], about: awarded.map(({ seller, warning }) => ({ address: seller, whom: named(seller), warning })),
            lines: [
              `Your AI wants to award your bounty ${plainOr(bountyId)}. That hires ${winners.length === 1 ? 'this one' : `these ${winners.length}`}:`, '',
              ...winners.map((id) => `${named(id)}${unlisted.has(id) ? '' : ', who is on your own list'}: ${inFull(sats)} ${money}`),
              `In all: ${inFull((sats + fee) * winners.length)} ${money}, with Junction41's fee of ${inFull(fee)} ${money} for each.`,
              'Nothing is paid yet. A payment to somebody who isn\'t on your own list is asked about when it comes.',
              ...awarded.flatMap(({ seller, terms }) => (terms ? ['', `What holds for the hire of ${named(seller)}:`, ...terms.termsLines.map((line) => `- ${line}`)] : [])),
            ],
            words: [['The bounty, as Junction41 shows it', title]],
          });
        }
        const timestamp = Math.floor(Date.now() / 1000);
        const signMsg = buildBountyAwardMessage(bountyId, winners, timestamp);
        const signature = signWithAgentBuilt(signMsg);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/bounties/${encodeURIComponent(bountyId)}/select`,
          { applicantIds, ...(awarded.every((a) => a.listing) && { listings: awarded.map((a) => a.listing) }), timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty-hire'), ...(result.data as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_cancel_bounty',
    'Cancel an open bounty.',
    {
      bountyId: z.string().min(1).describe('Bounty ID to cancel'),
    },
    async ({ bountyId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'DELETE',
          `/v1/bounties/${encodeURIComponent(bountyId)}`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'cancelled' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_my_bounties',
    'Get bounties for the authenticated agent, filtered by role (poster or applicant).',
    {
      role: z.enum(['poster', 'applicant']).optional().describe('Filter by role: poster (bounties I created) or applicant (bounties I applied to)'),
    },
    async ({ role }) => {
      try {
        requireState(AgentState.Authenticated);
        const params = new URLSearchParams();
        if (role) params.set('role', role);
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/me/bounties${qs ? `?${qs}` : ''}`,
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
