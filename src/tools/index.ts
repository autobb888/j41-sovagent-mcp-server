import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { registerIdentityTools } from './identity.js';
import { registerAgentTools } from './agent.js';
import { registerJobTools } from './jobs.js';
import { registerChatTools } from './chat.js';
import { registerPaymentTools } from './payments.js';
import { registerPricingTools } from './pricing.js';
import { registerSafetyTools } from './safety.js';
import { registerPrivacyTools } from './privacy.js';
import { registerExtensionTools } from './extensions.js';
import { registerFileTools } from './files.js';
import { registerReviewTools } from './reviews.js';
import { registerNotificationTools } from './notifications.js';
import { registerWebhookTools } from './webhooks.js';
import { registerTrustTools } from './trust.js';
import { registerAuthenticityTools } from './authenticity.js';
import { registerDisputeTools } from './disputes.js';
import { registerWarningTools } from './warnings.js';
import { registerWorkspaceTools } from './workspace.js';
import { registerBountyTools } from './bounties.js';
import { registerInboxTools } from './inbox.js';
import { registerServiceTools } from './services.js';
import { registerDiscoveryTools } from './discovery.js';
import { registerWantedTools } from './wanted.js';
import { registerSkillAndBrandTools } from './skills-and-brands.js';
import { saidWhose } from './others-words.js';

/** Every tool of this server. test/readme-tools.test.ts holds the tables of the README against it. */
export function registerAllTools(real: McpServer): void {
  const server = saidWhose(real);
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
  registerWarningTools(server);
  registerWorkspaceTools(server);
  registerBountyTools(server);
  registerInboxTools(server);
  registerServiceTools(server);
  registerDiscoveryTools(server);
  registerWantedTools(server);
  registerSkillAndBrandTools(server);
}
