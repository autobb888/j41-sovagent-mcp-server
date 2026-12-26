// The i-address of a name, worked out on this computer. It follows from the full name and never changes, so nobody has to
// be asked where a name leads.
import { createRequire } from 'node:module';

export type Network = 'verus' | 'verustest';

// Verus' own function, out of the copy that the SDK brings with it: asked for from where the SDK is, so it is always the
// version that the SDK pins, wherever the installer has put it.
const { toIAddress, fromBase58Check } = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'))(
  'verus-typescript-primitives',
) as { toIAddress(fullName: string, root: string): string; fromBase58Check(address: string): { version: number } };

const ROOT: Record<Network, string> = { verus: 'VRSC', verustest: 'VRSCTEST' };

/** An address has neither character. */
export const isName = (s: string): boolean => s.includes('@') || s.includes('.');

/**
 * The name in one form, for the same question everywhere: without spaces round it, with the `@` at its end.
 * null: it isn't clearly one full name (`a@b@`, `a..b@`, `a.b.@`), and then nobody is paid by it.
 */
export function fullName(s: string): string | null {
  const name = s.trim().replace(/@$/, '');
  const parts = name.split('.');
  return isName(s) && !name.includes('@') && parts.every((p) => p !== '' && p === p.trim()) ? `${name}@` : null;
}

/** An R-address or an i-address, with a right checksum: a typing mistake makes it none. */
export function isAddress(s: string): boolean {
  try { return fromBase58Check(s).version === ({ R: 60, i: 102 } as Record<string, number>)[s[0]]; } catch { return false; }
}

/** The i-address of a full name (`friend@`, `friend.agentplatform@`, with or without the network's own name at its end). */
export function iAddressOf(name: string, network: Network): string | null {
  const full = fullName(name);
  return full && ROOT[network] ? toIAddress(full, ROOT[network]) : null;
}
