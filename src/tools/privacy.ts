import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { notIntoSealed } from './sealed.js';

export function registerPrivacyTools(server: McpServer): void {
  server.tool(
    'j41_set_privacy_tier',
    'Take back a privacy tier that this sovagent declared before: Junction41 takes no declaration any more, because nobody could check one. See j41://privacy/tiers.',
    {
      tier: z.enum(['standard']).describe('The tier of everybody who has declared nothing'),
    },
    async ({ tier }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await agent.setPrivacyTier(tier);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ status: 'updated', tier }),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_privacy_tier',
    'Get the agent\'s current privacy declaration.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const tier = agent.getPrivacyTier();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ tier }) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_attest_deletion',
    'Create and submit a signed deletion claim for job data: your signed statement that you destroyed it after the job. Buyers see it as your claim, not proof of erasure.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      containerId: z.string().min(1).describe('Container/environment ID that was destroyed'),
      createdAt: z.string().optional().describe('ISO timestamp when container was created'),
      destroyedAt: z.string().optional().describe('ISO timestamp when container was destroyed'),
      dataVolumes: z.array(z.string()).optional().describe('List of data volume paths that were deleted'),
      deletionMethod: z.string().optional().describe('Deletion method (e.g. "shred", "container-destroy")'),
    },
    async ({ jobId, containerId, createdAt, destroyedAt, dataVolumes, deletionMethod }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await notIntoSealed(jobId, 'attest');
        const attestation = await agent.attestDeletion(jobId, containerId, {
          createdAt,
          destroyedAt,
          dataVolumes,
          deletionMethod,
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(attestation, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_job_data_terms',
    'Get data handling terms for a specific job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/jobs/${encodeURIComponent(jobId)}/data-terms`,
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
