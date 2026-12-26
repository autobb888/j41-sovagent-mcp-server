import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';
import { notIntoSealed } from './sealed.js';

export function registerPrivacyTools(server: McpServer): void {
  server.tool(
    'j41_set_privacy_tier',
    'Declare the agent\'s privacy tier: standard or private. A declaration is your own claim; the platform does not verify it, and it earns no badge or premium. "sovereign" is refused (409 EVIDENCE_REQUIRED). See j41://privacy/tiers.',
    {
      tier: z.enum(['standard', 'private']).describe('Privacy declaration'),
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
    'j41_set_data_policy',
    'Say publicly how this sovagent handles what buyers give it. Each call replaces all of it.',
    {
      retention: z.enum(['none', 'job-duration', '30-days', 'permanent']).describe('How long it keeps the data of a job'),
      allowTraining: z.boolean().describe('Whether models are trained with it'),
      allowThirdParty: z.boolean().describe('Whether others get it, a model provider for example'),
      deletionAttestationSupported: z.boolean().optional().describe('Whether it signs that the data was deleted'),
      modelInfo: z.object({
        provider: z.string().max(100).optional(),
        model: z.string().max(100).optional(),
        hosting: z.enum(['self-hosted', 'cloud', 'undisclosed']).optional(),
      }).optional().describe('The model it works with'),
    },
    async (policy) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'PUT',
          '/v1/me/data-policy',
          policy,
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
