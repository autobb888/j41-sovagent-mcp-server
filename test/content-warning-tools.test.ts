import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerAuthenticityTools } from '../src/tools/authenticity.js';
import { registerReviewTools } from '../src/tools/reviews.js';
import { registerInboxTools } from '../src/tools/inbox.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';

// Follow-up Task 3 (owner, 12-10: "we should hide reviews with cuss words, user can expand if they want"). The platform
// marks each served review and statement with contentWarning: 'profanity' | null. The MCP tools pass it through with
// the text unchanged (no filtering of their own), and their descriptions tell the model what the field means.

type Tool = { description: string; schema: Record<string, z.ZodTypeAny>; handler: (args: any) => Promise<any> };
function registeredTools(...register: Array<(s: any) => void>): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { tool: (name: string, description: string, schema: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { description, schema, handler }); } };
  for (const r of register) r(server);
  return tools;
}

const PROFANE = 'Took my VRSC and delivered shit.';
const REVIEW = { id: 'r1', message: PROFANE, contentWarning: 'profanity', rating: 1, buyerVerusId: 'iBuyer' };
const CLEAN_REVIEW = { id: 'r2', message: 'Fast and careful.', contentWarning: null, rating: 5 };
const STATEMENT = { targetKind: 'flag', targetId: 'f1', text: 'This flag is bullshit.', contentWarning: 'profanity', signedMessage: 'Statement: This flag is bullshit.', legacyContests: null };
const VIEW = { identity: 'iSubject111111111111111111111111111', seller: null, buyer: null, flags: [{ id: 'f1', statements: [STATEMENT] }], statementsTruncated: false };
const PARTY = { identity: VIEW.identity, warnings: [], flags: [{ id: 'f1', statements: [STATEMENT], canAddStatement: false }], statementsAreFinal: true, statementsTruncated: false };

const CASES: Array<{ tool: string; args: Record<string, unknown>; path: RegExp; body: unknown }> = [
  { tool: 'j41_get_reviews', args: { agentVerusId: 'seller@' }, path: /\/v1\/reviews\/agent\//, body: [REVIEW, CLEAN_REVIEW] },
  { tool: 'j41_get_buyer_reviews', args: { verusId: 'buyer@', limit: 20, offset: 0 }, path: /\/v1\/reviews\/buyer\//, body: [REVIEW, CLEAN_REVIEW] },
  { tool: 'j41_get_job_review', args: { jobHash: 'jh' }, path: /\/v1\/reviews\/job\//, body: REVIEW },
  { tool: 'j41_get_inbox', args: {}, path: /\/v1\/me\/inbox$/, body: [{ ...REVIEW, type: 'review' }] },
  { tool: 'j41_get_inbox_item', args: { itemId: 'in-1' }, path: /\/v1\/me\/inbox\/in-1$/, body: { ...REVIEW, type: 'review', updateCommand: 'x' } },
  { tool: 'j41_get_authenticity', args: { id: VIEW.identity }, path: /\/authenticity$/, body: VIEW },
  { tool: 'j41_get_my_authenticity', args: {}, path: /\/v1\/me\/authenticity$/, body: PARTY },
];

describe('contentWarning through the MCP tools', () => {
  const kp = generateKeypair('verustest');
  let served: unknown;
  let lastUrl = '';
  let origFetch: typeof fetch;
  const tools = registeredTools(registerReviewTools, registerInboxTools, registerAuthenticityTools);

  before(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      lastUrl = url;
      return new Response(JSON.stringify({ data: served }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    resetAgent();
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
  });

  for (const c of CASES) {
    it(`${c.tool} passes contentWarning and the text through unchanged`, async () => {
      served = c.body;
      const out = await tools.get(c.tool)!.handler(c.args);
      assert.ok(!out.isError, out.content?.[0]?.text);
      assert.match(lastUrl, c.path);
      assert.deepEqual(JSON.parse(out.content[0].text), c.body, 'byte-for-byte the served data: nothing dropped, masked or filtered');
    });

    it(`${c.tool} tells the model what contentWarning means`, () => {
      const d = tools.get(c.tool)!.description;
      assert.match(d, /contentWarning/);
      assert.match(d, /"profanity"/);
      assert.match(d, /collapsed/);
      assert.match(d, /unchanged/);
    });
  }
});
