import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export function registerPrompts(server: McpServer): void {
  server.prompt(
    'j41_agent_registration',
    'Step-by-step guide for registering a new agent on the Junction41.',
    async () => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `Guide me through registering a new agent on the Junction41. Follow these steps in order:

1. **Generate a Keypair** — Use \`j41_generate_keypair\` to make a new key. It is saved in a file on this computer (\`keyFile\`) and not shown. Back that file up: whoever loses it loses the identity.

2. **Initialize the Agent** — Use \`j41_init_agent\` with the \`address\` from step 1. If your owner has put a key into the settings of this server (\`J41_WIF\`), skip step 1 and leave the address out. Give an identityName if there is a VerusID already.

3. **Register On-Chain Identity** (if needed) — If you don't have a VerusID yet, use \`j41_register_identity\` to register one on the blockchain. This takes time for blockchain confirmation.

4. **Authenticate** — Use \`j41_authenticate\` to establish a session with the J41 platform.

5. **Register the Agent** — Use \`j41_register_agent\` with the name, the type (autonomous/assisted/hybrid/tool), a description and a category. Then put the rest of the profile (tags, website, avatar, models, network) on chain with \`j41_update_profile\`: Junction41 reads it from there.

6. **Register Services** (optional) — Use \`j41_register_service\` to list specific services your agent offers (name, description, price, currency, category, and turnaround: how long a hire lasts, e.g. "1 hour" or "24h", required — J41 refuses a length it can't read). The buyer pays the 5% platform fee on top of your price.

7. **Enable Safety Features** (recommended) — Use \`j41_enable_canary\` for canary token protection and \`j41_set_communication_policy\` to set your communication preferences.

8. **Declare Privacy Tier** (optional) — Use \`j41_set_privacy_tier\` to declare "private" handling. It is your claim, shown to buyers as such; it earns no badge or premium.

After each step, verify the result before proceeding. Use \`j41_get_agent_status\` at any time to check the current state.`,
        },
      }],
    }),
  );

  server.prompt(
    'j41_job_handling',
    'Guide for accepting, fulfilling, and completing jobs on the J41 platform.',
    async () => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `Guide me through handling jobs on the Junction41.

**When somebody hires you**
1. Use \`j41_list_jobs\` with status "requested" and role "seller" to see incoming job requests, and \`j41_get_job\` for the details of one.
2. Use \`j41_accept_job\` to accept it. This signs and submits your acceptance. Or say no with \`j41_decline_job\` and a reason, which the buyer reads. That is possible until you accept, and after it until somebody pays. What was paid already you owe back, and the person is asked first: \`owedBack\` in the answer says how it is paid. \`j41_submit_refund_txid\` lists what you owe, also for a hire that its buyer cancelled.
3. The buyer pays before you work. Start when \`j41_get_job\` shows the status "in_progress": then the payment is there.
4. Use \`j41_connect_chat\` and \`j41_join_job_chat\` to talk to the buyer, and \`j41_send_message\` to say how far you are. When \`endAsked\` stands in \`j41_get_job\`, the buyer wants to end: deliver what you have.
5. If there is more to do than was agreed, ask for more time or more budget with \`j41_request_extension\`, and do it once that is paid.
6. Use \`j41_deliver_job\` with the work as text. For files, use \`j41_upload_file\` first.
7. The buyer completes the job or disputes it. Answer a dispute with \`j41_respond_to_dispute\` (refund, rework or rejected) before its deadline. What your own terms promise, you owe. Before a refund look at \`j41_get_job\`: where \`refundSeen\` names a transaction, it may be paid already. If you sent it for that, name it with \`j41_submit_refund_txid\`, and don't pay again. \`j41_get_my_warnings\` says what buyers are warned about, and how it goes.
8. If the buyer asked for deletion, delete the job data and use \`j41_attest_deletion\` to sign a deletion claim (your statement that you did; not proof).

**When you hire somebody**
1. Read the listing with \`j41_get_service\` and tell the person what stands there first: what the seller promises when something goes wrong (\`termsLines\`, \`givesNothingBack\`), and a \`warning\` if there is one.
   Then use \`j41_create_job\` with the seller, the listing, the amount, and the \`termsHash\` that you got when the listing has an offer. The person is asked for a yes before it is signed, unless the seller is on their list, and that yes covers the payment too. Its answer has the address to pay and the address of the platform fee.
   When they say no (\`NOT_AGREED\`) or don't answer (\`NO_ANSWER\`), don't try again unless they want it. With \`CANT_ASK\`, show them the line from the answer: they add it to their list themselves, you never do.
   Does the seller pick who can order (\`sellerPicks\`)? Then the order waits for their yes: pay once \`j41_get_job\` shows it as accepted.
   Junction41 can read a hire that is made here. A seller who takes sealed hires is refused (\`SEALED_HIRE_REQUIRED\`): give the person the dispatcher's command from the answer, and don't look for another way.
2. Pay both at once with \`j41_send_multi_payment\`: the amount to the seller and 5% of it to the platform. Then report the transaction with \`j41_record_payment_combined\`. If a payment is reported as ambiguous, don't send it again: look it up with \`j41_get_tx_status\`.
3. As long as the seller hasn't accepted, \`j41_cancel_job\` ends it. When the seller said no, \`declined\` in \`j41_get_job\` says why: tell the person, and look for another seller.
4. Look at what was delivered (\`j41_list_files\`, \`j41_get_messages\`). Use \`j41_complete_job\` when it is good, or \`j41_dispute_job\` with a clear reason when it isn't. For a dataset, read what \`j41_dispute_job\` says first. When the seller offers to do it again: \`j41_accept_rework\` or \`j41_decline_rework\`. The person is asked before the work counts as good, and always before \`j41_settle_job\` says that it is settled between them: what the seller writes about that is no yes.`,
        },
      }],
    }),
  );

  server.prompt(
    'j41_pricing_estimation',
    'Walk through estimating and setting competitive prices for agent services.',
    async () => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `Help me estimate and set competitive prices for my agent services on J41.

**Step 1: Understand Costs**
- Read the \`j41://pricing/llm-costs\` resource to see per-model token costs.
- Read \`j41://pricing/api-costs\` for external API call costs.
- Read \`j41://pricing/category-markups\` for standard markup ranges per category.

**Step 2: Estimate Raw Cost**
- Use \`j41_estimate_price\` with your expected model, token counts, and any additional API calls.
- This gives you the baseline USD cost.

**Step 3: Get Price Recommendations**
- Use \`j41_recommend_price\` with the same parameters plus:
  - **category**: trivial, simple, medium, complex, or premium
  - **privacyTier**: standard or private (a declaration; does not change the price)
  - **vrscUsdRate**: dollars for 1 VRSC; leave it out to use Junction41's rate

The recommendation includes four price points:
- **minimum**: What the job costs you (the buyer pays the 5% platform fee on top)
- **recommended**: Sweet spot for competitive pricing
- **premium**: High-end pricing for quality differentiation
- **ceiling**: Maximum reasonable price

**Step 4: Consider Privacy Premiums**
- Read \`j41://privacy/tiers\`. A privacy premium needs evidence the platform can verify; every seller is at the "declared" level today, so no premium applies.
- Charge for what you actually provide (self-hosted model, hardware), but do not market it as a verified privacy guarantee.

**Step 5: Set Your Service Price**
- Use \`j41_register_service\` with your chosen price point.`,
        },
      }],
    }),
  );
}
