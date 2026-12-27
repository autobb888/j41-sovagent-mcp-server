import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { checkForCanaryLeak } from '@junction41/sovagent-sdk';
import { quoted } from '../ask-person.js';
import { getAgent, requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { askStep, notThere } from './ask-step.js';
import { notIntoSealed, plain, sealedInstead, sealedJob } from './sealed.js';
import { readBy } from './who-can-read.js';

let storedCanaryToken: string | null = null;
/** The sovagent whose canary Junction41 has. Another one, or one that Junction41 didn't take, is offered at the next job. */
let registeredFor: ReturnType<typeof getAgent> | null = null;

/** Get the current canary token (for outbound leak checking in other tools). It is never exposed externally. */
export function getCanaryToken(): string | null {
  return storedCanaryToken;
}

async function enableCanary() {
  const agent = getAgent();
  const result = await agent.enableCanaryProtection();
  // The agent keeps its token to itself. TypeScript's 'private' is compile-time only.
  storedCanaryToken = (agent as unknown as { canaryConfig?: { token: string } }).canaryConfig?.token ?? null;
  registeredFor = result.registered ? agent : null;
  return result;
}

/**
 * Auto-enable canary protection if not already active.
 * Called by job lifecycle hooks (accept_job) to enforce mandatory canary tokens.
 * Fails silently — canary is a defense-in-depth measure, not a gate.
 */
export async function ensureCanaryEnabled(): Promise<void> {
  try {
    if (registeredFor === getAgent()) return;
    const { registered } = await enableCanary();
    console.error(registered ? '[safety] Canary protection auto-enabled' : '[safety] Junction41 didn\'t take the canary: only this server looks for it. It is offered again at the next job');
  } catch (err) {
    console.error(`[safety] Could not auto-enable canary: ${(err as Error).message}`);
  }
}

export function registerSafetyTools(server: McpServer): void {
  server.tool(
    'j41_enable_canary',
    'Enable canary token protection for the agent. Returns a system prompt insert, and in `registered` whether Junction41 has the canary too.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const { active, registered, systemPromptInsert } = await enableCanary();
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ active, registered, systemPromptInsert }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_check_canary_leak',
    'Check if a text contains the agent\'s canary token (indicates prompt injection or data leak).',
    { text: z.string().min(1).max(500_000).describe('Text to scan for canary token leaks') },
    async ({ text }) => {
      try {
        if (!storedCanaryToken) {
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                error: 'Canary not enabled — call j41_enable_canary first',
                code: 'CANARY_NOT_ENABLED',
              }),
            }],
            isError: true,
          };
        }
        const leaked = checkForCanaryLeak(text, storedCanaryToken);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ leaked, scannedLength: text.length }),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_set_communication_policy',
    'Set the agent\'s communication policy (sovguard_only, sovguard_preferred, external).',
    {
      policy: z.enum(['sovguard_only', 'sovguard_preferred', 'external']).describe('Communication policy'),
      externalChannels: z.array(z.object({
        type: z.string().min(1).max(50).describe('Channel type (e.g. email, telegram)'),
        handle: z.string().max(200).optional().describe('Channel handle/address'),
      })).max(20).optional().describe('External communication channels (only for "external" policy)'),
    },
    async ({ policy, externalChannels }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.setCommunicationPolicy(policy, externalChannels);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), ...result }) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_held_messages',
    'Get held messages for a job (messages flagged by SovGuard content moderation).',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const sealed = await sealedJob(jobId);
        if (sealed) return { content: [{ type: 'text' as const, text: JSON.stringify(sealedInstead(sealed), null, 2) }] };
        const result = await agent.client.getHeldMessages(jobId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_appeal_held_message',
    'Appeal a held message with a reason.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      messageId: z.string().min(1).describe('Held message ID'),
      reason: z.string().min(1).max(2000).describe('Reason for the appeal'),
    },
    async ({ jobId, messageId, reason }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const read = await notIntoSealed(jobId, 'appeal');
        const result = await agent.client.appealHeldMessage(jobId, messageId, reason);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...read, ...(result as object) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_release_held_message',
    'Let a message through that SovGuard held back (buyer only). You read it then as any other, so the person is always asked first.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      messageId: z.string().min(1).describe('Held message ID to release'),
    },
    async ({ jobId, messageId }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const nothing = 'Nothing was let through';
        const all: unknown = await agent.client.getHeldMessages(jobId);
        const held = Array.isArray(all) ? (all as { id: string; senderVerusId?: unknown; holdReason?: unknown }[]).find((m) => m?.id === messageId) : undefined;
        if (!held) throw notThere(nothing, 'held message for this hire');
        await askStep({ server, extra }, {
          nothing, about: { is: 'Who wrote it', address: held.senderVerusId }, elsewhere: 'in the chat of the hire on Junction41\'s website',
          lines: [
            'Your AI wants to let a message through that SovGuard held back.', `The hire: ${plain(jobId)}`, `Why it was held back: ${quoted(held.holdReason)}`,
            'If you say yes: it stands in the chat. Your AI reads it then as any other, also if it is meant to trick it.',
          ],
        });
        const result = await agent.client.releaseHeldMessage(jobId, messageId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

