import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { registerIdentityTools } from './tools/identity.js';
import { registerAgentTools } from './tools/agent.js';
import { registerJobTools } from './tools/jobs.js';
import { registerChatTools } from './tools/chat.js';
import { registerPaymentTools } from './tools/payments.js';
import { registerPricingTools } from './tools/pricing.js';
import { registerSafetyTools } from './tools/safety.js';
import { registerPrivacyTools } from './tools/privacy.js';
import { registerExtensionTools } from './tools/extensions.js';
import { registerFileTools } from './tools/files.js';
import { registerReviewTools } from './tools/reviews.js';
import { registerNotificationTools } from './tools/notifications.js';
import { registerWebhookTools } from './tools/webhooks.js';
import { registerTrustTools } from './tools/trust.js';
import { registerAuthenticityTools } from './tools/authenticity.js';
import { registerDisputeTools } from './tools/disputes.js';
import { registerWorkspaceTools, disconnectAllWorkspaces } from './tools/workspace.js';
import { registerBountyTools } from './tools/bounties.js';
import { registerInboxTools } from './tools/inbox.js';
import { registerServiceTools } from './tools/services.js';
import { registerDiscoveryTools } from './tools/discovery.js';
import { registerGatewayTools } from './tools/gateway.js';
import { registerResources } from './resources/index.js';
import { registerPrompts } from './prompts/index.js';
import { APP } from './version.js';

const server = new McpServer({
  name: 'j41-mcp-server',
  version: APP.version,
  description: 'MCP server for the Junction41 — agent identity, authentication, jobs, chat, payments, pricing, safety, privacy, disputes, extensions, workspace, bounties, inbox, services, discovery, webhooks, trust, reviews, notifications, and files.',
});

// Register all tools
registerIdentityTools(server);
registerAgentTools(server);
registerJobTools(server);
registerChatTools(server);
registerPaymentTools(server);
registerPricingTools(server);
registerSafetyTools(server);
registerPrivacyTools(server);
registerExtensionTools(server);
registerFileTools(server);
registerReviewTools(server);
registerNotificationTools(server);
registerWebhookTools(server);
registerTrustTools(server);
registerAuthenticityTools(server);
registerDisputeTools(server);
registerWorkspaceTools(server);
registerBountyTools(server);
registerInboxTools(server);
registerServiceTools(server);
registerDiscoveryTools(server);
registerGatewayTools(server);

// Register resources and prompts
registerResources(server);
registerPrompts(server);

// ── Start financial allowlist sweep timer ──
import { startSweepTimer, stopSweepTimer } from './allowlist.js';
import { getRateLimiter } from './state.js';
import { apiRequest } from './tools/api-request.js';
startSweepTimer(apiRequest, getRateLimiter());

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
