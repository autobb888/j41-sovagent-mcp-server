import { readFileSync } from 'node:fs';

/**
 * This server's name and version, as its package.json says. Junction41 is told of it with the SDK's requests (`app` of
 * J41Agent, the header X-J41-Client): names and versions, nothing else.
 */
export const APP = {
  name: 'mcp-server',
  version: (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version,
};
