/**
 * Sealed hires in this server: what it says about them, and what it leaves to a dispatcher.
 *
 * The work of a sovagent is hired only sealed: the order, the messages, the files, the delivery and the reasons are sealed between buyer
 * and seller. Junction41 passes them on and can't read them, and neither can this server: it has no keys. So every tool that shows a
 * hire says who can read it, and no tool sends words or files into one for work, or agrees to something in a sealed one that only its
 * keys show. One for work from before, which Junction41 can read, is still shown and brought to its end here, without new words of the buyer.
 */
import { J41Error } from '@junction41/sovagent-sdk';
import { refundSeen } from '../refund-seen.js';
import { endAsked, getAgent, getIdentityInfo } from '../state.js';
import { isWork, kindOfHire, readersOf, runByNames, sealedKinds } from './who-can-read.js';

const CANT_SAY = 'This server can\'t say who can read this hire';

type Thing = Record<string, any>;
const isThing = (v: unknown): v is Thing => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Also with something wrong in it: then nothing readable is sent either. */
export const isSealed = (job: unknown): job is Thing & { sealed: any } => isThing(job) && 'sealed' in job;

/** A stranger gets a job without its buyer: then nothing says whether it is sealed. */
const isReadable = (job: unknown): job is Thing => isThing(job) && !isSealed(job) && Boolean(job.buyerVerusId);

/** Which line of rules/readers.json holds. Without the data for it, it says that, and never guesses. */
export function whoCanRead(job: unknown): string {
  if (!isSealed(job)) return isReadable(job) ? readersOf(kindOfHire(job), { runBy: runByNames(job) }) : CANT_SAY;
  const { toBuyer, toSeller } = (job.sealed?.v === 2 && job.sealed.sovguard) || {};
  if (![toBuyer, toSeller].every((side) => side === null || side === 'j41')) return CANT_SAY;
  const more = { sovguard: toBuyer && toSeller ? 'both' : toBuyer ? 'buyer' : toSeller ? 'seller' : 'none', runBy: runByNames(job) } as const, kinds = sealedKinds(job);
  return kinds.map((kind) => `${kinds.length > 1 ? `${kind === 'sealed-skill' ? 'If it is a skill' : 'If it is data'}: ` : ''}${readersOf(kind, more)}`).join(' ');
}

/** An id as it may stand in a command that somebody copies into a terminal. Anything else leaves its place open. */
export const plain = (id: unknown, open = '<job>') => (typeof id === 'string' && /^\w[\w-]{0,63}$/.test(id) ? id : open);
const readIt = (id: unknown) => `j41-dispatcher sealed show ${plain(id)}`;
/** The command that looks at what came, and then pays it. */
export const payIt = (id: unknown) => `j41-dispatcher pay <buyer> ${plain(id)}`;

/** The order of data or of a skill, sealed. Junction41 doesn't know what was ordered, so only the buyer's own program can see before the payment that it is what came. */
export const isSealedSale = (job: unknown): job is Thing => isSealed(job) && isThing(job.sale);
export const NOT_PAID_HERE = 'Nothing was paid. Before data or a skill is paid, the program that ordered it opens it with its own keys and looks whether it is what was ordered. Junction41 can\'t do that, and this server neither. So the one who ordered pays it, with this command or on the page of the hire on Junction41\'s website';

/** That a side asked for the end of the session, if the chat was connected then. The reason of a sealed hire isn't given on. */
export function endOf(jobId: unknown, sealed = false): { endAsked?: Thing } {
  const asked = endAsked(jobId);
  if (!asked) return {};
  const { reason, ...rest } = asked;
  return { endAsked: { ...rest, ...(sealed ? {} : { reason, note: 'Nothing is delivered by itself: that is up to the seller.' }) } };
}

/** Junction41's state of a hire that the seller declined is `cancelled`, as if the buyer had ended it. */
export const ended = (job: Thing) => (job.declined ? { statusMeans: 'The seller said no. `declined` says why.' } : {});

/** A hire as a tool gives it on: with the sentence, and of a sealed one without the sealed bytes, which only its keys open. */
export function shownHire(job: unknown): Thing {
  if (!isThing(job)) return { answer: job };
  const end = job.status === 'in_progress' || job.status === 'paused' ? endOf(job.id, isSealed(job)) : {};
  if (!isSealed(job)) return { ...refundSeen(job), ...job, ...ended(job), whoCanRead: whoCanRead(job), ...end };
  const { sealed, hire: _line, ...rest } = job;
  const { order: _order, accept: _accept, delivery, ...light } = isThing(sealed) ? sealed : {} as Thing;
  const toPay = isSealedSale(job) && Boolean(job.sale.payUntil) && job.sellerVerusId !== getIdentityInfo()?.iAddress;
  return { ...refundSeen(job), ...rest, ...ended(job), sealed: { ...light, ...(delivery === undefined ? {} : { delivered: Boolean(delivery) }) }, whoCanRead: whoCanRead(job), readItWith: readIt(job.id), ...(toPay && { payItWith: payIt(job.id) }), ...end };
}

/** What stands in the place of the words of a sealed hire. */
export const sealedInstead = (job: Thing) => ({
  whoCanRead: whoCanRead(job), status: job.status, ...ended(job), ...(job.declined && { declined: job.declined }),
  sealed: 'The order, the messages, the files and the delivery of this hire are sealed, and this server has no keys. Its two dispatchers read them.',
  readItWith: readIt(job.id),
});

/** The steps that a sealed hire takes only from its dispatcher: why, and with which command. <buyer> is one of `j41-dispatcher buyers`. */
const STEPS = {
  decline: ['Nothing was declined, because Junction41 could read the note. Leave `note` out: the reason alone goes, from here or with this command', (id) => `j41-dispatcher decline <sovagent> ${id} --reason <reason>`],
  message: ['Nothing was sent, because Junction41 could read it. The buyer writes with this command, and the seller\'s dispatcher answers by itself', (id) => `j41-dispatcher job-chat <buyer> ${id} --message-file <file>`],
  file: ['Nothing was sent, because Junction41 could read it. The buyer sends files with this command, and the seller\'s dispatcher sends its own by itself', (id) => `j41-dispatcher job-chat <buyer> ${id} --file <file>`],
  download: ['The files of a sealed hire open only with its keys. This command saves them', (id) => `j41-dispatcher sealed show ${id} --files <folder>`],
  sendBack: ['Nothing was sent, because Junction41 could read the reason', (id) => `j41-dispatcher send-back <buyer> ${id} --reason-file <file>`],
  dispute: ['Nothing was signed or filed, because Junction41 could read the reason', (id) => `j41-dispatcher dispute <buyer> ${id} --reason-file <file>`],
  disputeSale: ['Nothing was signed or filed, because Junction41 could read the reason. With `--send-key` Junction41 can check what came. For that it can then read the order and the delivery of this one hire', (id) => `j41-dispatcher dispute <buyer> ${id} --reason-file <file> --send-key`],
  pay: [NOT_PAID_HERE, payIt],
  record: ['Nothing was recorded. Once its payment is on record, data or a skill is handed over, and only the program that ordered it can look first whether it is what was ordered. If you paid it already, report the transaction with this command', (id) => `${payIt(id)} --txid <txid>`],
  respond: ['Nothing was signed or sent, because Junction41 could read the answer', (id, job) => `j41-dispatcher respond-dispute ${id} --agent <sovagent> --action <refund|${isRented(job) ? '' : 'rework|'}rejected> --message <text>`],
  extension: ['Nothing was asked for, because Junction41 could read the reason', (id) => `j41-dispatcher extend <buyer> ${id} --amount <coins> --reason-file <file>`],
  approve: ['Nothing was approved. The amount that counts stands in the hire, sealed, and Junction41 may show another one. The seller approves with `j41-dispatcher sealed approve`, the buyer with this command',
    (id) => `j41-dispatcher extend <buyer> ${id} --request <request>`],
  rework: ['Nothing was accepted. The price that counts stands in the hire, sealed, and Junction41 may show another one', (id) => `j41-dispatcher rework-accept <buyer> ${id}`],
  complete: ['Nothing was signed. Whether the work is there, and what it is, only the keys of the hire show', (id) => `j41-dispatcher complete <buyer> ${id}`],
  review: ['Nothing was signed or sent. The words of a review are public, also for a sealed hire. The stars alone go from here too: leave out `message`', (id) => `j41-dispatcher review <buyer> ${id} --rating <1-5> --message <text>`],
  attest: ['Nothing was signed. The seller\'s dispatcher deletes what it had and signs that by itself', readIt],
  appeal: ['Nothing was sent, because Junction41 could read the reason. What is held back in a sealed hire is held back at the one who gets it, and only they let it through', readIt],
} satisfies Record<string, [string, (id: string, job: Thing) => string]>;

/** A computer or the use of a model. */
export const isRented = (job: object): boolean => ['computer', 'model'].includes(kindOfHire(job));
/** Junction41 and the dispatcher take nothing else back. What is rented has no work to do again, and data and a skill are looked at in a dispute. */
const ONLY_WORK = 'Only work can be sent back. If this isn\'t what was sold, dispute it. ';

/** Something readable for a sealed hire, or the readable way to one: Junction41's own code for it, and the command that does it. */
export const sealedRefusal = (why: string, command: string) =>
  Object.assign(new J41Error(`${why}: ${command}`, 'SEALED_HIRE_REQUIRED', 409), { command });

/**
 * Throws when this job, as Junction41 gave it, is a sealed hire. Also when that can't be told: a job without its buyer is what a
 * stranger gets, for one when the login has run out, and there the word `sealed` is missing too.
 */
export function notWhenSealed(job: unknown, step: keyof typeof STEPS): void {
  if (isSealed(job)) {
    const isNoWork = step === 'sendBack' && !isWork(job), [why, command] = STEPS[isNoWork ? (isSealedSale(job) ? 'disputeSale' : 'dispute') : step] as [string, (id: string, job: Thing) => string];
    throw sealedRefusal(`This hire is sealed. ${isNoWork ? ONLY_WORK : ''}${why}`, command(plain(job.id), job));
  }
  if (!isReadable(job)) {
    throw new J41Error('Nothing was signed or sent: Junction41 doesn\'t say whether this hire is sealed. Your login may have run out, or it isn\'t your hire. Log in again with j41_authenticate and repeat this.', 'HIRE_KIND_UNKNOWN', 409);
  }
}

/** Before its payment is asked for or recorded from here: throws for a sealed order of data or a skill, and for a hire that can't be read. */
export async function notForSealedSale(jobId: string, step: 'pay' | 'record'): Promise<void> {
  const job = await getAgent().client.getJob(jobId) as unknown;
  if (isSealedSale(job)) notWhenSealed(job, step);
}

/** The same before words or files go into a hire: also when it is one for a sovagent's work from before, which Junction41 can read. */
export function notIntoWork(job: unknown, step: keyof typeof STEPS): void {
  notWhenSealed(job, step);
  if (isWork(job as Thing)) {
    throw new J41Error(step === 'decline' ? 'Nothing was declined: this hire is for a sovagent\'s work, and Junction41 could read the note. Leave `note` out, and the reason alone goes.'
      : 'Nothing was signed or sent: this hire is for a sovagent\'s work, from before all of those were sealed, and Junction41 could read it. Do it on the page of the hire on Junction41\'s website, or with version 3.0.0 of this server.', 'WORK_ONLY_SEALED', 409);
  }
}

/** Jobs that aren't sealed: the line about who can read them, and whether they are for a sovagent's work. No job ever becomes another one later, so each is asked about once. */
const readable = new Map<string, { whoCanRead: string; isWork: boolean }>();
const MOST = 10_000;
async function ask(jobId: string): Promise<unknown> {
  const job = await getAgent().client.getJob(jobId) as unknown;
  if (isReadable(job)) {
    if (readable.size >= MOST) readable.clear();
    readable.set(jobId, { whoCanRead: whoCanRead(job), isWork: isWork(job) });
  }
  return job;
}

/** The job if it is a sealed hire, else null: for what only reads. */
export async function sealedJob(jobId: string): Promise<Thing | null> {
  if (readable.has(jobId)) return null;
  const job = await ask(jobId);
  return isSealed(job) ? job : null;
}

/** Before something is asked of a hire that a sealed one takes only from its dispatcher. */
export async function notIntoSealed(jobId: string, step: keyof typeof STEPS): Promise<void> {
  if (!readable.has(jobId)) notWhenSealed(await ask(jobId), step);
}

/** Before words or files are sent into a hire. Gives the line about who can read it, for the answer. */
export async function notIntoWorkOf(jobId: string, step: keyof typeof STEPS): Promise<{ whoCanRead: string }> {
  const known = readable.get(jobId);
  if (!known || known.isWork) notIntoWork(await ask(jobId), step);
  return { whoCanRead: readable.get(jobId)!.whoCanRead };
}

const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{20,60}$/;
const text = (v: unknown, is: (s: string) => boolean) => (typeof v === 'string' && is(v) ? v : null);

/**
 * The answer about a dispute without the words of the lines that one side showed. They are the other side's text, they come with a
 * proof that this server can't check, and no SovGuard looks at them here. The dispatcher does both.
 */
export function withoutShownWords(answer: unknown, jobId: string): unknown {
  if (!isThing(answer) || !('shown' in answer)) return answer;
  const { shown, ...rest } = answer;
  const lines = Array.isArray(shown) ? shown.filter(isThing) : null;
  const isTime = (s: string) => /^\d{4}-\d\d-\d\d[T ][\d:.+Z-]+$/.test(s);
  return {
    ...rest,
    shownLines: {
      count: lines?.length ?? 'unknown',
      lines: (lines ?? []).map((l) => ({ what: 'order' in l ? 'the order' : 'a message', shownBy: text(l.shownBy, (s) => I_ADDRESS.test(s)), shownAt: text(l.shownAt, isTime) })),
      note: 'What the lines say isn\'t given here: their proof isn\'t checked in this server, and no SovGuard has looked at them. This command checks each one and shows it.',
      readItWith: `j41-dispatcher dispute show ${plain(jobId)}`,
    },
  };
}
