// The way into a rented computer or a model, as the dispatcher's door sends it: what an AI is shown of it, and the files with the keys, which it never sees. Shown are only
// the fields that stand here, each in its form. If one has another form, or holds a line of a file, the whole answer is refused, and nothing of it is saved.
import { isIP } from 'node:net';
import { DoorError } from './call.js';

export interface KeyFile { name: string; text: string }
type Json = Record<string, any>;
type Form = (value: any, all: Json) => boolean;

const unreadable = (field: string, why: string) => new DoorError(`Your dispatcher's answer can't be used: \`${field}\` ${why}. Nothing was saved or shown. If it stays like this, update your dispatcher and this server.`, 'answer_unreadable');

const text = (is: RegExp): Form => (v) => typeof v === 'string' && is.test(v);
const LABEL = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
/** An address of the net, or a name. With a `%` it would name a part of this computer. */
const isHost: Form = (v) => typeof v === 'string' && !v.includes('%')
  && (isIP(v) > 0 || (v.length <= 253 && v.split('.').every((label) => LABEL.test(label)) && /[a-z]/i.test(v.split('.').at(-1)!)));
/** What `ssh` needs, and its end is the same place as in the fields beside it. */
const isCommand: Form = (v, { port, user, host }) => {
  const start = 'ssh -F none ', end = ` -p ${port} ${user}@${host}`;
  return typeof v === 'string' && v.startsWith(start) && v.endsWith(end) && /^-o [A-Za-z]{1,40}=[\w.,:+/-]{1,200}(?: -o [A-Za-z]{1,40}=[\w.,:+/-]{1,200}){0,29}$/.test(v.slice(start.length, -end.length));
};
const isWeb: Form = (v) => {
  if (typeof v !== 'string' || v.length > 500 || !/^https?:\/\/[^\s\p{C}\\?#]+$/u.test(v)) return false;
  try { const { username, password } = new URL(v); return !username && !password; } catch { return false; }
};
/** As many names and as long ones as a listing on Junction41 can have. */
const areModels: Form = (v) => Array.isArray(v) && v.length <= 100 && v.every((name) => typeof name === 'string' && /^[^\p{C}\p{Zl}\p{Zp}]{1,200}$/u.test(name));
const isSent: Form = (v) => typeof v === 'object' && v !== null && Object.keys(v).join() === 'j41JobId' && /^\w[\w-]{0,63}$/.test(v.j41JobId) && typeof v.j41JobId === 'string';
const isTime: Form = (v) => v === undefined || (typeof v === 'string' && /^\d{4}-[\dTZ:.+-]{1,35}$/.test(v) && !Number.isNaN(Date.parse(v)));

/** The fields of each way in, and how many files come with it. `command` is looked at after what it repeats. */
const WAYS: Record<string, { files: number; fields: Record<string, Form> }> = {
  ssh: {
    files: 2,
    fields: { host: isHost, port: (v) => Number.isInteger(v) && v >= 1 && v <= 65535, user: text(/^[a-z_][a-z\d_-]{0,31}$/), fingerprint: text(/^SHA256:[A-Za-z\d+/]{43}$/), command: isCommand },
  },
  api: { files: 1, fields: { baseUrl: isWeb, models: areModels, send: isSent, expiresAt: isTime } },
};

/** A key and the line of a host have less than 1,000 bytes. */
const FILE_MOST = 10_000;
const isFile = (f: unknown): f is KeyFile => {
  const { name, text: inIt } = (f ?? {}) as Json;
  return typeof name === 'string' && /^\w[\w.-]{0,99}$/.test(name) && typeof inIt === 'string' && inIt.trim() !== '' && Buffer.byteLength(inIt) <= FILE_MOST;
};

const bare = (s: string) => s.replace(/\s+/g, '');
const textsIn = (v: unknown): string[] => (typeof v === 'object' && v !== null ? Object.values(v).flatMap(textsIn) : [String(v)]);

export function wayIn(data: unknown): { way: Json; files: KeyFile[] } {
  const all = (data ?? {}) as Json, is = typeof all.how === 'string' && Object.hasOwn(WAYS, all.how) ? WAYS[all.how] : undefined;
  if (!is) throw unreadable('how', 'is none that this server knows');
  for (const [field, isRight] of Object.entries(is.fields)) if (!isRight(all[field], all)) throw unreadable(field, 'has another form than it should');
  const files: unknown[] = Array.isArray(all.files) ? all.files : [];
  if (files.length !== is.files || !files.every(isFile) || new Set(files.map((f) => f.name)).size !== files.length) throw unreadable('files', 'has another form than it should');

  const way: Json = Object.fromEntries(['how', 'command', ...Object.keys(is.fields).filter((f) => f !== 'command')].filter((f) => all[f] !== undefined).map((f) => [f, all[f]]));
  const secrets = files.flatMap((f) => f.text.split(/[\r\n]/)).map(bare).filter(Boolean);
  for (const [field, value] of [...Object.entries(way), ['files', files.map((f) => f.name)] as const]) {
    if (textsIn(value).some((shown) => secrets.some((line) => bare(shown).includes(line)))) throw unreadable(field, 'shows what belongs into a file alone');
  }
  return { way, files };
}
