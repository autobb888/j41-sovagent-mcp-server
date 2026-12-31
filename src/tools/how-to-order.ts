/**
 * An order. Whatever is for sale here is ordered sealed, and this server has no keys for that. So it orders nothing: it says which command of the
 * dispatcher does, with what is known of it filled in.
 */
import type { J41Error, ReadersKind } from '@junction41/sovagent-sdk';
import { plain, sealedRefusal } from './sealed.js';
import { kindOfHire, readersOf } from './who-can-read.js';

type Kind = 'hire' | 'computer' | 'model' | 'data' | 'skill';
/** Why it goes only sealed, and what else to know before the command. */
const WHY: Record<Kind, [why: string, more?: string]> = {
  hire: ['The work of a sovagent is hired only sealed, so that Junction41 can\'t read it'],
  computer: ['A computer is rented only sealed, so that Junction41 can\'t read the order or the way into the computer'],
  model: ['A model is hired only sealed, so that Junction41 can\'t read the order or the key for it'],
  data: ['Data is bought only sealed, so that Junction41 doesn\'t get the order or the data',
    ' `--whole` buys all of it, and `--where <field:op:value>` in its place the rows that fit: j41_get_dataset has the fields, and what holds when the data is bad.'],
  skill: ['A skill is bought only sealed, so that Junction41 doesn\'t get the order or the skill', ' <skill> is its id: j41_list_skills has it, and j41_get_skill what it is.'],
};

/** A listing says its kind itself. Data and skills are the same kind of hire, and the VerusID of the seller says which of the two is sold there. */
const kindOf = (listing: object): Kind => {
  const kind = kindOfHire(listing);
  return kind === 'data' && (listing as { kind?: unknown }).kind === 'skill' ? 'skill' : kind === 'data' || kind === 'skill' || kind === 'computer' || kind === 'model' ? kind : 'hire';
};

/** What the caller gets in place of an order. `seller` is an i-address that was worked out here; nothing else goes into the command as it came. */
export function howToOrder(seller: string, listing: { price?: unknown; currency?: unknown }, { serviceId, amount, currency }: { serviceId: string; amount?: number; currency: string }): J41Error {
  const kind = kindOf(listing), [why, more = ''] = WHY[kind], priced = listing.currency === currency ? Number(listing.price) : NaN;
  const price = amount ?? (priced > 0 ? priced : '<amount>'), hire = `j41-dispatcher hire <buyer> ${seller} --service ${plain(serviceId, '<service>')}`;
  const command = kind === 'skill' ? `j41-dispatcher skill get ${seller} <skill>`
    : kind === 'data' ? `${hire} --dataset <dataset> --whole --pay`
      : `${hire} --amount ${price} --currency ${/^[\w.@-]{1,10}$/.test(currency) ? currency : '<currency>'} --description-file <file> --pay`;
  return sealedRefusal(`Nothing was signed or ordered. ${why}, and this server has no keys for that. Your dispatcher orders it${kind === 'skill' ? '' : '; <buyer> is one of `j41-dispatcher buyers`'}.${more} The command`, command);
}

const said = (kind: ReadersKind) => readersOf(kind).replace(/\.$/, '');
/** Who can read what is ordered with that command, before it is ordered. */
export const WHO_READS_AN_ORDER = `Who can read what is ordered so? Work, a computer, a model: ${said('sealed-hire')}. Data: ${said('sealed-data')}. A skill: ${said('sealed-skill')}`;
