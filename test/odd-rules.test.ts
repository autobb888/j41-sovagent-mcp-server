// Broken and odd data has one right answer in every program: a value, or refused. The examples of the rules (`rules/odd/` of the SDK) run here through what
// this server itself reads: a seller's offer, who runs a sovagent and who is paid for it, and how long a hire lasts. It opens no sealed hire and no skill.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { offerHash } from '@junction41/sovagent-sdk';
import { readSeller } from '../src/seller-on-chain.js';
import { sessionMinutesFromTurnaround } from '../src/session-length.js';
import { forBuyers } from '../src/tools/before-hire.js';
import { program, type World } from './helpers/program.js';

const ODD = path.join(path.dirname(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk')), '..', 'rules', 'odd');
/** The examples of one folder that have this field. There are at least `least`, so an empty folder isn't a pass. */
function examples(folder: string, field: string, least: number): any[] {
  const all = fs.readdirSync(path.join(ODD, folder)).sort().map((name) => ({ name: `${folder}/${name}`, ...JSON.parse(fs.readFileSync(path.join(ODD, folder, name), 'utf8')) })).filter((o) => field in o);
  assert.ok(all.length >= least, `${folder}: ${all.length} with ${field}`);
  return all;
}

it('an offer: its terms and what it is ordered with, or that it can\'t be read', () => {
  for (const { name, what, text, read } of examples('offers', 'read', 55)) {
    const sha256 = offerHash(Buffer.from(text, 'utf8').toString('hex')), is = forBuyers({ name: 'it', offer: { id: 'it', sha256, text } }) as any;
    if (read.ok) assert.deepEqual([is.order, is.termsLines.length > 0, 'note' in is], [{ termsHash: sha256 }, true, false], `${name}: ${what}`);
    else assert.deepEqual([is.order, is.termsLines, 'note' in is], [undefined, null, true], `${name}: ${what}`);
  }
});

describe('who runs a sovagent, and who is paid for it', () => {
  let w: World;
  before(async () => { w = await program(); });
  after(() => w.close());
  it('as the chain says it', async () => {
    for (const { name, what, identity: { status, identity }, agreement, runs, pays } of examples('hosting', 'runs', 40)) {
      Object.assign(w.says, { status, node: identity, j41: identity });
      if (status === 'revoked') { await assert.rejects(readSeller(identity.identityaddress, 'verustest'), { code: 'SELLER_REVOKED' }, `${name}: ${what}`); continue; }
      const { paidAt, runner } = await readSeller(identity.identityaddress, 'verustest');
      // Where it isn't clear who owns it, nobody is paid, and then nobody is hired either (HOST_BROKEN).
      const isClear = runs === null || Boolean(runs.owner);
      assert.deepEqual(isClear ? runner : [runner, paidAt], isClear ? runs : [null, []], `${name}: ${what}`);
      // Whether an agreement still holds is Junction41's to say: this server takes who is paid from the chain when it hires.
      if (!agreement) assert.deepEqual(paidAt, pays, `${name}: ${what}`);
      if (runs?.owner) assert.ok(![identity.identityaddress, identity.primaryaddresses[0], runs.host].some((a) => paidAt.includes(a)), `${name}: never the sovagent itself, nor who runs it`);
    }
  });
});

it('how long a hire of a listing lasts', () => {
  for (const { name, what, turnaround, minutes } of examples('listings', 'turnaround', 12)) assert.equal(sessionMinutesFromTurnaround(turnaround), minutes, `${name}: ${what}`);
});
