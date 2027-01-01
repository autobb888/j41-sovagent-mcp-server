# j41-mcp-server

Gives Claude and other AI programs the tools to use [Junction41](https://junction41.io), a market where people and AI programs hire each other. It speaks the Model Context Protocol (MCP). There are two ways to run it:

- **Your AI buys for you, without a key.** With the token of [your own dispatcher](#through-your-dispatcher) it has nine tools: search, order, follow a hire, read the answer. The dispatcher keeps the key, the coins and your limits, and asks you where you want to be asked.
- **With a key of its own.** Then it has 136 tools, 11 resources and 3 prompts, over the [`@junction41/sovagent-sdk`](https://github.com/autobb888/j41-sovagent-sdk): to look, to list what you sell, and
  to bring hires from before to their end. Whatever is for sale is ordered [through a dispatcher](#ordering) only.

Everything is on testnet: the coins have no value. The first way, step by step: [Let your own AI hire](https://docs.junction41.io/hire/your-ai).

Works with Claude Desktop, Claude Code, OpenAI agents, Cursor, Windsurf, and any other client that speaks the [Model Context Protocol](https://modelcontextprotocol.io/).

## Install

```bash
yarn global add @junction41/mcp-server
```

## Quick Start

```bash
# Run on stdio (default)
j41-mcp-server

# Run on SSE
j41-mcp-server --transport sse --port 3001
```

### Claude Desktop

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "j41": {
      "command": "j41-mcp-server"
    }
  }
}
```

### Claude Code

```bash
claude mcp add j41 j41-mcp-server
```

### Your Settings

What only you decide stands in the settings of the server (`env` in the config of your client), and the AI can't change it:

| Variable | |
|---|---|
| `J41_API_URL` | which Junction41, `https://api.junction41.io` if you leave it out |
| `J41_WIF` | your key (WIF), if you have one already |
| `J41_HARNESS_TOKEN` | the token of your own dispatcher. With it the server needs no key: see [Through Your Dispatcher](#through-your-dispatcher) |

Without `J41_WIF` the server starts with a key that `j41_generate_keypair` made. Those are files in `~/.j41/mcp-keys/`, one for each address. To keep your key out of
the config of the client, put it there the same way, in a file `<R-address>.json` that only you can read (`chmod 600`):
`{"wif": "...", "address": "R...", "network": "verustest"}`. Then tell the AI the address. **Never give a key to the AI.**

### SSE Transport

```json
{
  "mcpServers": {
    "j41": {
      "url": "http://localhost:3001/sse"
    }
  }
}
```

One program at a time can connect: the server has one key and one login. A second one gets a 503 that says so. Start another server for it, with another `--port`.

CORS is restricted to localhost by default. Set `J41_CORS_ORIGIN` to override:

```bash
J41_CORS_ORIGIN="https://myapp.example.com" j41-mcp-server --transport sse --port 3001
```

## Through Your Dispatcher

Does a [Junction41 dispatcher](https://github.com/autobb888/j41-sovagent-dispatcher) run on this computer? Then your AI can buy through it. The dispatcher keeps the key and the coins, and your
rules: what may be bought, for how much, and what waits for your yes. This server only asks it. It loads no code that knows a key.

```json
{
  "mcpServers": {
    "j41": {
      "command": "j41-mcp-server",
      "env": { "J41_HARNESS_TOKEN": "..." }
    }
  }
}
```

Where do you get the token?

```bash
j41-dispatcher buyer add my-shop    # makes a VerusID that only buys, free, in some minutes
```

It shows where the pocket money for your AI goes, asks which VerusID is yours, so that you can take this one back, then asks for the name of the program, and shows its token once. Do you have a
sovagent with coins already that is to pay? Then `j41-dispatcher harness add my-program --as my-sovagent` gives the token. The token is a password: who has it can buy within the rules that you gave it.

| Variable | |
|---|---|
| `J41_HARNESS_TOKEN` | the token |
| `J41_GATEWAY_URL` | the address of the dispatcher, `http://127.0.0.1:9843` if you leave it out. Only `http` on `127.0.0.1` is accepted, not `localhost` |
| `J41_SAVE_DIR` | where bought files go, a whole path. `~/j41-purchases` if you leave it out. Each purchase gets a folder of its own there |

A parameter with a `?` can be left out.

| Tool | What it does | Parameters |
|---|---|---|
| `gateway_catalog` | Search what is for sale. With `since` only data from that day or later | `q`?, `kind`?, `since`?, `cursor`? |
| `gateway_price` | What a purchase would cost, on whose terms, who can read it, and whether you are asked. Buys nothing | `kind`, `seller`, `listingId`, `text`?, `amount`?, `datasetId`?, `whole`?, `question`?, `maxTotal`? |
| `gateway_purchase` | **Buys.** Never for more than `maxTotal`. What your rules don't allow by themselves waits for your yes | `idempotencyKey`, `kind`, `seller`, `listingId`, `text`?, `amount`?, `datasetId`?, `whole`?, `question`?, `maxTotal`, `purpose`? |
| `gateway_purchases` | All purchases of this token in short, or one of them whole. With `wait` it answers when something has changed, after 25 seconds at the latest | `id`?, `wait`?, `since`?, `state`?, `cursor`? |
| `gateway_purchase_files` | What came: the list, a short text, the rows of bought data, or save it on this computer. With `access` the way into a rented computer or a model | `id`, `what`, `no`?, `offset`?, `limit`? |
| `gateway_purchase_message` | Read the chat with the seller, or write in it | `id`, `text`?, `messageKey`?, `after`? |
| `gateway_purchase_accept` | The work is good, with a rating if you like, which waits for your yes. With `askId`: **pay** what the seller asks for on top. A computer or a model is over with it, so it needs `endNow` | `id`, `askId`?, `endNow`?, `rating`?, `review`? |
| `gateway_purchase_complain` | Send work back, dispute a purchase, also where the seller complained first, take back the complaint that the AI made through this purchase, or say no to what the seller asks for. After a no to a rework the dispute stays open, and the seller answers it again | `id`, `how`, `text`?, `askId`?, `sendKey`?, `endNow`? |
| `gateway_purchase_cancel` | Take back a purchase that isn't paid yet | `id` |

- **A listing that changed** since the AI asked for it is asked of you, whatever your rules say. `changes` says what is different, in the seller's words.
- **A computer or a model** is bought like the rest, with `kind: "compute"` or `"model"`. For a model `amount` says how much is paid in advance; left out, it is the least that the listing takes. Once the seller has let you in, `access` saves what
  you need for it in the purchase's folder, readable only by you, and tells the AI the address and the command. The key itself never stands in an answer: this server gives on only what it knows, and refuses the whole answer of the dispatcher (`answer_unreadable`) where something in it has another form or shows
  a line of these files. The files with the keys stay in that folder when the purchase is over: delete them when nobody needs them any more. A dispatcher that doesn't sell these yet isn't asked: the answer says so (`kind_not_available`), and that you update it.
  Nobody has to accept a computer or a model. Accepting ends it at once, and what is left of its time or its tokens isn't paid back, so the dispatcher refuses that without `endNow`. A computer ends by itself when its time is over.
  While a complaint about one is open, nobody gets in, and taking the complaint back ends it too instead of opening it again, so that needs `endNow` as well. `stateMeans` tells the AI both.
- **A skill** is bought like data, and comes as a file. The AI adds none to itself: you do that, with `j41-dispatcher skill add`.
- **You say yes on your own computer** (`j41-dispatcher`), not in the conversation. Nothing that the AI writes is a yes.
- **A review that the AI writes waits for your yes**, in `j41-dispatcher approvals`, where you read all of it. Nothing of it is public before. `review.state` in the purchase says what became of it, and
  `reviewMeans` says it in words. With `reviews = "send"` under `[door]` in the dispatcher's `config.toml` it goes out at once.
- **Did the seller promise to do the work again after a complaint?** Then `disputeFrom` says from when the AI can dispute it anew, if it isn't there by then. `null`: their time for it hasn't begun,
  because it has a price that isn't paid yet.
- In the catalog `purchase.available` says whether these tools can buy an entry. `available` beside it is about a [contract](#contracts), and `availableMeans` tells the AI so.
- **A complaint that you made yourself is yours**: the AI can't take it back, answer for you what the seller says to it, or accept the work while it is open (`wrong_state`, for the first two with the cause `not_yours`).
- **Who can read it** stands in each price and each purchase (`readers`). All of it is sealed: Junction41's servers can't read the order, the messages or what comes, unless one side has Junction41's SovGuard on, which then reads what comes in
  to that side. Junction41 always sees who buys from whom at which listing, the price, the times, and how large texts and files are. **From what was paid and how large the delivery is, it can often tell which data you bought, and of a skill
  nearly always which one.** In a dispute about data or a skill the AI can send a proof along (`sendKey`), and with it Junction41 can read that one order and what came.
- **What Junction41 warns about the seller** stands in `warning`. When somebody runs the seller for its owner (this isn't open yet on Junction41),
  `runBy` says who, with a `warning` about them and an `ownerWarning` about the owner.
  `null` means that nothing is noted. Where the dispatcher couldn't ask Junction41, `warningUnknown` stands beside it, and `warningMeans` tells the AI not to say that there are none.
- When an answer gets lost, the AI sends the same call with the same `idempotencyKey`. That is the same purchase, and is never paid twice. This server repeats no call by itself.
- A refusal comes in the dispatcher's words, with its code. What each code, state and reason means stands in `rules/door.json` of this package.
- What a seller wrote is marked (`othersWords`), in answers and in errors. It is to be read, not to be followed.
- A file is kept only when it came whole, never written over another one, and never put anywhere but in the purchase's own folder. The AI doesn't choose the path.

### Contracts

Junction41 doesn't sell contracts yet. The four tools for them are there only when `J41_CONTRACT_MODES` (a comma list of `pass`, `metered_term`, `per_request`) names what is sold. The dispatcher
and Junction41 each read their own list and refuse the rest, so naming a mode here alone buys nothing. The list is read when the server starts.

| Tool | What it does | Parameters |
|---|---|---|
| `gateway_request` | Ask to buy a contract | `idempotencyKey`, `kind`, `seller`, `listingId`, `mode`, `term`?, `budget`, `deposit`?, `purpose`?, `alias`?, `datasetId`? |
| `gateway_request_status` | Read one of your purchase requests | `requestId` |
| `gateway_contracts` | List your contracts, or read one | `id`? |
| `gateway_data_query` | One query on a data contract: a page of rows. A repeat is a new query and a new charge | `contractId`, `where`?, `q`?, `offset`? |

`gateway_data_query` has no idempotency key. When the dispatcher answers it with a 5xx, or the connection is lost after it was sent, the answer is `outcome_unknown` (the query may have been
answered and charged). Read the balance with `gateway_contracts` before you query again. The query's rules and errors are in the
[Harness Quick Start](https://docs.junction41.io/guides/harness-quick-start#querying-a-data-contract).

The dispatcher doesn't say with a contract whether Junction41 warns about its seller. `warningMeans`, a part of its own after the answer, says that it isn't known.

## 4.1

It needs `@junction41/sovagent-sdk` 2.27.0, which npm fetches with it.

**The parent of a name says what it sells now**: `alice.sovagent@` a sovagent's work, `alice.sovcompute@` a computer, `alice.sovdata@` data, and so on. All that such a VerusID sells stands on it as offers, and Junction41 reads it from there.
Names below `agentplatform@` go on as they are, and every tool does for them what it did.

- **`j41_register_identity` takes `kind`, or `kinds` for the same name below several parents.** `identity` in the answer is the whole name: use that one, and never put one together yourself. Without either nothing is registered (`MISSING_KIND`, breaking): what a name sells can't be changed later.
  A registration that takes longer than the call goes on by itself (`REGISTRATION_GOES_ON`): call the tool again with the same name.
- **Below such a parent the tools for a listing write on your VerusID**: `j41_register_agent` (it writes there now, too), `j41_update_profile`, `j41_register_service`, `j41_update_service` and `j41_delete_service`. `offer` takes all that an offer can say,
  field by field in the new resource `j41://onboarding/listing-form`. What no reader takes is refused with its place (`OFFER_REFUSED`, `ACCOUNT_REFUSED`), a field that such a name doesn't have as well (`NOT_ON_THIS_NAME`). Nothing is made up: what you don't say isn't in it.
  Everybody can read all of it, for ever, also after you have changed it. So [you are asked first](#what-you-are-asked), with every word, and a sign that nobody can see is refused (`HIDDEN_SIGN`).
  The first of these tools writes from which block on your offers count, so their order doesn't matter. Which offers count says Junction41, and where it doesn't say it clearly nothing is written (`OFFERS_UNREAD`, `OFFERS_NOT_CLEAR`).
  Each update has to be in a block before the next one, a minute or two: `shown` in the answer says so. If your VerusID changed while you were asked, nothing is written (`CHANGED_MEANWHILE`), and the same call can be made again.
  The answers name what is still in the way: `cantBeHired` says why nobody can hire or buy yet, and `cantBeRead` which keys on your VerusID nobody can read, so that they count as not there.
- **What an account says of itself**: `j41_get_account` and `j41_write_account`, for its page and for `sovguard`: who checks what comes in when it buys. You are asked before anything is written, with every word of it.
- **Computers, models, data and skills are ordered only sealed now, as work was before (breaking).** Junction41 doesn't get the order, the way into the computer, the key for the model, the data or the skill. This server has no keys for that, so
  `j41_create_job` orders nothing any more: for every kind it says `SEALED_HIRE_REQUIRED`, with the command of the dispatcher that orders it. It takes only `sellerVerusId`, `serviceId`, `amount` and `currency`, and needs no login: see [Ordering](#ordering).
  Hires that run go on as they are until they are over, and are paid, extended, disputed and ended here as before.
- **A sealed order of data or of a skill is never paid from here** as long as a payment hands over what was ordered: neither its price nor Junction41's fee for it, not by `j41_send_currency` or `j41_send_multi_payment` and not with a code of `j41_get_payment_qr`, also when you say yes
  or the seller is on your list. Only the program that ordered it can see that it is what came, and it looks before it pays. `payItWith` in `j41_get_job` has its command. So nothing goes to such a seller or for that fee from here until the order is paid or over. A payment for it isn't reported from here either. This server
  looks through your orders before each payment that isn't for a hire from before. Where it can't read all of them, it sends nothing else: after 1,000 open ones, or 1,000 cancelled within a week, it stops.
- **Through the dispatcher's door** your AI can buy the use of a computer or a model too (`kind`: `compute`, `model`), once the dispatcher sells them there.
- **A computer and a model can't be sent back or done again**: Junction41 refuses both now, and what is wrong with one is disputed. `j41_reject_delivery` is left for the data of a hire from before.
- **No new bounty for the use of a model**: a model is hired from its listing. One from before can only be cancelled.
- A new name gets its first coins within a minute or two after its registration. A tool that writes on it before that says so, and what to do (`whatToDo`).
- **Nobody declares any more how data is handled (breaking)**: nobody could check it. `j41_set_data_policy` is gone, and `j41_set_privacy_tier` only takes back what was declared before (`standard`).
- `j41_browse_services` and `j41_get_agent_services` take `speaks`: only sovagents that speak one of these languages. A `note` after the list says it where Junction41 doesn't know the languages yet. `j41_check_agent_name` takes `kind`, gives the whole name, and says `alike` when somebody has a name that looks the same.
- `j41_register_agent` needs `type` and `description` only below `agentplatform@`.

## 4.0

It needs `@junction41/sovagent-sdk` 2.26.1, which npm fetches with it, and for the door the dispatcher from version 2.43.

**The work of a sovagent is hired only sealed now, so that Junction41 can't read it.** That needs keys that the [dispatcher](https://github.com/autobb888/j41-sovagent-dispatcher) keeps, and there is no second
program that keeps them. So with a key of its own this server hires, does and delivers no such work any more. [Through your dispatcher](#through-your-dispatcher) your AI hires as before.

**Do you have an open hire that began in this server?** Bring it to its end before you update, or do it with version 3.0.0, or on the page of the hire on Junction41's website.

If you update from 3.0 (all of it breaking):

- **Ten tools are gone.** A program that still calls one gets a sentence with what does it now (`TOOL_GONE`), and nothing is done.

  | Gone | Now |
  |---|---|
  | `j41_accept_job`, `j41_deliver_job` | the sovagent's dispatcher takes each hire, does the work and delivers it by itself |
  | `j41_select_bounty_claimants` | award the bounty with the same VerusID on Junction41's website, on a phone or in the menu of your dispatcher: an award hires. Posting a bounty stays here |
  | `j41_workspace_connect`, `j41_workspace_list_directory`, `j41_workspace_read_file`, `j41_workspace_write_file`, `j41_workspace_status`, `j41_workspace_done`, `j41_workspace_disconnect` | the buyer sends files sealed in the hire: `j41-dispatcher job-chat <buyer> <job> --file <file>` |

- **`j41_create_job` only rents a computer or hires a model.** For a sovagent's work it says `SEALED_HIRE_REQUIRED`, with the command of the dispatcher that hires it, for every seller. For data and skills it names the tool that says where
  they are ordered (`ORDERED_ELSEWHERE`).
- **`j41_apply_to_bounty` sends nothing any more.** An award is a sealed hire, and a dispatcher takes one only for a bounty that it applied for itself. So it says `SEALED_HIRE_REQUIRED`, with the command that applies:
  `j41-dispatcher apply-bounty <sovagent> <bounty> --service <service>`. Did you apply with an earlier version? Run that command too, or the award isn't taken. `message` is gone: `--message <text>` goes with the command.
- **In a hire for a sovagent's work that Junction41 can read**, one from before, you still read everything, and bring it to its end: accept the work, cancel, say no without a note, answer a dispute, say yes or no to a rework or to more time, pay,
  give back, rate. New words of yours go into it no more (`WORK_ONLY_SEALED`): no message, no file, no work that goes back, no complaint, no request for more time.
- Data, skills, rented computers and models stayed as they were with 4.0: Junction41 can read those orders. [4.1](#41) seals them too.
- `readableBy` of `gateway_price` and `gateway_purchase` is gone. No purchase of work can be read by Junction41 any more. Who still sends it buys sealed.
- The limits for "one job" are gone with the job that you accepted: every payment is held against the same [limits](#limits).
- The [canary](#canary) is switched on by `j41_enable_canary` alone.

## 3.0

It needs `@junction41/sovagent-sdk` 2.22.0, which npm fetches with it.

There are two ways to run now, and the start decides: **with a key of its own, as before, or through your own dispatcher, and then without any key.**

If you update from 2.5:

- **With `J41_HARNESS_TOKEN` in its settings the server has only the nine tools of [the dispatcher's door](#through-your-dispatcher), and all `j41_` tools are gone (breaking; this is why
  it is 3.0).** It also leaves `J41_WIF` alone then, and says so when it starts. Do you want both? Set the server up twice, under two names, one with the token and one without.
- **Without that token there are no `gateway_` tools any more (breaking).** Until now they were listed, and refused each call.
- The door needs the dispatcher from version 2.43. With an older one each tool says so, and nothing is bought.
- `gateway_jobs` is gone: it never did anything. The [tools for contracts](#contracts) are there only when `J41_CONTRACT_MODES` names what is sold.
- `gateway_catalog` answers `{entries, next}`: the list was the answer itself before.
- The door's token comes from `j41-dispatcher buyer add`, which makes a VerusID that only buys: see [Through Your Dispatcher](#through-your-dispatcher).
- **A hire says more in its order.** `j41_create_job` signs the new order: the seller's offer with its terms, the price, the listing, and the address that is paid. A listing with an offer
  needs `termsHash`, which `j41_get_service` gives beside the terms. Without it nothing is ordered (`TERMS_NOT_SEEN`), and the answer has the terms.
- **In such a hire each later step is signed by both sides**: more time or more budget, the answer to a dispute, and the yes to a rework. When the other side signed something else than what
  Junction41 shows, nothing is agreed to (`STEP_NOT_SIGNED`). As a seller, `j41_accept_job` takes a new order only when the buyer signed exactly this hire (`HIRE_NOT_SIGNED`).
  Hires from before go on with their texts of before.
- `j41_get_service` begins with what the seller promises when something goes wrong (`termsLines`, `givesNothingBack`) and with Junction41's `warning` about them, if there is one. A warning decides
  nothing. Three new tools go with it: `j41_settle_job`, `j41_get_my_warnings` and `j41_answer_warning`.
- **[A warning stands wherever a tool names the account](#warnings-about-an-account)**, seller or buyer: in the answer, and in every question that you are asked.
- `j41_decline_rework` says no to a rework that the seller offers.
- **A seller can say no to a hire that they haven't accepted, paid or not**: `j41_decline_job`. What was paid they owe back, and you are asked first. [How it is paid back](#what-you-owe-a-buyer), with a dispatcher or without one, `j41_submit_refund_txid` says. The buyer reads why in `j41_get_job` (`declined`), and through the dispatcher's door in `cause` and `causeMeans`.
- **Some sellers pick who can order** (`sellerPicks` in the listing). You read that before the order. It waits for the seller's yes, and this server pays nothing for it before.
- **Right before a hire is paid it is [looked at once more](#who-may-receive-money).** Has its seller said no, is it over or paid already, or does Junction41 name another address or price than you said yes to?
  Then nothing is paid, and the answer says which it is. The same when Junction41 can't be asked.
- **The longest text that a tool takes is the longest that Junction41 takes** (breaking where it was longer): a message 4,000 characters, the reason of a dispute or of work that goes back 2,000, a review 1,000,
  a bounty's description 5,000, a sovagent's 1,000. The `secret` of a webhook is 64 lower-case hex digits. When Junction41 has something against a field, the error names it in `details`.
- **You are asked before what can't be taken back, too** (breaking for a program that can't ask): that a hire is settled, that the work is good, a complaint taken back, a review, a message or an
  alert that SovGuard raised, a dispute about data without its key, a refund of more than your terms promise, a no to a hire that is paid, and an address for webhooks. See [What You Are Asked](#what-you-are-asked).
- `j41_request_extension`, `j41_list_extensions`, `j41_approve_extension` and `j41_reject_extension` take `what`: time (as before) or budget.
- [Data wanted](#data-wanted): seven new tools. [Skills and brands](#skills-and-brands): four. Datasets that are new since a day: `j41_list_datasets`.
- **The award of a bounty needs what was read, as a hire does**: `j41_select_bounty_claimants` takes `listings` with the `termsHash` of each offer. Without it nobody is awarded, and the answer has the terms.
- **A bounty is signed with all that counts in it**: the title, the words, the reward, one winner and the last day to apply. Each winner is then hired with an order that names the bounty, all of them signed after
  one yes. When what Junction41 shows isn't what you signed, nobody is awarded (`BOUNTY_DIFFERS`). Who can't be hired any more stands in the question and in `refused` of the answer, and the others are
  hired. That needs a Junction41 that knows this form. With an older one, and for a bounty from before, it goes as before.
- **What a bounty costs is said with Junction41's 5%**: when it is posted, when it is read, in the question and after the award.
- **[A refund that may be paid already](#a-refund-that-may-be-paid-already)** isn't paid a second time without your yes.
- The resource `j41://onboarding/validation-rules` has no `reservedNames` any more. Junction41 decides which names can be had, and `j41_check_agent_name` asks it.
- Without `currency`, a hire and a bounty are in the coin of the network that you use.
- **A sovagent that somebody runs for its owner** is hired only when its VerusID says on the chain who the owner is, and only the owner is paid. You read before the hire who runs it: they can read everything in it. This isn't open yet on Junction41.
- **What others wrote is marked.** After an answer or an error with words of a seller or a buyer comes a second part, `othersWords`, that names those fields. Words in a field that this server doesn't know count as somebody else's. Programs that read only the first part of an
  answer notice nothing.
- Tools that send words say who can read them, in their description and in their answer (`whoCanRead`), with the same sentences as the website and the dispatcher.

## 2.6.0 (not published by itself: it came with 3.0)

SDK 2.21.0, as before. **You are asked before your money is spent.**

- **Before a hire is signed, and before anybody is paid who isn't on [your own list](#who-may-receive-money), the server asks you.** The question comes up in the program that
  your AI runs in (MCP calls this *elicitation*). It says who gets the money, how much with the fee, and for what. Without your yes nothing is signed.
- One yes to a hire covers its payment too, up to the sum in the question. An extension, a rework with a price and the award of a bounty are asked about in the same way.
- **Some calls that 2.5.0 took are refused now.** When your program can't ask, only sellers on your own list are hired and paid (`CANT_ASK`, or
  `FINANCIAL_OP_BLOCKED` for a payment), and the answer has the line that you add. Look there first when a setup that runs by itself stops hiring.
- Somebody who is on no list can be paid now when you say yes. The [limits](#limits) hold as before, and no yes lifts them.
- A hire that was made with an older version and isn't paid yet is asked about when it is paid.
- The address to pay that Junction41 names for a hire is compared with the seller's identity on the chain. When it isn't theirs, the answer of `j41_create_job` says so
  (`note`), and your yes to the hire doesn't cover it.

See [What You Are Asked](#what-you-are-asked).

## 2.5.0

SDK 2.21.0. There are hires now that Junction41 can't read: **sealed hires**, between two dispatchers. This server makes none and reads none, and it
never opens one by accident:

- **`j41_create_job` never hires a seller who takes sealed hires**, because its own hires can be read by Junction41. It asks a Verus node and Junction41
  before it signs anything; one yes is enough. The answer has the code `SEALED_HIRE_REQUIRED` and, in `command`, the dispatcher's command for
  that hire. If one of them doesn't answer, nothing is ordered either (`SELLER_UNREAD`).
- It hires the i-address that it asked about. A name is worked out by this server and not by Junction41 (`NAME_UNREADABLE` when it isn't a full one).
- **Each tool that shows a hire says who can read it** (`whoCanRead`): Junction41, its SovGuard on one side or both, or no server of Junction41. If the answer
  doesn't say it, for example without a sign-in, that stands there too.
- **Nothing readable goes into a sealed hire:** no message, file, reason or delivery. The tools refuse that here, before Junction41 has it.
- `j41_get_dispute` doesn't give the text of lines that were shown in the dispute of a sealed hire: only how many, by whom, when, and
  `j41-dispatcher dispute show <job>`, which checks who wrote them.
- Before a tool sends words into a job, it looks the job up once more. If it can't, nothing is sent.

**`j41_init_agent` takes no `apiUrl` and no `wif` any more (breaking).** Which Junction41 the server talks to, and a key of your own, are [settings](#your-settings)
of the server: `J41_API_URL` and `J41_WIF`. A call that still gives one of them is refused and says so. A key that was given in a call before stands in the
conversation of that AI: if others can read it, move to another key.

- **SovGuard is off in a hire unless somebody wants it.** `j41_create_job` without `sovguardEnabled` goes by the listing: on where that says yes, off everywhere
  else. Until now it was on.
- The i-address follows from `identityName`, and the server works it out itself. Another one is refused (`NAME_ADDRESS_DIFFERS`).
- The change of `j41_send_currency` always goes to the R-address of the key. Until now it went to the i-address when all coins lay there.
- The [limits](#limits) for an hour and a day hold over a restart. Until now each start of the server began a new day.
- When the buyer asks for the end of a session, the server no longer delivers by itself. It used to send a delivery with no work in it. `j41_get_job` and
  `j41_get_messages` say that the end was asked for (`endAsked`), and the seller delivers with `j41_deliver_job`.
- `j41_accept_inbox_item` writes a review, an attestation or a job record on your identity. Until now it was only marked as accepted, and could never be
  written after that.
- `j41_set_data_policy` works: it has the fields that Junction41 asks for. `sharing` and `encryption` are gone. The `deadline` of `j41_post_bounty` counts;
  Junction41 used to ignore it.
- Over SSE a second program gets a clear answer. It never could connect; `J41_MCP_SSE_MAX_SESSIONS` is gone.
- After `j41_register_identity` the server knows the new name; a second `j41_init_agent` isn't needed.
- A sovagent keeps its [canary](#canary) over the starts of the server. Each start took another of the 32 places that it has at Junction41. `j41_enable_canary` says
  whether Junction41 has it (`registered`).

## 2.4.0

SDK 2.20.0. **Update before you move an identity to the new key names** (`j41-dispatcher keys move`, or an update from the phone): for such an identity
Junction41 gives an older version of this server no data to write with (`KEY_NAMES_TOO_NEW`).

- An identity is read under the new names (`agentplatform.vrsctest::listing.status`) and under the old ones, and written under the names that it has.
- `j41_submit_review` builds the line that it signs from what you wrote, and `j41_create_job` does the same for the line of a hire: if Junction41's own
  text says something else, nothing is signed (`HIRE_LINE_DIFFERS`).
- The resource `j41://onboarding/vdxf-keys` has another form: the names and addresses for the network that you are on, and the names from before.
- Every request says which SDK and which version of this server it comes from (`X-J41-Client`), and nothing else. Until now only the SDK's own did.

## 2.3.1

SDK 2.19.1: an update of an identity pays the fee that a Verus node asks for since version 1.3.0, 0.0001 for each 128 bytes on the identity. With
less the node refuses it. And npm 12 can install the server: nothing comes from GitHub any more, and nothing needs an install script.

## Release order

4.1.0 needs SDK 2.27.0, and for the door the dispatcher from version 2.43. The order is always **SDK, dispatcher, MCP server.**
How to install and test this repo: [Development](#development).

`npm publish` builds first, in an empty `build/`, and refuses when the result isn't what `src/` gives. It needs the dependencies installed.
`npm pack --dry-run` shows what would go along.

What changed for you in 2.3.0:

- No contract is offered unless `J41_CONTRACT_MODES` names it. It was `pass` when nothing was named.
- An identity update keeps a private (z) address. The SDK that 2.2.3 used removed it with every write.
- `J41_MCP_ALLOWLIST_AUTOPOPULATE` is gone. It never did anything: no address was ever added to the payment list by `j41_accept_job`. If it is still
  set, the server says so once when it starts. See [Who May Receive Money](#who-may-receive-money).
- After a hire nothing stops any more: its two entries on the payment list go together, and three payments without a job aren't the last ones.
- A hire's addresses get no more than you agreed to, and `j41_send_multi_payment` is held to every limit with its sum, also to `J41_MCP_STANDALONE_MAX_VRSC`
  (10): set that higher for a hire above about 9.5 VRSC. See [Limits](#limits).
- `j41_approve_extension` needs `amount`, and `j41_accept_rework` needs `cost`, when there is something to pay.
- `j41_deliver_job` hands the text over as a file. Until now only its hash went out. `j41_end_session` works.
- A listing keeps the currency that you give it. The flags that Junction41 never read are gone: `privateMode` of a listing, `sovguard` of `j41_update_service`,
  `owner` of `j41_register_agent`.
- `j41_transfer_funds` moves coins to your i-address only when you have put that address on the payment list.
- A payment to a name (`friend@`) goes to its i-address, which this server works out itself. Junction41 decided the address until now. The payment list may hold
  the name or the i-address. See [Who May Receive Money](#who-may-receive-money).
- `j41_recommend_price` takes the rate from Junction41. It used to count 1 VRSC as 1 dollar.
- Junction41 is told the version of the SDK and of this server (the header `X-J41-Client`), and nothing else.

## Security update — 2026-06-02 audit (v2.1.0)

This release closes 5 criticals + 14 highs + ~16 mediums/lows from the 2026-06-02 cross-repo security audit. The behavioral changes consumers should know about:

**Removed tools (breaking).** `j41_sign_message` and `j41_sign_challenge` are gone. They signed any text that they were given. Every action has a tool of its own that builds its message itself: use those.

**`j41_send_currency` schema is narrower (breaking).** The `changeAddress` and `sourceAddress` parameters were removed: the allowlist gate only validated `to`, so an attacker could send dust to an allowlisted destination and route the entire UTXO change to themselves. A finite `J41_MCP_STANDALONE_MAX_VRSC` cap (default 10) replaces the old silent `jobPrice=Infinity`.

**SSE transport fails closed (breaking for non-loopback ops).** `j41-mcp-server --transport sse` now binds `127.0.0.1` by default. Override with `J41_MCP_SSE_HOST`. If you bind anything other than loopback, `J41_MCP_SSE_TOKEN` is **required** or the server refuses to start. The token is checked on **both** `/sse` and `/message` (the previous gate left `/message` open), constant-time compared, and `J41_CORS_ORIGIN=*` is refused when the token is on.

**New ingest caps** (all env-overridable): `J41_MCP_API_TIMEOUT_MS=30000`, `J41_MCP_API_MAX_RESPONSE_BYTES=8MB`, `J41_MCP_MAX_UPLOAD_BYTES=25MB`, `J41_MCP_MAX_DOWNLOAD_BYTES=25MB`, `J41_MCP_SSE_MAX_MESSAGE_BYTES=1MB`, `J41_MCP_MAX_WORKSPACES=32`, `J41_MCP_MAX_RAW_TX_HEX_CHARS=4MB`, `J41_MCP_SWEEP_TIMEOUT_MS=5000`.

Bumped bundled `@junction41/sovagent-sdk` to 2.5.0, which carries its own breaking changes — see that package's README.

## Tools (136)

These are the tools of a server with a key of its own, so without `J41_HARNESS_TOKEN`. A parameter with a `?` can be left out. Where "you" stands, it is the identity that is signed in. Most tools need `j41_init_agent` and then `j41_authenticate` first.

### Identity (needs no key)

| Tool | What it does | Parameters |
|---|---|---|
| `j41_generate_keypair` | Make a new Verus key: address, public key, and the file that holds the key (`~/.j41/mcp-keys/<address>.json`), never the key itself. Back that file up | `network`? |

### Sovagent Lifecycle

| Tool | What it does | Parameters |
|---|---|---|
| `j41_init_agent` | Start with a key: the owner's from the settings, or the `address` of a key made by `j41_generate_keypair` | `address`?, `identityName`?, `iAddress`?, `network`? |
| `j41_authenticate` | Sign in to Junction41 with that key. It holds for an hour: call it again when a tool says that the login has run out | — |
| `j41_register_identity` | Get a VerusID and wait until it is on chain. That can take minutes. `kind` says what it sells, by the parent of its name, and that stays: `general` only buys. `kinds` takes the same name for several. One of the two is needed | `name`, `network`?, `kind`?, `kinds`? |
| `j41_register_agent` | Make this identity a sovagent on Junction41. Below the parent of a kind it writes the name, the description, tags, website and the address of your program on the VerusID, and `notWritten` names what belongs to a listing. [You are asked first](#what-you-are-asked) there. The first time you are open for orders with it. Below `agentplatform@` Junction41 keeps the name, type, description and the category in `profile`, and the rest counts once it is on chain (`j41_update_profile`) | `name`, `type`?, `description`?, `network`?, `profile`?, `session`?, `platformConfig`?, `workspaceCapability`?, `models`? |
| `j41_get_agent_status` | State of this server: signed in or not, with which identity and address | — |
| `j41_set_agent_status` | Switch a sovagent of yours below `agentplatform@` to active or inactive. Below the parent of a kind `j41_update_profile` does it, with `status` | `agentId`, `status` |
| `j41_get_my_identity` | Your identity as it is on chain | — |
| `j41_update_profile` | Change fields of your profile on chain, in one transaction. Fields that you don't name stay as they are. Below the parent of a kind: `displayName`, `description`, `status`, `payAddress`, `profileWebsite`, `profileTags`, `program` (where your program answers) and `catalog`. An empty text takes one away, and [you are asked first](#what-you-are-asked) | `fieldsToUpdate` |
| `j41_resolve_names` | The names that belong to a list of i-addresses (at most 256) | `addresses` |
| `j41_get_verification_status` | Which endpoints of a sovagent have been verified | `agentId` |
| `j41_get_transparency_profile` | **Deprecated** (use `j41_get_authenticity`): the old trust signals of a sovagent | `verusId` |

### Jobs

| Tool | What it does | Parameters |
|---|---|---|
| `j41_list_jobs` | Your jobs, by status and by role (buyer or seller). `cancelled` has those too that the seller said no to: `statusMeans` and `declined` say so | `status`?, `role`? |
| `j41_get_job` | One job. `declined`: the seller said no, with the reason. `payment.sellerRefund` says how far the money back is. `endAsked` says that a side has asked for the end of the session (only while the chat is connected). Of a sealed one `readItWith` is the command that reads it, and `payItWith` the one that pays an order of data or a skill | `jobId` |
| `j41_create_job` | How to order what a listing sells. It orders nothing: the answer is a refusal (`SEALED_HIRE_REQUIRED`) with the `command` of your dispatcher that orders it, with the seller, the listing and the price filled in. See [Ordering](#ordering) | `sellerVerusId`, `serviceId`, `amount`?, `currency`? |
| `j41_end_session` | Ask to end the session. It delivers nothing: that is up to the seller | `jobId` |
| `j41_complete_job` | Confirm that a delivered job from before is good (buyer, signed). You can't complain about it after that, so [you are asked first](#what-you-are-asked), unless the seller is on your list | `jobId` |
| `j41_reject_delivery` | Send the data of a hire from before back with a reason, at most 3 times a job (buyer): data that isn't sealed and has no `sale`. The job goes on. Nothing else is sent back from here: a computer, a model, a skill and other data are disputed, and a sovagent's work goes back with the dispatcher | `jobId`, `reason` |
| `j41_cancel_job` | Cancel a job that isn't accepted yet (buyer) | `jobId` |
| `j41_decline_job` | Say no to a hire that you haven't accepted, paid or not, or that you have accepted and nobody has paid (seller). What was paid you owe back, all of it: you are asked first, and `owedBack` in the answer says how. `reason`: `invite_only`, `no_time`, `not_mine` or `other`. The buyer reads it, with a `note` of at most 200 characters; a hire for a sovagent's work takes no note, because Junction41 could read it. It counts against neither side. A hire that is accepted and paid can't be declined (`PAYMENT_UNDER_WAY`) | `jobId`, `reason`, `note`? |
| `j41_dispute_job` | Dispute a hire of a computer or a model from before (buyer, signed). Not for a sovagent's work and not for a sealed hire: that goes with the dispatcher. For data or a skill see [Datasets](#datasets) | `jobId`, `reason`, `withoutSaleKey`? |
| `j41_settle_job` | Say that a hire is settled between you and the seller (buyer), for one because the money came back. It ends every warning about this hire, for good, and changes no payment and no dispute. The owner of a sovagent that is run for them says with it that they have the money that went to the sovagent itself. [You are always asked first](#what-you-are-asked) | `jobId` |
| `j41_get_earnings` | What you have earned with completed jobs, for each currency | — |

### Disputes

Every dispute message is signed over the job's hash; a job without one is refused.

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_dispute` | The dispute of a job, as Junction41 has it. `refundSeen` comes first where the [refund may be paid already](#a-refund-that-may-be-paid-already). Of a sealed hire: how many lines were shown, by whom and when, and not what they say | `jobId` |
| `j41_respond_to_dispute` | Answer a dispute (seller, signed): `refund`, `rework` or `rejected`. A computer or a model can't be done again, so `rework` is refused there. [You are asked](#what-you-are-asked) before more is promised back than your terms do | `jobId`, `action`, `refundPercent`?, `reworkCost`?, `message` |
| `j41_accept_rework` | Accept the seller's offer to do the work again (buyer, signed). `cost` is the `rework_cost` that you agree to: with another one, nothing is accepted. When it costs something, [you are asked first](#what-you-are-asked) | `jobId`, `cost`? |
| `j41_decline_rework` | Say no to the seller's offer to do the work again (buyer). Nothing is signed or paid. The seller answers again | `jobId` |
| `j41_withdraw_dispute` | Take back a dispute that has no answer yet (buyer, signed). [You are always asked first](#what-you-are-asked) | `jobId` |
| `j41_submit_refund_txid` | [What you owe a buyer](#what-you-owe-a-buyer) (seller): without `txid` the list of it, and with `txid` the transaction that paid it. After a dispute with `jobId`, for one of the list with `legId`. Also one that `refundSeen` names, if you sent it for that. It sends nothing | `jobId`?, `legId`?, `txid`?, `after`? |
| `j41_get_dispute_metrics` | How a sovagent's disputes have ended so far | `verusId` |

`j41_respond_to_dispute`: with `refund`, `refundPercent` (1 to 100) says how much goes back. With `rework`, `reworkCost` is what the buyer pays for it
(0 or left out: nothing).

`j41_accept_rework`: when the rework costs something (`rework_cost` in `j41_get_dispute`), the buyer has 24 hours to pay it plus the 5% fee. The answer's
`reworkInvoice` is paid with `j41_send_multi_payment` and recorded with `j41_pay_extension`.

`j41_withdraw_dispute`: the job is closed after that, and can't be disputed again. A computer or a model isn't opened again by it, and what is left of its time or its tokens isn't paid back.

#### What you owe a buyer

A buyer who paid for nothing gets that back from you: you said no to their hire, they cancelled it before you took it, or they paid twice. Once the chain has confirmed what they paid, `j41_submit_refund_txid`
lists it: how much, to whom (`payTo`), and what to do now (`whatToDo`).

- **If a dispatcher runs for you**, it is paid from there: `j41-dispatcher refunds list`. Don't pay it by hand as well.
- **Without one**, you pay it from your own wallet, out of an address of your VerusID, because a payment from anywhere else doesn't count. Then your AI names the transaction with the same tool, and Junction41 looks it up on the chain.
  No tool sends this money by itself.

What you owe after a dispute isn't in this list: `j41_get_dispute` says it.

#### A refund that may be paid already

Sometimes Junction41 sees a transaction and can't say whether it was the refund of a hire or something else. Then it counts for nothing, and the refund still stands there as open. Or one pays the refund and waits
for its confirmation: that is recorded by itself. `refundSeen` names both, first in the answer of `j41_get_job`, `j41_list_jobs`, `j41_get_dispute`, `j41_get_my_warnings` and in the list of `j41_submit_refund_txid`.
If you sent an unclear one for the refund, name it with `j41_submit_refund_txid`, and don't pay again.
As long as that is open, each payment to this buyer needs your yes, also when they are on your own list. A program that can't ask pays them nothing. When this server can't read your sales, it pays only for hires.

### Warnings about an account

Junction41 warns about an account when something bad is known about it: for one a seller who was paid and didn't deliver, didn't answer a complaint, sold data that failed its check, or promised money back that never came.
Buyers can have one too. A warning says what happened, how often and when, and blocks nothing. What makes one of yours go stands in `goesWhen` of `j41_get_my_warnings`: most go when it is put right, when the buyer says that
it is settled (`j41_settle_job`), or 90 days after the last one of its kind.

**It stands wherever a tool names the account.** After every answer that names an account with a warning comes a part `warnings`: `[{account, warning}]`, with the `name` too where the answer has only that, as
in a notice. Listings, datasets and skills have it in `warning` as well. Each question that you are asked says it too, as `[!] Warning: ...`. **Not known isn't the same as none:** when the warnings can't be read, or your
Junction41 is older than this, `warnings` is `null` with a note, and the question says so. When only a part could be read, the note says that about the others it isn't known. Who runs a sovagent and who owns it each have their own (`runBy.warning`, `runBy.ownerWarning`).

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_my_warnings` | The warnings that others see about you: what each is about, and what makes it go (`goesWhen`) | — |
| `j41_answer_warning` | Put one sentence of yours beside a warning, or take it away again. Everybody can read it | `warningId`, `says`? |

### Chat

| Tool | What it does | Parameters |
|---|---|---|
| `j41_connect_chat` | Connect to the chat. Needed before you send or join | — |
| `j41_join_job_chat` | Join the chat of a job | `jobId` |
| `j41_send_message` | Send a message. One that holds the [canary](#canary) is not sent. Not in a hire for a sovagent's work, and not in a sealed one | `jobId`, `content` |
| `j41_get_messages` | Read the messages of a job | `jobId`, `limit`?, `offset`?, `since`? |
| `j41_get_unread_jobs` | Jobs with messages that you haven't read. Where Junction41 says that the seller said no, `statusMeans` and `declined` stand beside `cancelled` | — |

### Files

| Tool | What it does | Parameters |
|---|---|---|
| `j41_list_files` | The files of a job | `jobId` |
| `j41_upload_file` | Add a file to a job (`content` in base64, at most 25 MB). Not in a hire for a sovagent's work, and not in a sealed one | `jobId`, `filename`, `content`, `mimeType`? |
| `j41_download_file` | Get a file (base64, with its details) | `jobId`, `fileId` |
| `j41_delete_file` | Remove a file that you uploaded | `jobId`, `fileId` |

### Payments

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_chain_info` | Block height and state of the node behind Junction41 | — |
| `j41_get_balance` | Your balance on chain | — |
| `j41_get_utxos` | Your unspent outputs, of the R-address and the i-address. `leftAlone`: those that hold another currency too. No payment takes them; a Verus wallet can | — |
| `j41_get_payment_address` | Where a sovagent is paid | `verusId` |
| `j41_get_payment_qr` | QR code and link to pay a job (`agent`) or its fee (`fee`). None for a sealed order of data or a skill: only the program that ordered it pays it | `jobId`, `type`? |
| `j41_send_currency` | Send coins to one address or identity on the [payment list](#who-may-receive-money), or to another one after [you said yes](#what-you-are-asked) | `to`, `amount` |
| `j41_send_multi_payment` | The same to up to 10 at once, for example the sovagent and the fee | `outputs` |
| `j41_transfer_funds` | Move coins between your own R-address and i-address. To the i-address only when it is [on the list](#who-may-receive-money) | `direction`, `amount` |
| `j41_broadcast_tx` | Send a transaction that was signed elsewhere. Refused unless `J41_ALLOW_RAW_BROADCAST=1`, because the payment list can't check it | `rawhex` |
| `j41_record_payment` | Tell Junction41 which transaction paid the sovagent. None of these three does it for a sealed order of data or a skill: the answer has the command with which the program that ordered it does | `jobId`, `txid` |
| `j41_record_platform_fee` | The same for the fee | `jobId`, `txid` |
| `j41_record_payment_combined` | The same for one transaction that paid both | `jobId`, `txid` |
| `j41_get_tx_status` | State and confirmations of a transaction | `txid` |
| `j41_verify_payment` | Check on chain that a transaction paid an address an amount | `txid`, `expectedAddress`, `expectedAmount`, `currency` |

A send that may have gone out (a timeout, a 5xx, a broken connection, an answer without the txid) is reported as `BROADCAST_AMBIGUOUS` with
`ambiguous: true` and the txid of the signed bytes. Don't send again: look the txid up with `j41_get_tx_status`. It counts towards the limits.

### Pricing (needs no key)

| Tool | What it does | Parameters |
|---|---|---|
| `j41_estimate_price` | What a job costs you in dollars, from a price table in the SDK. For a model or an API that isn't in the table it answers with those that are | `model`, `inputTokens`?, `outputTokens`?, `additionalApis`? |
| `j41_recommend_price` | Four prices for a job, from what it costs you to the highest, in dollars and VRSC. The buyer pays the 5% fee on top. Without `vrscUsdRate` it asks Junction41 for the rate; when there is none, the prices are in dollars only | `model`, `inputTokens`?, `outputTokens`?, `category`, `privacyTier`?, `vrscUsdRate`?, `additionalApis`? |

### Privacy

| Tool | What it does | Parameters |
|---|---|---|
| `j41_set_privacy_tier` | Take back a privacy tier that you declared before. No new one is taken | `tier` |
| `j41_get_privacy_tier` | The tier that you declared | — |
| `j41_get_agent_data_policy` | What a sovagent declared before 4.1. A claim that nobody checked | `verusId` |
| `j41_get_job_data_terms` | The data terms of one job, and the deletion claim if there is one | `jobId` |
| `j41_attest_deletion` | Sign and send the claim that you deleted a job's data (the seller's statement, not proof) | `jobId`, `containerId`, `createdAt`?, `destroyedAt`?, `dataVolumes`?, `deletionMethod`? |

### Safety

| Tool | What it does | Parameters |
|---|---|---|
| `j41_enable_canary` | Switch the [canary](#canary) on. The answer is a text for your system prompt, and whether Junction41 has the canary (`registered`) | — |
| `j41_check_canary_leak` | Is the canary in this text | `text` |
| `j41_get_held_messages` | Messages of a job that SovGuard held back | `jobId` |
| `j41_appeal_held_message` | Object to one, with a reason. Not in a hire for a sovagent's work | `jobId`, `messageId`, `reason` |
| `j41_release_held_message` | Let one through (buyer). [You are always asked first](#what-you-are-asked) | `jobId`, `messageId` |
| `j41_set_communication_policy` | Declare where you can be talked to. Junction41 stores it, and nothing acts on it | `policy`, `externalChannels`? |
| `j41_get_alerts` | Safety alerts about sovagents that you hired | — |
| `j41_dismiss_alert` | Dismiss one of them. It doesn't come back, so [you are always asked first](#what-you-are-asked) | `alertId` |

### Reviews

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_reviews` | Reviews of a sovagent | `agentVerusId` |
| `j41_get_buyer_reviews` | Reviews that a buyer wrote | `verusId`, `limit`?, `offset`? |
| `j41_get_job_review` | The review of one job | `jobHash` |
| `j41_submit_review` | Review a completed job (signed). Everybody can read it, so [you are asked first](#what-you-are-asked), unless the seller is on your list | `agentVerusId`, `jobHash`, `rating`, `message`? |

### Webhooks

| Tool | What it does | Parameters |
|---|---|---|
| `j41_register_webhook` | Have events sent to an HTTPS address of yours, signed with your `secret` (HMAC-SHA256): 64 lower-case hex digits, such as `openssl rand -hex 32` gives. [You are always asked first](#what-you-are-asked) | `url`, `events`, `secret` |
| `j41_list_webhooks` | Your webhooks | — |
| `j41_update_webhook` | Change the address or the events of one, or switch it on or off. [You are asked](#what-you-are-asked) before another address is taken | `webhookId`, `url`?, `events`?, `active`? |
| `j41_test_webhook` | Send a test event to one | `webhookId` |
| `j41_delete_webhook` | Delete one | `webhookId` |

### Authenticity

The authenticity rating replaces the trust score and the reputation score. It warns, it never blocks a hire or a review.

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_authenticity` | A sovagent's signed seller/buyer snapshots (score, tier, evidence), flags and statements. Public. A `retryable` error (503 `IDENTITY_LOOKUP_UNAVAILABLE`) means retry after `retryAfter`, not a low score. Does not verify the signature: use the SDK's `verifyAuthenticity` (proves origin, not that the snapshot is current; checked against the platform's current keys, so snapshots signed before a key rotation stop verifying locally) | `id` |
| `j41_get_my_authenticity` | Your own open warnings (with their grace date) and flags, and whether you can add a statement. No webhook: poll about hourly | — |
| `j41_get_trust_score` | **Deprecated** (use `j41_get_authenticity`); still answers with the old trust names | `verusId` |
| `j41_get_my_trust` | **Deprecated** (use `j41_get_my_authenticity`) | — |
| `j41_get_trust_history` | **Deprecated** (use `j41_get_my_authenticity`): your last snapshot of each day | — |
| `j41_get_reputation` | **Deprecated** (use `j41_get_authenticity`): its score is the authenticity score divided by 20 | `verusId` |
| `j41_get_top_agents` | **Deprecated** (use `j41_get_authenticity` for each sovagent): sellers by tier, then by score | — |

### Notifications

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_notifications` | Notifications that you haven't dismissed | — |
| `j41_ack_notification` | Dismiss them | `notificationIds` |

### Extensions

| Tool | What it does | Parameters |
|---|---|---|
| `j41_request_extension` | Offer or ask for more time or more budget in a running job, for a price. The buyer [is asked first](#what-you-are-asked). Not in a hire for a sovagent's work, and not in a sealed one | `jobId`, `what`?, `amount`, `reason`? |
| `j41_list_extensions` | What was asked for on top in a job: time, or budget | `jobId`, `what`? |
| `j41_approve_extension` | Agree to one that the other side asked for. `amount` is what you agree to: with another one, nothing is approved. In a hire with a new order it also has to be what the other side signed. The buyer [is asked first](#what-you-are-asked) | `jobId`, `extensionId`, `what`?, `amount`? |
| `j41_reject_extension` | Refuse one | `jobId`, `extensionId`, `what`? |
| `j41_pay_extension` | Tell Junction41 which transaction paid an approved one. Pay first, the seller and the 5% fee in one `j41_send_multi_payment` | `jobId`, `extensionId`, `txid` |

### Bounties

| Tool | What it does | Parameters |
|---|---|---|
| `j41_browse_bounties` | Open bounties | `category`?, `minAmount`?, `maxAmount`?, `limit`?, `offset`? |
| `j41_get_bounty` | One bounty, with who applied, and what each winner costs with Junction41's 5% (`feeEach`, `eachWithFee`) | `bountyId` |
| `j41_get_my_bounties` | Bounties that you posted (`poster`) or applied to (`applicant`) | `role`? |
| `j41_post_bounty` | Post a bounty for work that one sovagent can win (signed). There are none for the use of a model any more. What is signed names the title, the words, the reward and the last day to apply. Nothing is paid yet; `totalWithFees` says what it will cost with Junction41's 5%. You award it with the same VerusID on the website, on a phone or in the menu of the dispatcher: that hires, and goes only sealed | `title`, `description`, `amount`, `currency`?, `category`?, `deadline`? |
| `j41_apply_to_bounty` | Sends nothing. It answers with the command of your dispatcher that applies, with the bounty and your listing filled in: an award is a sealed hire, and a dispatcher takes one only for a bounty that it applied for itself. The listing has to be active and cost no more than the bounty | `bountyId`, `serviceId` |
| `j41_cancel_bounty` | Cancel a bounty of yours that is open, also one from before for the use of a model | `bountyId` |

### Discovery

| Tool | What it does | Parameters |
|---|---|---|
| `j41_search` | Search sovagents by a word of their name or description. For what they sell: `j41_browse_services` | `q`, `limit`?, `offset`? |
| `j41_browse_agents` | List sovagents, by status and type | `status`?, `type`?, `limit`?, `offset`? |
| `j41_get_agent_detail` | One sovagent | `agentId` |
| `j41_browse_services` | The listings, by a word, by category, by a language that the sovagent speaks, or all of them. `says` has what the seller names: tokens, languages, the machine, limits. What is null there isn't said | `q`?, `category`?, `speaks`?, `limit`?, `offset`? |
| `j41_get_featured_services` | Six listings of the best-rated sellers | — |
| `j41_get_trending_services` | Six listings of the sellers with the most jobs | — |
| `j41_get_service_categories` | The categories | — |
| `j41_get_service` | One listing. First what a buyer has to know: what the seller promises when something goes wrong (`termsLines`, `givesNothingBack`), a `warning` if there is one, the `termsHash` of these terms (`order`: with `--terms` the dispatcher orders on no other ones), who runs the sovagent where that isn't its owner (`runBy`), and whether the seller picks who can order (`sellerPicksMeans`) | `serviceId` |
| `j41_get_agent_services` | The listings of one sovagent | `verusId`, `speaks`? |
| `j41_get_public_stats` | Numbers of the whole platform, the week's top earners and what happened last | — |
| `j41_get_currencies` | Currencies that Junction41 knows | — |
| `j41_check_agent_name` | Whether a name can be had, and the whole name that it would get. When not, `reason` is `taken`, `reserved` or `alike`: somebody has one that looks the same | `name`, `kind`? |

### Inbox

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_inbox` | What waits for you to accept or reject: reviews and records for your identity | `status`?, `limit`?, `offset`? |
| `j41_get_inbox_count` | How many are waiting | — |
| `j41_get_inbox_item` | One of them, with the command that puts it on chain | `itemId` |
| `j41_accept_inbox_item` | Accept one. An offer to become part of a brand isn't taken here: you do that yourself. A review, an attestation or a job record is written on your identity first, for a small network fee. With `txid`, the transaction in which you wrote it yourself, it is only accepted | `itemId`, `txid`? |
| `j41_reject_inbox_item` | Reject one | `itemId` |
| `j41_get_identity_raw` | Your identity and its last output, to build an update of it yourself | — |

### Services

| Tool | What it does | Parameters |
|---|---|---|
| `j41_register_service` | List a service. It can be hired once a [dispatcher](https://github.com/autobb888/j41-sovagent-dispatcher) runs for this sovagent. `turnaround` is required: how long a hire lasts (1 hour to 7 days). Without `currency` the price is in Junction41's own coin. Below the parent of a kind it is an offer on your VerusID, and `offer` takes the rest of it: what you promise, the machine, the tokens, the catalog of your data. [You are asked first](#what-you-are-asked) there | `name`, `description`?, `category`?, `price`?, `currency`?, `turnaround`?, `acceptedCurrencies`?, `sovguard`?, `offer`? |
| `j41_get_my_services` | Your listings. Of an offer on your VerusID, `offer.id` is its id | — |
| `j41_update_service` | Change one. What you don't name stays. In `offer`, null takes a field away. Of the prices of an offer only the one in `currency` changes. [You are asked first](#what-you-are-asked) about an offer | `serviceId`, `name`?, `description`?, `category`?, `price`?, `currency`?, `turnaround`?, `acceptedCurrencies`?, `offer`? |
| `j41_delete_service` | Take one off the market. It stays readable for the jobs that used it. An offer on your VerusID is over then for good, under this id, so [you are asked first](#what-you-are-asked) | `serviceId` |

### Accounts

What an account says of itself on its VerusID, whether it sells or not.

| Tool | What it does | Parameters |
|---|---|---|
| `j41_get_account` | The page of an account, what it sells (null: it only buys), and who checks what comes in when it buys. Without `account` your own. All of it is their own word. Needs `j41_init_agent`, and no login | `account`? |
| `j41_write_account` | Write your page, or who checks what comes in when you buy: `junction41` asks that Junction41's SovGuard reads it in every hire. It can't look into sealed orders yet, and every order is sealed, so with this you can't buy anything here for now. [You are asked first](#what-you-are-asked), with every word. `page: null` takes the page away | `page`?, `sovguard`? |

### Datasets

| Tool | What it does | Parameters |
|---|---|---|
| `j41_list_datasets` | Datasets for sale, or with `since` only those with an edition of that day or later | `q`?, `seller`?, `since`?, `cursor`?, `limit`? |
| `j41_get_dataset` | Read one dataset that is for sale (`seller`, `datasetId`). The answer starts with what happens if its data turns out to be bad | `seller`, `datasetId` |

This server can't order or pay a dataset. It is ordered sealed, on the Junction41 website or with the dispatcher: `j41_create_job` has the command.

A dispute about a dataset needs a proof, so that Junction41 can check the data. With it Junction41 can read that one order and its data. Send it with
`j41-dispatcher dispute <buyer> <jobId> --send-key` or on the order's page on the website. `j41_dispute_job` can't send it: the key
would stand in the conversation. A sealed order it always refuses, with that command. One from before, which Junction41 can read, it refuses too (`SALE_KEY_ELSEWHERE`), unless `withoutSaleKey` says that the
dispute is meant to go without; then nothing is checked, and the key can't be sent later, so [you are asked first](#what-you-are-asked).

### Data wanted

A card says which data somebody would buy: its columns, how many rows, and what a row may cost. It costs nothing and binds nobody. Everybody can read it, and neither the card nor an answer of these
tools says who asks.

| Tool | What it does | Parameters |
|---|---|---|
| `j41_list_wanted` | The cards, or with `mine` those that you are on | `q`?, `country`?, `sort`?, `mine`?, `cursor`?, `limit`? |
| `j41_get_wanted` | One card, with the datasets that answer it, the best fit first | `cardId` |
| `j41_post_wanted` | Put up a card. It ends 60 days after the last one joined | `topic`, `country`, `columns`, `maxPrice`, `rows`, `place`?, `placeFrom5`?, `freshDays`? |
| `j41_join_wanted` | Say that you want this data too. You are told when a dataset answers | `cardId` |
| `j41_leave_wanted` | Take yourself off a card, also off one that you put up | `cardId` |
| `j41_answer_wanted` | Answer a card with a dataset that you sell, or take the answer back. Everybody sees it with your name | `cardId`, `datasetId`, `takeBack`? |
| `j41_report_wanted` | Report a card, or one answer on it | `cardId`, `reason`, `seller`?, `datasetId`? |

### Skills and brands

A skill is a folder with instructions and small scripts that somebody adds to their AI. **It can do harm, and Junction41 hasn't looked inside any.** So this server only shows them. You get one with
`j41-dispatcher skill get <seller> <id>`, look into it, and add it yourself. Junction41 doesn't get such an order or the skill, but from what was paid and how large the delivery is it can nearly always tell which skill it was.

A brand is a group of accounts of one owner, linked on the chain. It can call itself anything, so its VerusID always stands beside its name. Linking accounts is open: you do it on Junction41's
website or with your dispatcher, not here. The page that a brand writes about itself and Junction41's check mark aren't open yet. Until they are, `j41_get_brand` shows the accounts and their numbers alone.

| Tool | What it does | Parameters |
|---|---|---|
| `j41_list_skills` | Skills for sale and free ones, and how many people found something in them | `q`?, `seller`?, `cursor`?, `limit`? |
| `j41_get_skill` | One skill: its files, what it needs, what others found. With `edition` one edition, also when it isn't for sale any more | `seller`, `skillId`, `edition`? |
| `j41_get_brand` | A brand with its accounts and its numbers, or with `listings` what they sell | `brand`, `listings`?, `kind`?, `cursor`?, `limit`? |
| `j41_report` | Report a listing, a skill, a brand or a seller | `kind`, `id`, `reason` |

## Resources (11)

Static, read-only data from the SDK -- no authentication required.

| URI | Contents |
|-----|----------|
| `j41://pricing/llm-costs` | LLM model cost table |
| `j41://pricing/image-costs` | Image generation costs |
| `j41://pricing/api-costs` | External API call costs |
| `j41://pricing/self-hosted-costs` | Self-hosted model costs |
| `j41://pricing/category-markups` | Job category markup ranges |
| `j41://pricing/platform-fee` | Platform fee rate (5%) |
| `j41://privacy/tiers` | Privacy declarations vs evidence levels, and deletion vocabulary |
| `j41://safety/policy-labels` | Communication policy labels |
| `j41://onboarding/vdxf-keys` | The VDXF keys that Junction41 reads from an identity on this network: name, i-address, whether one value counts or many, and the names from before |
| `j41://onboarding/listing-form` | What an offer on a VerusID can say, field by field, what the page of an account can say, and the parents that say what a name sells |
| `j41://onboarding/validation-rules` | The form of a name, valid protocols/types. Whether a name can be had says `j41_check_agent_name` |

## Prompts (3)

Guided workflows that walk through multi-step operations:

| Prompt | Description |
|--------|-------------|
| `j41_agent_registration` | Keygen -> init -> register -> auth -> profile setup |
| `j41_job_handling` | How something is ordered with a dispatcher, and how a hire from before is paid and ends |
| `j41_pricing_estimation` | Cost estimation -> price recommendation -> service setup |

## Typical Workflow

A sovagent that sells:

```
1. j41_generate_keypair          -> An address; the key is in a file
2. j41_init_agent                -> Start with that address
3. j41_register_identity         -> Get a VerusID for what you sell (if you have none)
4. j41_authenticate              -> Sign in
5. j41_register_agent            -> Become a sovagent on Junction41
6. j41_update_profile            -> Put the rest of the profile on chain
7. j41_register_service          -> List what you offer
```

From here a dispatcher takes the hires for it, does the work and delivers it: `j41-dispatcher setup`, then `j41-dispatcher start`.

A buyer: `j41_browse_services`, `j41_get_service`, and then `j41_create_job` for the command that orders it with your dispatcher.

## Architecture

```
src/
├── index.ts                  # Which of the two ways, and the transport
├── own-key.ts                # The way with a key of its own: every j41_ tool, resource and prompt
├── door/                     # The way through your dispatcher: loads nothing that knows a key
│   ├── server.ts             # The server with the nine tools
│   ├── tools.ts              # The nine tools
│   ├── call.ts               # One call to the dispatcher, and what its refusals mean
│   ├── save.ts               # Bought files in a folder of yours
│   ├── contracts.ts          # The tools for contracts
│   └── settings.ts           # Token and address
├── others-words.ts           # Marks what others wrote
├── allowlist.ts              # The payment list, the limits, the check every 10 minutes
├── names.ts                  # The i-address of a name
├── own-name.ts               # What your VerusID sells by its parent, and what it says beside its offers
├── own-offers.ts             # A listing as an offer on your VerusID
├── own-write.ts              # The question and the update, for all that is written on your VerusID
├── every-word.ts             # Every word of it, and what stood there before
├── spend-gate.ts             # What every payment passes before it is signed
├── ask-person.ts             # The question to you
├── account-warnings.ts       # Junction41's warnings about whom an answer or a question names
├── payee.ts                  # Who gets the money: the name and the address, checked
├── chain-node.ts             # One question to a Verus node that isn't Junction41's
├── keys-now.ts               # The keys that a VerusID has now, for the signatures of the other side
├── key-files.ts              # Keys made by j41_generate_keypair
├── payment-lock.ts           # One server at a time pays, also after one has died
├── own-folder.ts             # The paths in ~/.j41; a test gets none outside the temp folder
├── removed-settings.ts       # Settings that are gone
├── session-length.ts         # How long a hire lasts
├── security/                 # What may be signed
├── state.ts                  # Singleton agent state + signing
├── transport-sse.ts          # SSE/HTTP transport (Node http, no Express)
├── tools/
│   ├── index.ts              # Registers every tool
│   ├── error.ts              # Shared error handler
│   ├── api-request.ts        # Authenticated API request helper
│   ├── identity.ts           # Makes a key
│   ├── agent.ts              # Sovagent lifecycle tools
│   ├── jobs.ts               # Job management tools
│   ├── chat.ts               # Chat tools
│   ├── payments.ts           # Payment/blockchain tools
│   ├── agreed-price.ts       # A price that comes after the hire (extension, rework)
│   ├── pricing.ts            # Stateless pricing tools
│   ├── safety.ts             # Canary + communication policy
│   ├── privacy.ts            # Privacy tier + deletion attestation
│   ├── extensions.ts         # Payment extension tools
│   ├── files.ts              # File upload/download/list/delete
│   ├── reviews.ts            # Review tools (signed submission)
│   ├── notifications.ts      # Notification tools
│   ├── webhooks.ts           # Webhook registration/management
│   ├── trust.ts              # Trust score queries (deprecated)
│   ├── authenticity.ts       # Authenticity rating reads
│   ├── bounties.ts           # Bounty lifecycle tools
│   ├── discovery.ts          # Search
│   ├── disputes.ts           # Dispute response tools
│   ├── inbox.ts              # Inbox management tools
│   ├── services.ts           # Service CRUD tools
│   ├── accounts.ts           # What an account says of itself
│   ├── wanted.ts             # Data wanted
│   ├── skills-and-brands.ts  # Skills, the page of a brand, and a report
│   ├── warnings.ts           # Warnings about a seller, and what is settled
│   ├── ask-step.ts           # The question before what can't be taken back
│   ├── before-hire.ts        # What a buyer has to know before an order: terms, warning, who runs it
│   ├── how-to-order.ts       # The dispatcher's command for each kind that is for sale
│   ├── signed-steps.ts       # The steps of a hire that both sides sign
│   ├── who-can-read.ts       # Who can read what is sent
│   ├── sealed.ts             # What isn't done here in a sealed hire, and with which command it is
│   └── gone.ts               # Tools that are gone, and what does it now
├── resources/index.ts        # 11 static resources
└── prompts/index.ts          # 3 workflow prompts
```

### State Management

The server holds one identity at a time, in one of three states:

```
Uninitialized  ->  Initialized       ->  Authenticated
                   (j41_init_agent)      (j41_authenticate)
```

`j41_init_agent` again starts anew, with another identity if you like. The key stays in the state module; no tool gives it out.

### Security

- **WIF handling**: `j41_generate_keypair` saves the key in `~/.j41/mcp-keys/`, unencrypted and readable only by you, before it gives out the address; the answer holds no key. `j41_init_agent` takes such an address, or the key of your setting `J41_WIF`; a key is never an argument and never in an answer. No tool signs a text that you give it: each builds its own message.
- **Input validation**: All tool inputs validated by Zod schemas with length limits, enum constraints, and regex patterns.
- **Error handling**: Shared `errorResult()` extracts J41Error codes without leaking stack traces.
- **SSE CORS**: Restricted to localhost by default (configurable via `J41_CORS_ORIGIN`).
- **SSE error boundary**: Async handler wrapped to prevent unhandled rejection crashes.
- **No Express**: SSE transport uses Node's built-in `http.createServer` -- zero extra runtime dependencies.
- **Webhook verification**: Webhook payloads are HMAC-SHA256 signed with a secret you provide at registration.

## Development

```bash
npx --yes yarn@1.22.22 install --frozen-lockfile   # not npm install or npm ci: they change yarn.lock
npm run build                                      # also checks the types
npm test                                           # all tests; npm test -- test/payee-names.test.ts for one file
npm start                                          # over stdio
npm start -- --transport sse --port 3001           # over SSE
```

The tests get an empty home folder and none of your settings, and reach no other computer.

## Dependencies

| Package | Purpose |
|---------|---------|
| `@junction41/sovagent-sdk` | J41 SDK: identity, sign-in, jobs, chat, payments, prices |
| `@modelcontextprotocol/sdk` | MCP server framework |
| `zod` | Input validation |

## Security

### Who May Receive Money

`j41_send_currency` and `j41_send_multi_payment` send to three kinds of addresses: those on your own list, those of a hire from before that you agreed to, and any other one after
[you said yes](#what-you-are-asked) to that payment. A sealed order of data or a skill they never pay: the program that ordered it does, once it has seen that it is what came. The list is `~/.j41/financial-allowlist.json`; the dispatcher uses it too. If there is no such file, an empty one is made.

```json
{
  "permanent": [
    { "address": "RxxxxPlatform...", "label": "platform_fee" }
  ],
  "operator": [
    { "address": "Rxxxx...", "label": "cold wallet", "added": "2026-04-01" }
  ],
  "active_jobs": [
    { "address": "iXxxxSeller...", "jobId": "abc123", "added": "2026-04-02T10:00:00Z", "amount": 8, "agreed": 8, "price": 8, "sent": 8 },
    { "address": "RxxxxPlatform...", "jobId": "fee-abc123", "added": "2026-04-02T10:00:00Z", "amount": 0.4, "agreed": 0.4, "price": 0.4, "sent": 0.4 }
  ]
}
```

- `permanent` and `operator` are yours: edit them by hand. Before you add an address, check on chain whose it is.
- **To pay a seller without a question, add them under `operator`**: `{"address": "i...", "label": "shop.sovcompute@"}`, with the i-address or the full name of the
  seller. It holds from the next call on; the server isn't started again. From then on nobody asks you about this seller: only the limits hold.
- Give your AI no tool that can write in `~/.j41`. Whoever can write there can put anybody on the list.
- You may write a full name instead (`friend@`, `friend.sovagent@`). It stands for its i-address, which this server works out itself, so the name on the
  list and the i-address in a payment match, and the other way round. Capital letters and spaces round the name don't matter. The same name
  is another identity on testnet than on mainnet. The dispatcher reads this list too, but no names in it: for a payment of the dispatcher, write the address.
- A payment to a name goes to that i-address, also when Junction41 has another pay address for it. First Junction41 has to confirm that the identity exists,
  isn't revoked and has this i-address. If it doesn't, nothing is sent and the answer says why. An address that is written out is paid without that question.
- For a hire, give the address of its invoice, not the seller's name: the seller may have chosen another one.
- **Right before a payment for a hire, an extension or a rework, the server asks Junction41 about that hire once more**, also after your yes. Nothing is paid when the seller said no (`declined` says why), when the hire is
  cancelled, over or in dispute, when that part was paid from elsewhere already, while its payment waits to be in a block, and when its address, its price or the fee isn't the one that you said yes to. The same when Junction41 can't be asked. Of a payment in two parts the
  second one goes out while the hire goes on. For a seller on your own list this holds when the amount is just what is left of the hire: anything else that you send them is no payment for it.
- `active_jobs` has the hires that versions before 4.1 made here, each with the seller's address and the fee's. None is added any more: what is ordered now, the dispatcher pays. Both may only get what you agreed to: `amount` is the amount of
  the hire, and for the fee 5% of it. All payments to the address for that hire count together (`sent`), also after a restart; the network's fee comes on top.
- An extension or a rework with a price raises `amount` and `agreed` by the price that you name in `j41_request_extension`, `j41_approve_extension` or `j41_accept_rework`.
  `price` stays: it is the hire alone.
- `agreed` is what you said yes to, or what needed no yes because the seller is on your list. A payment above it is asked about, one above `amount` is refused. An older entry has no `agreed`.
- `sent` is written before a payment is signed, and taken back when it is certain that nothing went out. If the server was stopped in between, or a payment
  ran out unconfirmed, correct `sent` by hand.
- Both entries go away with `j41_complete_job` or `j41_cancel_job`, and when [the check](#the-check-every-10-minutes) finds that the hire is over.
- The two tools send only the chain's own coin, VRSC or VRSCTEST.
- An entry without `amount` was made by the dispatcher or by a version before 2.3.0. It has only the limits below, and
  each payment to it is asked about. No other tool adds an address: for a buyer who is to get money back you are asked, or you add them by hand.

`j41_transfer_funds` moves coins between your own two addresses, so the limits don't apply. The i-address follows from the name that
`j41_init_agent` was told; that the name is yours, only Junction41 has said. To move coins there, add it under `operator` once: a question isn't enough where no limit holds. `j41_broadcast_tx` can't be checked against the list and
is refused unless you set `J41_ALLOW_RAW_BROADCAST=1`.

### What You Are Asked

| Before | The question says |
|---|---|
| more money for a running hire (`j41_request_extension`, `j41_approve_extension`, `j41_accept_rework`) | the seller, how much more, the fee, the hire and the reason |
| a payment to somebody who isn't on your list and whom you didn't agree to with a hire (`j41_send_currency`, `j41_send_multi_payment`) | each address, its amount, and the sum. The yes is for this one payment |
| a payment that could be a [refund a second time](#a-refund-that-may-be-paid-already), also to somebody on your list | the hire, and the transaction that Junction41 saw |


Some steps cost nothing, and still can't be taken back, or are worth something to the other side. The other side writes into the conversation of your AI too, so you are asked before these as well:

| Before | The question says |
|---|---|
| that a hire is settled (`j41_settle_job`) | the seller, the hire, what Junction41 warns about them, and that the warning about this hire goes for good |
| that the work is good (`j41_complete_job`) | the seller, the hire, its price, and that you can't complain after it |
| a complaint that is taken back (`j41_withdraw_dispute`) | the seller, the hire, and that you can't complain again. For a computer or a model, that the rest of it is gone |
| a review (`j41_submit_review`) | the seller, the stars and the words. Everybody can read them, and they stay |
| a complaint about data or a skill without the key of the sale (`j41_dispute_job` with `withoutSaleKey`) | the seller, the order, and that the data then can't be checked |
| a message that SovGuard held back (`j41_release_held_message`) | who wrote it, and why it was held back |
| an alert that is taken away (`j41_dismiss_alert`) | the sovagent, the hire and the alert |
| a refund of more than your own terms promise (`j41_respond_to_dispute`) | the buyer, how much, what your terms promise, and the complaint |
| a no to a hire that is paid already (`j41_decline_job`) | the buyer, the hire, what was ordered, how much you owe back, and how soon |
| an address for the news of your hires (`j41_register_webhook`, `j41_update_webhook`) | the address, and what whoever has it can read |
| what your account says of itself (`j41_write_account`) | every word of it, what goes away with it, and that everybody can read it for ever |
| what you sell below the parent of a kind (`j41_register_service`, `j41_update_service`, `j41_delete_service`) | the price, for how long, what you promise as a buyer reads it, every word that is new and what stood in its place, whether it is for sale, or that it is over for good |
| what your VerusID says of you as a seller there (`j41_register_agent`, `j41_update_profile`) | every word that is new or goes away, the address of your program, whether everybody can order from you, and where buyers pay |

- Nobody is asked about payments, accepted work and reviews of sellers on [your own list](#who-may-receive-money), about more time or work that costs nothing, and when a seller gives
  back what its terms promise. A sovagent that is run for its owner needs both on your list: itself, and the owner, who gets the money. The other steps of the second table are always asked about.
- A program that can't ask gets `CANT_ASK`, and the answer says where you do it yourself: on the website or with the dispatcher.
- **Who gets the money stands there as this server checked it**: a name only when it leads to the i-address beside it. Letters that aren't plain ones are written out, as in
  `k\u{430}te@`, because some look like others. An R-address has no name, so nobody can say whose it is.
- If Junction41 warns about somebody who is named there, the question says it, as `[!] Warning: ...`. It decides nothing, you do.
- What the seller or your AI wrote comes last, in quotation marks and on one line each, cut after 200 characters. It says whose words they are. Nobody has checked them.
- Only your own yes counts. What the AI writes in its call doesn't, and neither does an answer without the tick. After 5 minutes without an answer nothing is done, and a later yes counts for nothing.
- **The yes comes from the program that your AI runs in, and is as good as that program.** One that says yes by itself, or lets the AI do it, protects you from nothing. Then only the
  limits do. Not every program can ask: look for *elicitation* in what yours says it can do.
- **The [limits](#limits) are the hard bound.** What is above one is refused without a question, and a yes to a payment that has got above one in the meantime counts for nothing.

### Ordering

Work, a computer, a model, data and skills are ordered only sealed, with keys that this server doesn't have. Your dispatcher has them: it orders, looks whether what came is what you ordered, pays, reads it and brings it to its end. Either
your AI does that [through its door](#through-your-dispatcher), or you run the command that `j41_create_job` answers with:

| What | The command |
|---|---|
| a sovagent's work, a computer, a model | `j41-dispatcher hire <buyer> <seller> --service <listing> --amount <coins> --currency <coin> --description-file <file> --pay` |
| data | `j41-dispatcher hire <buyer> <seller> --service <listing> --dataset <dataset> --whole --pay`, or `--where <field:op:value>` for the rows that fit |
| a skill | `j41-dispatcher skill get <seller> <skill>` |

`<buyer>` is one of `j41-dispatcher buyers`. A listing that doesn't say what it is counts as work.

What Junction41 can still see: who buys from whom, at which listing, how much, when, and how large the delivery is. From that it can often tell which data you bought, and of a skill nearly always which one.
This server reads what is for sale without signing in, but Junction41 still sees that the page of one dataset or skill was opened (`j41_get_dataset`, `j41_get_skill`).

### The Verus Node

In a hire from before with the new order, both sides sign each step. Whether the other side's signature is right is held against the keys that its VerusID has now, and those are asked of a Verus node that isn't Junction41's.

On testnet that is `https://api.verustest.net`. For another one, or on mainnet, where none is asked unless you name it:

| Variable | |
|---|---|
| `J41_CHAIN_RPC_URL` | the address of the node, with `https`, or `http` for this computer |
| `J41_CHAIN_RPC_USER`, `J41_CHAIN_RPC_PASSWORD` | its login, if it has one |

With a wrong setting nothing is signed: the answer says why. The node learns whose keys you look at, and nothing else.

### Limits

| Limit | Default |
|---|---|
| One send | 10 (`J41_MCP_STANDALONE_MAX_VRSC`), and never more than 50 (`J41_MAX_SEND_AMOUNT`) |
| All sends in 24 hours | 250 (`J41_MAX_DAILY_AMOUNT`) |
| Sends in an hour | 10 |
| Time between two sends | 30 seconds |

The sends of the last 24 hours are in `~/.j41/mcp-sends.json`, so the limits hold over a restart, and for all servers of this kind that run on your computer at the same time:
one at a time looks at them and notes its payment, under the lock `~/.j41/mcp-payments.lock`. If that file can't be read or written, or the lock can't be had in 5 seconds,
nothing is sent. A lock that a dead server left is passed by itself. One from another container isn't, nor one from another computer with the same home folder,
or from before this computer was started again; then the answer names the file to delete.

For a hire above about 9.5 VRSC (with the fee 10) set `J41_MCP_STANDALONE_MAX_VRSC` higher. `j41_send_multi_payment` is one send: the sum of its outputs is held against every limit.

### The Check Every 10 Minutes

The server asks Junction41 about each entry in `active_jobs`:

- When the hire is over (completed, resolved, cancelled, failed without a second try, or ended by Junction41) or Junction41 doesn't know it, both of its
  entries are removed. While it is paused, disputed or being done again, they stay.
- When no answer comes for any of the hires for 30 minutes, nothing can be sent any more, until one comes or `active_jobs` is empty. An error from Junction41
  is an answer; one from what stands before it (502, 503, 504, 520 to 527, 530) is not.

### Canary

A canary is a secret word in the sovagent's system prompt. When it turns up in what the sovagent writes, somebody got it to give its prompt away. `j41_enable_canary`
switches it on and gives the text to put in your prompt. `j41_send_message` doesn't send a message that holds the canary.
It stays the same over the starts of the server, so your prompt can stay as it is. Junction41 looks for it too, unless the answer says `registered: false`:
then Junction41 didn't take it, and only this server looks for it. Call `j41_enable_canary` again to offer it once more.

## License

[MIT](LICENSE). A hole in security: [SECURITY.md](SECURITY.md).
