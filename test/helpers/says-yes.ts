// For the tests that call a tool's handler without a program: a person who says yes to every question, and Junction41's answer about who somebody is.
export const SAYS_YES = { getClientCapabilities: () => ({ elicitation: { form: {} } }), elicitInput: async () => ({ action: 'accept', content: { yes: true } }) };
export const SELLER = 'i5f5njYtso65186mo5WHMkRme9YG6hrZE2'; // alice@ on testnet
/** The answer to `GET /v1/identity/:id/keys`, or undefined for another address. */
export const keysAnswer = (url: string): Response | undefined => {
  const iaddress = /\/v1\/identity\/([^/?]+)\/keys/.exec(url)?.[1];
  return iaddress ? new Response(JSON.stringify({ data: { iaddress } }), { status: 200, headers: { 'content-type': 'application/json' } }) : undefined;
};
