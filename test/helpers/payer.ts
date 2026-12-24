// One of several servers that pay at the same time (test/servers-at-once.test.ts). It says `ready`, waits for a line, and then goes.
import fs from 'node:fs';
import { RateLimiter, sendsPath } from '../../src/allowlist.js';
import { reservePayment } from '../../src/spend-gate.js';

const { to, times = 1, hire = false, inside = '', limits = {} } = JSON.parse(process.argv[2]);

/** `inside`: what happens to this server between the look at the limits and the note of the payment. */
class Limiter extends RateLimiter {
  checkSend(...args: Parameters<RateLimiter['checkSend']>) {
    const answer = super.checkSend(...args);
    if (inside === 'dies') process.kill(process.pid, 'SIGKILL');
    if (inside === 'stays') { fs.writeSync(1, 'inside\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000); }
    return answer;
  }
}
const limiter = new Limiter(limits, sendsPath);
fs.writeSync(1, 'ready\n');
fs.readSync(0, Buffer.alloc(1));
let paid = 0;
const no: string[] = [];
for (let i = 0; i < times; i++) {
  const r = reservePayment([{ address: to, amount: 1 }], hire ? null : { jobId: `job-${process.pid}-${i}`, amount: 5 }, limiter);
  if (r.allowed) paid++; else no.push(r.reason);
}
fs.writeSync(1, `${JSON.stringify({ paid, no: [...new Set(no)] })}\n`);
