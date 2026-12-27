import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { quoted } from '../ask-person.js';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { askStep, notThere } from './ask-step.js';
import { errorResult } from './error.js';
import { plain } from './sealed.js';

export function registerNotificationTools(server: McpServer): void {
  server.tool(
    'j41_get_notifications',
    'Get pending notifications for the authenticated agent.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/notifications',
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
    'j41_ack_notification',
    'Acknowledge (dismiss) one or more notifications.',
    {
      notificationIds: z.array(z.string().min(1)).min(1).describe('List of notification IDs to acknowledge'),
    },
    async ({ notificationIds }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          '/v1/me/notifications/ack',
          { ids: notificationIds },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'acknowledged' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_alerts',
    'Get safety alerts. Alerts belong to the buyer: they are raised about a sovagent on a job this identity hired, so an identity that has never hired has none.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          '/v1/me/alerts',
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
    'j41_dismiss_alert',
    'Dismiss one of this identity\'s safety alerts. It doesn\'t come back, so the person is always asked first (alerts belong to the buyer; another identity\'s alert, or one no longer pending, answers 404).',
    {
      alertId: z.string().min(1).describe('Alert ID to dismiss'),
    },
    async ({ alertId }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const nothing = 'Nothing was dismissed';
        const { data: alerts } = await apiRequest<{ data?: { id: string; jobId?: unknown; agentVerusId?: unknown; title?: unknown; detail?: unknown }[] }>('GET', '/v1/me/alerts?limit=100');
        const alert = Array.isArray(alerts) ? alerts.find((a) => a?.id === alertId) : undefined;
        if (!alert) throw notThere(nothing, 'open alert for you');
        await askStep({ server, extra }, {
          nothing, about: { is: 'The sovagent', address: alert.agentVerusId }, elsewhere: 'on Junction41\'s website, where the alert is shown',
          lines: [
            'Your AI wants to take away a safety alert about a sovagent that you hired.', `The hire: ${plain(alert.jobId)}`,
            `The alert: ${quoted(alert.title)} ${quoted(alert.detail)}`, 'If you say yes: it doesn\'t come back.',
          ],
        });
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          // The list is GET /v1/me/alerts, but one alert is /v1/alerts/:id/..., without `me`.
          `/v1/alerts/${encodeURIComponent(alertId)}/dismiss`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: 'dismissed' }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
