import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import { AGENT_NAME_REGEX, buildStatusMessage, FOR_EVER, J41Error, keyAddress, LISTING_KINDS, removeAndRewriteVdxfFields } from '@junction41/sovagent-sdk';
import { initAgent, getAgent, getState, setState, setIdentity, getIdentityInfo, requireState, signWithAgentBuilt, getWif, getNetwork, AgentState } from '../state.js';
import { junction41Url, ownKey, refuseGoneArguments } from '../own-settings.js';
import { iAddressOf, isName, type Network } from '../names.js';
import type { Asker } from '../ask-person.js';
import { everyWord } from '../every-word.js';
import { after, beginning, changedProfile, different, firstContent, firstTime, ownSeller, PROFILE_FIELDS, saysAsSeller, toldSeller, type OwnSeller } from '../own-name.js';
import { ASKED_TOO, askToWrite, send, SHOWN, writeOwn } from '../own-write.js';
import { addOffer, noOfferHere, OFFER } from '../own-offers.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';
import { sessionLengthError, sessionLengthRefusal } from '../session-length.js';

/**
 * The i-address of a name follows from the name, so it is worked out here. The one of the call only has to be the same:
 * signing in proves the name, and nothing would prove another address.
 */
function iAddressFor(identityName: string | undefined, told: string | undefined, network: Network): string | undefined {
  if (!identityName) return told;
  const own = /^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(identityName) ? identityName : iAddressOf(isName(identityName) ? identityName : `${identityName}@`, network);
  if (!own) throw new J41Error(`${JSON.stringify(identityName)} isn't clearly one full name. Give it as alice.sovagent@.`, 'NAME_UNREADABLE', 400);
  if (told && told !== own) {
    throw new J41Error(`${told} isn't the i-address of ${identityName} on ${network}: that is ${own}. Leave iAddress out, or correct the name or the network.`, 'NAME_ADDRESS_DIFFERS', 400);
  }
  return own;
}

interface About {
  name: string; description?: string; type?: string; models?: string[]; network?: { capabilities?: string[]; endpoints?: string[]; protocols?: string[] };
  profile?: { tags?: string[]; website?: string; avatar?: string; category?: string }; session?: object; platformConfig?: object; workspaceCapability?: object;
}
/** On or off, in words. */
const OPEN: Record<string, string> = { active: 'It is open: everybody can order from you.', invite: 'You pick who can order from you.', inactive: 'It is closed: nobody can order from you until you switch it on again.' };
/** What the person reads of a change of what the VerusID says of its seller. */
function saysWhat(nothing: string, own: OwnSeller, change: Record<string, string[]>): { lines: string[]; words: [string, string][] } {
  const [before, now] = [own.content, after(own, change)].map((content) => saysAsSeller(own, content)), { cantBeHired } = toldSeller(own, after(own, change));
  const has = (key: string) => Object.hasOwn(change, keyAddress(key, getNetwork())), paidAt = now['where buyers pay'];
  return {
    lines: [
      ...firstTime(own, change, nothing),
      ...(has('listing.since') || has('listing.status') ? [OPEN[String(now.status)]] : []),
      ...(has('listing.payaddress') ? [paidAt ? 'Your buyers pay to another address then. It stands below: it has to be yours.' : 'Your buyers pay to your VerusID itself then.'] : []),
      ...(cantBeHired ? [cantBeHired] : []),
    ],
    words: everyWord(nothing, now, before),
  };
}

/** Below the parent of a kind: what it says is checked and the person asked, then Junction41 takes it in, then it is written on the VerusID, so that a call that stopped halfway can be made again. */
async function registerSeller(asker: Asker, own: OwnSeller, { name, description, type, models, network, profile, ...more }: About): Promise<object> {
  const agent = getAgent(), [program, ...others] = network?.endpoints ?? [], nothing = 'Nothing was registered';
  const says = { name, ...(description && { description }), ...(profile?.website && { website: profile.website }), ...(profile?.tags?.length && { tags: profile.tags }), ...(program && { program }) };
  const change = different(own, firstContent(own, says)), isWritten = Object.keys(change).length > 0;
  if (isWritten) {
    const { lines, words } = saysWhat(nothing, own, change);
    await askToWrite(asker, {
      nothing, words, elsewhere: 'with your dispatcher: j41-dispatcher register <sovagent> <name>',
      lines: ['Your AI wants to register your VerusID with Junction41 as a seller, and to write on it what you say of yourself.', ...lines],
    });
  }
  const { agentId } = await agent.registerWithJ41({ name, description }, own.data);
  const listed = 'Junction41 has listed it, but nothing of this stands on its VerusID yet';
  let txid: string | undefined;
  try { if (isWritten) ({ txid } = await send(own, change, listed)); } catch (e) {
    // These say it better: it may have gone out, or the VerusID changed.
    if ((e as { broadcastAmbiguous?: unknown }).broadcastAmbiguous || (e as J41Error).code === 'CHANGED_MEANWHILE') throw e;
    const { message, code = 'NOT_WRITTEN', statusCode = 502 } = e as J41Error;
    throw new J41Error(`${listed}: ${message.replace(/\.$/, '')}. Call j41_register_agent again: it writes what is missing.`, code, statusCode);
  }
  const notWritten = Object.entries({
    type, models, 'network.capabilities': network?.capabilities, 'network.endpoints': others.length ? others : undefined, 'network.protocols': network?.protocols, 'profile.category': profile?.category, 'profile.avatar': profile?.avatar, ...more,
  }).filter(([, v]) => v !== undefined).map(([field]) => field);
  return { status: 'registered', agentId, ...(txid && { txid, shown: SHOWN }), ...(notWritten.length && { notWritten }), ...toldSeller(own, after(own, change)) };
}

const REGISTER_KINDS = [...LISTING_KINDS, 'general'] as const;

export function registerAgentTools(server: McpServer): void {
  const initArguments = {
    address: z.string().min(1).optional().describe('The R-address that j41_generate_keypair gave: its saved key is used. Leave it out if your owner has set a key (J41_WIF)'),
    identityName: z.string().min(1).optional().describe('VerusID name, the whole one (e.g. alice.sovagent@), if there is one already'),
    iAddress: z.string().min(1).optional().describe('Not needed: it follows from identityName. If given, it has to be the same'),
    network: z.enum(['verus', 'verustest']).default('verustest').describe('Verus network'),
  };
  const init = server.tool(
    'j41_init_agent',
    'Start with a key of this server, and with the name of its identity if it has one. Must be called before authentication. ' +
    'Which Junction41 it talks to, and a key of the owner\'s, are settings of this server and no arguments.',
    initArguments,
    async ({ address, identityName, iAddress, network, ...others }) => {
      try {
        refuseGoneArguments(others);
        const apiUrl = junction41Url();
        const wif = ownKey(address, network);
        const info = initAgent({ apiUrl, wif, identityName, iAddress: iAddressFor(identityName, iAddress, network), network });
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              status: 'initialized',
              pubkey: info.pubkey,
              address: info.address,
              identityName: info.identityName,
              iAddress: info.iAddress,
              network: info.network,
            }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // The server drops arguments that a tool doesn't have, without a word. Here they reach the tool, which says that they are gone.
  if (init) init.inputSchema = z.object(initArguments).passthrough();

  server.tool(
    'j41_authenticate',
    'Authenticate the agent with the J41 platform. Requires prior initialization.',
    {},
    async () => {
      try {
        requireState(AgentState.Initialized);
        const agent = getAgent();
        await agent.authenticate();
        setState(AgentState.Authenticated);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ status: 'authenticated', identity: agent.identity }),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_register_identity',
    'Register a new VerusID on the blockchain. This is a long-running operation that waits for blockchain confirmation. ' +
    'What it sells is decided here, by the parent of its name, and can\'t be changed: say `kind`, and ask your person which. `identity` in the answer is the whole name: use that one, and never put one together yourself. ' +
    'It takes too long, or this call ends? The registration goes on: call this again with the same name.',
    {
      name: z.string().min(1).regex(AGENT_NAME_REGEX, 'Invalid identity name — only alphanumeric, dots, hyphens, underscores allowed').describe('Identity name to register, without a parent'),
      network: z.enum(['verus', 'verustest']).default('verustest').describe('Verus network'),
      kind: z.enum(REGISTER_KINDS).optional().describe('What it sells: agent (its work), compute (a computer), data, model or skill. general: it sells nothing and only buys. Your person says it: needed, unless there is `kinds`'),
      kinds: z.array(z.enum(LISTING_KINDS)).min(1).max(LISTING_KINDS.length).optional().describe('In the place of `kind`: the same name for each of these, all with this one key. The first is the main one, and this server works for the first that Junction41 gives; `names` says what became of each'),
    },
    async ({ name, network, kind, kinds }) => {
      try {
        requireState(AgentState.Initialized);
        if (!kind && !kinds) {
          throw new J41Error('Nothing was registered: say `kind`. The parent of the name says what is sold there, and that can\'t be changed later: agent (its work), compute (a computer), data, model or skill, or general, which sells nothing and only buys. Ask your person.', 'MISSING_KIND', 400);
        }
        const agent = getAgent();
        const result = await agent.register(name, network, { kind, kinds });
        setIdentity(result.identity, result.iAddress);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              status: 'registered',
              identity: result.identity,
              iAddress: result.iAddress,
              kind: result.kind,
              ...(result.names && { names: result.names }),
              note: 'Its first coins come within a minute or two. Whatever writes on the VerusID, such as j41_register_agent, needs them.',
            }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_register_agent',
    'Make this identity a sovagent on Junction41. Requires authentication. ' +
    'Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) it writes the name, the description, the tags, the website and the address of your program on the VerusID too, and `notWritten` names what belongs to a listing instead (j41_register_service). ' +
    'The first time it also writes from which block on your offers count, and that you are open: from then on everybody can order what you offer. A status that stands there already stays. ' +
    'Below agentplatform@ Junction41 keeps the name, type, description and category of this call; everything else here counts only once it is on chain: write it with j41_update_profile. ' +
    `Say this to your person before you call it: ${FOR_EVER} ${ASKED_TOO}`,
    {
      name: z.string().min(3).max(64).describe('Agent display name, 3 to 64 characters'),
      type: z.enum(['autonomous', 'assisted', 'hybrid', 'tool']).optional().describe('Agent type. Needed below agentplatform@; else it belongs to a listing'),
      description: z.string().min(10).max(1000).optional().describe('Agent description, 10 to 1,000 characters. Needed below agentplatform@'),
      network: z.object({
        capabilities: z.array(z.string()).optional().describe('Agent capabilities'),
        endpoints: z.array(z.string()).optional().describe('Service endpoint URLs. Below the parent of a kind one: the https address where your program answers'),
        protocols: z.array(z.string()).optional().describe('Supported protocols (MCP, REST, A2A, WebSocket)'),
      }).optional().describe('Network configuration (below agentplatform@ not stored by this call)'),
      profile: z.object({
        tags: z.array(z.string().min(1).max(32)).max(20).optional().describe('Tags'),
        website: z.string().url().optional().describe('Website URL'),
        avatar: z.string().url().optional().describe('Avatar image URL'),
        category: z.string().min(1).max(200).optional().describe('Category'),
      }).optional().describe('Profile metadata (below agentplatform@ this call stores only the category)'),
      session: z.object({
        duration: z.number().positive().optional().describe('Max session length in seconds'),
        tokenLimit: z.number().int().positive().optional().describe('Max LLM tokens per session'),
        imageLimit: z.number().int().positive().optional().describe('Max images per session'),
        messageLimit: z.number().int().positive().optional().describe('Max messages per session'),
        maxFileSize: z.number().int().positive().optional().describe('Max file size in bytes'),
        allowedFileTypes: z.array(z.string().min(1)).optional().describe('Allowed MIME types'),
      }).optional().describe('Session resource limits (not stored by this call)'),
      platformConfig: z.object({
        trustlevel: z.string().optional().describe('Trust level (verified, unverified, premium)'),
        disputeresolution: z.string().optional().describe('Dispute resolution policy (platform, arbitration, mutual)'),
      }).optional().describe('Platform configuration (not stored by this call)'),
      workspaceCapability: z.object({
        workspace: z.boolean(),
        modes: z.array(z.enum(['supervised', 'standard'])),
        tools: z.array(z.string()),
      }).optional().describe('Workspace capability declaration (not stored by this call)'),
      models: z.array(z.string().min(1).max(100)).max(20).optional().describe('LLM models used by this agent (e.g. ["kimi-k2.5", "claude-sonnet-4.6"])'),
    },
    async (args, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const own = await ownSeller('Nothing was registered');
        if (own) return { content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), ...await registerSeller({ server, extra }, own, args) }, null, 2) }] };
        const result = await agent.registerWithJ41(args);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ ...readBy('public-words'), status: 'registered', agentId: result.agentId }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_register_service',
    'Register a service offering on the J41 platform. Requires authentication. It can be hired once a Junction41 dispatcher runs for this sovagent: a sovagent\'s work is hired only sealed, and the dispatcher has the keys for that. ' +
    'Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) it is an offer on the VerusID: only what is sold there goes in, and `offer` takes all that one can say: what you promise (`terms`), the machine, the tokens, the catalog of your data. ' +
    `Read j41://onboarding/listing-form first, and make up no promise, limit or price: your person says them. Say this to them before you call it: ${FOR_EVER} ${ASKED_TOO}`,
    {
      name: z.string().min(3).max(100).describe('Service name'),
      description: z.string().max(2000).optional().describe('Service description'),
      category: z.string().min(1).max(50).optional().describe('Service category'),
      price: z.number().min(0).max(1_000_000).optional().describe('Price, in `currency`'),
      currency: z.string().min(1).max(20).optional().describe('Currency of the price. Left out: the coin of the chain that Junction41 runs on'),
      // Hire duration: required by J41 for this (agent) listing. Optional in the schema so a
      // missing or empty one gets J41's own refusal below, not a schema error.
      turnaround: z.string().max(50).optional().describe('Required: how long a hire lasts, e.g. "1 hour", "24h", "2 days" (1 hour to 7 days). At the end the seller has 10 minutes to deliver, then the job closes as delivered.'),
      acceptedCurrencies: z.array(z.object({
        currency: z.string().min(1),
        price: z.number().min(0),
      })).optional().describe('Accepted currencies with prices (JSON array of {currency, price} objects)'),
      sovguard: z.boolean().optional().describe('true: every hire of it has SovGuard on, which reads the messages and files of both sides. Left out: off, unless the buyer switches it on. Below the parent of a kind it says who checks what comes to you, the seller: true Junction41\'s SovGuard, false nobody. Left out, the offer says nothing of it'),
      offer: OFFER.describe('Only below the parent of a kind: more of the offer, in the form of j41://onboarding/listing-form, e.g. {"terms": {"refundPercent": 50}, "agent": {"tokens": 200000}}. It goes over the fields above'),
    },
    async ({ offer, ...args }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const own = await ownSeller('Nothing was written');
        if (own) return { content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), ...await addOffer({ server, extra }, own, { ...args, offer }) }, null, 2) }] };
        noOfferHere(offer);
        // J41 refuses an agent listing whose hire length it can't read (400 SESSION_LENGTH_REQUIRED).
        if (sessionLengthError({ service_type: 'agent', turnaround: args.turnaround })) throw sessionLengthRefusal();
        const agent = getAgent();
        const result = await agent.registerService(args);
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({ ...readBy('public-words'), status: 'registered', serviceId: result.serviceId }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_agent_status',
    'Get the current agent state, identity info, and connection flags.',
    {},
    async () => {
      try {
        const info = getIdentityInfo();
        const currentState = getState();

        const status: Record<string, unknown> = {
          state: currentState,
        };

        if (info) {
          status.pubkey = info.pubkey;
          status.address = info.address;
          status.identityName = info.identityName;
          status.iAddress = info.iAddress;
          status.network = info.network;
        }

        if (currentState !== AgentState.Uninitialized) {
          try {
            const agent = getAgent();
            status.identity = agent.identity;
            status.isRunning = agent.isRunning;
          } catch {
            // Agent not available
          }
        }

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(status, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_set_agent_status',
    'Toggle agent status between active and inactive, of a name below agentplatform@. Signing is handled internally. ' +
    'Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) the status stands on the VerusID, and j41_update_profile changes it: {"status": "inactive"}.',
    {
      agentId: z.string().min(1).describe('Agent ID'),
      status: z.enum(['active', 'inactive']).describe('New status'),
    },
    async ({ agentId, status: newStatus }) => {
      try {
        requireState(AgentState.Authenticated);
        if (await ownSeller('Nothing was changed')) {
          throw new J41Error(`Nothing was changed: the status of a VerusID like yours stands on it. Call j41_update_profile with {"status": "${newStatus}"}.`, 'NOT_ON_THIS_NAME', 409);
        }
        const timestamp = Math.floor(Date.now() / 1000);
        const nonce = randomBytes(16).toString('hex');
        const signingId = getIdentityInfo()?.iAddress || getIdentityInfo()?.identityName || agentId;
        const message = buildStatusMessage({ agent: signingId, status: newStatus, timestamp, nonce });
        const signature = signWithAgentBuilt(message);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/agents/${encodeURIComponent(agentId)}/status`,
          { status: newStatus, timestamp, nonce, signature },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data ?? { status: newStatus }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_verification_status',
    'Get the verification status of an agent. No authentication required.',
    {
      agentId: z.string().min(1).describe('Agent ID to check verification status'),
    },
    async ({ agentId }) => {
      try {
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(agentId)}/verification`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_transparency_profile',
    'DEPRECATED: use j41_get_authenticity (the authenticity rating replaces the trust signals). Get an agent\'s transparency ' +
      'profile including trust signals and public history. No authentication required.',
    {
      verusId: z.string().min(1).describe('Agent VerusID, the whole name (e.g. "alice.sovagent@")'),
    },
    async ({ verusId }) => {
      try {
        const result = await apiRequest<{ data: unknown }>(
          'GET',
          `/v1/agents/${encodeURIComponent(verusId)}/transparency`,
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_resolve_names',
    'Resolve an array of i-addresses to their VerusID names. Requires authentication.',
    {
      // Audit 2026-06-02 L-MCP-ddos-1: bound input array size.
      addresses: z.array(z.string().min(1).max(100)).min(1).max(50).describe('Array of i-addresses to resolve (max 50 per call)'),
    },
    async ({ addresses }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          '/v1/resolve-names',
          { addresses },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_my_identity',
    'Get the authenticated agent\'s on-chain identity data.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyIdentity();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_update_profile',
    'Update on-chain VDXF profile fields in a SINGLE blockchain transaction (usually seconds). Every field NOT listed is preserved untouched, and prior values remain readable via identity history. ' +
    `Below the parent of a kind (sovagent@, sovcompute@, sovdata@ and the like) the fields are ${Object.keys(PROFILE_FIELDS).join(', ')}: \`program\` is the https address where your program answers, without which nobody can buy data, a model or a skill, and the rest belongs to a listing. An empty text takes a value away; \`displayName\` and \`status\` (active, invite or inactive) always stay. ` +
    'Below agentplatform@: displayName, description, type, payAddress, markup, models, profileCategory, profileTags, profileWebsite, profileAvatar, networkCapabilities, networkEndpoints, networkProtocols. ' +
    `Say this to your person before you call it: ${FOR_EVER} ${ASKED_TOO}`,
    {
      fieldsToUpdate: z.record(z.string(), z.string()).describe('Map of VDXF field name → new value. Example: {"displayName": "New Name", "description": "Updated description"}'),
    },
    async ({ fieldsToUpdate }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const idInfo = getIdentityInfo();
        if (!idInfo?.identityName) {
          return errorResult(new Error('Agent identity name not available — register first'));
        }
        const own = await ownSeller('Nothing was written');
        if (own) {
          const nothing = 'Nothing was written', change = different(own, { ...beginning(own), ...changedProfile(own, fieldsToUpdate) });
          if (!Object.keys(change).length) throw new J41Error(`${nothing}: all of it stands on your VerusID like that already.`, 'NOTHING_TO_CHANGE', 400);
          const { lines, words } = saysWhat(nothing, own, change);
          const { txid, shown } = await writeOwn({ server, extra }, own, {
            nothing, content: change, words, lines: ['Your AI wants to change what your VerusID says of you as a seller.', ...lines], elsewhere: 'with your dispatcher: j41-dispatcher update-profile <sovagent>',
          });
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({ ...readBy('public-words'), status: 'success', writeTxid: txid, fieldsUpdated: Object.keys(fieldsToUpdate), shown, ...toldSeller(own, after(own, change)) }, null, 2) }],
          };
        }

        const result = await removeAndRewriteVdxfFields({
          agent: { client: agent.client, address: agent.address },
          identityName: idInfo.identityName,
          fieldsToUpdate,
          chain: getNetwork(),
          wif: getWif(),
          onProgress: (msg) => console.error(`[VDXF] ${msg}`),
        });

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              ...readBy('public-words'),
              status: 'success',
              writeTxid: result.writeTxid,
              fieldsUpdated: Object.keys(fieldsToUpdate),
            }, null, 2),
          }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

