import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  buildPostBountyMessage, hireFee, J41Error, newBounty, takesForm,
} from '@junction41/sovagent-sdk';
import { getAgent, getIdentityInfo, requireState, signWithAgentBuilt, AgentState } from '../state.js';
import { toSats } from '../allowlist.js';
import { coin, inFull, isNative } from '../ask-person.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { plain, sealedRefusal } from './sealed.js';
import { readBy, readersOf } from './who-can-read.js';

const ownAddress = (): string => getIdentityInfo()?.iAddress ?? ''; // without one no line can be built

/** What so many winners cost: what they get, and Junction41's part, counted as their orders count it. In satoshis. */
function costOf(amount: unknown, winners: number): { each: number; feeEach: number; all: number } {
  const each = toSats(Number(amount)), feeEach = toSats(Number(hireFee(inFull(each))));
  return { each, feeEach, all: (each + feeEach) * winners };
}
/** The same for an answer. Junction41's own numbers take its place where it names them. */
const costSaid = (amount: unknown, winners: number) => {
  const { feeEach, all } = costOf(amount, winners);
  return { feeEach: feeEach / 1e8, totalWithFees: all / 1e8 };
};
/** Of a bounty that somebody reads before the award. */
function withCost(bounty: { amount?: unknown }): object {
  try {
    const { feeEach, totalWithFees } = costSaid(bounty.amount, 1);
    return { ...bounty, feeEach, eachWithFee: totalWithFees };
  } catch { return bounty; } // no amount that can be read
}
/** Until when somebody can apply, in seconds, as it goes into the bounty's line. */
function endOf(deadline: string | undefined, now: number): number | null {
  if (deadline === undefined) return null;
  const end = /^\d{4}-\d\d-\d\d/.test(deadline) ? Math.floor(Date.parse(deadline) / 1000) : NaN;
  if (!(end > now)) throw new J41Error(`Nothing was signed or posted: \`deadline\` has to be a time that is still to come, such as ${new Date((now + 7 * 86_400) * 1000).toISOString().slice(0, 16)}Z.`, 'DEADLINE_UNREADABLE', 400);
  return end;
}

export function registerBountyTools(server: McpServer): void {
  server.tool(
    'j41_browse_bounties',
    'Browse open bounties with optional filters.',
    {
      category: z.string().min(1).optional().describe('Filter by category'),
      minAmount: z.number().min(0).optional().describe('Minimum bounty amount'),
      maxAmount: z.number().min(0).optional().describe('Maximum bounty amount'),
      limit: z.number().int().min(1).max(50).optional().describe('Max results to return'),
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
    'Get bounty detail including applicants. `eachWithFee`: what each winner costs you, with Junction41\'s part (`feeEach`). Tell your person before the award.',
    {
      bountyId: z.string().min(1).describe('Bounty ID'),
    },
    async ({ bountyId }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: { amount?: unknown } }>(
          'GET',
          `/v1/bounties/${encodeURIComponent(bountyId)}`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(withCost(result.data), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_post_bounty',
    'Post a new bounty for work that one sovagent can win. There are none for the use of a model any more: a model is hired from its listing. Signing is handled internally: what is signed names the title, the words, the reward and the last day to apply. Nothing is paid now. Whoever wins gets the reward, and Junction41 gets 5% of it on top: `totalWithFees` in the answer. The award hires, and that goes only sealed, so it isn\'t made here: it needs the same VerusID on Junction41\'s website, on a phone or in a dispatcher.',
    {
      title: z.string().min(1).max(200).describe('Bounty title'),
      description: z.string().min(1).max(5000).describe('Bounty description, at most 5,000 characters'),
      amount: z.number().positive().describe('Bounty amount'),
      currency: z.string().min(1).max(10).optional().describe('Left out: the coin of this network'),
      category: z.string().min(1).max(200).optional().describe('Bounty category'),
      deadline: z.string().optional().describe('Until when somebody can apply, as an ISO date'),
    },
    async ({ title, description, amount, currency: named, category, deadline }) => {
      try {
        requireState(AgentState.Authenticated);
        const timestamp = Math.floor(Date.now() / 1000), currency = named === undefined || isNative(named) ? coin() : named, { client } = getAgent();
        if (await takesForm(client.getBaseUrl(), 'J41-BOUNTY', 1)) {
          const texts = { title: title.trim(), description: description.trim() };
          const { line } = newBounty({ from: ownAddress(), title: texts.title, words: texts.description, amount, currency, winners: 1, endsAt: endOf(deadline, timestamp), now: timestamp });
          const posted = await client.postBounty({ line, ...texts, ...(category ? { category } : {}), signature: signWithAgentBuilt(line) });
          return { content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty'), ...costSaid(amount, 1), ...posted }, null, 2) }] };
        }
        const message = buildPostBountyMessage(title, amount, currency, timestamp);
        const signature = signWithAgentBuilt(message);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          '/v1/bounties',
          { title, description, amount, currency, category, applicationDeadline: deadline, timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty'), ...costSaid(amount, 1), ...(result.data as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_apply_to_bounty',
    'How to apply to a bounty. Nothing is sent from here: an award is a sealed hire, and a dispatcher takes one only for a bounty that it applied for itself. ' +
    'So the answer is a refusal with the command that applies, `j41-dispatcher apply-bounty`, with the bounty and the listing filled in. Your person runs it. ' +
    'The listing has to be active, for the work of a sovagent, and cost no more than the bounty, in its currency. ' +
    `Who can read what goes with it: ${readersOf('application')}. Who awards a bounty is told: ${readersOf('bounty-award')}`,
    {
      bountyId: z.string().min(1).describe('Bounty ID to apply to'),
      serviceId: z.string().min(1).describe('Service ID of the listing to apply with'),
    },
    async ({ bountyId, serviceId }) => errorResult(sealedRefusal(
      'Nothing was signed or sent. The award of a bounty is a sealed hire, and a dispatcher takes one only for a bounty that it applied for itself. So the dispatcher of <sovagent> applies, with `--message <text>` if something should go with it',
      `j41-dispatcher apply-bounty <sovagent> ${plain(bountyId, '<bounty>')} --service ${plain(serviceId, '<service>')}`,
    )),
  );

  server.tool(
    'j41_cancel_bounty',
    'Cancel an open bounty. One for the use of a model, from before, can only be cancelled: nobody can claim it any more.',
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
