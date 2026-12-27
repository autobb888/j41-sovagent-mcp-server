import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { generateKeypair } from '@junction41/sovagent-sdk';
import { registerNotificationTools } from '../src/tools/notifications.js';
import { initAgent, setState, resetAgent, AgentState } from '../src/state.js';
import { keysAnswer, SAYS_YES, SELLER } from './helpers/says-yes.js';
import './helpers/own-folder.js';

// Pins the exact (method, path) each notification/alert tool sends. j41_dismiss_alert once posted to
// /v1/me/alerts/:id/dismiss, which doesn't exist: Junction41 has POST /v1/alerts/:id/dismiss, and lists
// alerts at GET /v1/me/alerts.

type Tool = { handler: (args: any) => Promise<any> };
function registeredTools(): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = { server: SAYS_YES, tool: (name: string, _d: string, _s: Record<string, z.ZodTypeAny>, handler: Tool['handler']) => { tools.set(name, { handler }); } };
  registerNotificationTools(server as any);
  return tools;
}

describe('notification and alert tools', () => {
  const kp = generateKeypair('verustest');
  let calls: Array<{ method: string; path: string; body: unknown }> = [];
  let origFetch: typeof fetch;

  before(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      const keys = keysAnswer(url);
      if (keys) return keys;
      calls.push({ method: init.method || 'GET', path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ data: new URL(url).pathname === '/v1/me/alerts' ? [{ id: 'a/1', agentVerusId: SELLER, title: 'x' }] : { dismissed: true } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; resetAgent(); });
  beforeEach(() => {
    calls = [];
    resetAgent();
    initAgent({ apiUrl: 'https://api.example.test', wif: kp.wif, network: 'verustest' });
    setState(AgentState.Authenticated);
  });

  const cases: Array<[string, any, string, string]> = [
    ['j41_get_notifications', {}, 'GET', '/v1/me/notifications'],
    ['j41_ack_notification', { notificationIds: ['n1'] }, 'POST', '/v1/me/notifications/ack'],
    ['j41_get_alerts', {}, 'GET', '/v1/me/alerts'],
    ['j41_dismiss_alert', { alertId: 'a/1' }, 'POST', '/v1/alerts/a%2F1/dismiss'],
  ];
  for (const [name, args, method, path] of cases) {
    it(`${name} sends ${method} ${path}`, async () => {
      const out = await registeredTools().get(name)!.handler(args);
      assert.notEqual(out.isError, true, JSON.stringify(out));
      // The alert is read first, for the question to the person.
      assert.deepEqual(calls.map((c) => [c.method, c.path]), [...(name === 'j41_dismiss_alert' ? [['GET', '/v1/me/alerts'], ['GET', '/v1/warnings']] : []), [method, path]]);
    });
  }
});
