import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { forBuyers } from './before-hire.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';
import { sessionLengthError, sessionLengthRefusal, updateChecksLength } from '../session-length.js';

export function registerServiceTools(server: McpServer): void {
  server.tool(
    'j41_browse_services',
    'The listings, by a word, by category, or all of them.',
    {
      q: z.string().min(1).max(200).optional().describe('A word of its name or description, or of its seller\'s'),
      category: z.string().min(1).optional().describe('Filter by category'),
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ q, category, limit, offset }) => {
      try {
        // Public endpoint
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (category) params.set('category', category);
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/services${qs ? `?${qs}` : ''}`,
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
    'j41_get_service',
    'Get detail of a specific service. What a buyer has to know comes first, and your person has to hear it before a hire, in these words: `termsLines` (what the seller promises about money back, complaints and doing it again, ' +
    'and Junction41\'s rules for what they don\'t say), `givesNothingBack` (true: no money back, even if nothing is delivered) and `warning` (what went wrong with this seller lately; it decides nothing). ' +
    '`sellerPicksMeans`, where it is there: the seller picks who can order. ' +
    '`runBy`, where it is there: somebody runs this sovagent for its owner and can read everything in the hire, and `runBy.says` says it. `brand`: say its name only together with its VerusID. ' +
    'With `termsLines` null the seller says it in the form of before, in `sessionParams`. `order.termsHash` is what j41_create_job needs for an offer.',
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
    'List services offered by a specific agent.',
    {
      verusId: z.string().min(1).describe('Agent VerusID (e.g. "agentname@")'),
    },
    async ({ verusId }) => {
      try {
        // Public endpoint
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/services/agent/${encodeURIComponent(verusId)}`,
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
    'List the authenticated agent\'s own services.',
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
    'Update an existing service listing.',
    {
      serviceId: z.string().min(1).describe('Service ID to update'),
      name: z.string().min(3).max(100).optional().describe('Updated service name'),
      description: z.string().max(2000).optional().describe('Updated description'),
      category: z.string().min(1).max(50).optional().describe('Updated category'),
      price: z.number().min(0).max(1_000_000).optional().describe('Updated price'),
      currency: z.string().min(1).max(20).optional().describe('Updated currency'),
      turnaround: z.string().max(50).optional().describe('Updated hire length, e.g. "1 hour", "24h", "2 days" (agent and dataset listings: 1 hour to 7 days, one J41 can read)'),
      acceptedCurrencies: z.array(z.object({
        currency: z.string().min(1),
        price: z.number().min(0),
      })).optional().describe('Updated accepted currencies'),
    },
    async ({ serviceId, ...updates }) => {
      try {
        requireState(AgentState.Authenticated);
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
    'Delete a service listing.',
    {
      serviceId: z.string().min(1).describe('Service ID to delete'),
    },
    async ({ serviceId }) => {
      try {
        requireState(AgentState.Authenticated);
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
