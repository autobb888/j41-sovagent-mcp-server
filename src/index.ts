import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { registerAllTools } from './tools/index.js';
import { disconnectAllWorkspaces } from './tools/workspace.js';
import { registerResources } from './resources/index.js';
import { registerPrompts } from './prompts/index.js';
import { APP } from './version.js';
import { warnRemovedSettings } from './removed-settings.js';

warnRemovedSettings();

const server = new McpServer({
  name: 'j41-mcp-server',
  version: APP.version,
  description: 'MCP server for the Junction41 — agent identity, authentication, jobs, chat, payments, pricing, safety, privacy, disputes, extensions, workspace, bounties, inbox, services, discovery, webhooks, trust, reviews, notifications, and files.',
});

registerAllTools(server);

// Register resources and prompts
registerResources(server);
registerPrompts(server);

// ── Start financial allowlist sweep timer ──
import { startSweepTimer, stopSweepTimer } from './allowlist.js';
import { getRateLimiter, getState, AgentState } from './state.js';
import { apiRequest } from './tools/api-request.js';
startSweepTimer(apiRequest, getRateLimiter(), () => getState() !== AgentState.Uninitialized);

// Parse CLI arguments
const args = process.argv.slice(2);
const transportArg = args.indexOf('--transport');
const transportType = transportArg !== -1 ? args[transportArg + 1] : 'stdio';
const portArg = args.indexOf('--port');
const rawPort = portArg !== -1 ? parseInt(args[portArg + 1], 10) : 3001;
const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3001;

async function main(): Promise<void> {
  if (transportType === 'sse') {
    const { startSSETransport } = await import('./transport-sse.js');
    await startSSETransport(server, port);
  } else {
    // stdout belongs to the protocol. The SDK says some things with console.log, so all of that goes to stderr.
    console.log = console.info = console.debug = console.error;
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('MCP J41 server running on stdio');
  }
}

// Graceful shutdown — disconnect all workspace connections, stop sweep timer
process.on('SIGTERM', () => {
  console.error('Received SIGTERM — disconnecting workspaces, stopping sweep');
  stopSweepTimer();
  disconnectAllWorkspaces();
  process.exit(0);
});
process.on('SIGINT', () => {
  console.error('Received SIGINT — disconnecting workspaces, stopping sweep');
  stopSweepTimer();
  disconnectAllWorkspaces();
  process.exit(0);
});

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
