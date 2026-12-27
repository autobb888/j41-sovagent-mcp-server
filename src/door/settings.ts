// The way through the local door: a dispatcher on this computer buys, with its owner's rules, and this server only asks it. This folder loads nothing that
// knows a key, and not the Junction41 SDK either: test/door-start.test.ts looks at what is loaded.

/** The token that `j41-dispatcher buyer add` shows, or `harness add` for a sovagent that has coins. With one, this server goes through the door. */
export const doorToken = (): string => (process.env.J41_HARNESS_TOKEN ?? '').trim();

const DEFAULT_URL = 'http://127.0.0.1:9843';
/** The dispatcher's address, or a reason it is refused. Only http://127.0.0.1 (`localhost` can resolve to ::1, where another local user can listen). */
export function gatewayBase(): { base: string } | { refused: string } {
  let u: URL;
  try { u = new URL((process.env.J41_GATEWAY_URL || DEFAULT_URL).trim()); } catch { return { refused: 'J41_GATEWAY_URL is not a valid URL' }; }
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') {
    return { refused: 'J41_GATEWAY_URL must be only http://127.0.0.1 (not localhost: it can resolve to another address): these tools spend through the owner\'s dispatcher' };
  }
  return { base: `${u.protocol}//${u.host}` };
}

/** Connection errors that mean nothing was sent: the dispatcher was never reached. */
export const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
