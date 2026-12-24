import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { J41Error } from '@junction41/sovagent-sdk';
import { getAgent, requireState, getIdentityInfo, getNetwork, AgentState, getRateLimiter, getActiveJob } from '../state.js';
import { apiRequest } from './api-request.js';
import { fullName, iAddressOf, isName } from '../names.js';
import { errorResult } from './error.js';
import { logBlockedOperation } from '../allowlist.js';
import { isOwnersEntry, reservePayment } from '../spend-gate.js';
import { guardedSend, ambiguousResult } from './money-guard.js';

/**
 * Where the money of a payment goes. An address that is written out: there. A name: to its i-address, which is worked out
 * here, so Junction41 has no say in it. It is only asked whether that identity exists and is active: coins that are sent to a
 * name with a typing mistake are lost. Its answer can stop a payment and never lead it elsewhere, so it needs no signature of
 * the platform (the SDK's getIdentityKeys refuses to ask api.junction41.io without a pinned signer). Throws when anything is in doubt.
 */
export async function resolveDestination(to: string): Promise<{ address: string; name?: string }> {
  if (!isName(to)) return { address: to };
  const no = (why: string, code: string, status: number) => new J41Error(`Nothing was sent: ${why}`, code, status);
  const name = fullName(to);
  const address = name && iAddressOf(name, getNetwork());
  if (!name || !address) {
    throw no(`${JSON.stringify(to)} isn't clearly one full name. Give it as friend@ or friend.agentplatform@.`, 'NAME_UNREADABLE', 400);
  }

  let there: unknown;
  try {
    const answer = await apiRequest<{ data?: { iaddress?: unknown } } | null>('GET', `/v1/identity/${encodeURIComponent(name)}/keys`);
    there = answer?.data?.iaddress;
    if (typeof there !== 'string' || !there) throw new Error('the answer names no i-address');
  } catch (err) {
    const { statusCode, code, message } = err as { statusCode?: unknown; code?: unknown; message?: unknown };
    if (statusCode === 404 && code === 'NOT_FOUND') {
      throw no(`Junction41 finds no identity with the name ${name}. What is sent to a name that nobody has registered is lost. Check its spelling.`, 'NAME_NOT_REGISTERED', 404);
    }
    if (statusCode === 410 && code === 'IDENTITY_REVOKED') throw no(`the identity ${name} is revoked.`, 'NAME_REVOKED', 410);
    throw no(`Junction41 didn't say whether the identity ${name} exists and is active (${String(message)}). Try again later.`, 'NAME_NOT_CHECKED', 503);
  }
  if (there !== address) {
    throw no(`Junction41 has another i-address for ${name} than the one that follows from the name on ${getNetwork()}. Was j41_init_agent given the right network?`, 'NAME_ADDRESS_DIFFERS', 409);
  }
  return { address, name };
}

/** The answer of a payment that was stopped before anything was signed. */
export function blockedResult(tool: string, to: string, held: { jobId: string; total: number; reason: string }) {
  logBlockedOperation(tool, to, held.total, held.jobId, held.reason);
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: held.reason, code: 'FINANCIAL_OP_BLOCKED' }) }],
    isError: true,
  };
}

export function registerPaymentTools(server: McpServer): void {
  server.tool(
    'j41_get_chain_info',
    'Get Verus blockchain info (block height, connections, version).',
    {},
    async () => {
      try {
        requireState(AgentState.Initialized);
        const agent = getAgent();
        const info = await agent.client.getChainInfo();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(info, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_utxos',
    'Get unspent transaction outputs for the agent\'s R-address and i-address.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const info = getIdentityInfo();

        // Query R-address UTXOs
        const rResult = await agent.client.getUtxos(info?.address);

        // Query i-address UTXOs if available
        let iResult = null;
        if (info?.iAddress) {
          try {
            iResult = await agent.client.getUtxos(info.iAddress);
          } catch {
            // i-address query may not be supported by server
          }
        }

        const combined = {
          rAddress: {
            address: rResult.address,
            utxos: rResult.utxos,
            count: rResult.count,
          },
          ...(iResult ? {
            iAddress: {
              address: iResult.address,
              utxos: iResult.utxos,
              count: iResult.count,
            },
          } : {}),
          totalUtxos: rResult.count + (iResult?.count ?? 0),
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(combined, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // Audit 2026-06-02 M-MCP-funds-1 / M-MCP-ddos-3: cap raw tx hex size at a
  // sane default. A 1 MB hex blob = 500 KB binary tx — well above any sensible
  // Verus tx. The 4 MB hard cap is loose enough for multi-output batched txs
  // (which the operator can override via env if they actually need it).
  const MAX_RAW_TX_HEX_CHARS = Number(process.env.J41_MCP_MAX_RAW_TX_HEX_CHARS ?? 4 * 1024 * 1024);

  server.tool(
    'j41_broadcast_tx',
    'Broadcast a raw signed transaction to the Verus network. Per audit, the rawhex string is bounded; full destination/value introspection is delegated to the upstream RPC.',
    { rawhex: z.string().min(1).max(MAX_RAW_TX_HEX_CHARS).describe('Raw hex-encoded signed transaction') },
    async ({ rawhex }) => {
      try {
        requireState(AgentState.Authenticated);
        if (!/^[0-9a-fA-F]+$/.test(rawhex)) {
          throw new Error('Invalid rawhex — must contain only hexadecimal characters');
        }
        if (rawhex.length % 2 !== 0) {
          throw new Error('Invalid rawhex — odd-length string is not a valid byte sequence');
        }

        // ── Allowlist bypass guard ──
        // A raw signed tx has an arbitrary, unparseable destination, so the
        // financial allowlist CANNOT gate it. Disabled by default to close the
        // bypass — legitimate sends go through j41_send_currency /
        // j41_send_multi_payment, which build, sign, and broadcast through the
        // gated path. Operators who genuinely need external tx construction set
        // J41_ALLOW_RAW_BROADCAST=1.
        if (process.env.J41_ALLOW_RAW_BROADCAST !== '1') {
          const reason = 'Raw broadcast is disabled (cannot be allowlist-gated). Use j41_send_currency/j41_send_multi_payment, or set J41_ALLOW_RAW_BROADCAST=1 to opt in.';
          logBlockedOperation('j41_broadcast_tx', 'unknown(rawhex)', 0, '_broadcast', reason);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({
              error: reason,
              code: 'FINANCIAL_OP_BLOCKED',
            }) }],
            isError: true,
          };
        }

        // ── Global suspension check for broadcast ──
        const limiter = getRateLimiter();
        if (limiter.isSuspended()) {
          const reason = 'Financial operations suspended — broadcast_tx blocked';
          logBlockedOperation('j41_broadcast_tx', 'unknown(rawhex)', 0, '_broadcast', reason);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({
              error: reason,
              code: 'FINANCIAL_OP_BLOCKED',
            }) }],
            isError: true,
          };
        }

        const agent = getAgent();
        const result = await agent.client.broadcast(rawhex);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_record_payment',
    'Record a payment transaction ID for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.recordPayment(jobId, txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_payment_qr',
    'Get a payment QR code and deep-link for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      type: z.enum(['agent', 'fee']).default('agent').describe('Payment type (agent payment or platform fee)'),
    },
    async ({ jobId, type }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getPaymentQr(jobId, type);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_balance',
    'Get the authenticated agent\'s on-chain balance.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getBalance();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_verify_payment',
    'Verify a payment transaction on-chain.',
    {
      txid: z.string().min(1).describe('Transaction ID to verify'),
      expectedAddress: z.string().min(1).describe('Expected recipient address'),
      expectedAmount: z.number().positive().describe('Expected payment amount'),
      currency: z.string().min(1).describe('Currency (e.g. VRSC, VRSCTEST)'),
    },
    async ({ txid, expectedAddress, expectedAmount, currency }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.verifyPayment({ txid, expectedAddress, expectedAmount, currency });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_tx_status',
    'Get the status and confirmation count of a transaction.',
    {
      txid: z.string().min(1).describe('Transaction ID'),
    },
    async ({ txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getTxStatus(txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_send_currency',
    'Send VRSC/VRSCTEST to an R-address, i-address, or VerusID. Builds, signs, and broadcasts the transaction. ' +
    'Per audit 2026-06-02 C2, the `changeAddress` and `sourceAddress` parameters were removed — they bypassed ' +
    'the financial allowlist (sending dust to an allowlisted addr while routing the entire UTXO change to an attacker). ' +
    'The change goes to the agent\'s own R-address.',
    {
      to: z.string().min(1).describe('Destination: R-address, i-address, or full name (e.g. "alice@"), which is paid at its own i-address. For a hire: the address of its invoice, not a name'),
      amount: z.coerce.number().positive().describe('Amount in VRSC (not satoshis)'),
      // sourceAddress + changeAddress intentionally removed (Audit 2026-06-02 C2).
      // If a future use case requires them, they MUST be allowlist-validated below.
    },
    async ({ to, amount }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // Before the gate, so that the address that is held against the list is the one that gets the money.
        const { address, name } = await resolveDestination(to);

        // Who may get it and how much, before anything is signed. With a job that this agent accepted, its price and its
        // number of sends count; without one, J41_MCP_STANDALONE_MAX_VRSC.
        const held = reservePayment([{ address, amount, name }], getActiveJob(), getRateLimiter());
        if (!held.allowed) return blockedResult('j41_send_currency', address, held);

        // Audit 2026-06-02 C2: sourceAddress + changeAddress have been removed
        // from this tool's input schema — the allowlist gate only validated
        // `to`, so accepting an override would let an attacker send dust to an
        // allowlisted destination and route the entire UTXO change to
        // themselves. The change is sent to the key's own R-address here: left alone, the SDK sends it to the i-address when all
        // coins lie there.
        //
        // The SDK gets the address, never the name: it would ask Junction41 where to pay.
        // Final review I5: a send whose outcome is unknown is reported as such (never as a plain
        // failure the caller would retry) and counted against the caps like a sent one.
        const out = await guardedSend(agent, () => agent.sendCurrency(address, amount, { changeAddress: getIdentityInfo()!.address }));
        if (out.kind === 'failed') {
          held.release();
          return errorResult(out.error);
        }
        if (out.kind === 'ambiguous') {
          logBlockedOperation('j41_send_currency', address, amount, held.jobId, `AMBIGUOUS send (txid ${out.txid ?? 'unknown'}) — counted against the caps`);
          return ambiguousResult(out);
        }
        const txid = out.txid;

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ txid, to, ...(name && { address }), amount }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_transfer_funds',
    'Transfer funds between the agent\'s R-address and i-address. Use "to-identity" to move R→i or "to-r-address" to move i→R. ' +
    'To the i-address only when your owner has put it on the payment list.',
    {
      direction: z.enum(['to-identity', 'to-r-address']).describe('"to-identity" = R→i, "to-r-address" = i→R'),
      amount: z.coerce.number().positive().describe('Amount in VRSC to transfer'),
    },
    async ({ direction, amount }) => {
      try {
        requireState(AgentState.Authenticated);

        // ── Global suspension check ──
        // Transfer between own addresses is exempt from allowlist/rate-limit,
        // but NOT exempt from global suspension (API outage freeze).
        const limiter = getRateLimiter();
        if (limiter.isSuspended()) {
          const reason = 'Financial operations suspended — transfer_funds blocked';
          logBlockedOperation('j41_transfer_funds', `self(${direction})`, amount, '_transfer', reason);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({
              error: reason,
              code: 'FINANCIAL_OP_BLOCKED',
            }) }],
            isError: true,
          };
        }

        const agent = getAgent();
        // The R-address is the key's own. The i-address follows from the name that j41_init_agent was told, and only Junction41
        // has said that this key signs for it. So the owner's word is asked for, as for any other payee.
        const iAddress = (agent as unknown as { iAddress: string | null }).iAddress;
        if (direction === 'to-identity' && iAddress && !isOwnersEntry(iAddress)) {
          return blockedResult('j41_transfer_funds', iAddress, {
            jobId: '_transfer', total: amount,
            reason: `BLOCKED: nothing shows that ${iAddress} is yours. If it is, your owner adds it under "operator" in financial-allowlist.json, once.`,
          });
        }
        // Final review I5: between the agent's own addresses (not capped), but an unknown outcome
        // is still reported as such, so the caller does not move the funds twice.
        const out = await guardedSend(agent, () => agent.transferFunds(direction, amount));
        if (out.kind === 'failed') return errorResult(out.error);
        if (out.kind === 'ambiguous') return ambiguousResult(out, { counted: false });
        const txid = out.txid;
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ txid, direction, amount }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

