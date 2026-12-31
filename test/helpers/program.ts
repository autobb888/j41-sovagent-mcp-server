// A program with this server in it, over the protocol, and a Junction41 whose answers a test writes. The real SDK is behind the tools; only the network is
// replaced, and a Verus node answers with the identities of `chain`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { generateKeypair, offerHash, signMessage, writeOffer } from '@junction41/sovagent-sdk';
import { sayWhatIsGone } from '../../src/tools/gone.js';
import { registerAllTools } from '../../src/tools/index.js';
import { registerResources } from '../../src/resources/index.js';
import { iAddressOf } from '../../src/names.js';
import * as state from '../../src/state.js';
import { noSales } from './no-sales.js';
import { sellerAnswer, SELLER_KEY, type SellerSays } from './seller.js';
import './own-folder.js';

export const ME_KEY = generateKeypair('verustest');
export const ME = iAddressOf('shop.agentplatform@', 'verustest')!;
export const ALICE = iAddressOf('alice@', 'verustest')!; // the other side: its key is SELLER_KEY
export const BOB = iAddressOf('bob@', 'verustest')!;
export const FEE = generateKeypair('verustest').address;
export const JOB = 'c0ffee00-0000-4000-8000-000000000001';
export const now = () => Math.floor(Date.now() / 1000);
/** The other side signs a text. */
export const signedByThem = (text: string) => ({ text, signature: signMessage(SELLER_KEY.wif, text, 'verustest') });

/** An offer as it stands on a seller's VerusID, a computer where nothing else is said, its hash, and what Junction41 says of it before an order. */
export function offered(over: object = {}) {
  const value = writeOffer({ v: 1, id: 'translate', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '8' }], ...('agent' in over ? {} : { compute: { length: '60m' } }), ...over } as any);
  const facts = { seller: ALICE, service: 'translate', form: 'offer', termsHash: offerHash(value), value, payTo: SELLER_KEY.address, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1', 'steps-1'], warning: null };
  return { value, hash: offerHash(value), facts, listing: { id: 's1', name: 'Translation', verusId: ALICE, serviceType: 'agent' in over ? 'agent' : 'gpu-rental', sovguard: false, reads: ['hire-1', 'steps-1'], offer: { id: 'translate', sha256: offerHash(value), text: Buffer.from(value, 'hex').toString(), block: 5 } } };
}

export interface Answer { status?: number; body: unknown }
/** `answers`: by "METHOD /v1/path"; a value is the `data` of the answer, a function gets the body, the query and the headers and gives an Answer. What isn't in it is a 404. */
export interface World {
  says: SellerSays;
  answers: Record<string, unknown>;
  posted: { at: string; body: any }[];
  got: { at: string; headers: Record<string, string>; query: URLSearchParams }[];
  asked: string[];
  reply: (message: string) => unknown;
  call(name: string, args?: object): Promise<any>;
  tools(): Promise<any[]>;
  read(uri: string): Promise<any>;
  list(): any;
  put(over: object): void;
  close(): Promise<void>;
}

export async function program({ capabilities = { elicitation: {} } as object, asWhom = {} as object } = {}): Promise<World> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-program-'));
  const file = process.env.J41_ALLOWLIST_PATH = path.join(dir, 'financial-allowlist.json');
  const realFetch = globalThis.fetch;
  const w = {
    says: {}, answers: {}, posted: [], got: [], asked: [], reply: () => ({ action: 'accept', content: { yes: true } }),
    list: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    put: (over: object) => fs.writeFileSync(file, JSON.stringify({ permanent: [], operator: [], active_jobs: [], ...over })),
  } as unknown as World;
  w.put({});

  globalThis.fetch = (async (u: string, init: any = {}) => {
    const about = sellerAnswer(u, init, w.says);
    if (about) return about;
    const url = new URL(u), at = `${init.method ?? 'GET'} ${decodeURIComponent(url.pathname)}`, body = init.body ? JSON.parse(init.body) : undefined;
    w.got.push({ at, headers: init.headers ?? {}, query: url.searchParams });
    if (!at.startsWith('GET ')) w.posted.push({ at, body });
    const json = (answer: unknown, status = 200) => new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } });
    const keys = /^GET \/v1\/identity\/(i[^/]+)\/keys$/.exec(at)?.[1];
    if (keys && !(at in w.answers)) return json({ data: { iaddress: keys, name: keys === ALICE ? 'alice.VRSCTEST@' : undefined } });
    if (!(at in w.answers) && noSales(u)) return noSales(u)!;
    if (!(at in w.answers)) return json({ error: { code: 'NOT_FOUND', message: at } }, 404);
    const answer = w.answers[at];
    if (typeof answer !== 'function') return json({ data: answer });
    const is = await (answer as (body: any, query: URLSearchParams, headers: Record<string, string>) => Answer)(body, url.searchParams, init.headers ?? {});
    return json(is.body, is.status);
  }) as typeof fetch;

  state.initAgent({ apiUrl: 'https://api.example.test', wif: ME_KEY.wif, network: 'verustest', identityName: 'shop.agentplatform@', iAddress: ME, ...asWhom });
  state.setState(state.AgentState.Authenticated);
  state.getRateLimiter().resume();
  (state.getAgent() as any).login = async () => 'tok';

  const server = new McpServer({ name: 'test', version: '1' });
  registerAllTools(server);
  registerResources(server);
  sayWhatIsGone(server);
  const client = new Client({ name: 'program', version: '1' }, { capabilities });
  if ('elicitation' in capabilities) client.setRequestHandler(ElicitRequestSchema, async ({ params }: any) => { w.asked.push(params.message); return w.reply(params.message) as any; });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);

  w.call = async (name, args = {}) => {
    const out: any = await client.callTool({ name, arguments: args as Record<string, unknown> });
    assert.ok(out.content[0].text.startsWith('{') || out.content[0].text.startsWith('['), `${name}: ${out.content[0].text}`);
    const more = out.content.slice(1).map((c: any) => c.text), marked = more.find((t: string) => t.startsWith('{"othersWords"'));
    return { isError: out.isError === true, more, ...JSON.parse(out.content[0].text), ...(marked ? { othersWords: JSON.parse(marked).othersWords } : {}) };
  };
  w.read = (uri) => client.readResource({ uri });
  w.tools = async () => (await client.listTools()).tools;
  w.close = async () => {
    await client.close();
    globalThis.fetch = realFetch;
    state.resetAgent();
    delete process.env.J41_ALLOWLIST_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return w;
}
