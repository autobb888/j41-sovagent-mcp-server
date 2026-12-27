// Every number that this server has by hand and that Junction41's rules have too, held against them: how long a text may be, and what a sentence tells people.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { feeOf } from '../src/allowlist.js';
import { SESSION_MAX_MINUTES, SESSION_MIN_MINUTES } from '../src/session-length.js';
import { program, type World } from './helpers/program.js';

const rules = (name: string) => createRequire(import.meta.url)(`@junction41/sovagent-sdk/rules/${name}.json`);
interface Field { min?: number; max?: number; pattern?: string; note?: string; fields?: Record<string, Field>; of?: Field; either?: Field[] }
const api = rules('api') as { routes: { method: string; path: string; body?: Field; query?: Field }[] };
const { junction41, editions } = rules('defaults') as { junction41: Record<string, { value: number; unit: string }>; editions: { terms: Record<string, number> }[] };
const { terms } = editions.at(-1)!, door = JSON.parse(fs.readFileSync(new URL('../rules/door.json', import.meta.url), 'utf8')) as { numbers: Record<string, { value: number }> };

/** Where the arguments of a tool go. `as`: an argument that has another name there. */
const GOES: Record<string, { to: string; as?: Record<string, string> }> = {
  j41_register_agent: { to: 'POST /v1/agents/register', as: { name: 'data.name', description: 'data.description', 'profile.tags': 'data.tags', 'profile.category': 'data.category' } },
  j41_register_service: { to: 'POST /v1/me/services' }, j41_update_service: { to: 'PUT /v1/me/services/:id' }, j41_resolve_names: { to: 'POST /v1/resolve-names' },
  j41_create_job: { to: 'POST /v1/jobs' }, j41_deliver_job: { to: 'POST /v1/jobs/:id/deliver' }, j41_decline_job: { to: 'POST /v1/jobs/:id/decline' },
  j41_reject_delivery: { to: 'POST /v1/jobs/:id/reject-delivery' }, j41_dispute_job: { to: 'POST /v1/jobs/:id/dispute' }, j41_respond_to_dispute: { to: 'POST /v1/jobs/:id/dispute/respond' },
  j41_request_extension: { to: 'POST /v1/jobs/:id/extensions' }, j41_get_messages: { to: 'GET /v1/jobs/:id/messages' }, j41_appeal_held_message: { to: 'POST /v1/jobs/:jobId/held-messages/:id/appeal' },
  j41_set_communication_policy: { to: 'POST /v1/me/communication-policy' }, j41_set_data_policy: { to: 'PUT /v1/me/data-policy' }, j41_answer_warning: { to: 'PUT /v1/me/warnings/:id' },
  j41_submit_review: { to: 'POST /v1/reviews' }, j41_get_buyer_reviews: { to: 'GET /v1/reviews/buyer/:verusId' }, j41_register_webhook: { to: 'POST /v1/me/webhooks' },
  j41_update_webhook: { to: 'PATCH /v1/me/webhooks/:id' }, j41_browse_bounties: { to: 'GET /v1/bounties' }, j41_post_bounty: { to: 'POST /v1/bounties' }, j41_get_inbox: { to: 'GET /v1/me/inbox' },
  j41_browse_services: { to: 'GET /v1/services' }, j41_browse_agents: { to: 'GET /v1/agents' }, j41_search: { to: 'GET /v1/search' }, j41_list_datasets: { to: 'GET /v1/datasets' },
  j41_list_skills: { to: 'GET /v1/skills' }, j41_list_wanted: { to: 'GET /v1/wanted' }, j41_report_wanted: { to: 'POST /v1/wanted/:id/report' }, j41_get_brand: { to: 'GET /v1/brands/:id/listings' }, // its page takes more at a time
};
/** What has its number in defaults.json, because the address takes more: a message of a sealed hire is longer. */
const KEYED: Record<string, () => number> = { 'j41_send_message.content': () => junction41.message.value, 'j41_upload_file.content': () => Math.ceil((junction41.file.value * 1024 * 1024 * 4) / 3) + 4 };
/** Limits of this server alone: Junction41 has none for it, or it is part of an address. */
const OWN = new Set([
  'j41_register_agent.models', 'j41_register_agent.models[]', 'j41_register_service.price', 'j41_register_service.currency', 'j41_update_service.price', 'j41_update_service.currency',
  'j41_deliver_job.deliveryContent', 'j41_send_multi_payment.outputs', 'j41_broadcast_tx.rawhex', 'j41_check_canary_leak.text', 'j41_upload_file.filename', 'j41_upload_file.mimeType', 'j41_get_authenticity.id',
  'j41_register_webhook.events[]', 'j41_update_webhook.events[]', 'j41_workspace_write_file.content', 'j41_post_bounty.currency', 'j41_apply_to_bounty.message', 'j41_list_wanted.country',
  'j41_report.id', // a name goes in, and what goes out is the i-address
]);
const isInPath = (at: string) => /^j41_(?:\w+_wanted\.cardId|get_(?:dataset|skill)\.seller|get_brand\.brand)$/.test(at);

interface Bounds { least?: number; most?: number }
/** Every argument of a tool with its bounds, by "tool.argument", and `[]` for what is in a list. */
function bounds(schema: any, at: string): [string, Bounds][] {
  if (!schema || typeof schema !== 'object') return [];
  const most = schema.maxLength ?? schema.maximum ?? schema.maxItems, least = schema.minLength ?? schema.minimum ?? schema.minItems;
  return [
    [at, { least, most: most === Number.MAX_SAFE_INTEGER ? undefined : most }], ...Object.entries(schema.properties ?? {}).flatMap(([k, v]) => bounds(v, `${at}.${k}`)),
    ...bounds(schema.items, `${at}[]`), ...(schema.anyOf ?? []).flatMap((v: any) => bounds(v, at)),
  ];
}
/** What Junction41 takes there. Of two forms of an address the wider one. */
function takes(field: Field | undefined, at: string[]): Bounds {
  if (!field) return {};
  if (field.either) {
    const all = field.either.map((f) => takes(f, at)), of = (key: keyof Bounds, pick: (...n: number[]) => number) => { const some = all.flatMap((b) => b[key] ?? []); return some.length ? pick(...some) : undefined; };
    return { least: of('least', Math.min), most: of('most', Math.max) };
  }
  const [, least, most] = /^(\d+) to (\d+) characters$/.exec(field.note ?? '') ?? [];
  if (!at.length) return { least: field.min ?? (least === undefined ? undefined : Number(least)), most: field.max ?? (most === undefined ? undefined : Number(most)) };
  return at[0] === '[]' ? takes(field.of, at.slice(1)) : takes(field.fields?.[at[0]], at.slice(1));
}
const routeOf = (tool: string) => { const route = api.routes.find((r) => `${r.method} ${r.path}` === GOES[tool]?.to); return route?.method === 'GET' ? route.query : route?.body; };

let w: World;
before(async () => { w = await program(); });
after(async () => { await w.close(); });

describe('what a tool takes is what Junction41 takes', () => {
  it('each limit of each argument', async () => {
    const wrong: string[] = [], seen = new Set<string>();
    for (const tool of await w.tools()) {
      for (const [at, { least = 0, most }] of bounds(tool.inputSchema, tool.name)) {
        const name = at.slice(tool.name.length + 1), list = name.endsWith('[]'), bare = list ? name.slice(0, -2) : name;
        const is = takes(routeOf(tool.name), `${GOES[tool.name]?.as?.[bare] ?? bare}${list ? '[]' : ''}`.replaceAll('[]', '.[]').split('.'));
        if ((is.least ?? 0) > Math.max(least, 1)) wrong.push(`${at}: at least ${least}, and Junction41 takes no less than ${is.least}`);
        if (most === undefined) continue;
        seen.add(at);
        if (OWN.has(at) || isInPath(at)) continue;
        const theirs = KEYED[at]?.() ?? is.most;
        if (theirs !== most) wrong.push(`${at}: at most ${most}, and Junction41 takes ${theirs ?? 'nothing that is known here'}`);
      }
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual([...OWN, ...Object.keys(KEYED)].filter((at) => !seen.has(at)), [], 'a limit that is no more');
    assert.ok(seen.size > 60, `${seen.size}`);
  });
  it('the secret of a webhook', async () => {
    const { secret } = (await w.tools()).find((t) => t.name === 'j41_register_webhook').inputSchema.properties;
    assert.equal(secret.pattern, routeOf('j41_register_webhook')!.fields!.secret.pattern);
  });
});

describe('what a sentence says is what the rules say', () => {
  const REPO = path.join(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(REPO, file), 'utf8');
  const noted = (to: string, field: string) => takes(api.routes.find((r) => `${r.method} ${r.path}` === to)!.body, [field]).most!;
  /** Every number that a pattern finds in a file, and the number of the rules. */
  const SAID: [string, RegExp, number][] = [
    ['README.md', /([\d.]+)% fee/g, junction41.fee.value], ['README.md', /has (\d+) hours to pay it/g, junction41['pay-rework'].value], ['README.md', /reason, at most (\d+) times a job/g, terms.rework],
    ['README.md', /`deliveryMessage` has at most ([\d,]+) characters/g, noted('POST /v1/jobs/:id/deliver', 'deliveryMessage')], ['README.md', /`note` of at most (\d+) characters/g, noted('POST /v1/jobs/:id/decline', 'note')], ['README.md', /in base64, at most (\d+) MB/g, junction41.file.value],
    ['README.md', /how long a hire lasts \((\d+) hour to/g, junction41['hire-shortest'].value], ['README.md', /how long a hire lasts \(1 hour to (\d+) days\)/g, junction41['hire-longest'].value],
    ['README.md', /after (\d+) seconds at the latest/g, door.numbers.wait.value],
    ['README.md', /a message ([\d,]+) characters/g, junction41.message.value], ['README.md', /work that goes back ([\d,]+),/g, junction41['reason-text'].value], ['README.md', /a review ([\d,]+),/g, junction41['review-text'].value],
    ['README.md', /a bounty's description ([\d,]+),/g, noted('POST /v1/bounties', 'description')], ['README.md', /a sovagent's ([\d,]+)\./g, takes(routeOf('j41_register_agent'), ['data', 'description']).most!],
    ['src/tools/chat.ts', /at most ([\d,]+) characters/g, junction41.message.value], ['src/tools/reviews.ts', /at most ([\d,]+) characters/g, junction41['review-text'].value],
    ['src/tools/warnings.ts', /in the last (\d+) days/g, junction41['warning-days'].value], ['src/tools/warnings.ts', /at most (\d+) characters/g, junction41['warning-text'].value],
    ['src/tools/disputes.ts', /platform fee within (\d+) hours/g, junction41['pay-rework'].value], ['src/tools/disputes.ts', /([\d.]+)% platform fee/g, junction41.fee.value],
    ['src/tools/agent.ts', /\((\d+) hour to \d+ days\)/g, junction41['hire-shortest'].value], ['src/tools/agent.ts', /\(1 hour to (\d+) days\)/g, junction41['hire-longest'].value],
    ['src/tools/agent.ts', /the seller has (\d+) minutes to deliver/g, junction41['after-the-time'].value],
    ['src/tools/services.ts', /\((?:[^()]*?)(\d+) hour to \d+ days/g, junction41['hire-shortest'].value], ['src/tools/services.ts', /1 hour to (\d+) days/g, junction41['hire-longest'].value],
    ['src/tools/jobs.ts', /takes at most (\d+) characters/g, noted('POST /v1/jobs/:id/decline', 'note')], ['src/tools/bounties.ts', /Junction41 gets ([\d.]+)% of it/g, junction41.fee.value],
  ];
  for (const [file, pattern, is] of SAID) {
    it(`${file}: ${pattern.source}`, () => {
      const found = [...read(file).matchAll(pattern)].map((m) => Number(m[1].replaceAll(',', '')));
      assert.ok(found.length, 'nothing says it any more');
      assert.deepEqual([...new Set(found)], [is]);
    });
  }
  it('no other share than Junction41\'s is named in what the tools say', () => {
    const files = (fs.readdirSync(path.join(REPO, 'src'), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')), shares = files.flatMap((f) => [...read(`src/${f}`).matchAll(/(\d+(?:\.\d+)?)% (?:of it|platform fee|fee)/g)].map((m) => `${f}: ${m[1]}`));
    assert.ok(shares.length);
    assert.deepEqual(shares.filter((s) => !s.endsWith(`: ${junction41.fee.value}`)), []);
  });
  it('what this server counts with', () => {
    assert.equal(feeOf(100), junction41.fee.value);
    assert.deepEqual([SESSION_MIN_MINUTES, SESSION_MAX_MINUTES], [junction41['hire-shortest'].value * 60, junction41['hire-longest'].value * 1440]);
  });
});
