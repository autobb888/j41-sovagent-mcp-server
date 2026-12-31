import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildCompleteMessage, buildDisputeMessage, HIRE_DECLINE_REASONS, J41Error, type Job } from '@junction41/sovagent-sdk';
import { getAgent, getIdentityInfo, getNetwork, requireState, signWithAgentBuilt, AgentState, getRateLimiter } from '../state.js';
import { apiRequest, isRouteMissing } from './api-request.js';
import { errorResult, wrongFields } from './error.js';
import { logBlockedOperation, addHire, feeOf, removeHire, toSats } from '../allowlist.js';
import { askPerson, coin, inFull, isNative, plainOr, readableAmount, who, type Asker } from '../ask-person.js';
import { fullName, isName } from '../names.js';
import { payeeOf, resolveDestination } from '../payee.js';
import { isOwnersEntry, passPayment } from '../spend-gate.js';
import { blockedResult } from './payments.js';
import { guardedSend, ambiguousResult } from './money-guard.js';
import { sovguardFor } from '../own-account.js';
import { readSeller } from '../seller-on-chain.js';
import { beforeHire, PICKS, rulesOfToday, toldBefore, type BeforeHire } from './before-hire.js';
import { askStep, ordered, sellerAddress, sellerOf, type Hire } from './ask-step.js';
import { notIntoWork, notIntoWorkOf, notWhenSealed, plain, sealedRefusal, shownHire } from './sealed.js';
import { kindOfHire } from './who-can-read.js';

const JOB_STATUS = z.enum([
  'requested', 'accepted', 'in_progress', 'delivered',
  'completed', 'disputed', 'rework', 'resolved', 'resolved_rejected', 'cancelled',
  'paused', 'defaulted', 'attach_failed', 'failed',
]).optional().describe('Filter by job status. `cancelled` has those too that the seller said no to: they have `declined`');

/** What a no to a hire that is paid means for its seller. Junction41 files the refund with it. */
const debt = ({ amount, currency, terms }: Job): string =>
  `The buyer has paid ${plainOr(amount)} ${plainOr(currency)}, and you owe all of it back, within ${terms?.refundHours ?? rulesOfToday().refundHours} hours after the chain has confirmed it.`;
/** How it is paid: with a dispatcher, and without one. For the AI, and in the question for the person. */
const owedBack = (job: Job): string =>
  `${debt(job)} If a dispatcher runs for you, \`j41-dispatcher refunds list\` shows it from then on, and it is paid from there and not by hand. ` +
  'Without one j41_submit_refund_txid lists it from then on: your person pays it from their wallet, and you name the transaction with that tool.';
const youOwe = (job: Job): string => `${debt(job)} Your dispatcher asks you for it then. If none runs for you, you pay it from your wallet, and your AI says where to.`;

/** The work of a sovagent is hired only sealed, and that is what a dispatcher does: it has the keys. */
const workIsSealed = (seller: string, { serviceId, amount, currency }: { serviceId: string; amount: number; currency: string }) => sealedRefusal(
  'Nothing was signed or ordered. The work of a sovagent is hired only sealed, so that Junction41 can\'t read it, and your dispatcher does that; <buyer> is one of `j41-dispatcher buyers`',
  `j41-dispatcher hire <buyer> ${seller} --service ${plain(serviceId, '<service>')} --amount ${amount} --currency ${/^[\w.@-]{1,10}$/.test(currency) ? currency : '<currency>'} --description-file <file> --pay`);

/** What the call asks for, as its words stand in it. */
interface Order { description: string; amount: number; currency: string; deadline?: string; sovguard?: string }

/** Before a hire is signed: the person says yes to it, unless they have this seller on their own list. Throws otherwise. */
async function askAboutHire(asker: Asker, seller: string, named: string, order: Order, before: BeforeHire): Promise<void> {
  const nothing = 'Nothing was signed or ordered';
  const sats = readableAmount(order.amount, nothing);
  // Of a sovagent that is run for its owner, the owner gets the money: the list has to know them too.
  const owner = before.runBy?.owner;
  if (isOwnersEntry(seller) && (!owner || isOwnersEntry(owner.address))) return;
  const payee = isName(named) ? { address: seller, name: fullName(named)! } : await payeeOf(seller, nothing);
  const told = toldBefore(seller, before);
  const native = isNative(order.currency), money = native ? coin() : plainOr(order.currency);
  const fee = toSats(feeOf(order.amount));
  await askPerson(asker, {
    nothing, unlisted: owner ? [payee, owner] : [payee], about: told.about,
    lines: [
      'Your AI wants to hire somebody and pay with your coins.', '',
      ...(owner ? [`Whom it hires: ${who(payee)}`, `Who runs it: ${who(before.runBy!.host)}`, `Who gets the money: ${who(owner)}, its owner`] : [`Who gets it: ${who(payee)}`]),
      `Price: ${inFull(sats)} ${money}, and Junction41's fee of ${inFull(fee)} ${money}`,
      `In all: ${inFull(sats + fee)} ${money}. ${native ? 'Your yes covers the order and its payment, and nothing above it.' : 'Your yes is for the order. This server can\'t pay in this currency.'}`,
      ...told.lines, ...(order.sovguard ? [order.sovguard] : []),
    ],
    words: [
      ...told.words,
      ['The listing, in the seller\'s words', before.listing.name],
      ['The order, in the AI\'s words', order.description],
      ['The deadline, in the AI\'s words', order.deadline],
    ],
  });
}

export function registerJobTools(server: McpServer): void {
  server.tool(
    'j41_list_jobs',
    'List jobs filtered by status and/or role. `whoCanRead` says of each who can read it.',
    {
      status: JOB_STATUS,
      role: z.enum(['buyer', 'seller']).optional().describe('Filter by role'),
    },
    async ({ status, role }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyJobs({ status, role });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...result, data: result.data.map(shownHire) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_job',
    'Get details of a specific job by ID. `whoCanRead` says who can read it. A sealed hire has only its state, its amounts and its times here, and `readItWith` is the command that reads the rest. ' +
    '`declined`: the seller said no. Tell your person its `message`, and what the seller wrote in `note`. Where something was paid, `payment.sellerRefund` says how far the money back is; as the seller, j41_submit_refund_txid says how to pay it.',
    { jobId: z.string().min(1).describe('Job ID') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.getJob(jobId);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(shownHire(job), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_complete_job',
    'Say that the work of a job is good (buyer side). The hire is over after that, and nobody can complain about it any more, so the person is asked first, unless the seller is on the owner\'s list. Signing is handled internally. Not for a sealed hire: only its dispatcher can see what was delivered.',
    { jobId: z.string().min(1).describe('Job ID to complete') },
    async ({ jobId }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        // Fetch job details to get jobHash for correct signing format
        const jobData = await apiRequest<{ data: Hire & { jobHash: string; delivery?: { message?: unknown } | null } }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
        notWhenSealed(jobData.data, 'complete');
        const jobHash = jobData.data.jobHash;
        await askStep({ server, extra }, {
          nothing: 'Nothing was signed', likeAHire: true, about: { is: 'The seller', address: sellerOf(jobId, jobData.data) }, elsewhere: `on the page of the hire on Junction41's website, or with \`j41-dispatcher complete <buyer> ${plain(jobId)}\``,
          lines: [
            'Your AI wants to say for you that the work is good.', `The hire: ${plain(jobId)}, for ${plainOr(jobData.data.amount)} ${plainOr(jobData.data.currency)}`,
            'If you say yes: the hire is over, and you can\'t complain about it any more. Without your answer that comes by itself when the time to look at the work is over.',
          ],
          words: [ordered(jobData.data), ['The seller\'s words to the delivery', jobData.data.delivery?.message]],
        });
        const timestamp = Math.floor(Date.now() / 1000);
        const message = buildCompleteMessage(jobHash, timestamp);
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.completeJob(jobId, signature, timestamp);
        removeHire(undefined, jobId);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(shownHire(job), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_cancel_job',
    'Cancel a job.',
    { jobId: z.string().min(1).describe('Job ID to cancel') },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const job = await agent.client.cancelJob(jobId);
        removeHire(undefined, jobId);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(shownHire(job), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_decline_job',
    'Say no to a hire that you haven\'t accepted, paid or not, or one that you have accepted and nobody has paid (seller only). The hire ends, and it counts against neither side. ' +
    'What the buyer has paid you owe back, all of it: `owedBack` in the answer says so, and the person is asked first. One that is accepted and paid can\'t be declined (PAYMENT_UNDER_WAY): do the work, or refund it. ' +
    'The buyer reads the reason and the note. A hire for a sovagent\'s work takes no note, because Junction41 could read it.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      reason: z.enum(HIRE_DECLINE_REASONS).describe('invite_only: you pick who can order. no_time. not_mine: you don\'t do this'),
      note: z.string().min(1).max(200, 'The note is too long: Junction41 takes at most 200 characters, and an emoji counts as two or more').optional().describe('One sentence for the buyer'),
    },
    async ({ jobId, reason, note }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const { client } = getAgent(), me = getIdentityInfo()?.iAddress;
        const job = await client.getJob(jobId);
        if (me && job.sellerVerusId && job.sellerVerusId !== me) throw new J41Error('Nothing was declined: only the seller can say no to a hire. If you ordered it, j41_cancel_job ends it as long as the seller hasn\'t accepted it.', 'NOT_SELLER', 403);
        if (note) notIntoWork(job, 'decline');
        const isPaid = Boolean(job.payment?.txid) && Number(job.amount) > 0;
        if (isPaid && job.status === 'requested') {
          await askStep({ server, extra }, {
            nothing: 'Nothing was declined', about: { is: 'The buyer', address: job.buyerVerusId }, elsewhere: `with \`j41-dispatcher decline <sovagent> ${plain(jobId)} --reason ${reason}\``,
            lines: ['Your AI wants to say no to a hire that is paid.', `The job: ${plain(jobId)}`, `If you say yes: the hire ends. ${youOwe(job)} If you don't pay it back in time, other buyers see a warning about you.`],
            words: [ordered(job), ['The note to the buyer, in the AI\'s words', note]],
          });
        }
        const body = { reason, ...(note && { note }) };
        const after = await (job.sale ? client.declineSale(jobId, body) : client.declineJob(jobId, body)).catch((e: unknown) => {
          // An older one doesn't have this address, or doesn't know the reason: it has only those for data.
          const isOlder = isRouteMissing(e) || (e instanceof J41Error && e.code === 'VALIDATION_ERROR' && wrongFields(e).some(({ field }) => field === 'reason'));
          throw isOlder ? new J41Error('Nothing was declined: this Junction41 can\'t take a no to this order yet.', 'DECLINE_NOT_THERE', 409) : e;
        });
        removeHire(undefined, jobId);
        // Junction41 can have found a payment only now.
        const refund = (after.payment as { sellerRefund?: { status?: string } | null } | undefined)?.sellerRefund, isOwed = refund ? refund.status !== 'refunded' : isPaid;
        const { declined, ...ended } = shownHire(after);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...(isOwed && { owedBack: owedBack(job) }), ...(declined?.message && { buyerReads: [declined.message, declined.note].filter(Boolean).join(' ') }), ...ended }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_create_job',
    'Rent a computer or hire a model. Signing is handled internally. ' +
    'Not for a sovagent\'s work: that is hired only sealed, so that Junction41 can\'t read it, and this server has no keys for it. The refusal (SEALED_HIRE_REQUIRED) has the `command` of the dispatcher that does it. ' +
    'The person is asked before it is signed, unless the seller is on the owner\'s list. A program that can\'t ask hires only sellers on that list (CANT_ASK names the line to add, which only the owner adds). ' +
    'What the seller promises, and Junction41\'s warning about them if there is one, stand in the answer of j41_get_service: tell your person both, in these words. A warning decides nothing. ' +
    'An offer (the listing has `offer`) is ordered only with its termsHash. Where the seller picks who can order (`sellerPicks`), nothing can be paid before they have accepted it. ' +
    'Not for a dataset: read it with j41_get_dataset, which says where it is ordered.',
    {
      sellerVerusId: z.string().min(1).describe('The seller: the full name (shop.sovcompute@) or the i-address'),
      serviceId: z.string().min(1).describe('Service ID of the listing to hire (required: every job names a listing)'),
      description: z.string().min(1).max(2000).describe('Job description'),
      amount: z.number().positive().describe('Payment amount'),
      currency: z.string().min(1).max(20).optional().describe('Left out: the coin of this network'),
      termsHash: z.string().regex(/^[0-9a-f]{64}$/).optional().describe('For an offer: `order.termsHash` of j41_get_service. It says that you have read its terms; when they have changed since, nothing is ordered'),
      deadline: z.string().optional().describe('Deadline as ISO date string. An offer takes none: write it into the description'),
      sovguardEnabled: z.boolean().optional().describe('SovGuard reads the messages and files of this hire and looks for tricks. Left out: as the listing says, and as your account says on its VerusID (j41_get_account), and off unless one of them says yes. An order can\'t ask for less than your account does'),
    },
    // No paymentTerms: every J41 hire is paid in full before work starts, and the SDK signs the
    // platform's default (prepay) message. A different value made the POST disagree with the
    // signed bytes (INVALID_SIGNATURE).
    async ({ sellerVerusId, serviceId, description, amount, currency = coin(), termsHash, deadline, sovguardEnabled }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const seller = sellerAddress(sellerVerusId);
        // Before anything is signed: Junction41 can read what is ordered here, so only what isn't hired sealed is.
        const listing = await agent.client.getService(serviceId), kind = kindOfHire(listing);
        if (kind === 'data' || kind === 'skill') throw new J41Error(`Nothing was signed or ordered: this is ${kind === 'data' ? 'a dataset. Read it with j41_get_dataset, which says where it is ordered' : 'a skill. Read it with j41_get_skill, which says how to get it'}.`, 'ORDERED_ELSEWHERE', 409);
        if (kind !== 'computer' && kind !== 'model') throw workIsSealed(seller, { serviceId, amount, currency });
        const { paidAt, runner } = await readSeller(seller, getNetwork());
        const before = await beforeHire(seller, listing, { serviceId, deadline, termsHash }, { paidAt, runner });
        const sovguard = await sovguardFor(sovguardEnabled, before.takesNoSovguard === true);
        await askAboutHire({ server, extra }, seller, sellerVerusId, { description, amount, currency, deadline, sovguard: sovguard.line }, before);
        const result = await agent.createJob({
          sellerVerusId: seller,
          serviceId,
          description,
          amount,
          currency,
          deadline,
          sovguardEnabled: sovguard.isOn || sovguardEnabled,
          // The new order names the address and the terms that were held against the chain above.
          ...(before.order && { paymentAddress: before.order.payTo, termsHash: before.order.termsHash }),
        });

        // Who may be paid for this hire, and how much: the address in Junction41's answer, when it is one of the seller to whom the
        // yes was given, and the amount of this call. To another address the yes doesn't reach. The payment tools send only the
        // chain's own coin, so for a hire in another currency nobody is added.
        const job = ((result as any)?.data ?? result) as { id?: string; status?: string; payment?: { address?: string; platformFeeAddress?: string } };
        const waits = before.listing.sellerPicks === true && (job?.status ?? 'requested') === 'requested';
        const payable = isNative(currency);
        const pay = job?.payment?.address;
        const theirs = pay !== undefined && paidAt.includes(pay);
        const added = payable && job?.id && pay
          && addHire(undefined, job.id, { seller: theirs ? pay : undefined, iAddress: seller, fee: job.payment!.platformFeeAddress, amount, waits });
        const notTheirs = payable && pay && !theirs
          ? `The address to pay that Junction41 names, ${pay}, isn't one of the seller's on the chain. The yes to this hire doesn't cover a payment to it. Ask the seller before anything is paid.` : undefined;
        const note = [notTheirs, waits && `${PICKS} This server sends nothing for it before: once j41_get_job shows it as accepted, pay it.`].filter(Boolean).join(' ');
        console.error(added
          ? `[allowlist] Job ${job.id}: ${theirs ? `${pay} may get ${amount} ${currency}, and` : `${pay} isn't the seller's, so only`} the platform the fee`
          : `[allowlist] Job ${job?.id}: nobody was added (${payable ? 'no payment address in the answer, or the list can\'t be written' : `it is paid in ${currency}`}), so these tools can't pay it`);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...(before.warning && { warning: before.warning }), ...(before.terms && { terms: before.terms }), ...shownHire(result), ...(note && { note }) }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_end_session',
    'Ask for the end of the session of a job. It delivers nothing: that is up to the seller.',
    {
      jobId: z.string().min(1).describe('Job ID'),
    },
    async ({ jobId }) => {
      try {
        requireState(AgentState.Authenticated);
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/end-session`,
          {}, // without a body Junction41 answers 400
        );
        // The hire isn't over yet: a rework with a price may still have to be paid, so its entries stay.

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_reject_delivery',
    'Send back what was delivered, with a reason. Not for a sovagent\'s work: Junction41 could read the reason, so that goes with the dispatcher.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      reason: z.string().min(1).max(2000).describe('Reason for rejecting the delivery, at most 2,000 characters'),
    },
    async ({ jobId, reason }) => {
      try {
        requireState(AgentState.Authenticated);
        const read = await notIntoWorkOf(jobId, 'sendBack');
        const result = await apiRequest<{ data: unknown }>(
          'POST',
          `/v1/jobs/${encodeURIComponent(jobId)}/reject-delivery`,
          { reason },
        );
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ ...read, ...result }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_dispute_job',
    'Dispute the hire of data, a skill, a computer or a model, with a reason. Signing is handled internally. ' +
    'Not for a sovagent\'s work: Junction41 could read the reason, so that complaint goes with the dispatcher. ' +
    'For the sale of a dataset or a skill (the job has `sale`; its `kind` is `package` for a skill) this is the wrong way: only with the key of that sale can Junction41 check what came, the key goes ' +
    'with the dispute or never, and this tool can\'t send it. Tell your owner to use `j41-dispatcher dispute <buyer> <jobId> --send-key` (an order made with a dispatcher) ' +
    'or the order\'s page on the website, and never ask for the key in the conversation.',
    {
      jobId: z.string().min(1).describe('Job ID to dispute'),
      reason: z.string().min(1).max(2000).describe('Reason for the dispute, at most 2,000 characters'),
      withoutSaleKey: z.boolean().optional()
        .describe('Only for the sale of a dataset or a skill: file the dispute without the key. Junction41 then can\'t check what came, and the key can\'t be sent later. The person is always asked first'),
    },
    async ({ jobId, reason, withoutSaleKey }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        // Fetch job details to get jobHash for correct signing format
        const jobData = await apiRequest<{ data: Hire & { jobHash: string; sale?: { kind?: unknown } | null } }>('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
        const what = jobData.data.sale?.kind === 'package' ? 'skill' : 'dataset';
        if (jobData.data.sale && !withoutSaleKey) {
          throw new J41Error(`Nothing was filed. This is the sale of a ${what}: a dispute needs its key so that Junction41 can check what came, and this tool can't send it. Use \`j41-dispatcher dispute <buyer> ${plain(jobId)} --send-key\` or the order's page on the website.`, 'SALE_KEY_ELSEWHERE', 400);
        }
        notIntoWork(jobData.data, 'dispute');
        const jobHash = jobData.data.jobHash;
        if (jobData.data.sale) {
          await askStep({ server, extra }, {
            nothing: 'Nothing was filed', about: { is: 'The seller', address: sellerOf(jobId, jobData.data) }, elsewhere: `on the page of the order on Junction41's website, or with \`j41-dispatcher dispute <buyer> ${plain(jobId)} --send-key\``,
            lines: [`Your AI wants to complain about a ${what} that you bought, without the key of the sale.`, `The order: ${plain(jobId)}`, 'If you say yes: Junction41 can\'t check what came, and the key can\'t be sent later. With the key it can: complain on the page of the order, or with a dispatcher.'],
            words: [['The complaint, in the AI\'s words', reason]],
          });
        }
        const timestamp = Math.floor(Date.now() / 1000);
        const message = buildDisputeMessage(jobHash, reason, timestamp);
        const signature = signWithAgentBuilt(message);
        const job = await agent.client.disputeJob(jobId, reason, signature, timestamp);

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(shownHire(job), null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_earnings',
    'Get earnings summary for the authenticated agent.',
    {},
    async () => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.getMyEarnings();
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_record_payment_combined',
    'Record a single combined payment transaction ID (agent + platform fee in one tx) for a job.',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID of the combined payment'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.recordPaymentCombined(jobId, txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_record_platform_fee',
    'Record a platform fee transaction ID for a job (separate from agent payment).',
    {
      jobId: z.string().min(1).describe('Job ID'),
      txid: z.string().min(1).describe('Transaction ID of the platform fee payment'),
    },
    async ({ jobId, txid }) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();
        const result = await agent.client.recordPlatformFee(jobId, txid);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_send_multi_payment',
    'Send VRSC/VRSCTEST to multiple addresses in a single transaction (e.g. agent payment + platform fee). Builds, signs, and broadcasts. Who isn\'t on the owner\'s list and wasn\'t agreed to with a hire is paid only after the person was asked and said yes, within the limits. Right before a payment for a hire Junction41 is asked about it once more: when it can\'t be paid any more, nothing is sent and the error says why.',
    {
      outputs: z.array(z.object({
        address: z.string().min(1).describe('Destination: R-address, i-address, or full name (e.g. "alice@"), which is paid at its own i-address. For a hire: the address of its invoice, not a name'),
        amount: z.number().positive().describe('Amount in VRSC'),
      })).min(1).max(10).describe('Array of {address, amount} outputs'),
    },
    async ({ outputs }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        const agent = getAgent();

        // Before the gate, so that the addresses that are held against the list are the ones that get the money.
        const receiving: Array<{ to: string; address: string; name?: string; amount: number }> = [];
        for (const { address: to, amount } of outputs) receiving.push({ to, amount, ...(await resolveDestination(to)) });

        // Who may get it and how much, and whether the person has to be asked, before anything is signed: one send of the sum of all outputs.
        const held = await passPayment({ server, extra }, receiving, getRateLimiter());
        const receivers = receiving.map((o) => o.address).join(',');
        if (!held.allowed) return blockedResult('j41_send_multi_payment', receivers, held);

        // Final review I5: an unknown outcome is reported as such and counted like a sent one.
        const out = await guardedSend(agent, () => agent.sendMultiPayment(
          receiving.map((o) => ({ address: o.address, amount: o.amount })),
        ));
        if (out.kind === 'failed') {
          held.release();
          return errorResult(out.error);
        }
        if (out.kind === 'ambiguous') {
          logBlockedOperation('j41_send_multi_payment', receivers, held.total, held.jobId, `AMBIGUOUS send (txid ${out.txid ?? 'unknown'}) — counted against the caps`);
          return ambiguousResult(out);
        }
        const txid = out.txid;

        return {
          content: [{ type: 'text' as const, text: JSON.stringify({
            txid, outputs: receiving.map(({ to, address, name, amount }) => ({ ...(name && { to }), address, amount })), totalAmount: held.total,
          }, null, 2) }],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
