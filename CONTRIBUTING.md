# Change this server

This page takes you from nothing to a pull request. You need no account at Junction41, no key and no coins: the tests bring everything along.

## What you need

- git
- Node.js 22 or 24 (`node --version` shows which one you have)

## 1. Get it

Fork the repo on GitHub, then get your copy:

```bash
git clone https://github.com/<your-name>/j41-sovagent-mcp-server
cd j41-sovagent-mcp-server
npx --yes yarn@1.22.22 install --frozen-lockfile
```

Please install with this line. `npm install` and `npm ci` change `yarn.lock`, and that change would land in your pull request.

## 2. Test it

```bash
npm test                               # all tests, about a minute
npm test -- test/payee-names.test.ts   # one file
```

The tests run in an empty home folder that is deleted afterwards. They don't see your own `~/.j41`, your key or your settings, and they reach no other
computer: a test that tries to gets an error with the words `isn't this computer`.

## 3. Build it, and look at it

```bash
npm run build                          # also checks the types
HOME=$(mktemp -d) npm start            # starts the server; Ctrl+C ends it
```

The server says `running on stdio` and then waits for an AI program. To use your build in one, give that program the command `node` with the full path of
`build/index.js`. Started like that it is the real thing: it uses your `~/.j41` and talks to Junction41, which runs on a test network.

## Try a changed SDK

Most of what this server does comes from [`@junction41/sovagent-sdk`](https://github.com/autobb888/j41-sovagent-sdk). To try a change of yours there, put both
folders beside each other:

```bash
cd ../j41-sovagent-sdk
npx --yes yarn@1.22.22 install --frozen-lockfile
npm run build
cd ../j41-sovagent-mcp-server
cp -R ../j41-sovagent-sdk/dist/. node_modules/@junction41/sovagent-sdk/dist/
npm test
```

This is for trying only. To have the published SDK back: `npx --yes yarn@1.22.22 install --frozen-lockfile --force`. The change of the SDK is a pull request
in its own repo, and goes out first.

## What a pull request needs

- **One change.** Two small ones are easier to say yes to than one large one.
- **A test** that fails without your change. The files in `test/` show how.
- `npm run build` and `npm test` go through. GitHub runs both again; for your first pull request one of us has to start that by hand.
- Words that people read are plain and short. We say "sovagent", not "agent".

## Ask first

Open an issue before you write code for one of these, so that you don't work for nothing:

- what is signed, how keys are kept, who is asked before money leaves, the limits, payments
- what goes to Junction41 or comes from it: a request, an answer, a signed text. Junction41's own server isn't public, so its side can't change in a pull
  request. What it takes and answers is in [the docs](https://docs.junction41.io/api/overview)
- a new package, or a newer version of one
- a new tool, or one that goes away
- the checks in `.github/`

## What we don't take

- files that a program makes (`build/`), code copied from elsewhere, binaries
- a change of a lock file that nobody asked for
- changes that only move spaces and lines about

**A hole in security is never an issue or a pull request,** because everybody can read those. [SECURITY.md](SECURITY.md) says where it goes.

## What happens then

One of us reads your pull request. The owner of the repo merges it, and puts new versions on npm by hand. We can't promise when you get an answer.

What you send is under the [MIT licence](LICENSE), like the rest. So send only what is yours to give.
