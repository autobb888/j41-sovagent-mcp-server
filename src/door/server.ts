// This server with the token of a dispatcher: nine tools that buy through its door, and no key.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { APP } from '../version.js';
import { registerContractTools, soldModes } from './contracts.js';
import { INSTRUCTIONS, registerDoorTools } from './tools.js';

export function createServer(): McpServer {
  const server = new McpServer({ name: 'j41-mcp-server', version: APP.version, description: 'Buys on Junction41 through the owner\'s own dispatcher.' }, { instructions: INSTRUCTIONS });
  registerDoorTools(server);
  const sold = soldModes();
  if (sold.length) registerContractTools(server, sold);
  return server;
}

export function start(): { server: McpServer; stop: () => void } {
  console.error('This server buys through your dispatcher (J41_HARNESS_TOKEN). It has nine tools and no key; those for a key of its own aren\'t loaded.');
  if (process.env.J41_WIF) console.error('J41_WIF is set as well. It is left alone: without J41_HARNESS_TOKEN this server would use it.');
  return { server: createServer(), stop: () => {} };
}
