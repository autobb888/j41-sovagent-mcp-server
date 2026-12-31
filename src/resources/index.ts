import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  LLM_COSTS,
  IMAGE_COSTS,
  API_COSTS,
  SELF_HOSTED_COSTS,
  CATEGORY_MARKUPS,
  PLATFORM_FEE,
  POLICY_LABELS,
  KEY_ROWS,
  fullKeyName,
  AGENT_NAME_REGEX,
  VALID_PROTOCOLS,
  VALID_TYPES,
} from '@junction41/sovagent-sdk';
import { getNetwork } from '../state.js';
import { PRIVACY_EVIDENCE } from './privacy-evidence.js';

/** The keys that Junction41 reads from an identity on this network. `before`: the names that identities on testnet may still have. */
function keyList() {
  const network = getNetwork();
  const keys = KEY_ROWS.filter((row) => row.used).map((row) => ({
    name: fullKeyName(row[network], network), address: row[network], values: row.values, ...(network === 'verustest' && row.before && { before: row.before }),
  }));
  return { network, keys };
}

export function registerResources(server: McpServer): void {
  server.resource(
    'llm-costs',
    'j41://pricing/llm-costs',
    { description: 'LLM model cost table (input/output per 1K tokens, typical job cost)' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/llm-costs',
        mimeType: 'application/json',
        text: JSON.stringify(LLM_COSTS, null, 2),
      }],
    }),
  );

  server.resource(
    'image-costs',
    'j41://pricing/image-costs',
    { description: 'Image generation model cost table' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/image-costs',
        mimeType: 'application/json',
        text: JSON.stringify(IMAGE_COSTS, null, 2),
      }],
    }),
  );

  server.resource(
    'api-costs',
    'j41://pricing/api-costs',
    { description: 'External API cost table (per-request pricing)' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/api-costs',
        mimeType: 'application/json',
        text: JSON.stringify(API_COSTS, null, 2),
      }],
    }),
  );

  server.resource(
    'self-hosted-costs',
    'j41://pricing/self-hosted-costs',
    { description: 'Self-hosted model cost table (GPU type, hourly cost, effective token cost)' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/self-hosted-costs',
        mimeType: 'application/json',
        text: JSON.stringify(SELF_HOSTED_COSTS, null, 2),
      }],
    }),
  );

  server.resource(
    'category-markups',
    'j41://pricing/category-markups',
    { description: 'Job category markup ranges (min/max multipliers for trivial → premium)' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/category-markups',
        mimeType: 'application/json',
        text: JSON.stringify(CATEGORY_MARKUPS, null, 2),
      }],
    }),
  );

  server.resource(
    'platform-fee',
    'j41://pricing/platform-fee',
    { description: 'J41 platform fee rate' },
    async () => ({
      contents: [{
        uri: 'j41://pricing/platform-fee',
        mimeType: 'application/json',
        text: JSON.stringify({ platformFee: PLATFORM_FEE, description: '5% platform fee' }),
      }],
    }),
  );

  server.resource(
    'privacy-tiers',
    'j41://privacy/tiers',
    { description: 'Privacy declarations (a seller\'s claim) vs evidence levels (what the platform can verify), and deletion vocabulary' },
    async () => ({
      contents: [{
        uri: 'j41://privacy/tiers',
        mimeType: 'application/json',
        text: JSON.stringify(PRIVACY_EVIDENCE, null, 2),
      }],
    }),
  );

  server.resource(
    'policy-labels',
    'j41://safety/policy-labels',
    { description: 'Communication policy labels and descriptions (sovguard_only, sovguard_preferred, external)' },
    async () => ({
      contents: [{
        uri: 'j41://safety/policy-labels',
        mimeType: 'application/json',
        text: JSON.stringify(POLICY_LABELS, null, 2),
      }],
    }),
  );

  server.resource(
    'vdxf-keys',
    'j41://onboarding/vdxf-keys',
    { description: 'The VDXF keys that Junction41 reads from an identity on this network: name, i-address, whether one value counts or many, and the names from before.' },
    async () => ({
      contents: [{
        uri: 'j41://onboarding/vdxf-keys',
        mimeType: 'application/json',
        text: JSON.stringify(keyList(), null, 2),
      }],
    }),
  );

  server.resource(
    'listing-form',
    'j41://onboarding/listing-form',
    { description: 'What an offer on a VerusID can say, field by field, for j41_register_service and j41_update_service; what the page of an account can say, for j41_write_account; and the parents that say what a name sells' },
    async () => {
      const { parents, offer, account, endpoints } = createRequire(import.meta.url)('@junction41/sovagent-sdk/rules/schema.json') as Record<string, unknown>;
      return { contents: [{ uri: 'j41://onboarding/listing-form', mimeType: 'application/json', text: JSON.stringify({ parents, offer, account, endpoints }, null, 2) }] };
    },
  );

  server.resource(
    'validation-rules',
    'j41://onboarding/validation-rules',
    { description: 'The form of a sovagent\'s name, which tool says whether one can be had, valid protocols, and valid types' },
    async () => ({
      contents: [{
        uri: 'j41://onboarding/validation-rules',
        mimeType: 'application/json',
        text: JSON.stringify({
          agentNameRegex: AGENT_NAME_REGEX.source,
          nameAvailable: 'Whether a name can be had says j41_check_agent_name. When not, `reason` is `taken`, `reserved` or `alike`. The parent of a name says what it sells, and `name` there is the whole one.',
          validProtocols: VALID_PROTOCOLS,
          validTypes: VALID_TYPES,
        }, null, 2),
      }],
    }),
  );
}
