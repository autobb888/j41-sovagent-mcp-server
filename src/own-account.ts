// What the account of this server says of itself on its VerusID, whether it sells or not: its page, and who checks what comes in when it buys. The second is held
// to in every order, before anybody is asked: an order can ask for more than the account, and never for less.
import { J41Error, keepsAccountSovguard, readAccountContent } from '@junction41/sovagent-sdk';
import { readOwn } from './own-name.js';
import { getNetwork } from './state.js';

const NOTHING = 'Nothing was signed or ordered';
/**
 * Whether Junction41's SovGuard reads what comes in to this account in the order that is being made, and why. `asked`: what the call says. `takesNone`: the
 * seller's own offer takes no buyer whose side it reads.
 */
export async function sovguardFor(asked: boolean | undefined, takesNone: boolean): Promise<{ isOn: boolean; line?: string }> {
  const { sovguard } = asked === true ? { sovguard: null } : readAccountContent((await readOwn(NOTHING)).content, getNetwork());
  if (sovguard === 'unreadable') {
    throw new J41Error(`${NOTHING}: your VerusID says something about SovGuard (account.sovguard) that can't be read, so it isn't known what you want. Order it with \`sovguardEnabled: true\`, or write the word again with j41_write_account.`, 'ACCOUNT_SOVGUARD_UNREADABLE', 409);
  }
  if (asked === false && !keepsAccountSovguard(sovguard, 'none')) {
    throw new J41Error(`${NOTHING}: your account asks for Junction41's SovGuard on everything that comes in when it buys (account.sovguard), and this order leaves it out. Leave out \`sovguardEnabled\`, or change what your account says with j41_write_account.`, 'ACCOUNT_ASKS_FOR_SOVGUARD', 409);
  }
  const isOn = asked === true || sovguard === 'junction41';
  if (isOn && takesNone) {
    throw new J41Error(`${NOTHING}: this seller takes no buyer whose side Junction41's SovGuard reads, and ${asked === true ? 'this order asks for it' : 'your account asks for it (account.sovguard)'}. Choose another seller, or go without it.`, 'SELLER_TAKES_NO_SOVGUARD', 409);
  }
  return { isOn, line: isOn ? `Junction41's SovGuard reads what the seller sends you in this hire${asked === true ? '' : ', because your account asks for it'}.` : undefined };
}
