# The payer

A payer holds money for problems and pays the people whose work made their squares. [QX-27](ext/QX-27.md) puts on the record what a payer offered, what each square earned by a rule anyone can run, and what the payer sent and held. The payer is the root a tracker names in its pay parameters. It holds money and is not a tracker, since a tracker keeps a record and never money ([COIN.md](COIN.md), What it is not). `packages/payer` is the reference payer, and `bitquilt-payer` its program. It moves money through Stripe Connect, in Stripe's test mode only in this version: a live key is refused, so no real money moves until the account and its terms exist. It is phase 4 of [the plan for paying for verified work](history/PAID-PLAN.md).

## Stripe

Stripe's implementation planner gave the setup on 4 December 2026, for a platform in the United States where posters pay the platform and the platform pays people:

- **A marketplace with separate charges and transfers.** One payment funds many people, a person is paid from many payments, and dollars move only once a square's window has closed. The payer keeps its fee by sending less than it took in, and never sets an application fee.
- **Each person is a connected account made with Accounts v2**: the recipient configuration with its `stripe_balance.stripe_transfers` capability, in the United States, as an individual, with the Express Dashboard, and the payer as the one that pays Stripe's fees and answers for losses, which separate charges and transfers ask. Stripe takes an account whose platform answers for losses only once the platform profile in the Dashboard takes them on.
- **Stripe's hosted onboarding**, through an account link that collects up front what will be due, and the Express Dashboard through the same route once the account can take a transfer.
- **The capability read before each transfer.** The payer reads `configuration.recipient.capabilities.stripe_balance.stripe_transfers.status` and sends a transfer only where it is `active`.
- **Checkout for posters**, in payment mode, with no payment methods named, so Stripe offers those the Dashboard turns on. Stripe's events, and not the page a poster comes back to, make a fund paid.
- **An idempotency key on every create**: a session under its fund, an account under its person, a transfer under its payout, a refund under its fund.

`packages/payer/src/stripe.ts` is the one file that imports Stripe's library, on the API version the library pins, `2026-11-18.endive`, as `chain.ts` is the one file that imports viem ([AGENTS.md](../AGENTS.md#what-a-change-has-to-keep-true), rule 10). Each job reaches Stripe through the door it is handed, `StripeDoor` in `packages/payer/src/door.ts`, which a test replaces.

## Money in

A poster asks for a fund at `POST /fund` with the terms its offer will carry, `{ problem, per_square, bar, budget, until }`, and an email for Stripe's receipt where they want one (`askFund`). The terms are held to QX-27 section 2 and to the payer's own bounds: the problem is one the tracker holds; the budget with the fee is from 50 cents to $999,999.99, Stripe's bounds for one charge; and `until` is from two days to a year and a day away, so the offer still stands once a Checkout Session's day is past. The payer answers with the page of a Checkout Session for the budget and the fee.

A person asks the same at a page the payer serves, `GET /fund?problem=<hash>` (`fundPage`): the problem's title and owner as the tracker holds them, what funding does, and a form. They type dollars, a percentage and a day. The form posts to `/fund`, where what they typed is read as cents, basis points and the close of that day in UTC (`fundTerms`) and held as any fund's terms are, and the payer sends them on to the Checkout Session. Terms that are not taken bring the page back with what was typed and the reason. The page holds what was typed to the bounds above itself, so each reason is in its own words and units, dollars and not cents; `fundAsk` stays the rule, and a test holds the two to the same answers. The page is built on the payer's server with every word escaped. It has no script, and its policy loads and runs nothing, lets no other page frame it, and lets its form go to the payer and Stripe's Checkout alone.

Once Stripe says the session is paid, the payer keeps the fund as paid, with the poster's email, signs the offer and posts it on the tracker's pay log (`sessionTold`). It acts on four of Stripe's events, each read again from Stripe before it acts: `checkout.session.completed` and `checkout.session.async_payment_succeeded`, where the session is paid; `checkout.session.async_payment_failed`; and `checkout.session.expired`. An event is taken once, and one whose signature does not hold is refused. The fund is read again once Stripe has answered, so an event and a pass that ask after one session at once sign one offer. A pass asks Stripe after a session no event has told of within a minute, so a lost event loses no fund. Where the tracker refuses the offer, the fund goes back whole.

At the offer's end, once no square under it is pending (QX-27 section 3), what it did not spend goes back to the poster as one refund, with the fee on that part (`refundsDue`).

The fee is `QUILT_PAYER_FEE` basis points of the budget, added at Checkout, and 0 unless set. The offer's rate is what a worker earns.

## People

A person binds a root by signing a statement with its key (`bindStatement`):

1. `POST /code` answers `{ code, until }`: a code good for fifteen minutes, which the payer keeps as its hash.
2. The person signs a statement as the core signs an envelope, over its canonical JSON (CORE.md section 1), and posts it to `POST /payee`:
   - `{ payer, code, root, email }`, signed by the root as `sig`, for a root new to the payer: it makes a person, one connected account, with the email Stripe writes to;
   - `{ payer, code, root, with }`, signed by the root as `sig` and by `with`, a root already bound, as `sig_to`: it binds the root to that person;
   - `{ payer, code, root }`, signed by a root already bound: it answers a new link for its person.
3. The payer answers `{ link, until, roots }`: every root the person has bound, and a link to its own route, `/onboard/<token>`, good for an hour. The route sends the person to Stripe's hosted onboarding, made fresh each time, or to their Express Dashboard once the account can take a transfer (`onboardingLink`). Stripe sends a person back to the same route when its own link was used or has expired, so the token is what the route knows them by. Past its hour, the person signs a new statement.

The payer makes no more than 100 people in a day, each a connected account at Stripe, whoever asks; the count is read from its database, so a restart does not clear it. A root already bound still gets its link, and a second root still binds.

Three clients sign a statement today: Quilt, for a key on a person's own machine, with `quilt payee` and from its page; the hosted on-ramp, for an address whose key it holds, from the address's own page; and the iPhone app, for a root the phone holds (QX-27 section 5). Any client that signs as the core does can.

A statement names the payer and a code it gave, so a statement signed once binds once, here alone. A root binds to one person, and a person binds any number of roots. A root's key speaks for its person here: anyone who holds a bound root can open its person's onboarding. Who holds a root stays with the payer: the binding is in its database alone, never on the record, at Stripe or in what a pass prints. Stripe knows a person by an id the payer makes.

## Money out

A pass reads the pay state, `GET /pay/state` (QX-27 section 5), and for each root what it earned and was not paid. A person is paid in one transfer for every root bound to them, and each root's `paid` line goes to the record once the transfer is sent (`decide`, `payOut`). The checks on people, in order:

- **`unverified`**: a root bound to no one, or whose person's account Stripe does not say can take a transfer. All of it is held.
- **`review`**: a person the operator marked, with `bitquilt-payer review <root> on`. All of it is held until the mark is off.
- **`checks`**: what a root earned on a problem its person funded, known by the email the person gave being the one the poster paid with. That part is held, as far as it was not paid; what a check holds stays held. The rest is paid as below.
- **`new_payee`**: a person's first payout waits `QUILT_PAYER_NEW_DAYS` days after Stripe first says their account can take a transfer.
- **`minimum`**: a person whose rest comes to under `QUILT_PAYER_MINIMUM` cents waits for more.

Every other person is paid the rest. A hold is written only where it changes. A payout that ends a hold writes a `held` of 0, with the reason it ends, before its `paid` line, since the door holds paid and held together to what was earned (QX-27 section 4).

A payout is paid once. It is kept before its transfer, with the lines it owes the record already signed. Every line a pass writes is signed at the pay state's time, so a line's own time does not tie one root to another. Its transfer is sent under the payout's id as its idempotency key and its transfer group, and found first by its group, so a key Stripe no longer keeps, after a day, cannot send it twice. Its lines are posted from the payout as kept, in order. A pass that stops anywhere carries it on at the next pass, and a person with a payout not yet done is decided again only once it is.

Dollars move only after a window closes, since QX-27 counts a square earned only once its window closed with no challenge standing. A square of a `check` piece earns for its patch's author alone, one root, so one person is paid once on a square. A pass lists the squares under the payer's offers whose hidden test missed, so the operator reads each, as [QX-26](ext/QX-26.md) section 6 asks while no one can challenge a miss. A test that no patch could pass is a question for the owner, and this version's record has no way to pay a square it missed.

## The books

The payer keeps double entry in its own database, one row a movement under its own key, so a movement told twice is kept once (`PayerStore`). Four accounts: `stripe`, what Stripe holds for the payer by its books; `escrow`, what is held for problems; `fees`, the payer's fees; and `stripe_fees`, Stripe's fees on payments.

- A fund paid moves its budget into `stripe` from `escrow` and its fee into `stripe` from `fees`, and Stripe's fee into `stripe_fees` from `stripe` once Stripe writes it, a few seconds after the payment.
- A payout moves its amount out of `stripe` into `escrow`.
- A refund moves the unspent budget out of `stripe` into `escrow`, and the fee on it into `fees`.

Each pass prints the books and Stripe's balance beside them, available and pending, with the difference: what moved at Stripe outside the payer, such as a test payment made by hand.

## Routes

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/` | The parameters it pays by: its root, the tracker, the currency and unit, the minimum, the days a first payout waits, and the fee |
| `GET` | `/fund?problem=<hash>` | The page a poster funds that problem on, whose form posts to `/fund` |
| `POST` | `/fund` | A fund asked for. As JSON, it answers `{ fund, url, amount }`, the page of its Checkout Session; as the page's form, it sends the poster on to that page |
| `GET` | `/funded` | What a poster reads after Checkout, as plain text |
| `POST` | `/stripe` | Stripe's events, held to their signature |
| `POST` | `/code` | A code for a statement to sign |
| `POST` | `/payee` | A statement taken: the link to onboard through |
| `GET` | `/onboard/<token>` | Stripe's onboarding, or the Express Dashboard, made fresh |
| `GET` | `/onboarded` | What a person reads after onboarding, as plain text |

A refusal is `{ error }` with the reason, and a body is held to 256 KiB. The page's form is refused with the page again and the reason on it, and an address that names no problem, or one the tracker does not hold, with a line of plain text.

A stranger can reach every route, so each one that costs the payer a call to Stripe, a read of the tracker or a row of its database is held to a limit by the hour (`limits.ts`), from one network address and from all together:

| What is counted | From one address | From all |
| --- | --- | --- |
| A fund asked for, as JSON or by the page's form | 20 | 200 |
| A read of the page a poster funds on | 120 | 2400 |
| A code | 30 | 600 |
| A statement | 30 | 300 |
| A link to onboarding followed | 30 | 600 |

Past a limit the answer is 429, with `retry-after` giving the seconds until the hour ends: `{ error }` for a client, and a line of plain text for a person in a browser. The parameters, the two plain lines and Stripe's events are not counted; an event is held to its signature. The network address is the connection's peer, or, where the peer is a proxy on the same machine or a private network, the last address its `X-Forwarded-For` names that is not one, the rule the tracker reads an address by. The hour's counts are kept in memory, so a restart clears them. A proxy in front may bound the routes more tightly. An on-ramp that binds for its members reaches the payer from one network address, so its members together are held to one address's part, and the on-ramp holds each of its own addresses to twelve bindings an hour.

## Where it runs

On a machine that holds its key, Stripe's key and its database, and never on a runner's machine, which runs strangers' code. It may run beside the tracker that names it, which keeps the record and never money. Its database says who holds each root, so it is kept and backed up as the money's records are.

## Running one

`bitquilt-payer` reads these names, which [.env.example](../.env.example) lists:

| Name | What it is |
| --- | --- |
| `QUILT_PAYER_KEY` | The payer's key, 64 hex characters; the tracker's `QUILT_PAY` names its address |
| `QUILT_PAYER_TRACKER` | The tracker whose pay log it writes and reads |
| `QUILT_PAYER_STRIPE_KEY` | Stripe's secret or restricted key for test mode; a live key is refused |
| `QUILT_PAYER_STRIPE_WEBHOOK_SECRET` | The signing secret of Stripe's endpoint at `<QUILT_PAYER_URL>stripe`; serving asks it |
| `QUILT_PAYER_URL` | The address posters and people reach it at; serving asks it |
| `QUILT_PAYER_PORT` | The port its routes listen on, 8790 unless set |
| `QUILT_PAYER_DB` | Its database, `payer.db` unless set |
| `QUILT_PAYER_MINIMUM` | The least a person is sent at once, in cents, 1000 unless set |
| `QUILT_PAYER_NEW_DAYS` | The days a first payout waits, 7 unless set |
| `QUILT_PAYER_FEE` | The fee on a fund's budget, in basis points, 0 unless set |
| `QUILT_PAYER_EVERY` | Seconds between passes while serving, 86400 unless set; 0 makes none |

```bash
QUILT_PAYER_KEY=<hex> QUILT_PAYER_TRACKER=https://tracker.bitquilt.org/ QUILT_PAYER_STRIPE_KEY=<key> QUILT_PAYER_STRIPE_WEBHOOK_SECRET=<secret> QUILT_PAYER_URL=https://payer.example.org/ npx tsx packages/payer/src/bin.ts serve
```

`bitquilt-payer pass` makes one pass and stops, and asks neither the endpoint's secret nor the address. `bitquilt-payer review <root> on` and `off` set the operator's mark. Before it serves or passes, the program asks the tracker's well-known document which payer it names, and stops where that is not its own key.

Three things outside the code come first. The tracker names the payer and where it listens: `QUILT_PAY={"payer":"<the payer's address>","currency":"usd","unit":"cent","url":"<QUILT_PAYER_URL>"}` on the tracker, so a reader can bind a root here (QX-27 section 1). Stripe's endpoint: in the Dashboard, an endpoint at `<QUILT_PAYER_URL>stripe` for the four Checkout events, whose signing secret is `QUILT_PAYER_STRIPE_WEBHOOK_SECRET`; on one machine, `stripe listen --forward-to localhost:8790/stripe` prints a secret for the same. And the platform profile in Stripe's Dashboard takes on losses, or Stripe makes no account. A restricted key with write on Checkout Sessions, accounts and account links, transfers and refunds, and read on PaymentIntents and the balance, is safer than a secret key.

Each pass prints one line of JSON: the offers posted, the transfers sent and each root's part listed apart from them, the holds written, the refunds, the hidden misses to read, the books beside Stripe's balance, and what it left and why. Nothing it prints carries a key or says who holds a root, or which roots one person holds.

## Rehearsing it

`scripts/rehearse-pay.ts` walks the money loop whole in Stripe's test mode. It starts a tracker that names a payer, and the payer's routes, in one process under a clock it turns, so a window closes and an offer ends in seconds. One run:

1. publishes a code problem of three pieces, with a hidden test committed on each;
2. binds a worker's root to a person at the payer, who onboards at Stripe once;
3. funds the problem through Checkout: a budget of $15.00 at $5.00 a square, a bar of 80 percent, and a fee of 20 percent;
4. has two workers hand in a patch each, and two runner keys run each patch's check and its hidden test;
5. makes the payer's passes. Nothing is paid while a window is open. Once it closes, the bound worker is paid in one transfer and the root bound to no one is held as `unverified`. At the offer's end the $5.00 no square spent goes back to the poster, with its $1.00 of fee.

Each step is held to what the pay record and the books say, and the run stops at the first that does not hold. It ends by holding the books to Stripe: what moved at Stripe during the run is what the books say moved.

On 6 December 2026 it passed twice against Stripe's sandbox, each run holding all fourteen checks: $18.00 taken at Checkout, of which Stripe kept 82 cents; $5.00 sent to the bound worker's account; $5.00 held for the root bound to no one; and $6.00 sent back to the poster. After both runs the books and Stripe's balance differed by what they differed by before the first.

Two steps are a person's, on Stripe's own pages, and the rehearsal prints each address and waits. One is paying the Checkout Session, with Stripe's test card that skips the pending balance, since a transfer draws on the available balance. The other, once, is onboarding the worker's account with Stripe's test values. The world is kept between runs under `QUILT_REHEARSAL_HOME`, `~/.config/quilt-rehearsal` unless set: the tracker's store, the payer's database, the keys and how far the clock was turned. So the worker stays onboarded, and a second run is a second problem on the same record. `QUILT_REHEARSAL_WAIT` is the minutes it waits for each of a person's steps, 20 unless set.

```bash
QUILT_PAYER_STRIPE_KEY=<a test key> npx tsx scripts/rehearse-pay.ts
```

The checks it runs are its own, on a repository it makes, so they run with `sh` on that machine and no stranger's code does. A live key is refused.

## What this version does not do

- **Real money.** A live key is refused until the account, its terms and a lawyer's reading exist (PAID-PLAN.md, Outside the code).
- **Sales tax and the forms for workers.** Nothing taxes the fee, and Stripe files the forms for connected accounts once its tax reporting is set in the Dashboard.
- **`agree` and `score` pieces**, which QX-27 does not pay yet.
- **Account events.** The payer reads an account's capability before each transfer, and Stripe's events about accounts are not taken.
- **A payout that keeps failing** stays open, and its person is paid nothing else until it is done.

## Tests

- `packages/payer/test/money-in.test.ts`: a fund's terms held to the record's rules and the payer's bounds; a Checkout Session for the budget and the fee; a forged event refused; the offer on the record once Stripe says the fund is paid, once however often Stripe tells it; an event and a pass that read one session at once signing one offer; a session no event told of read by the pass, and an expired one closed; the books; the unspent part of an offer sent back at its end, with its fee, once; and a fund whose offer the tracker refused sent back whole.
- `packages/payer/test/people.test.ts`: a code kept by its hash; the statements refused; a person and an account made from a new root, the code taken once; a second root bound by two signatures, and another person's root refused; and the link to onboarding, then to the Express Dashboard, then gone past its hour.
- `packages/payer/test/money-out.test.ts`: a person paid in one transfer for their roots; `unverified`, `new_payee`, `minimum`, `checks` and `review`, each held and, where it ends, ended before the paid line; a second pass that sends and writes nothing; a payout carried to its end once, through a failed transfer, a lost answer and a tracker that did not take its lines; and every paid line of a pass signed at the pay state's time.
- `packages/payer/test/record.test.ts`: the payer's reasons held to the tracker's closed list, the pay state's shape, the payer a tracker names, and a refused line told from an unanswered one.
- `packages/payer/test/server.test.ts`: the parameters, the plain lines a person reads, an event not acted on, a body past its bound, and a route it does not have; and the page a poster funds on: served for the problem named under its policy, its form taken as the terms and the poster sent on to Checkout, refused terms brought back with the reason, what a person types read as cents, basis points and a day, and every word escaped.
- `packages/payer/test/limits.test.ts`: the hour's counts, one address held to its part and all together to theirs; the network address a request came from, a header believed only from a proxy; each counted route refused past its limit, as JSON for a client and a plain line for a person, before anything is asked of Stripe; and no more people made in a day than the day's limit.
- `packages/payer/test/env.test.ts`: the environment, and a live key refused.
- `packages/payer/test/stripe.test.ts`: Stripe's events held to their signature with no network; and, where the BitQuilt sandbox's test key is in the Keychain under `bitquilt-payer-stripe-secret-test`, the door against the sandbox, each part skipped where the sandbox cannot take it yet.
- `packages/payer/test/tripwire.test.ts`: Stripe's library imported in `stripe.ts` and in no other file.
- `packages/payer/test/rehearsal.test.ts`: the rehearsal run twice over a world in memory, with the door to Stripe kept in memory: a fund to an offer, two squares, a payout, a hold and a refund, the books balanced and held to Stripe's balance, the person onboarded once; and a run stopped at the first check that does not hold.
