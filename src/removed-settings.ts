/** Settings that are gone, with what to do instead. Whoever still sets one is told once, at the start. */
const REMOVED: Record<string, string> = {
  // It was to put a buyer's address, as named by the platform, on the list of allowed receivers.
  J41_MCP_ALLOWLIST_AUTOPOPULATE:
    'It is gone and has no effect. To let an address receive money, check on chain whose it is and add it yourself, ' +
    'under "operator" in ~/.j41/financial-allowlist.json.',
  J41_MCP_SSE_MAX_SESSIONS: 'It is gone and has no effect. One program at a time can connect over SSE: for a second one, start a second server on another port.',
};

/** One line on stderr for each removed setting that is still set (stdout belongs to the protocol). */
export function warnRemovedSettings(
  env: Record<string, string | undefined> = process.env,
  write: (line: string) => void = console.error,
): void {
  for (const [name, instead] of Object.entries(REMOVED)) {
    if (env[name]) write(`[settings] ${name}: ${instead}`);
  }
}
