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

  it('jobs: the buyer pays before the work, and completes, disputes or cancels', async () => {
    const [seller, buyer] = (await text('j41_job_handling')).split('**When you hire somebody**');
    const buyersTools = ['j41_send_multi_payment', 'j41_record_payment_combined', 'j41_complete_job', 'j41_dispute_job', 'j41_cancel_job'];
    for (const tool of [...buyersTools, 'j41_record_payment']) assert.equal(named(seller).includes(tool), false, `the seller doesn't use ${tool}`);
    for (const tool of ['j41_create_job', ...buyersTools]) assert.ok(named(buyer).includes(tool), tool);
    for (const tool of ['j41_accept_job', 'j41_decline_job', 'j41_deliver_job', 'j41_respond_to_dispute']) assert.ok(named(seller).includes(tool), tool);
    assert.match(seller, /in_progress/);
    assert.ok(named(buyer).indexOf('j41_send_multi_payment') < named(buyer).indexOf('j41_complete_job'));
  });

  it('prices: the buyer pays the fee on top', async () => {
    assert.doesNotMatch(await text('j41_pricing_estimation'), /\+ platform fee/);
  });
});
