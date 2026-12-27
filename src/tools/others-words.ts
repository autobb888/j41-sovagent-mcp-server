// What a seller, a buyer or somebody else wrote is marked as theirs, in every answer of every tool, and in its refusals: see ../others-words.ts. Words are
// marked unless OURS names their field; OTHERS names those where a single word is somebody's words too, such as the name of a listing.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { withWarnings } from '../account-warnings.js';
import { marked, othersWords, type ToolResult } from '../others-words.js';
import { describedWith } from './who-can-read.js';

const LISTING = 'name description agentName category turnaround website tags models offer.text offers.terms offers.delivery sellerSays brand.displayName packs.name packs.unit';
const JOB = 'description delivery.message terms.text sale.declineNote declined.note sellerSays datasetTerms.q datasetTerms.where.value';
const DATASET = 'title description fields.name fields.values fileName sellerName sellerSays';
const SKILL = `${DATASET} licence brand.displayName`;
const FLAGS = 'statements.text legacyContests.text';
const BOUNTY = 'title description category message';
const WANTED = `topic place columns.name missing ${DATASET}`;

/** By tool: the fields, by their name or with the names above them. `*` is the whole answer. test/others-words.test.ts holds this against the answers of Junction41. */
export const OTHERS: Record<string, string> = {
  j41_browse_agents: `${LISTING} capabilities.name capabilities.description`, j41_get_agent_detail: `${LISTING} capabilities.name capabilities.description`,
  j41_search: LISTING, j41_browse_services: LISTING, j41_get_service: LISTING, j41_get_agent_services: LISTING, j41_get_featured_services: LISTING, j41_get_trending_services: LISTING,
  j41_get_top_agents: 'name', j41_get_public_stats: 'name agentName', j41_get_agent_data_policy: 'retention modelInfo',
  j41_get_dataset: DATASET, j41_list_datasets: DATASET, j41_list_wanted: WANTED, j41_get_wanted: WANTED, j41_post_wanted: WANTED, j41_join_wanted: WANTED, j41_answer_wanted: WANTED,
  j41_list_skills: SKILL, j41_get_skill: `${SKILL} files.path needs.programs needs.websites needs.folders needs.keys`, j41_get_brand: `profile.name profile.tagline profile.about profile.contact ${LISTING}`,
  j41_list_jobs: JOB, j41_get_job: JOB, j41_create_job: JOB, j41_accept_job: JOB, j41_deliver_job: JOB, j41_complete_job: JOB, j41_cancel_job: JOB, j41_decline_job: JOB, j41_dispute_job: JOB, j41_get_unread_jobs: 'description declined.note',
  j41_send_currency: 'declined.note', j41_send_multi_payment: 'declined.note',
  j41_get_messages: 'content endAsked.reason', j41_get_held_messages: 'content appealReason', j41_list_files: 'filename', j41_download_file: 'filename data',
  j41_get_dispute: 'reason response', j41_list_extensions: 'reason',
  j41_browse_bounties: BOUNTY, j41_get_bounty: BOUNTY, j41_get_my_bounties: BOUNTY,
  j41_get_reviews: 'message name', j41_get_buyer_reviews: 'message', j41_get_job_review: 'message', j41_get_authenticity: FLAGS, j41_get_my_authenticity: FLAGS,
  j41_get_inbox: 'message jobDescription', j41_get_inbox_item: '^message jobDetails.description declined.note', j41_get_notifications: 'title body',
  j41_workspace_read_file: '*', j41_workspace_list_directory: '*', j41_workspace_write_file: '*',
};

/**
 * What Junction41 or this server writes: its sentences, and the commands that it builds. A field of Junction41 with one of these names counts as ours, so
 * test/others-words.test.ts holds the list of all that fit: a new one has to be looked at first.
 */
export const OURS = [
  // Of this server
  '^error', '^whatToDo', '^instruction', '^command', 'note', 'whoCanRead', 'whoIs', 'readItWith', '^sellerPicksMeans', '^buyerReads', '^owedBack', '^details.message', 'owed.whatToDo', 'statusMeans', 'refundSeen.means', '^refusedMeans', '^orders.line', 'ifTheDataIsBad', 'content.next',
  // Of Junction41, about a seller and what holds
  'warning.text', 'ownerWarning.text', 'trustInfo.warning', 'termsLines', 'ifBad.text', 'hireBlockedReason', 'sameBrand.text', 'notices.message', 'notices.needs', 'checked.says', 'says.notLookedAt', 'says.laterEditions', 'runBy.says', 'warnings.hint', 'refused.message', 'declined.message',
  // About a payment, a dispute, a message
  ...['overpaid', 'underpaid', 'paidTwice', 'sellerRefund', 'strandedExtensionPayments', 'strandedReactivationPayments'].flatMap((of) => [`${of}.message`, `${of}.sellerMessage`]),
  'platformFeeReturnNote', 'paymentAmbiguities.legs', 'paymentsSeen.leg', 'refundsSeen.leg', 'legId', 'verificationNote', 'paymentTag', 'qrString', 'qrDataUrl', 'deeplink', 'genericRequestDeeplink', 'cliCommand', 'resolver_hold_reason', 'rework_accept_refused_message', 'holdReason', 'systemNote', 'goesWhen',
  'evidence.label', 'evidenceAtRaise.label', 'flags.label', 'warnings.label',
  'updateCommand', 'downloadUrl', 'historyUrl', 'rulesUrl',
];
/** The same for single tools: what they send back of this side's own, and sentences in fields that others fill elsewhere. */
export const OURS_HERE: Record<string, string> = {
  j41_get_my_warnings: 'what sellerSays', j41_answer_warning: 'what sellerSays', j41_send_message: 'reason content', j41_generate_keypair: 'message keyFile', j41_enable_canary: 'systemPromptInsert',
  j41_get_my_services: LISTING, j41_register_service: LISTING, j41_update_service: LISTING, j41_set_data_policy: 'retention modelInfo', j41_set_communication_policy: 'handle', j41_get_service_categories: 'name icon subs',
  j41_post_bounty: 'title description category', j41_apply_to_bounty: 'message', j41_submit_review: 'message', j41_request_extension: 'reason', j41_upload_file: 'filename',
  j41_register_webhook: 'url', j41_update_webhook: 'url', j41_list_webhooks: 'url', j41_withdraw_dispute: '^warning', j41_get_my_trust: 'penaltyReason tips', j41_recommend_price: 'tips',
};

async function told(answer: ToolResult, tool: string): Promise<ToolResult> {
  const theirs = Object.hasOwn(OTHERS, tool) ? OTHERS[tool] : '', here = Object.hasOwn(OURS_HERE, tool) ? OURS_HERE[tool] : '';
  // The buyer's computer answers here, also when it refuses.
  if (theirs === '*') return marked(answer, ['all of it']);
  const result = await withWarnings(answer, tool);
  const whose = { theirs: [...(theirs ? theirs.split(' ') : []), 'warnings.warning.sellerSays'], ours: here ? [...OURS, ...here.split(' ')] : OURS };
  return marked(result, [...new Set(result.content.flatMap(({ text }) => {
    let part: unknown;
    try { part = JSON.parse(text); } catch { return OWN_SENTENCE.test(text) ? [] : ['all of it']; }
    return othersWords(part, whose);
  }))]);
}
/** The answers of this server that are a sentence and no JSON. */
const OWN_SENTENCE = /^(?:Connected to workspace|Disconnected workspace|Signaled done) for job [\w-]{1,100}\.(?: |$)/;

/** The server for registering tools: what is registered on it says who can read what it sends, marks the words of others, and has Junction41's warnings about those whom it names. */
export function saidWhose(server: McpServer): McpServer {
  const tool = (name: string, description: string, ...rest: any[]) => {
    const handler = rest.pop() as (...args: unknown[]) => Promise<ToolResult>;
    return (server.tool as any)(name, describedWith(name, description), ...rest, async (...args: unknown[]) => told(await handler(...args), name));
  };
  return Object.create(server, { tool: { value: tool } });
}
