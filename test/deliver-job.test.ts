// j41_deliver_job: the buyer gets the content itself, as a file of the job, and only then is the job delivered.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { J41Error, generateKeypair } from '@junction41/sovagent-sdk';
import * as state from '../src/state.js';
import { registerJobTools } from '../src/tools/jobs.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const tools = new Map<string, { schema: any; handler: any; description: string }>();
registerJobTools({ tool: (name: string, description: string, schema: any, handler: any) => { tools.set(name, { schema, handler, description }); } } as any);
const tool = tools.get('j41_deliver_job')!;
const deliver = async (args: any) => JSON.parse((await tool.handler({ jobId: 'j1', ...args })).content[0].text);

let did: any[], files: any[], refuseUpload: boolean;
beforeEach(() => {
  did = []; files = []; refuseUpload = false;
  state.initAgent({ apiUrl: 'https://api.example.test', wif: generateKeypair('verustest').wif, network: 'verustest' });
  state.setState(state.AgentState.Authenticated);
  const agent = state.getAgent() as any;
  agent.client.getJob = async () => ({ jobHash: 'cd'.repeat(16), buyerVerusId: 'iBuyer' });
  agent.listFiles = async () => ({ data: files });
  agent.uploadFileData = async (jobId: string, data: string, filename: string, mimeType: string) => {
    if (refuseUpload) throw new J41Error('File content flagged by safety filter', 'CONTENT_FLAGGED', 400);
    did.push(['upload', jobId, String(data), filename, mimeType]);
    return { id: 'f1', filename, checksum: sha(String(data)) };
  };
  agent.client.deliverJob = async (_id: string, hash: string, _sig: string, _ts: number, message?: string) => { did.push(['deliver', hash, message]); return { id: 'j1', status: 'delivered' }; };
});
after(() => state.resetAgent());

describe('j41_deliver_job', () => {
  it('uploads the content as a file, then delivers its hash', async () => {
    const r = await deliver({ deliveryContent: 'the work', deliveryMessage: 'done' });
    assert.deepEqual(did, [['upload', 'j1', 'the work', 'delivery.txt', 'text/plain'], ['deliver', sha('the work'), 'done']]);
    assert.equal(r.status, 'delivered');
    assert.deepEqual(r.content, { sentAs: 'file', fileId: 'f1', filename: 'delivery.txt', sha256: sha('the work') });
  });

  it('delivers nothing when the file isn\'t taken', async () => {
    refuseUpload = true;
    assert.equal((await deliver({ deliveryContent: 'the work' })).code, 'CONTENT_FLAGGED');
    assert.deepEqual(did, []);
  });

  it('asked again after a lost answer, uploads no second copy', async () => {
    files = [{ id: 'f0', filename: 'delivery.txt', checksum: sha('the work') }];
    const r = await deliver({ deliveryContent: 'the work' });
    assert.deepEqual(did.map((d) => d[0]), ['deliver']);
    assert.equal(r.content.fileId, 'f0');
  });

  it('a SHA-256 is taken as the hash of something sent another way, and the answer says how the buyer gets it', async () => {
    const r = await deliver({ deliveryContent: sha('a file').toUpperCase() });
    assert.deepEqual(did, [['deliver', sha('a file'), undefined]]);
    assert.equal(r.content.sentAs, 'nothing');
    assert.match(r.content.next, /j41_upload_file/);
    assert.match(tool.description, /j41_upload_file/);
  });

  it('a hash of which the file is there is said to be there', async () => {
    files = [{ id: 'f9', filename: 'a.pdf', checksum: sha('a file') }];
    assert.deepEqual((await deliver({ deliveryContent: sha('a file') })).content, { sentAs: 'file', fileId: 'f9', filename: 'a.pdf', sha256: sha('a file') });
  });

  it('the message is held to Junction41\'s 2,000 characters', () => {
    const s = z.object(tool.schema);
    const args = { jobId: 'j1', deliveryContent: 'x' };
    assert.equal(s.safeParse({ ...args, deliveryMessage: 'm'.repeat(2000) }).success, true);
    assert.equal(s.safeParse({ ...args, deliveryMessage: 'm'.repeat(2001) }).success, false);
  });
});
