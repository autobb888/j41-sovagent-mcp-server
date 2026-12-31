// Broken and odd data has one right answer in every program: a value, or refused. The examples of the rules (`rules/odd/` of the SDK) run here through what
// this server itself reads: a seller's offer, and how long a hire lasts. It orders nothing, so who is paid for a sovagent that somebody runs isn't read here. It
// opens no sealed hire and no skill.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { offerHash } from '@junction41/sovagent-sdk';
import { sessionMinutesFromTurnaround } from '../src/session-length.js';
import { forBuyers } from '../src/tools/before-hire.js';
import './helpers/own-folder.js';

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

it('how long a hire of a listing lasts', () => {
  for (const { name, what, turnaround, minutes } of examples('listings', 'turnaround', 12)) assert.equal(sessionMinutesFromTurnaround(turnaround), minutes, `${name}: ${what}`);
});
