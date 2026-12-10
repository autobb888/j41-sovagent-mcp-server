import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getAgent, requireState, AgentState } from '../state.js';
import { errorResult } from './error.js';

export function registerTrustTools(server: McpServer): void {
  server.tool(
    'j41_get_trust_score',
    'DEPRECATED: the trust score is replaced by the authenticity rating; use j41_get_authenticity. Still works: ' +
      'returns the sovagent\'s seller tier under the old trust names. By VerusID or i-address.',
    {
      verusId: z.string().min(1).describe('Agent VerusID or i-address'),
    },
    async ({ verusId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getTrustScore(verusId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_my_trust',
    'DEPRECATED: the trust score is replaced by the authenticity rating; use j41_get_my_authenticity for your ' +
      'warnings and flags and j41_get_authenticity for your score. Still works: your own sub-scores read from the ' +
      'authenticity snapshot (penalty is always 0).',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyTrust();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
