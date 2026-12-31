// The one way in which this server writes on its VerusID by itself: the person reads every word and says yes, then it goes out as one transaction. Everybody can read it
// for ever, and the other side of a hire writes into the conversation of the AI too, so what the AI says of its person is no yes.
import { FOR_EVER, J41Error } from '@junction41/sovagent-sdk';
import type { Asker } from './ask-person.js';
import type { Own } from './own-name.js';
import { getAgent } from './state.js';
import { askStep, type Step } from './tools/ask-step.js';

/** Said with every update: the next one is made from what stands in a block, so it would leave this one out. */
export const SHOWN = 'It stands on your VerusID once the transaction is in a block, after a minute or two. Junction41 reads it from there. Change nothing else on your VerusID before.';

/** For the tools that write there only below the parent of a kind. */
export const ASKED_TOO = 'Below the parent of a kind they are asked as well, with every word, and without their yes nothing is written.';

export const askToWrite = (asker: Asker, { lines, ...step }: Step): Promise<void> => askStep(asker, { ...step, lines: [lines[0], FOR_EVER, '', ...lines.slice(1)] });

/** What a node says of a transaction that spends what another one has spent: inputs-spent while that one waits, inputs-missing once it is in a block. It can also give no reason; -27 is one that is in a block already. */
const SPENT = /inputs-spent|inputs-missing|missingorspent|already spent|missing ?inputs|conflict|^(?!-27)[\s\d-]*$/i;

/**
 * One transaction, made from what `own` says stands there. An update that came in between has spent that, so then this one fails and can't write over it.
 * `not`: what the answer begins with then.
 */
export async function send(own: Own, content: Record<string, string[]>, not: string): Promise<{ txid: string }> {
  try { return await getAgent().writeContent(content, own.data); } catch (e) {
    const { code, detail } = e as { code?: unknown; detail?: unknown };
    if (code !== 'TX_REJECTED' || !SPENT.test(String(detail ?? ''))) throw e;
    const why = `${not}: your VerusID was changed while you were asked, or what was written last isn't in a block yet. Wait a minute or two, and call this again: it starts from what stands there then.`;
    throw Object.assign(new J41Error(why, 'CHANGED_MEANWHILE', 409), { detail });
  }
}

/** `content`: address -> values, and none for what is taken away. */
export async function writeOwn(asker: Asker, own: Own, { content, ...step }: Step & { content: Record<string, string[]> }): Promise<{ txid: string; shown: string }> {
  await askToWrite(asker, step);
  const { txid } = await send(own, content, step.nothing);
  return { txid, shown: SHOWN };
}
