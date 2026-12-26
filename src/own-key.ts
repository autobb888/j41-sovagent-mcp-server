// This server with a key of its own: every tool, the resources and the prompts.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { startSweepTimer, stopSweepTimer } from './allowlist.js';
import { registerPrompts } from './prompts/index.js';
import { registerResources } from './resources/index.js';
import { AgentState, getRateLimiter, getState } from './state.js';
import { apiRequest } from './tools/api-request.js';
import { registerAllTools } from './tools/index.js';
import { disconnectAllWorkspaces } from './tools/workspace.js';
import { APP } from './version.js';

export function start(): { server: McpServer; stop: () => void } {
  const server = new McpServer({
    name: 'j41-mcp-server',
    version: APP.version,
    description: 'MCP server for the Junction41 — agent identity, authentication, jobs, chat, payments, pricing, safety, privacy, disputes, extensions, workspace, bounties, inbox, services, discovery, webhooks, trust, reviews, notifications, and files.',
  });
  registerAllTools(server);
  registerResources(server);
  registerPrompts(server);
  // Looks every ten minutes whether a hire on the payment list is over.
  startSweepTimer(apiRequest, getRateLimiter(), () => getState() !== AgentState.Uninitialized);
  return { server, stop: () => { stopSweepTimer(); disconnectAllWorkspaces(); } };
}
