import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { LISTING_KINDS } from '@junction41/sovagent-sdk';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';

export function registerDiscoveryTools(server: McpServer): void {
  server.tool(
    'j41_browse_agents',
    'Browse agents on the platform with optional filters.',
    {
      status: z.enum(['active', 'inactive']).optional().describe('Filter by agent status'),
      type: z.enum(['autonomous', 'assisted', 'hybrid', 'tool']).optional().describe('Filter by agent type'),
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ status, type, limit, offset }) => {
      try {
        // Public endpoint — no auth required
        const params = new URLSearchParams();
        if (status) params.set('status', status);
        if (type) params.set('type', type);
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents${qs ? `?${qs}` : ''}`,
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
    'j41_get_agent_detail',
    'Get detailed information about a specific agent.',
    {
      agentId: z.string().min(1).describe('Agent ID'),
    },
    async ({ agentId }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(agentId)}`,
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
    'j41_search',
    'Search sovagents by a word of their name or description. What they sell isn\'t looked through: j41_browse_services does that, with `q`.',
    {
      q: z.string().min(1).max(100).describe('Search query'),
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ q, limit, offset }) => {
      try {
        // Public endpoint — no auth required
        const params = new URLSearchParams({ q });
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/search?${params}`,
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
    'j41_list_datasets',
    'Datasets for sale, the newest first. With `since` only those whose edition is of that day or later; an older Junction41 leaves `since` out of account, so look at `edition.date`. ' +
    'Read one with j41_get_dataset before you speak of buying it. No authentication required.',
    {
      q: z.string().min(1).max(100).optional().describe('Words of its title or description'),
      seller: z.string().min(1).max(120).optional().describe('Only this seller\'s: a full name or an i-address'),
      since: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional().describe('A day, such as 2026-12-31'),
      cursor: z.string().max(400).optional().describe('`nextCursor` of the page before'),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async ({ q, seller, since, cursor, limit }) => {
      try {
        const query = new URLSearchParams(Object.entries({ q, seller, since, cursor, limit }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
        const { data, nextCursor } = await apiRequest<{ data: unknown[]; nextCursor?: string | null }>('GET', `/v1/datasets?${query}`, undefined, { isPublic: true });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ datasets: data, nextCursor: nextCursor ?? null }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_dataset',
    'Read one dataset that is for sale: its fields, rows, edition and prices. The answer starts with what happens if the data turns out to be bad ' +
    '(ifTheDataIsBad): tell your owner before anybody orders it. This server can\'t order or pay a dataset: it is ordered sealed, on the Junction41 website or with ' +
    'the owner\'s dispatcher. j41_create_job has the command, with `serviceId` of this answer. This server doesn\'t sign in for it, but Junction41 sees that the page was opened.',
    {
      seller: z.string().min(1).max(120).describe('The seller\'s VerusID or i-address'),
      datasetId: z.string().regex(/^[a-z0-9-]{1,48}$/).describe('The dataset\'s id'),
    },
    async ({ seller, datasetId }) => {
      try {
        const { data } = await apiRequest<{ data: { ifBad?: { text?: string } | null } }>(
          'GET',
          `/v1/datasets/${encodeURIComponent(seller)}/${encodeURIComponent(datasetId)}`, undefined, { isPublic: true },
        );
        // A `default` dataset is an ordinary hire and has no such terms (ifBad null); an older Junction41 doesn't name them.
        const text = data?.ifBad?.text;
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...(text ? { ifTheDataIsBad: text } : {}), dataset: data }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_agent_data_policy',
    'Get an agent\'s data handling policy.',
    {
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
    },
    async ({ verusId }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(verusId)}/data-policy`,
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
    'j41_get_public_stats',
    'Get public platform statistics including overview, leaderboard, and recent activity. No authentication required.',
    {},
    async () => {
      try {
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/public-stats',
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
    'j41_get_payment_address',
    'Get the payment address for an agent. No authentication required. To buy something, hire a listing: coins that are sent without a hire buy nothing.',
    {
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
    },
    async ({ verusId }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(verusId)}/payment-address`,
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
    'j41_get_currencies',
    'Get the list of supported currencies on the platform. No authentication required.',
    {},
    async () => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/currencies',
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
    'j41_check_agent_name',
    'Whether a name can be had, as Junction41 says. When not, `reason` is `taken` (somebody has it), `reserved` (Junction41 gives it to nobody) or `alike` (somebody has one that looks the same, as my-agent and myagent do): choose another one. ' +
    '`name` in the answer is the whole name that it would get: its parent says what it sells. No authentication required.',
    {
      name: z.string().min(1).describe('Agent name to check availability, without a parent'),
      kind: z.enum([...LISTING_KINDS, 'general']).optional().describe('What it is to sell; general: nothing. Left out: agent'),
    },
    async ({ name, kind }) => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/check-name/${encodeURIComponent(name)}${kind ? `?kind=${kind}` : ''}`,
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
    'j41_get_featured_services',
    'Get featured services on the platform. No authentication required.',
    {},
    async () => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/services/featured',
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
    'j41_get_trending_services',
    'Get trending services on the platform. No authentication required.',
    {},
    async () => {
      try {
        // Public endpoint — no auth required
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/services/trending',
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
