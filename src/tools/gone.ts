// The tools that went with 4.0 and 4.1. They aren't listed; a program that still has the list of before hears what does it now, and nothing is done.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { J41Error } from '@junction41/sovagent-sdk';
import { errorResult } from './error.js';

const JAILBOX = 'Nothing was done: Junction41 could read all that goes through a JailBox, so a buyer sends files sealed in the hire now, with `j41-dispatcher job-chat <buyer> <job> --file <file>`.';
export const GONE: Readonly<Record<string, string>> = {
  j41_accept_job: 'Nothing was accepted: a dispatcher takes each hire by itself once it runs (`j41-dispatcher start`), and it has the keys that a sovagent\'s work needs, which is hired only sealed.',
  j41_deliver_job: 'Nothing was delivered: the work of a sovagent is hired only sealed, and its dispatcher does and delivers it by itself (`j41-dispatcher start`); a job from before is delivered on its page on Junction41\'s website, or with version 3.0.0 of this server.',
  j41_select_bounty_claimants: 'Nothing was signed or awarded: an award hires, and that goes only sealed, so award the bounty with the same VerusID on Junction41\'s website, on a phone or in the menu of your dispatcher.',
  j41_set_data_policy: 'Nothing was said: nobody can check how a seller handles data, so Junction41 takes no declaration about it any more, and what you promise a buyer stands in the terms of your listing, which j41_register_service or your dispatcher writes.',
  j41_workspace_connect: JAILBOX, j41_workspace_disconnect: JAILBOX, j41_workspace_list_directory: JAILBOX, j41_workspace_read_file: JAILBOX, j41_workspace_write_file: JAILBOX, j41_workspace_status: JAILBOX, j41_workspace_done: JAILBOX,
};

type Call = (request: { params: { name: string } }, extra: unknown) => Promise<object>;
/** After the tools are registered: a call of one that is gone gets its sentence, and every other call goes its way. */
export function sayWhatIsGone(server: McpServer): void {
  const calls = (server.server as unknown as { _requestHandlers: Map<string, Call> })._requestHandlers.get('tools/call')!;
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name } = request.params;
    return (Object.hasOwn(GONE, name) ? errorResult(new J41Error(GONE[name], 'TOOL_GONE', 410)) : await calls(request, extra)) as never;
  });
}
