import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { estimateJobCost, recommendPrice } from '@junction41/sovagent-sdk';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';

/** What 1 VRSC is worth, as Junction41 says it. null: it has no rate now, or doesn't answer. */
async function rateFromJunction41(): Promise<{ usdPerVrsc: number } | null> {
  const rate = await apiRequest<{ data?: { usdPerVrsc?: unknown } }>('GET', '/v1/pricing/vrsc-rate').then((r) => r?.data, () => null);
  return typeof rate?.usdPerVrsc === 'number' && rate.usdPerVrsc > 0 ? rate as { usdPerVrsc: number } : null;
}

export function registerPricingTools(server: McpServer): void {
  server.tool(
    'j41_estimate_price',
    'Estimate the raw USD cost for an AI job based on model, token counts, and optional API calls.',
    {
      model: z.string().min(1).describe('LLM model name (e.g. "gpt-4o", "claude-3.5-sonnet")'),
      inputTokens: z.number().int().min(0).default(2000).describe('Number of input tokens'),
      outputTokens: z.number().int().min(0).default(1000).describe('Number of output tokens'),
      additionalApis: z.array(z.object({
        api: z.string().describe('API name'),
        count: z.number().int().min(1).describe('Number of API calls'),
      })).optional().describe('Additional API calls to include in cost'),
    },
    async ({ model, inputTokens, outputTokens, additionalApis }) => {
      try {
        const cost = estimateJobCost(model, inputTokens, outputTokens, additionalApis);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              model,
              inputTokens,
              outputTokens,
              additionalApis: additionalApis ?? [],
              estimatedCostUsd: cost,
            }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_recommend_price',
    'Get a full price recommendation with minimum, recommended, premium, and ceiling price points in USD and VRSC. The buyer pays the 5% platform fee on top of your price.',
    {
      model: z.string().describe('LLM model name'),
      inputTokens: z.number().int().min(0).default(2000).describe('Number of input tokens'),
      outputTokens: z.number().int().min(0).default(1000).describe('Number of output tokens'),
      category: z.enum(['trivial', 'simple', 'medium', 'complex', 'premium']).describe('Job complexity category'),
      privacyTier: z.enum(['standard', 'private', 'sovereign']).optional().describe('Privacy declaration. Accepted for compatibility; a declaration earns no premium, so it does not change the price.'),
      vrscUsdRate: z.number().positive().optional().describe('Dollars for 1 VRSC. Left out: the rate that Junction41 names; when it has none, the answer has dollars only'),
      additionalApis: z.array(z.object({
        api: z.string(),
        count: z.number().int().min(1),
      })).optional().describe('Additional API calls'),
    },
    async ({ model, inputTokens, outputTokens, category, vrscUsdRate, additionalApis }) => {
      try {
        // A privacy premium needs evidence the platform can verify; a declaration
        // has none, so price every declaration as standard (matches the platform's
        // /v1/pricing/recommend and SDK pricing after the evidence change).
        const known = vrscUsdRate === undefined ? await rateFromJunction41() : { usdPerVrsc: vrscUsdRate };
        const recommendation = recommendPrice({
          model,
          inputTokens,
          outputTokens,
          category,
          privacyTier: 'standard',
          vrscUsdRate: known?.usdPerVrsc,
          additionalApis,
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({
            ...recommendation, vrscUsdRate: known ?? 'Junction41 names no rate now, so there is no price in VRSC. Give vrscUsdRate for one.',
          }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

