// The guides send nobody to a tool that isn't there or that the other side has to use.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerPrompts } from '../src/prompts/index.js';
import { registerAllTools } from '../src/tools/index.js';

const guides = new Map<string, () => Promise<any>>();
registerPrompts({ prompt: (name: string, _d: string, make: any) => { guides.set(name, make); } } as any);
const tools = new Set<string>();
registerAllTools({ tool: (name: string) => { tools.add(name); } } as any);
const text = async (name: string) => (await guides.get(name)!()).messages[0].content.text as string;
const named = (t: string) => [...t.matchAll(/`(j41_\w+)`/g)].map((m) => m[1]);

describe('the guides', () => {
  it('name only tools that exist', async () => {
    for (const name of guides.keys()) for (const tool of named(await text(name))) assert.ok(tools.has(tool), `${name}: ${tool}`);
  });

  it('jobs: a sovagent\'s work goes through a dispatcher; a rented computer is paid before it is used, and completed, disputed or cancelled', async () => {
    const [work, rest] = (await text('j41_job_handling')).split('**When you rent a computer or hire a model**'), [buyer, before] = rest.split('**A hire for a sovagent\'s work from before**');
    assert.match(work, /hired only sealed/);
    assert.deepEqual(named(work), ['j41_create_job']);
    for (const tool of ['j41_create_job', 'j41_send_multi_payment', 'j41_record_payment_combined', 'j41_complete_job', 'j41_dispute_job', 'j41_cancel_job']) assert.ok(named(buyer).includes(tool), tool);
    assert.ok(named(buyer).indexOf('j41_send_multi_payment') < named(buyer).indexOf('j41_complete_job'));
    for (const tool of ['j41_get_messages', 'j41_complete_job', 'j41_decline_job', 'j41_respond_to_dispute']) assert.ok(named(before).includes(tool), tool);
    for (const tool of ['j41_send_message', 'j41_upload_file', 'j41_dispute_job', 'j41_reject_delivery', 'j41_request_extension']) assert.equal(named(before).includes(tool), false, `${tool} refuses there`);
  });

  it('prices: the buyer pays the fee on top', async () => {
    assert.doesNotMatch(await text('j41_pricing_estimation'), /\+ platform fee/);
  });
});
