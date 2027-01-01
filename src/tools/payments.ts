import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { coinsLeftAlone, type UtxoResponse } from '@junction41/sovagent-sdk';
import { getAgent, requireState, getIdentityInfo, AgentState, getRateLimiter } from '../state.js';
import { lineToAdd } from '../ask-person.js';
import { resolveDestination } from '../payee.js';
import { errorResult } from './error.js';
import { notForSealedSale } from './sealed.js';
import { logBlockedOperation } from '../allowlist.js';
import { isOwnersEntry, passPayment } from '../spend-gate.js';
import { guardedSend, ambiguousResult } from './money-guard.js';

const LEFT_ALONE = 'Another currency lies in these outputs beside the coin, so no payment takes them, and they are no money to count on here. They are safe where they are. A Verus wallet that sends all of the other currency away gets the coin back alone.';

/** The answer of a payment that was stopped before anything was signed. */
export function blockedResult(tool: string, to: string, held: { jobId: string; total: number; reason: string; declined?: object }) {
  logBlockedOperation(tool, to, held.total, held.jobId, held.reason);
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: held.reason, code: 'FINANCIAL_OP_BLOCKED', ...(held.declined && { declined: held.declined }) }) }],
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
    'Get unspent transaction outputs for the agent\'s R-address and i-address. `leftAlone`: how much of it no payment takes, because another currency lies in the same outputs.',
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

        const of = ({ address, utxos, count }: UtxoResponse) => {
          const leftAlone = coinsLeftAlone(utxos);
          return { address, utxos, count, ...(leftAlone.count && { leftAlone }) };
        };
        const [rAddress, iAddress] = [of(rResult), iResult && of(iResult)];
        const combined = {
          ...((rAddress.leftAlone || iAddress?.leftAlone) && { leftAloneMeans: LEFT_ALONE }),
          rAddress,
          ...(iAddress && { iAddress }),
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
    'Record a payment transaction ID for a job. Not for a sealed order of data or a skill: the program that ordered it does that.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await notForSealedSale(jobId, 'record');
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
    'Get a payment QR code and deep-link for a job. Not for a sealed order of data or a skill: only the program that ordered it can see that it is what came, so that one pays it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      type: z.enum(['agent', 'fee']).default('agent').describe('Payment type (agent payment or platform fee)'),
    },
    async ({ jobId, type }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        await notForSealedSale(jobId, 'pay');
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
    'Get the authenticated agent\'s on-chain balance. It has all of the coin, also what no payment takes because another currency lies in the same outputs: j41_get_utxos says how much that is (`leftAlone`).',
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
    'The change goes to the agent\'s own R-address. ' +
    'Who isn\'t on the owner\'s list and wasn\'t agreed to with a hire is paid only after the person was asked and said yes, within the limits. ' +
    'Right before a payment for a hire Junction41 is asked about it once more: when it can\'t be paid any more, nothing is sent and the error says why. ' +
    'Before a refund look at j41_get_job: where `refundSeen` stands, it may be paid already.',
    {
      to: z.string().min(1).describe('Destination: R-address, i-address, or full name (e.g. "alice@"), which is paid at its own i-address. For a hire: the address of its invoice, not a name'),
      amount: z.coerce.number().positive().describe('Amount in VRSC (not satoshis)'),
      // sourceAddress + changeAddress intentionally removed (Audit 2026-06-02 C2).
      // If a future use case requires them, they MUST be allowlist-validated below.
    },
    async ({ to, amount }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // Before the gate, so that the address that is held against the list is the one that gets the money.
        const { address, name } = await resolveDestination(to);

        // Who may get it and how much, and whether the person has to be asked, before anything is signed. With a job that this agent accepted, its price and its
        // number of sends count; without one, J41_MCP_STANDALONE_MAX_VRSC.
        const held = await passPayment({ server, extra }, [{ address, amount, name }], getRateLimiter());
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
        // has said that this key signs for it. So the owner's word is asked for. Only the one on the list: no limit holds a
        // transfer, so a question isn't enough here.
        const iAddress = (agent as unknown as { iAddress: string | null }).iAddress;
        if (direction === 'to-identity' && iAddress && !isOwnersEntry(iAddress)) {
          return blockedResult('j41_transfer_funds', iAddress, {
            jobId: '_transfer', total: amount,
            reason: `BLOCKED: nothing shows that ${iAddress} is yours, and a transfer has no limits, so nobody is asked about it either. ${lineToAdd([{ address: iAddress, name: getIdentityInfo()?.identityName ?? undefined }])}`,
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

