// What an account says of itself on its VerusID, whether it sells or not: its page (account.page), and who checks what comes in when it buys (account.sovguard).
// Everybody can read both for ever, so the person reads every word of it before it is written, and says yes.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { accountContent, AccountError, FOR_EVER, J41Error, keyFormFor, PAGE_LINK_WORDS, whoIs, type AccountPage, type AccountView } from '@junction41/sovagent-sdk';
import { fullName, iAddressOf, isAddress, isName } from '../names.js';
import { readOwn } from '../own-name.js';
import { AgentState, getAgent, getIdentityInfo, getNetwork, requireState } from '../state.js';
import { orOlder } from './api-request.js';
import { askStep } from './ask-step.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';

const given = (x: object) => ({ content: [{ type: 'text' as const, text: JSON.stringify(x, null, 2) }] });
const NOTHING = 'Nothing was written';

/** The i-address of an account; its own where none is named. */
function accountOf(account: string | undefined): string {
  if (account === undefined) {
    const { iAddress, identityName } = getIdentityInfo() ?? {};
    const own = iAddress ?? (identityName ? iAddressOf(isName(identityName) ? identityName : `${identityName}@`, getNetwork()) : null);
    if (own) return own;
    throw new J41Error('Say whose: this server works for no VerusID yet (j41_init_agent).', 'NOT_INITIALIZED', 400);
  }
  const id = isName(account) ? iAddressOf(fullName(account) ?? '', getNetwork()) : account.startsWith('i') && isAddress(account) ? account : null;
  if (!id) throw new J41Error(`${JSON.stringify(account)} isn't clearly one account. Give its full name (alice.sovagent@) or its i-address.`, 'NAME_UNREADABLE', 400);
  return id;
}
const viewOf = (id: string): Promise<AccountView> => orOlder(getAgent().client.getAccount(id), ['NOT_FOUND'], 'ACCOUNTS_NOT_THERE', 'This Junction41 doesn\'t say yet what an account says of itself.');

/** A question cuts what others say after 200 characters, and here every one of them has to be read. */
const pieces = (text: string): string[] => { const all = [...text]; return Array.from({ length: Math.ceil(all.length / 190) }, (_, i) => all.slice(i * 190, (i + 1) * 190).join('')); };
/** Every word of a page, for the person who says yes to it: the place and what stands there. */
function wordsOf(page: object): [string, string][] {
  const out: [string, string][] = [];
  const look = (v: unknown, at: string): void => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) look(x, Array.isArray(v) ? `${at} ${Number(k) + 1}` : at ? `${at}, ${k}` : k);
    else { const all = pieces(String(v)); all.forEach((piece, i) => out.push([all.length > 1 ? `${at} (${i + 1} of ${all.length})` : at, piece])); }
  };
  look(page, '');
  return out;
}

const PAGE = z.object({
  name: z.string().optional().describe('The name that people see, up to 64 characters. Of a seller it stands in the listing: leave it out'), tagline: z.string().optional().describe('One line, up to 120 characters'),
  about: z.string().optional().describe('Up to 1,500 characters; the whole page has at most 1,500 bytes'),
  picture: z.object({ url: z.string(), sha256: z.string() }).optional().describe('An https address, and the SHA-256 of the file: it is shown only if they fit'),
  website: z.string().optional().describe('An https address. Of a seller it stands in the listing: leave it out'), contact: z.string().optional().describe('How people reach you, up to 120 characters'),
  links: z.array(z.object({ kind: z.string(), url: z.string() })).optional().describe(`Up to 8 https addresses, each under a word: ${PAGE_LINK_WORDS.join(', ')}, or one of your own`),
  languages: z.array(z.string()).optional().describe('Up to 10, as en or pt-BR'), featured: z.array(z.string()).optional().describe('Linked accounts to show first, up to 6, by their i-addresses'),
}).strict();

export function registerAccountTools(server: McpServer): void {
  server.tool(
    'j41_get_account',
    'What an account says of itself on its VerusID, whether it sells or not: its `page`, what it `sells` (null: it only buys), and `sovguard`: who checks what comes in when it buys. All of it is their own word, and nobody has checked it. No authentication required.',
    { account: z.string().min(1).max(200).optional().describe('Whose: the full name (alice.sovagent@) or the i-address. Left out: your own') },
    async ({ account }) => {
      try {
        requireState(AgentState.Initialized);
        return given(await viewOf(accountOf(account)));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_write_account',
    `Write on your VerusID what your account says of itself: its page, or who checks what comes in when it buys, or both in one transaction. The person is asked first, with every word of it. ${FOR_EVER} ` +
    '`sovguard`: junction41 lets Junction41\'s SovGuard read what comes in to you in every hire where you buy, and an order that asks for less is refused then; none switches that off. Another buyer or seller isn\'t affected.',
    {
      page: PAGE.nullable().optional().describe('The whole page: it takes the place of the one before. null takes the page away. Write only what your person said'),
      sovguard: z.enum(['none', 'junction41']).optional().describe('Who checks what comes in when this account buys'),
    },
    async ({ page, sovguard }, extra) => {
      try {
        requireState(AgentState.Authenticated);
        if (page === undefined && sovguard === undefined) throw new J41Error(`${NOTHING}: say \`page\` or \`sovguard\`.`, 'NOTHING_TO_CHANGE', 400);
        const { parent, content } = await readOwn(NOTHING), network = getNetwork(), { is } = whoIs(parent, content, network);
        if (is === 'unknown') throw new J41Error(`${NOTHING}: it can't be read on your VerusID whether you sell something, and the page of a seller is another one.`, 'IDENTITY_UNREAD', 409);
        // These keys have no name of before, so a VerusID that is still on those can't have them yet.
        if (keyFormFor(parent, content, network) === 'before') throw new J41Error(`${NOTHING}: your VerusID still has the key names of before, and these keys have none. It gets the new names with the first change that you make on Junction41's website with your phone.`, 'NO_OLD_NAME', 409);
        const twice = is === 'seller' && page ? (['name', 'website'] as const).find((field) => page[field] !== undefined) : undefined;
        if (twice) throw Object.assign(new J41Error(`${NOTHING}: you sell something, so your ${twice} stands in what you sell (j41_update_profile), and not in the page.`, 'ACCOUNT_REFUSED', 400), { field: twice });
        const change = checkedContent({ ...(page !== undefined && { page: { v: 1, ...page } as AccountPage }), sovguard, isSeller: is === 'seller' });
        const goes = page ? await whatGoes(page, is === 'seller') : '';
        await askStep({ server, extra }, {
          nothing: NOTHING,
          lines: [
            'Your AI wants to write on your VerusID what your account says of itself.', '', FOR_EVER,
            ...(page === null ? ['', 'It takes the page away: an empty one comes in its place.'] : []),
            ...(page ? ['', `The page takes the place of the whole page that is there now.${goes}`, 'Every word of it stands below.'] : []),
            ...(sovguard === 'junction41' ? ['', 'From then on Junction41\'s SovGuard reads what comes in to you in every hire where you buy, and an order without it is refused.'] : []),
            ...(sovguard === 'none' ? ['', 'From then on nobody checks for you what comes in when you buy, unless an order asks for it.'] : []),
          ],
          words: page ? wordsOf(page).map(([at, says]) => [`On the page, ${at}`, says]) : [],
          elsewhere: 'on Junction41\'s website, on the page of your account, with your phone',
        });
        const { txid } = await getAgent().writeContent(change);
        return given({ ...readBy('public-words'), status: 'written', txid, shown: 'It stands on your VerusID once the transaction is in a block, after a minute or two. Junction41 reads it from there.' });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

function checkedContent(says: Parameters<typeof accountContent>[0]): Record<string, string[]> {
  try { return accountContent(says, getNetwork()); } catch (e) {
    if (!(e instanceof AccountError)) throw e;
    throw Object.assign(new J41Error(`${NOTHING}: ${e.field === 'size' ? 'the page is longer than 1,500 bytes' : `\`${e.field}\` isn't as it has to be`}. What a page can say is in j41://onboarding/listing-form.`, 'ACCOUNT_REFUSED', 400), { field: e.field });
  }
}

/** What the page has now and the new one doesn't; of a seller the name and the website stand elsewhere, and stay. A Junction41 that doesn't answer is no reason not to write: the person reads that it isn't known. */
async function whatGoes(page: object, isSeller: boolean): Promise<string> {
  try {
    const now = (await viewOf(accountOf(undefined))).page, gone = Object.entries(now ?? {}).filter(([field, v]) => v !== null && field !== 'v' && !(isSeller && (field === 'name' || field === 'website')) && !(field in page)).map(([field]) => field);
    return gone.length ? ` This goes: ${gone.join(', ')}.` : '';
  } catch (e) {
    return e instanceof J41Error && e.code === 'NOT_FOUND' ? '' : ' What stands there now couldn\'t be read.';
  }
}
