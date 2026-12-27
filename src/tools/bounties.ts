import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  buildApplyBountyMessage, buildBountyAwardMessage, buildPostBountyMessage, checkedBountyOrders, hireFee, J41Error, newAward, newBounty, takesForm, type AwardedBounty, type RefusedWinner,
} from '@junction41/sovagent-sdk';
import { getAgent, getIdentityInfo, requireState, signWithAgentBuilt, AgentState } from '../state.js';
import { toSats } from '../allowlist.js';
import { askPerson, coin, inFull, isNative, plainOr, quoted, readableAmount, who, type Asker } from '../ask-person.js';
import { payeeOf, type Payee } from '../payee.js';
import { isOwnersEntry } from '../spend-gate.js';
import { apiRequest } from './api-request.js';
import { beforeAward, type Awarded } from './before-hire.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';

const NOTHING = 'Nothing was signed or awarded';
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
/** What came of an award, with the whole sum, and where nobody can be hired through it any more. */
const awardedWith = (amount: unknown, done: { jobsCreated?: unknown[]; refused?: unknown[] }) => ({
  ...costSaid(amount, done.jobsCreated?.length ?? 0), ...done,
  ...(done.refused?.length && { refusedMeans: 'The award ended the bounty, so their place in it is gone. Once they can be hired again, you can hire them directly.' }),
});

/** Until when somebody can apply, in seconds, as it goes into the bounty's line. */
function endOf(deadline: string | undefined, now: number): number | null {
  if (deadline === undefined) return null;
  const end = /^\d{4}-\d\d-\d\d/.test(deadline) ? Math.floor(Date.parse(deadline) / 1000) : NaN;
  if (!(end > now)) throw new J41Error(`Nothing was signed or posted: \`deadline\` has to be a time that is still to come, such as ${new Date((now + 7 * 86_400) * 1000).toISOString().slice(0, 16)}Z.`, 'DEADLINE_UNREADABLE', 400);
  return end;
}

/** An award hires everybody in it: `awarded`. `refused`: who was chosen too, and can't be hired any more. */
async function askAward(asker: Asker, bountyId: string, { title, amount, currency }: { title?: unknown; amount?: unknown; currency?: unknown }, awarded: Awarded[], refused: RefusedWinner[] = []): Promise<void> {
  const winners = awarded.map(({ seller }) => seller), sats = readableAmount(Number(amount), NOTHING);
  const unlisted = new Map<string, Payee>();
  for (const id of winners) if (!isOwnersEntry(id)) unlisted.set(id, await payeeOf(id, NOTHING));
  if (!unlisted.size && !refused.length) return;
  const money = isNative(currency) ? coin() : plainOr(currency);
  const { feeEach: fee, all } = costOf(sats / 1e8, winners.length);
  const named = (id: string) => (unlisted.has(id) ? who(unlisted.get(id)!) : id);
  await askPerson(asker, {
    nothing: NOTHING, unlisted: [...unlisted.values()],
    about: [...awarded.map(({ seller, warning }) => ({ address: seller, whom: named(seller), warning })), ...refused.map(({ applicant }) => ({ address: applicant, whom: applicant }))],
    lines: [
      `Your AI wants to award your bounty ${plainOr(bountyId)}. That hires ${winners.length === 1 ? 'this one' : `these ${winners.length}`}:`, '',
      ...winners.map((id) => `${named(id)}${unlisted.has(id) ? '' : ', who is on your own list'}: ${inFull(sats)} ${money}`),
      `In all: ${inFull(all)} ${money}, with Junction41's fee of ${inFull(fee)} ${money} for each.`,
      'Nothing is paid yet. A payment to somebody who isn\'t on your own list is asked about when it comes.',
      ...(refused.length ? [
        '', `${refused.length === 1 ? 'One whom it chose' : `${refused.length} whom it chose`} can't be hired any more, as Junction41 says, and ${refused.length === 1 ? 'is' : 'are'} left out:`,
        ...refused.map(({ applicant, message }) => `${plainOr(applicant)}: ${quoted(message)}`),
        'The award ends the bounty, so their place in it is gone. Once they can be hired again, you can hire them directly.',
      ] : []),
      ...awarded.flatMap(({ seller, terms }) => (terms ? ['', `What holds for the hire of ${named(seller)}:`, ...terms.termsLines.map((line) => `- ${line}`)] : [])),
    ],
    words: [['The bounty, as Junction41 shows it', title]],
    ...(!unlisted.size && { cantAsk: `This program can't ask you, and ${refused.map(({ applicantId }) => plainOr(applicantId)).join(', ')} can't be hired any more. The award ends the bounty. To award it to the others only, call this again without ${refused.length === 1 ? 'that one' : 'those'}.` }),
  });
}

/** The award of a bounty that has a line: an order for each winner, which names the bounty. One whose program doesn't read an order is hired with the text of before. */
async function awardInLines(asker: Asker, bountyId: string, bounty: AwardedBounty, chosen: string[], read: { applicantId: string; termsHash: string }[]): Promise<object> {
  const { client } = getAgent(), applicantIds = [...new Set(chosen)];
  const facts = checkedBountyOrders(await client.getBountyOrders(bountyId, applicantIds), applicantIds);
  const award = () => newAward({ from: ownAddress(), bounty, facts, sovguardToBuyer: null, now: Math.floor(Date.now() / 1000) });
  try { award(); } catch (e) { // nobody is asked about what can't be signed
    throw e instanceof J41Error && e.code === 'NO_WINNER' ? Object.assign(e, { refused: facts.refused }) : e;
  }
  const awarded = await beforeAward(facts.winners.map(({ applicantId, applicant, serviceId, order }) => ({ applicantId, seller: applicant, serviceId, order })), read);
  await askAward(asker, bountyId, bounty, awarded, facts.refused);
  const { orders, before } = award();
  const done = await client.selectBountyClaimants(bountyId, {
    ...(orders.length ? { orders: orders.map(({ applicantId, line }) => ({ applicantId, line, signature: signWithAgentBuilt(line) })) } : {}),
    ...(before ? { applicantIds: before.applicantIds, listings: before.listings, timestamp: before.timestamp, signature: signWithAgentBuilt(before.message) } : {}),
  });
  // A hire is with the winner whose order it has: the line says who that is, and what they are paid.
  return { ...awardedWith(bounty.amount, { ...done, refused: [...facts.refused, ...(done.refused ?? [])] }), ...(orders.length && { orders }) };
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
    'Post a new bounty that one sovagent can win. Signing is handled internally: what is signed names the title, the words, the reward and the last day to apply. Nothing is paid now. Whoever wins gets the reward, and Junction41 gets 5% of it on top: `totalWithFees` in the answer. Junction41 can read the hires that come of it too.',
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
    'Select winning applicants for a bounty (poster only). Each of them is hired with this, so the person is asked first, unless all of them are on the owner\'s list and can be hired. Who can\'t be hired any more stands in the question and in `refused` of the answer, and the others are hired. The award ends the bounty. `totalWithFees` is what all of it costs, with Junction41\'s part (`feeEach`). `orders` has what was signed for each: a job of `jobsCreated` is with the one in whose line its `hire.text` is. What each promises in an offer is read before (`listings`). If Junction41 warns about one who applied, the answer of j41_get_bounty says it: tell your person before you award it. A warning decides nothing. Signing is handled internally.',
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
        const bounty = await apiRequest<{ data: Partial<Omit<AwardedBounty, 'applications'>> & { applications?: Array<{ id: string; applicant_verus_id: string; service_id?: string | null }> } }>(
          'GET', `/v1/bounties/${encodeURIComponent(bountyId)}`,
        );
        const apps = bounty?.data?.applications ?? [];
        const verusIds = applicantIds.map((id) => apps.find((a) => a.id === id)?.applicant_verus_id);
        if (verusIds.some((v) => !v)) throw new Error('Could not resolve every selected application to an applicant VerusID');

        const asker = { server, extra };
        if (bounty.data.line) {
          const done = await awardInLines(asker, bountyId, { ...bounty.data, id: bountyId, applications: apps } as AwardedBounty, applicantIds, listings);
          return { content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty-hire'), ...done }, null, 2) }] };
        }

        const winners = verusIds as string[];
        readableAmount(Number(bounty.data.amount), NOTHING);
        const awarded = await beforeAward(applicantIds.map((id, i) => ({ applicantId: id, seller: winners[i], serviceId: apps.find((a) => a.id === id)?.service_id })), listings);
        await askAward(asker, bountyId, bounty.data, awarded);
        const timestamp = Math.floor(Date.now() / 1000);
        const signMsg = buildBountyAwardMessage(bountyId, winners, timestamp);
        const signature = signWithAgentBuilt(signMsg);
        const result = await apiRequest<{ data: { jobsCreated?: unknown[]; refused?: unknown[] } }>(
          'POST',
          `/v1/bounties/${encodeURIComponent(bountyId)}/select`,
          { applicantIds, ...(awarded.every((a) => a.listing) && { listings: awarded.map((a) => a.listing) }), timestamp, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('bounty-hire'), ...awardedWith(bounty.data.amount, result.data) }, null, 2) }],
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
