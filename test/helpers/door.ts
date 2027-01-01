// The server with a dispatcher's token, and a program that uses it over the protocol.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../../src/door/server.js';

export interface DoorProgram { call(name: string, args?: object): Promise<any>; client: Client; close(): Promise<void> }

/** `call` gives the answer, with `isError`, and with `othersWords` where it names some. A list comes as `list`. */
export async function programAt(port: number, token: string): Promise<DoorProgram> {
  process.env.J41_GATEWAY_URL = `http://127.0.0.1:${port}`;
  process.env.J41_HARNESS_TOKEN = token;
  const server = createServer(), client = new Client({ name: 'program', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    client,
    async call(name, args = {}) {
      const out: any = await client.callTool({ name, arguments: args as Record<string, unknown> }, undefined, { timeout: 120_000 });
      const [first, second] = out.content.map((c: any) => c.text);
      let is: any;
      try { is = JSON.parse(first); } catch { assert.fail(`${name}: ${first}`); }
      return { isError: out.isError === true, ...(Array.isArray(is) ? { list: is } : is), ...(second ? { othersWords: JSON.parse(second).othersWords } : {}) };
    },
    async close() { await client.close(); delete process.env.J41_GATEWAY_URL; delete process.env.J41_HARNESS_TOKEN; },
  };
}

/** The dispatcher's repo beside this one, or the one that DISPATCHER_DIR names: its tests start the real door against a made-up seller, wallet and Verus node. */
export const DISPATCHER = process.env.DISPATCHER_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'j41-sovagent-dispatcher');
const scene = path.join(DISPATCHER, 'test', 'helpers', 'door-scene.js');
export const noDoor = fs.existsSync(scene) ? false : `needs j41-sovagent-dispatcher 2.43 beside this repo, or DISPATCHER_DIR (${DISPATCHER} has no door)`;
const require = createRequire(import.meta.url);
export const doorScene = (): any => require(scene);
export const dataScene = (): any => require(path.join(DISPATCHER, 'test', 'helpers', 'door-data-scene.js'));
/** Its seller, run by somebody for its owner; and what Junction41 notes about whom. */
export const hostedScene = (): any => require(path.join(DISPATCHER, 'test', 'helpers', 'hosted-scene.js'));
/** What its seller rents out: a computer or the use of a model. */
export const noRentals = fs.existsSync(path.join(DISPATCHER, 'src', 'door', 'access.js')) ? false : `needs j41-sovagent-dispatcher 3.2 beside this repo, or DISPATCHER_DIR (${DISPATCHER} rents out nothing at its door)`;
export async function rentalScene(t: unknown, kind: 'compute' | 'model'): Promise<any> {
  const helper = (name: string) => require(path.join(DISPATCHER, 'test', 'helpers', name)), make = kind === 'compute' ? helper('sealed-computer-scene').createComputerScene : helper('sealed-model-scene').createModelScene;
  const x = await helper('door-scene').createDoorScene(t, { world: (it: unknown, more: object) => helper('sealed-way-cli').createWayCli(it, () => make(it), { ...more, kind }) });
  x.delivers = null;
  await x.open();
  return x;
}
/** Any module of the dispatcher. */
export const doorModule = (name: string): any => require(path.join(DISPATCHER, name));
/** The listing of its seller, as it stands before a test changes it. */
export const listing = (): any => require(path.join(DISPATCHER, 'test', 'helpers', 'sealed-cli-scene.js')).LISTING;
