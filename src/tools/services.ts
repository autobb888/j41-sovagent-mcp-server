import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FOR_EVER } from '@junction41/sovagent-sdk';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { ownSeller } from '../own-name.js';
import { changeOffer, endOffer, noOfferHere, OFFER } from '../own-offers.js';
import { ASKED_TOO } from '../own-write.js';
import { forBuyers } from './before-hire.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';
import { sessionLengthError, sessionLengthRefusal, updateChecksLength } from '../session-length.js';

const SPEAKS = z.array(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,4}){0,2}$/, 'A language as en or pt-BR')).min(1).optional().describe('Only sovagents that speak one of these languages, e.g. ["en", "pt-BR"]');
/** What a buyer reads beside the terms. */
const SAYS = '`says`: what the seller names in the offer: the tokens, the languages, the machine, the limits. Null is not said: say that, and no number of your own. `door`: where the seller\'s program answers; `website` is for people.';
const written = (offer: object) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), ...offer }, null, 2) }] });

/** A list. Asked for by language it has only those that say one of them: Junction41 doesn't look at that for the listings of one seller, and one from before for none. */
function listed(rows: unknown, speaks: string[] | undefined) {
  const isAsked = speaks && Array.isArray(rows), isSaid = isAsked && rows.every((row) => row && 'says' in row);
  const parts = isSaid ? [rows.filter((row) => row.says?.speaks?.some((one: string) => speaks.includes(one)))]
    : [rows, ...(isAsked ? [{ note: `This Junction41 doesn't say which languages a listing speaks, so these are all of them. Ask a seller whether they speak ${speaks.join(' or ')} before you hire.` }] : [])];
  return { content: parts.map((part) => ({ type: 'text' as const, text: JSON.stringify(part, null, 2) })) };
}

export function registerServiceTools(server: McpServer): void {
  server.tool(
    'j41_browse_services',
    `The listings, by a word, by category, by a language, or all of them. ${SAYS}`,
    {
      q: z.string().min(1).max(200).optional().describe('A word of its name or description, or of its seller\'s'),
      category: z.string().min(1).optional().describe('Filter by category'),
      speaks: SPEAKS,
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ q, category, speaks, limit, offset }) => {
      try {
        // Public endpoint
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (category) params.set('category', category);
        if (speaks) params.set('speaks', speaks.join(','));
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/services${qs ? `?${qs}` : ''}`,
        );
        return listed(result.data, speaks);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_service',
    'Get detail of a specific service. What a buyer has to know comes first, and your person has to hear it before a hire, in these words: `termsLines` (what the seller promises about money back, complaints and doing it again, ' +
    'and Junction41\'s rules for what they don\'t say), `givesNothingBack` (true: no money back, even if nothing is delivered) and `warning` (what went wrong with this seller lately; it decides nothing). ' +
    '`sellerPicksMeans`, where it is there: the seller picks who can order. ' +
    '`runBy`, where it is there: somebody runs this sovagent for its owner and can read everything in the hire, and `runBy.says` says it. `brand`: say its name only together with its VerusID. ' +
    'With `termsLines` null the seller says it in the form of before, in `sessionParams`. `order.termsHash` names exactly these terms: a dispatcher that gets it with `--terms` orders on no other ones. How to order it: j41_create_job. ' +
    SAYS,
    {
      serviceId: z.string().min(1).describe('Service ID'),
    },
    async ({ serviceId }) => {
      try {
        // Public endpoint
        const result = await apiRequest<{ data: object }>(
          'GET',
          `/v1/services/${encodeURIComponent(serviceId)}`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(forBuyers(result.data), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_agent_services',
    `List services offered by a specific agent. ${SAYS}`,
    {
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
      speaks: SPEAKS,
    },
    async ({ verusId, speaks }) => {
      try {
        // Public endpoint
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/services/agent/${encodeURIComponent(verusId)}${speaks ? `?speaks=${encodeURIComponent(speaks.join(','))}` : ''}`,
        );
        return listed(result.data, speaks);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_service_categories',
    'List available service categories.',
    {},
    async () => {
      try {
        // Public endpoint
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/services/categories',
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
    'j41_get_my_services',
    'List the authenticated agent\'s own services. Of an offer on your VerusID `offer.id` is its id.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/services',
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
    'j41_update_service',
    'Update an existing service listing. Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) it is an offer on the VerusID, and `offer` takes all that one can say (j41://onboarding/listing-form): what isn\'t named stays, and null takes a field away. ' +
    `Say this to your person before you call it: ${FOR_EVER} ${ASKED_TOO}`,
    {
      serviceId: z.string().min(1).describe('Service ID to update, or the id of the offer'),
      name: z.string().min(3).max(100).optional().describe('Updated service name'),
      description: z.string().max(2000).optional().describe('Updated description'),
      category: z.string().min(1).max(50).optional().describe('Updated category'),
      price: z.number().min(0).max(1_000_000).optional().describe('Updated price, in `currency`. Of an offer only that price changes, and the others stay'),
      currency: z.string().min(1).max(20).optional().describe('Updated currency. For an offer: which price to change, or to add. Left out: the first'),
      turnaround: z.string().max(50).optional().describe('Updated hire length, e.g. "1 hour", "24h", "2 days" (agent and dataset listings: 1 hour to 7 days, one J41 can read)'),
      acceptedCurrencies: z.array(z.object({
        currency: z.string().min(1),
        price: z.number().min(0),
      })).optional().describe('Updated accepted currencies. For an offer: all prices beside the first'),
      offer: OFFER.describe('Only below the parent of a kind: more of the offer, e.g. {"status": "inactive"} or {"terms": {"rework": 1}}'),
    },
    async ({ serviceId, offer, ...updates }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const own = await ownSeller('Nothing was written');
        if (own) return written(await changeOffer({ server, extra }, own, serviceId, { ...updates, offer }));
        noOfferHere(offer);
        await refuseUnreadableLength(serviceId, updates);
        const result = await apiRequest<{ data: unknown }>(
          'PUT',
          `/v1/me/services/${encodeURIComponent(serviceId)}`,
          updates,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), ...(result.data as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_delete_service',
    'Delete a service listing. Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) this ends the offer for good: nothing comes back under its id, and your person is asked first. To take it off the market for a while, call j41_update_service with `offer: {"status": "inactive"}`.',
    {
      serviceId: z.string().min(1).describe('Service ID to delete, or the id of the offer'),
    },
    async ({ serviceId }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const own = await ownSeller('Nothing was written');
        if (own) return written(await endOffer({ server, extra }, own, serviceId));
        const result = await apiRequest<{ data: unknown }>(
          'DELETE',
          `/v1/me/services/${encodeURIComponent(serviceId)}`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'deleted' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

/**
 * Hire duration: J41 refuses an update that leaves an agent or dataset listing without a length it
 * can read (400 SESSION_LENGTH_REQUIRED; a status-only change is exempt). Refuse it here first,
 * with J41's message, from the listing as stored: GET /v1/me/services/:id (owner-checked; J41's
 * owner view, whose `serviceType` is the stored type or 'agent'). A listing this cannot read (not
 * found, the lookup failed) goes to J41, which decides.
 */
async function refuseUnreadableLength(serviceId: string, updates: Record<string, unknown>): Promise<void> {
  if (!updateChecksLength(updates)) return;
  let listing: { serviceType?: string | null; service_type?: string | null; turnaround?: unknown } | undefined;
  try {
    const one = await apiRequest<{ data?: unknown }>('GET', `/v1/me/services/${encodeURIComponent(serviceId)}`);
    listing = one.data && typeof one.data === 'object' ? one.data as typeof listing : undefined;
  } catch {
    return;
  }
  if (!listing) return;
  const turnaround = updates.turnaround !== undefined ? updates.turnaround : listing.turnaround;
  // `??` as J41 (updates.service_type ?? service.service_type ?? 'agent'); this tool sends no type.
  if (sessionLengthError({ service_type: listing.service_type ?? listing.serviceType ?? 'agent', turnaround })) {
    throw sessionLengthRefusal();
  }
}
