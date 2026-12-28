// The person, and the program that asks them, for the tests that call the handlers of the tools themselves. The question over the real
// protocol is in test/ask-person.test.ts.
/** `server` goes into the made-up McpServer. `can`: the program can ask. `yes`: what the person says. `asked`: every question. */
export const person = (can = true) => {
  const p = {
    can, yes: true, asked: [] as string[],
    server: {
      getClientCapabilities: () => (p.can ? { elicitation: { form: {} } } : {}),
      elicitInput: async ({ message }: { message: string }) => { p.asked.push(message); return p.yes ? { action: 'accept', content: { yes: true } } : { action: 'decline' }; },
    },
  };
  return p;
};

/** What Junction41 is asked for a question: the name of the listing, and whether an i-address exists. */
export function lookedUp(url: string): Response | undefined {
  const path = new URL(url).pathname;
  const id = /^\/v1\/identity\/(i[1-9A-HJ-NP-Za-km-z]{33})\/keys$/.exec(path)?.[1];
  const data = id ? { iaddress: id, name: null } : /^\/v1\/services\/[^/]+$/.test(path) ? { id: 's1', name: 'A listing', serviceType: 'gpu-rental' } : undefined;
  return data && new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
}
