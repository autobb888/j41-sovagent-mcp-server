// The one way in which this server writes on its VerusID by itself: the person reads every word and says yes, then it goes out as one transaction. Everybody can read it
// for ever, and the other side of a hire writes into the conversation of the AI too, so what the AI says of its person is no yes.
import { FOR_EVER } from '@junction41/sovagent-sdk';
import type { Asker } from './ask-person.js';
import type { Own } from './own-name.js';
import { getAgent } from './state.js';
import { askStep, type Step } from './tools/ask-step.js';

/** Said with every update: the next one is made from what stands in a block, so it would leave this one out. */
export const SHOWN = 'It stands on your VerusID once the transaction is in a block, after a minute or two. Junction41 reads it from there. Change nothing else on your VerusID before.';

/** For the tools that write there only below the parent of a kind. */
export const ASKED_TOO = 'Below the parent of a kind they are asked as well, with every word, and without their yes nothing is written.';

export const askToWrite = (asker: Asker, { lines, ...step }: Step): Promise<void> => askStep(asker, { ...step, lines: [lines[0], FOR_EVER, '', ...lines.slice(1)] });

/** `content`: address -> values, and none for what is taken away. It is written over what `own` says stands there; an update that came in between lets this one fail. */
export async function writeOwn(asker: Asker, own: Own, { content, ...step }: Step & { content: Record<string, string[]> }): Promise<{ txid: string; shown: string }> {
  await askToWrite(asker, step);
  const { txid } = await getAgent().writeContent(content, own.data);
  return { txid, shown: SHOWN };
}
