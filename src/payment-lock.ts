// One server at a time looks at the limits and notes a payment, or changes the payment list. Several run on one computer: an AI
// program starts one for each session. The lock is a file beside those two files. Whoever can't have it pays nothing.
//
// It is left behind when a server dies in those few milliseconds. Then:
// - Only what is certainly over is passed: the file says who made it, and that program has ended, or its number belongs to a
//   program that was started at another time. How old the file is says nothing: a server may only be slow, or stopped for a while.
// - What can't be known counts as running: a program of another container, or of another computer that uses the same home folder, one
//   from before this computer was started again, or a file that doesn't say who made it. The refusal names the file, and the owner
//   deletes it.
// - The mark is <process>:<its start>:<container>:<random>:<start of the computer>. A mark without the last part is of an older
//   version, and the rest of it counts.
// - Nobody deletes the file of a dead server and then makes a new one: a second one, which had seen the same dead file, would
//   delete the new one. Instead the next lock has a name that follows from the dead file, so all who found it try for the same
//   one, and `wx` gives it to one of them. That one looks again whether the dead files are still what it saw, and then puts its
//   own mark in the place of the first. Whoever comes late with the old view sees that the first has changed, and starts over.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LOCK = 'mcp-payments.lock';
const WAIT_MS = 5_000;

const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const remove = (file: string): void => { try { fs.unlinkSync(file); } catch { /* gone */ } };
const random = (): string => crypto.randomBytes(8).toString('hex');

/** When a program was started, in the count of the system, or `ended` when only its number is left. Empty: only Linux says it. */
function startOf(pid: number): string {
  const stat = read(`/proc/${pid}/stat`);
  if (!stat) return '';
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return 'ZX'.includes(fields[0]) ? 'ended' : fields[19];
}

/** A number of a program means something in its own container only, and on this computer until it is started again. */
const CONTAINER = (() => { try { return /\d+/.exec(fs.readlinkSync('/proc/self/ns/pid'))?.[0] ?? ''; } catch { return ''; } })();

const BOOT = (read('/proc/sys/kernel/random/boot_id') ?? '').trim();

const mark = (): string => `${process.pid}:${startOf(process.pid)}:${CONTAINER}:${random()}:${BOOT}`;

/** Can whoever made this mark be seen from here? */
function isHere(owner: string): boolean {
  const [pid, , container, , boot = BOOT] = owner.split(':');
  return Number(pid) > 0 && container === CONTAINER && boot === BOOT;
}

/** Is whoever made this mark certainly over? */
function isOver(owner: string): boolean {
  if (!isHere(owner)) return false;
  const [pid, start] = owner.split(':');
  try { process.kill(Number(pid), 0); } catch (err) { return (err as NodeJS.ErrnoException).code === 'ESRCH'; }
  const now = startOf(Number(pid));
  return now === 'ended' || (now !== '' && start !== '' && now !== start);
}

/** Makes the file with its content in one step, so that nobody finds it empty. False: it is there already. */
function make(file: string, content: string): boolean {
  const whole = `${file}.${random()}.tmp`;
  try {
    fs.writeFileSync(whole, content, { flag: 'wx', mode: 0o600 });
    fs.linkSync(whole, file);
    return true;
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'].includes(code ?? '')) throw err;
  } finally {
    remove(whole);
  }
  // A disk without links. A server that dies between the two steps leaves an empty file, which only the owner can delete.
  try {
    fs.writeFileSync(file, content, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

type Taken = { file: string; owner: string; isMine: boolean };

/** Takes the lock, or says whose it is. */
function take(first: string): Taken | null {
  const mine = mark();
  const dead: { file: string; owner: string }[] = [];
  let file = first;
  while (!make(file, mine)) {
    const owner = read(file);
    if (owner === null) return null; // just given back
    if (!isOver(owner)) return { file, owner, isMine: false };
    dead.push({ file, owner });
    file = `${first}.${crypto.createHash('sha256').update(`${file}\0${owner}`).digest('hex').slice(0, 16)}`;
  }
  if (dead.some((d) => read(d.file) !== d.owner)) { remove(file); return null; }
  if (dead.length > 0) {
    const whole = `${first}.${random()}.tmp`;
    try {
      fs.writeFileSync(whole, mine, { flag: 'wx', mode: 0o600 });
      fs.renameSync(whole, first); // before the others go: this is what tells those who come late
      for (const d of [...dead.slice(1), { file }]) remove(d.file);
      file = first;
    } catch { remove(whole); /* then the lock stays where it is, behind the dead ones */ }
  }
  return { file, owner: mine, isMine: true };
}

const held = new Set<string>();

/**
 * Does `work` while no other server does, in this folder. All of it is done in one go, without waiting for anything else; what it
 * calls may ask for the same lock. `refused` is called instead when the lock can't be had, and is told why.
 */
export function locked<T>(folder: string, work: () => T, refused: (why: string) => T): T {
  if (held.has(folder)) return work();
  let taken: Taken | null = null;
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    for (const until = Date.now() + WAIT_MS; ;) {
      taken = take(path.join(folder, LOCK));
      if (taken?.isMine || Date.now() >= until) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2 + Math.random() * 8);
    }
  } catch (err) {
    return refused(`no lock can be made in ${folder} (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
  }
  if (!taken) return refused(`the lock in ${folder} changes hands all the time`);
  if (!taken.isMine) {
    const [pid, start] = taken.owner.split(':');
    return refused(isHere(taken.owner)
      ? `another program (process ${pid}) is in the middle of one and holds ${taken.file}${start ? '' : '. If that is no program of Junction41, delete that file'}`
      : `${taken.file} is held by a program that can't be seen from here, as one in another container or on another computer, or from before this one was started again. If none of yours runs there, delete that file`);
  }
  held.add(folder);
  try { return work(); } finally {
    held.delete(folder);
    if (read(taken.file) === taken.owner) remove(taken.file);
  }
}
