// test/allowlist-enforcement.test.ts
// TDD tests for financial allowlist enforcement in payment tools — Plan C, Task 3
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import './helpers/own-folder.js';

describe('Allowlist Enforcement', () => {
  let tmpDir: string;
  let allowlistPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-enforce-test-'));
    allowlistPath = path.join(tmpDir, 'financial-allowlist.json');
    process.env.J41_ALLOWLIST_PATH = allowlistPath;
  });

  afterEach(() => {
    delete process.env.J41_ALLOWLIST_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('reservePayment', () => {
    it('should allow a valid send to an allowlisted address', async () => {
      const data = {
        permanent: [{ address: 'RPlatform', label: 'platform' }],
        operator: [],
        active_jobs: [],
      };
      fs.writeFileSync(allowlistPath, JSON.stringify(data));
      const { RateLimiter } = await import('../src/allowlist.js');
      const { reservePayment } = await import('../src/spend-gate.js');
      const limiter = new RateLimiter();
      const result = reservePayment([{ address: 'RPlatform', amount: 10, candidates: ['RPlatform'] }], { jobId: 'job1', amount: 100 }, limiter);
      assert.ok(result.allowed);
    });

    it('should block a send to a non-allowlisted address', async () => {
      const data = { permanent: [], operator: [], active_jobs: [] };
      fs.writeFileSync(allowlistPath, JSON.stringify(data));
      const { RateLimiter } = await import('../src/allowlist.js');
      const { reservePayment } = await import('../src/spend-gate.js');
      const limiter = new RateLimiter();
      const result = reservePayment([{ address: 'RAttacker', amount: 10, candidates: ['RAttacker'] }], { jobId: 'job1', amount: 100 }, limiter);
      assert.equal(result.allowed, false);
      assert.match((result as any).reason, /not in the financial allowlist/i);
    });

    it('should block when rate limited even if address is allowed', async () => {
      const data = {
        permanent: [{ address: 'RPlatform', label: 'p' }],
        operator: [],
        active_jobs: [],
      };
      fs.writeFileSync(allowlistPath, JSON.stringify(data));
      const { RateLimiter } = await import('../src/allowlist.js');
      const { reservePayment } = await import('../src/spend-gate.js');
      const limiter = new RateLimiter({ maxSendsPerJob: 1 });
      limiter.recordSend('job1', 10);
      const result = reservePayment([{ address: 'RPlatform', amount: 10, candidates: ['RPlatform'] }], { jobId: 'job1', amount: 100 }, limiter);
      assert.equal(result.allowed, false);
      assert.match((result as any).reason, /RATE LIMITED/i);
    });

    it('should block when globally suspended', async () => {
      const data = {
        permanent: [{ address: 'RPlatform', label: 'p' }],
        operator: [],
        active_jobs: [],
      };
      fs.writeFileSync(allowlistPath, JSON.stringify(data));
      const { RateLimiter } = await import('../src/allowlist.js');
      const { reservePayment } = await import('../src/spend-gate.js');
      const limiter = new RateLimiter();
      limiter.suspend('API outage >30min');
      const result = reservePayment([{ address: 'RPlatform', amount: 10, candidates: ['RPlatform'] }], { jobId: 'job1', amount: 100 }, limiter);
      assert.equal(result.allowed, false);
      assert.match((result as any).reason, /suspended/i);
    });
  });

  describe('logBlockedOperation', () => {
    it('should log without throwing', async () => {
      const { logBlockedOperation } = await import('../src/allowlist.js');
      assert.doesNotThrow(() => {
        logBlockedOperation('j41_send_currency', 'RBad', 99, 'job1', 'not allowed');
      });
    });
  });
});
