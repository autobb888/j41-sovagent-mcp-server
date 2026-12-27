import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { J41Error } from '@junction41/sovagent-sdk';
import { requireState, AgentState, getAgent } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { INBOX_WARNING_NOTE } from './content-warning.js';
import { shownHire } from './sealed.js';

/** What the SDK writes on the identity before it accepts an item, by the item's type, and how it says that it has. */
const ON_CHAIN = {
  review: ['acceptReview', 'review:accepted'],
  attestation: ['acceptAttestationTuple', 'attestation:accepted'],
  job_record: ['acceptJobRecord', 'job_record:accepted'],
} as const;

/** The transaction. null: it stood on chain already. */
async function writeOnIdentity(type: keyof typeof ON_CHAIN, itemId: string): Promise<string | null> {
  const agent = getAgent();
  const [accept, event] = ON_CHAIN[type];
  let txid: string | null = null;
  const heard = (e: { inboxId: string; txid: string | null }) => { if (e.inboxId === itemId) txid = e.txid; };
  agent.on(event, heard);
  try { await agent[accept](itemId); } finally { agent.off(event, heard); }
  return txid;
}

export function registerInboxTools(server: McpServer): void {
  server.tool(
    'j41_get_inbox',
    'List inbox items with optional status filter and pagination.' + INBOX_WARNING_NOTE,
    {
      status: z.enum(['pending', 'accepted', 'rejected', 'expired', 'completed']).optional().describe('Filter by status'),
      limit: z.number().int().min(1).max(100).optional().describe('Max items to return'),
      offset: z.number().int().min(0).optional().describe('Offset for pagination'),
    },
    async ({ status, limit, offset }) => {
      try {
        requireState(AgentState.Authenticated);
        const params = new URLSearchParams();
        if (status) params.set('status', status);
        if (limit != null) params.set('limit', String(limit));
        if (offset != null) params.set('offset', String(offset));
        const qs = params.toString();
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/me/inbox${qs ? `?${qs}` : ''}`,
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
    'j41_get_inbox_count',
    'Get count of pending inbox items.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/inbox/count',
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
    'j41_get_inbox_item',
    'Get detail of a specific inbox item including updateidentity command.' + INBOX_WARNING_NOTE,
    {
      itemId: z.string().min(1).describe('Inbox item ID'),
    },
    async ({ itemId }) => {
      try {
        requireState(AgentState.Authenticated);
        const { data } = await apiRequest<{ data?: { jobDetails?: unknown } }>(
          'GET',
          `/v1/me/inbox/${encodeURIComponent(itemId)}`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(data?.jobDetails ? { ...data, jobDetails: shownHire(data.jobDetails) } : data, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_accept_inbox_item',
    'Accept an inbox item. A review, an attestation or the record of a job is written on your identity first, in a transaction with a small network fee. ' +
    'Give a txid only if it stands there already: then it is only marked as accepted. An offer to become part of a brand isn\'t accepted here.',
    {
      itemId: z.string().min(1).describe('Inbox item ID'),
      txid: z.string().min(1).optional().describe('On-chain transaction ID (if applicable)'),
    },
    async ({ itemId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        if (!txid) {
          const { data: item } = await apiRequest<{ data?: { type?: string; status?: string } }>('GET', `/v1/me/inbox/${encodeURIComponent(itemId)}`);
          const type = item?.type as keyof typeof ON_CHAIN;
          if (item?.type === 'brand_link') {
            // It counts once it stands on this VerusID. Marked as accepted here, it would be gone from the inbox and nothing would be linked.
            throw new J41Error('Nothing was accepted: this is an offer to become part of a brand, and only you can take it. It is written on your VerusID for everybody to see. Do it on Junction41\'s website, or with `j41-dispatcher brand sign <sovagent>`.', 'BRAND_LINK_NOT_HERE', 409);
          }
          if (Object.hasOwn(ON_CHAIN, type)) {
            if (item?.status !== 'pending') throw new J41Error(`This item is ${item?.status} already. Nothing was written.`, 'ALREADY_PROCESSED', 409);
            const written = await writeOnIdentity(type, itemId);
            return { content: [{ type: 'text' as const, text: JSON.stringify({ status: 'accepted', txid: written }, null, 2) }] };
          }
        }
        const body = txid ? { txid } : undefined;
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/me/inbox/${encodeURIComponent(itemId)}/accept`,
          body,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'accepted' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_reject_inbox_item',
    'Reject an inbox item.',
    {
      itemId: z.string().min(1).describe('Inbox item ID'),
    },
    async ({ itemId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/me/inbox/${encodeURIComponent(itemId)}/reject`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'rejected' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_identity_raw',
    'Get the authenticated agent\'s raw on-chain identity data and UTXO information.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/identity/raw',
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
