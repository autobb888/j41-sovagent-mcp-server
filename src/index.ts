import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { doorToken } from './door/settings.js';
import { warnRemovedSettings } from './removed-settings.js';

warnRemovedSettings();

// Two ways to run, decided here before anything else is loaded, and never both: with the token of a dispatcher this server buys through it and knows no key,
// without one it works with a key of its own.
const { server, stop } = (await (doorToken() ? import('./door/server.js') : import('./own-key.js'))).start();

// Parse CLI arguments
const args = process.argv.slice(2);
const transportArg = args.indexOf('--transport');
const transportType = transportArg !== -1 ? args[transportArg + 1] : 'stdio';
const portArg = args.indexOf('--port');
const rawPort = portArg !== -1 ? parseInt(args[portArg + 1], 10) : 3001;
const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3001;

async function main(): Promise<void> {
  if (transportType === 'sse') {
    const { startSSETransport } = await import('./transport-sse.js');
    await startSSETransport(server, port);
  } else {
    // stdout belongs to the protocol. The SDK says some things with console.log, so all of that goes to stderr.
    console.log = console.info = console.debug = console.error;
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('MCP J41 server running on stdio');
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.error(`Received ${signal}: stopping`);
    stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
