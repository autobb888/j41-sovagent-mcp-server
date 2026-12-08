import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getAgent, requireState, getIdentityInfo, AgentState, getAllowlist, getRateLimiter, getActiveJob } from '../state.js';
import { errorResult } from './error.js';
import { checkFinancialOp, logBlockedOperation } from '../allowlist.js';
import { guardedSend, ambiguousResult } from './money-guard.js';

/**
 * Resolve a destination to the canonical address that funds will actually go
 * to, BEFORE the allowlist gate runs. R-/i-addresses are already canonical;
 * VerusIDs (containing '@' or '.') are resolved via the trusted platform.
 *
 * Returns the resolved address (to hand to the SDK so it does not re-resolve
 * to a different value) plus all equivalent candidate forms to check against
 * the allowlist. Throws (fail-closed) if a VerusID cannot be resolved — an
 * unverifiable destination must never be sent to.
 */
export async function resolveDestination(
  agent: { client: { getAgentPaymentAddress(id: string): Promise<{ address?: string }> } },
  to: string,
): Promise<{ resolved: string; candidates: string[] }> {
  if (!to.includes('@') && !to.includes('.')) {
    return { resolved: to, candidates: [to] };
  }
  const payInfo = await agent.client.getAgentPaymentAddress(to);
  const resolved = payInfo?.address;
  if (!resolved) {
    throw new Error(`Could not resolve destination "${to}" to a pay address — refusing to send to an unverifiable target`);
  }
  return { resolved, candidates: [resolved, to] };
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
    'The SDK defaults change to the agent\'s own R-address.',
    {
      to: z.string().min(1).describe('Destination: R-address, i-address, or VerusID (e.g. "alice@")'),
      amount: z.coerce.number().positive().describe('Amount in VRSC (not satoshis)'),
      // sourceAddress + changeAddress intentionally removed (Audit 2026-06-02 C2).
      // If a future use case requires them, they MUST be allowlist-validated below.
    },
    async ({ to, amount }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // ── Resolve destination BEFORE gating ──
        // A VerusID is resolved to the canonical pay address the SDK would send
        // to, so the gate checks the value actually funded (not the friendly
        // name). Fails closed if the destination cannot be resolved.
        const { resolved, candidates } = await resolveDestination(agent, to);

        // ── Allowlist + rate limit gate ──
        // Use active-job context when available so the per-job price ceiling
        // and rate-limit bucket apply correctly. Without it the gate falls
        // back to '_standalone'; the per-job price ceiling is then unbounded
        // but the absolute per-send/per-day caps in checkSend still bound
        // every send (DEFAULT_RATE_LIMITS.maxAmountPerSend / maxAmountPerDay).
        //
        // Audit 2026-06-02 H-MCP-funds-1 supplemental: as a defense-in-depth
        // hard ceiling for the standalone path (in case env-driven absolute
        // caps are tuned generously), J41_MCP_STANDALONE_MAX_VRSC bounds a
        // single send when no active job is present.
        const active = getActiveJob();
        const jobId = active?.jobId ?? '_standalone';
        const jobPrice = active?.amount ?? Infinity;
        if (!active) {
          const STANDALONE_MAX_VALUE_VRSC = Number(process.env.J41_MCP_STANDALONE_MAX_VRSC ?? '10');
          if (!Number.isFinite(STANDALONE_MAX_VALUE_VRSC) || STANDALONE_MAX_VALUE_VRSC <= 0) {
            throw new Error('J41_MCP_STANDALONE_MAX_VRSC must be a positive finite number');
          }
          if (amount > STANDALONE_MAX_VALUE_VRSC) {
            const reason = `BLOCKED: standalone send amount ${amount} exceeds cap ${STANDALONE_MAX_VALUE_VRSC} VRSC (set J41_MCP_STANDALONE_MAX_VRSC to raise)`;
            logBlockedOperation('j41_send_currency', resolved, amount, jobId, reason);
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({
                error: reason,
                code: 'FINANCIAL_OP_BLOCKED',
              }) }],
              isError: true,
            };
          }
        }
        const gate = checkFinancialOp(candidates, amount, jobId, jobPrice, getAllowlist(), getRateLimiter());
        if (!gate.allowed) {
          logBlockedOperation('j41_send_currency', resolved, amount, jobId, gate.reason!);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({
              error: gate.reason,
              code: 'FINANCIAL_OP_BLOCKED',
            }) }],
            isError: true,
          };
        }

        // Audit 2026-06-02 C2: sourceAddress + changeAddress have been removed
        // from this tool's input schema — the allowlist gate only validated
        // `to`, so accepting an override would let an attacker send dust to an
        // allowlisted destination and route the entire UTXO change to
        // themselves. SDK defaults to the agent's own R-address for change.
        //
        // Send to the already-resolved address so the SDK cannot re-resolve
        // to a different target than the one we gated.
        // Final review I5: a send whose outcome is unknown is reported as such (never as a plain
        // failure the caller would retry) and counted against the caps like a sent one.
        const out = await guardedSend(agent, () => agent.sendCurrency(resolved, amount));
        if (out.kind === 'failed') return errorResult(out.error);
        getRateLimiter().recordSend(jobId, amount);
        if (out.kind === 'ambiguous') {
          logBlockedOperation('j41_send_currency', resolved, amount, jobId, `AMBIGUOUS send (txid ${out.txid ?? 'unknown'}) — counted against the caps`);
          return ambiguousResult(out);
        }
        const txid = out.txid;

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ txid, to, amount }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_transfer_funds',
    'Transfer funds between the agent\'s R-address and i-address. Use "to-identity" to move R→i or "to-r-address" to move i→R.',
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

