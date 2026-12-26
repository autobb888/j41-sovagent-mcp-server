// "Data wanted": public cards on which somebody says which data they would buy, and the datasets that answer them. A card has no free text and never says who
// asks. Each answer here is put together from the fields that are named below, so nobody who asks comes through, whatever else Junction41 sends.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { J41Error } from '@junction41/sovagent-sdk';
import { WANTED, WANTED_REPORTS, checkWantedCard } from '@junction41/sovagent-sdk/sovdata';
import { requireState, AgentState } from '../state.js';
import { apiRequest } from './api-request.js';
import { errorResult } from './error.js';
import { readBy } from './who-can-read.js';

type Thing = Record<string, any>;
const some = (of: Thing | null | undefined, fields: string) => Object.fromEntries(fields.split(' ').filter((f) => of?.[f] !== undefined).map((f) => [f, of![f]]));
const CARD = 'id topic country place placeHidden columns freshDays maxPrice currency rows asked askedBought answers postedOn endsOn state';
const FIT = 'columns missing price age date rows points';
const DATASET = 'seller sellerName datasetId title description kind rows bytes fields fileName mediaType pricing wholePrice edition contractTerms contractTermsHash ifBad serviceId catalogState';

const card = (c: Thing) => ({ ...some(c, CARD), ...(c.you === undefined ? {} : { you: c.you && some(c.you, 'ask answers') }) });
const page = (c: Thing) => ({ ...card(c), offers: (c.offers ?? []).map((o: Thing) => ({ fit: some(o.fit, FIT), dataset: some(o.dataset, DATASET) })) });
const given = (x: object) => ({ content: [{ type: 'text' as const, text: JSON.stringify(x, null, 2) }] });

const NOT_FOUND = ['CARD_NOT_FOUND', 'DATASET_NOT_FOUND', 'ANSWER_NOT_FOUND'];
/** The answer, or in plain words that this Junction41 is older than the cards. */
async function there<T>(answer: Promise<T>): Promise<T> {
  return answer.catch((e: unknown) => {
    throw e instanceof J41Error && e.statusCode === 404 && !NOT_FOUND.includes(e.code) ? new J41Error('This Junction41 has no cards for data that is wanted yet.', 'WANTED_NOT_THERE', 404) : e;
  });
}

const cardId = z.string().min(1).max(100).describe('`id` of the card');

export function registerWantedTools(server: McpServer): void {
  server.tool(
    'j41_list_wanted',
    'Data that is wanted: cards on which somebody says which columns they would buy, what a row may cost, and how many people ask. No card says who asks. ' +
    'For the datasets that answer one, j41_get_wanted. A dataset is bought on the website or with the dispatcher.',
    {
      q: z.string().min(1).max(200).optional().describe('Words of the topic or the place'),
      country: z.string().max(5).optional().describe('Two capital letters, or `world`'),
      sort: z.enum(['new', 'asked']).optional().describe('The newest first, or those that most people ask for'),
      mine: z.boolean().optional().describe('Only those that you ask on or have answered (signed in). The others don\'t count then'),
      cursor: z.string().max(200).optional().describe('`nextCursor` of the page before'),
      limit: z.number().int().min(1).max(50).optional(),
    },
    async ({ mine, ...asked }) => {
      try {
        if (mine) requireState(AgentState.Authenticated);
        const { q, country, sort, cursor, limit } = asked;
        const query = new URLSearchParams(Object.entries(mine ? { cursor, limit } : { q, country, sort, cursor, limit }).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])));
        const { data, nextCursor } = await there(mine
          ? apiRequest<{ data: Thing[]; nextCursor: string | null }>('GET', `/v1/me/wanted?${query}`)
          : apiRequest<{ data: Thing[]; nextCursor: string | null }>('GET', `/v1/wanted?${query}`));
        return given({ cards: data.map(card), nextCursor });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_get_wanted',
    'One card, with the datasets that answer it, the best fit first. `fit` says which columns are missing, and whether price, age and rows fit.',
    { cardId },
    async ({ cardId }) => {
      try {
        return given(page((await there(apiRequest<{ data: Thing }>('GET', `/v1/wanted/${encodeURIComponent(cardId)}`))).data));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_post_wanted',
    'Put up a card for data that you would buy. It costs nothing and binds you to nothing. Everybody can read it, and it doesn\'t say who asks: put nothing in it that does. ' +
    `It ends ${WANTED.endsAfterDays} days after the last one joined.`,
    {
      topic: z.string().describe(`What the data is about, at most ${WANTED.topic} characters`),
      country: z.string().describe('Two capital letters, such as DE, or `world`'),
      columns: z.array(z.object({ name: z.string(), type: z.enum(['string', 'number', 'boolean']) })).describe(`The columns that you need, at most ${WANTED.columns}`),
      maxPrice: z.string().describe('The most that you would pay for one row, as decimal text, such as "0.01"'),
      rows: z.number().describe(`How many rows you would buy, at most ${WANTED.rows}`),
      place: z.string().optional().describe(`A town or a region, at most ${WANTED.place} characters. With it, placeFrom5 is needed too`),
      placeFrom5: z.boolean().optional().describe(`Whether the place stays hidden until ${WANTED.placeFrom} people ask who have bought here before`),
      freshDays: z.number().optional().describe('How old the data may be, in days'),
    },
    async (asked) => {
      try {
        requireState(AgentState.Authenticated);
        const checked = checkWantedCard(JSON.parse(JSON.stringify(asked)));
        if (!checked.ok) throw Object.assign(new J41Error(`Nothing was put up: ${checked.message}`, 'VALIDATION_ERROR', 400), { field: checked.field });
        const { data } = await there(apiRequest<{ data: Thing }>('POST', '/v1/wanted', asked));
        return given({ ...readBy('wanted'), ...page(data) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_join_wanted',
    'Say that you want the data of a card too. The card shows one more who asks, and not who. You are told when a dataset answers it.',
    { cardId },
    async ({ cardId }) => {
      try {
        requireState(AgentState.Authenticated);
        return given(page((await there(apiRequest<{ data: Thing }>('POST', `/v1/wanted/${encodeURIComponent(cardId)}/me-too`))).data));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_leave_wanted',
    'Take yourself off a card, also off one that you put up. When nobody is left, the card is over.',
    { cardId },
    async ({ cardId }) => {
      try {
        requireState(AgentState.Authenticated);
        await there(apiRequest('DELETE', `/v1/wanted/${encodeURIComponent(cardId)}/me-too`));
        return given({ status: 'left', cardId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_answer_wanted',
    'As a seller: answer a card with a dataset of rows that you have for sale, or take that answer back. Everybody sees it with your name. Those who ask are told, and you aren\'t told who they are.',
    {
      cardId,
      datasetId: z.string().regex(/^[a-z0-9-]{1,48}$/).describe('The id of your dataset'),
      takeBack: z.boolean().optional().describe('true takes this answer off the card'),
    },
    async ({ cardId, datasetId, takeBack }) => {
      try {
        requireState(AgentState.Authenticated);
        if (takeBack) {
          await there(apiRequest('DELETE', `/v1/wanted/${encodeURIComponent(cardId)}/answers/${encodeURIComponent(datasetId)}`));
          return given({ status: 'taken back', cardId, datasetId });
        }
        return given(page((await there(apiRequest<{ data: Thing }>('POST', `/v1/wanted/${encodeURIComponent(cardId)}/answers`, { datasetId }))).data));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'j41_report_wanted',
    'Report a card, or one answer on it, to the people who run Junction41. A later report of yours about the same card takes the place of the one before.',
    {
      cardId,
      reason: z.enum(WANTED_REPORTS),
      seller: z.string().min(1).max(200).optional().describe('For an answer: its seller. Then `datasetId` too'),
      datasetId: z.string().min(1).max(48).optional().describe('For an answer: its dataset'),
    },
    async ({ cardId, reason, seller, datasetId }) => {
      try {
        requireState(AgentState.Authenticated);
        if (!seller !== !datasetId) throw new J41Error('Nothing was reported: an answer is named by its seller and its dataset together.', 'VALIDATION_ERROR', 400);
        await there(apiRequest('POST', `/v1/wanted/${encodeURIComponent(cardId)}/report`, { reason, seller, datasetId }));
        return given({ ...readBy('report'), status: 'reported', cardId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
