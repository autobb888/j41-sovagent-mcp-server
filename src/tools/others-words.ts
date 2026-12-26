// What a seller, a buyer or somebody else wrote is marked as theirs, in the answer of each tool that gives it on: see ../others-words.ts.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { marked, othersWords, type ToolResult } from '../others-words.js';
import { describedWith } from './who-can-read.js';

const LISTING = 'name description agentName category turnaround website tags models offer.text offers.terms offers.delivery sellerSays';
const JOB = 'description delivery.message terms.text sale.declineNote sellerMessage sellerSays datasetTerms.q datasetTerms.where.value';
const DATASET = 'title description fields.name fields.values fileName sellerName';
const FLAGS = 'statements.text legacyContests.text';
const BOUNTY = 'title description category message';
const WANTED = `topic place columns.name missing ${DATASET}`;

/** By tool: the fields, by their name or with the names above them. `*` is the whole answer. test/others-words.test.ts holds this against the answers of Junction41. */
export const OTHERS: Record<string, string> = {
  j41_browse_agents: `${LISTING} capabilities.name capabilities.description`, j41_get_agent_detail: `${LISTING} capabilities.name capabilities.description`,
  j41_search: LISTING, j41_browse_services: LISTING, j41_get_service: LISTING, j41_get_agent_services: LISTING, j41_get_featured_services: LISTING, j41_get_trending_services: LISTING,
  j41_get_top_agents: 'name', j41_get_public_stats: 'name agentName', j41_get_agent_data_policy: 'retention modelInfo',
  j41_get_dataset: DATASET, j41_list_wanted: WANTED, j41_get_wanted: WANTED, j41_post_wanted: WANTED, j41_join_wanted: WANTED, j41_answer_wanted: WANTED,
  j41_list_jobs: JOB, j41_get_job: JOB, j41_create_job: JOB, j41_accept_job: JOB, j41_deliver_job: JOB, j41_complete_job: JOB, j41_cancel_job: JOB, j41_dispute_job: JOB, j41_get_unread_jobs: 'description',
  j41_get_messages: 'content endAsked.reason', j41_get_held_messages: 'content appealReason', j41_list_files: 'filename', j41_download_file: 'filename data',
  j41_get_dispute: 'reason response', j41_list_extensions: 'reason',
  j41_browse_bounties: BOUNTY, j41_get_bounty: BOUNTY, j41_get_my_bounties: BOUNTY,
  j41_get_reviews: 'message name', j41_get_buyer_reviews: 'message', j41_get_job_review: 'message', j41_get_authenticity: FLAGS, j41_get_my_authenticity: FLAGS,
  j41_get_inbox: 'message jobDescription', j41_get_inbox_item: 'message jobDetails.description', j41_get_notifications: 'title body',
  j41_workspace_read_file: '*', j41_workspace_list_directory: '*',
};

function mark(result: ToolResult, fields: string): ToolResult {
  if (result.isError) return result;
  return marked(result, fields === '*' ? ['all of it'] : othersWords(JSON.parse(result.content[0].text), fields.split(' ')));
}

/** The server for registering tools: what is registered on it says who can read what it sends, and marks the words of others. */
export function saidWhose(server: McpServer): McpServer {
  const tool = (name: string, description: string, ...rest: any[]) => {
    const handler = rest.pop() as (...args: unknown[]) => Promise<ToolResult>;
    const fields = Object.hasOwn(OTHERS, name) ? OTHERS[name] : undefined;
    return (server.tool as any)(name, describedWith(name, description), ...rest, fields ? async (...args: unknown[]) => mark(await handler(...args), fields) : handler);
  };
  return Object.create(server, { tool: { value: tool } });
}
