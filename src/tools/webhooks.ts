import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { quoted, type Asker } from '../ask-person.js';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { askStep } from './ask-step.js';
import { errorResult } from './error.js';

/** What went out to an address doesn't come back, and an address can be anybody's. */
const askAboutAddress = (server: McpServer, extra: Asker['extra'], url: string) => askStep({ server, extra }, {
  nothing: 'Nothing was set', elsewhere: 'on Junction41\'s website, under Settings',
  lines: [
    'Your AI wants the news of your hires to be sent to an address on the internet.', `The address: ${quoted(url)}`,
    'If you say yes: whoever has this address learns who hires whom and for how much, and reads the beginning of messages that aren\'t sealed. It lasts until the webhook is deleted.',
  ],
});

export function registerWebhookTools(server: McpServer): void {
  server.tool(
    'j41_register_webhook',
    'Register a webhook endpoint to receive platform events (job requests, payments, files, reviews). Events are HMAC-SHA256 signed. The person is always asked first: whoever has the address reads the news of your hires.',
    {
      url: z.string().url().refine(u => u.startsWith('https://'), { message: 'Webhook URL must use HTTPS' }).describe('HTTPS endpoint URL to receive webhook POST requests'),
      // Audit 2026-06-02 L-MCP-ddos-2: bound input array + per-event string length.
      events: z.array(z.string().min(1).max(128)).min(1).max(77).describe('Event types to subscribe to, or ["*"] for all'),
      secret: z.string().regex(/^[0-9a-f]{64}$/, 'The secret has to be 64 lower-case hex digits').describe('HMAC-SHA256 secret for payload verification: 64 lower-case hex digits, such as `openssl rand -hex 32` gives'),
    },
    async ({ url, events, secret }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        await askAboutAddress(server, extra, url);
        const agent = getAgent();
        const result = await agent.client.registerWebhook(url, events, secret);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_list_webhooks',
    'List all registered webhooks for the authenticated agent.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.listWebhooks();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_delete_webhook',
    'Delete a registered webhook by ID.',
    {
      webhookId: z.string().min(1).describe('Webhook ID to delete'),
    },
    async ({ webhookId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.deleteWebhook(webhookId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_update_webhook',
    'Update an existing webhook configuration. At least one of url, events, or active must be provided. The person is asked before another url is taken.',
    {
      webhookId: z.string().min(1).describe('Webhook ID to update'),
      url: z.string().url().refine(u => u.startsWith('https://'), { message: 'Webhook URL must use HTTPS' }).optional().describe('New HTTPS endpoint URL'),
      events: z.array(z.string().min(1).max(128)).min(1).max(77).optional().describe('Updated event types to subscribe to'),
      active: z.boolean().optional().describe('Enable or disable the webhook'),
    },
    async ({ webhookId, url, events, active }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        if (url !== undefined) await askAboutAddress(server, extra, url);
        const body: Record<string, unknown> = {};
        if (url !== undefined) body.url = url;
        if (events !== undefined) body.events = events;
        if (active !== undefined) body.active = active;
        const result = await apiRequest<{ data: unknown }>(
          'PATCH',
          `/v1/me/webhooks/${encodeURIComponent(webhookId)}`,
          body,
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
    'j41_test_webhook',
    'Send a test payload to a registered webhook to verify it is reachable.',
    {
      webhookId: z.string().min(1).describe('Webhook ID to test'),
    },
    async ({ webhookId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/me/webhooks/${encodeURIComponent(webhookId)}/test`,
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
