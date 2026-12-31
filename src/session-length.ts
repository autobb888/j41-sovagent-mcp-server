/**
 * How long a hire lasts. Junction41 counts it by the rule below, and so do the dispatcher and the website:
 * each has a copy, the SDK too, and a change goes into all of them.
 *
 * An agent or data hire lasts as long as its listing says, read from the listing's `turnaround`.
 * Missing or unreadable → 60 minutes at hire time; a readable length under 60 → 60; over 7 days →
 * 10080. J41 refuses an agent or dataset listing create/update whose turnaround it cannot read
 * (400 SESSION_LENGTH_REQUIRED); the listing tools refuse the same values first, with the same
 * message, and send nothing.
 *
 * Readable: trimmed (String.prototype.trim), case-insensitive, `N minute(s)`, `N hour(s)`,
 * `N day(s)`, `Nm`, `Nh`, `Nd`, with at most one space between N and the unit, N an ASCII integer
 * >= 1. Anything else (fractions, ranges, words, other units) is unreadable. The golden vectors in
 * test/session-length.test.ts are the same list J41, the dispatcher and the dashboard pin.
 */
import { J41Error } from '@junction41/sovagent-sdk';

export const SESSION_MIN_MINUTES = 60;
export const SESSION_MAX_MINUTES = 10080; // 7 days

const UNIT_MINUTES: Record<string, number> = {
  m: 1, minute: 1, minutes: 1,
  h: 60, hour: 60, hours: 60,
  d: 1440, day: 1440, days: 1440,
};

const READABLE = /^(\d+) ?(minutes?|hours?|days?|m|h|d)$/;

/** The minutes that a turnaround says, as they stand there; null when unreadable. An offer holds these (src/own-offers.ts), and its form says how many go. */
export function minutesOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = READABLE.exec(value.trim().toLowerCase());
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 ? n * UNIT_MINUTES[m[2]] : null;
}

/** Session minutes from a listing's turnaround, clamped to [60, 10080]; null when unreadable. */
export function sessionMinutesFromTurnaround(value: unknown): number | null {
  const minutes = minutesOf(value);
  return minutes === null ? null : Math.min(SESSION_MAX_MINUTES, Math.max(SESSION_MIN_MINUTES, minutes));
}

/** J41's refusal (400 SESSION_LENGTH_REQUIRED), word for word. */
export const SESSION_LENGTH_REQUIRED_MESSAGE = 'Set how long a hire lasts, for example "1 hour" or "24h".';

/** The listing kinds a hire length applies to (no type: an agent listing). */
const SESSION_SERVICE_TYPES = new Set(['agent', 'dataset']);

/**
 * An agent or dataset listing (or one with no type) must carry a readable length. A gpu-rental
 * keeps its own period rule and an api-endpoint needs none. Null when the listing is fine.
 */
export function sessionLengthError(listing: { service_type?: string | null; serviceType?: string | null; turnaround?: unknown }):
  { code: 'SESSION_LENGTH_REQUIRED'; message: string } | null {
  // `??` as J41 (listing.service_type ?? null): an empty type is a type, exempt there.
  const type = listing.service_type ?? listing.serviceType ?? null;
  if (type !== null && !SESSION_SERVICE_TYPES.has(type)) return null;
  return sessionMinutesFromTurnaround(listing.turnaround) === null
    ? { code: 'SESSION_LENGTH_REQUIRED', message: SESSION_LENGTH_REQUIRED_MESSAGE }
    : null;
}

/** J41's refusal as the error a listing tool reports (errorResult keeps code and status). */
export function sessionLengthRefusal(): J41Error {
  return new J41Error(SESSION_LENGTH_REQUIRED_MESSAGE, 'SESSION_LENGTH_REQUIRED', 400);
}

/**
 * The keys PUT /v1/me/services/:id reads (J41 updateServiceSchema); anything else is dropped
 * there. J41 checks the resulting listing's length when any of them other than `status` is sent.
 */
const UPDATE_KEYS = new Set([
  'name', 'description', 'price', 'currency', 'acceptedCurrencies', 'category', 'turnaround',
  'status', 'serviceType', 'endpointUrl', 'modelPricing', 'rateLimits',
]);

/** Does J41 check the length of the listing this update leaves? (A status-only change: no.) */
export function updateChecksLength(updates: Record<string, unknown>): boolean {
  return Object.keys(updates).some((k) => k !== 'status' && UPDATE_KEYS.has(k) && updates[k] !== undefined);
}
