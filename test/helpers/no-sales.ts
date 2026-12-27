/** The list of your sales, empty: it is looked at before a payment that is for no hire, for a refund that may be paid already. */
export const noSales = (url: string): Response | undefined => (new URL(url).pathname === '/v1/me/jobs'
  ? new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } }) : undefined);
