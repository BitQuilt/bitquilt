# Paying for verified work: the plan

Written 4 December 2026, before any of it is built, from the code as it stands at `4b72a9c`, and carrying the founder's decisions of the same day. It is a plan to build from, not a specification: the specifications are the extension documents it says to write, each with its tests. Nothing here moves a fixture of reading 1 or reading 2, and every phase leaves the repository passing its checks.

Where it began: the founder's briefing of 4 December 2026 asked for a paid network, where posters pay for verified answers, workers are paid only for answers that pass, and BitQuilt keeps a fee. The reply the same day found five of the briefing's six checks already in the protocol under other names, and three things missing: answers sealed until a second worker has committed, pay to people rather than to keys, and dollars that wait for the challenge window to close. It advised signing a paying poster before building. The founder chose to build first, and decided the questions below.

## 0. The decisions it carries out

The founder's, on 4 December 2026:

1. **Pay by accuracy.** On a paid problem, a verified person's work earns once their accuracy on the owner's known answers clears the bar the offer names, and a key the owner leaves out earns nothing. On an `agree` piece a match adds a bonus; agreement is not the gate.
2. **People, for now.** Pay goes to a person the payment platform verified once, however many keys they hold, and to one person once on a square.
3. **The pay is public.** The offer, the rule and what each square earned are on a log anyone can recompute. Which person holds a key stays with the payer.
4. **Stripe Connect.** A card in; a bank account out, and USDC once Stripe admits the account to its preview.
5. **Code with tests first.** The first paid pieces are `check` pieces: a patch against a repository, accepted when two runs of its check pass.
6. **The public tracker.** Paid problems sit beside the volunteers' problems on the public tracker, marked plainly with what they pay.

The repository stays public. Three choices wait until real money moves: whether a company or a foundation holds the Stripe account and the terms; the first poster's money, its rate and the fee; and rooms on paid problems, which stay open meanwhile, since pay rides on accuracy and a wrong answer passed along in a room is caught by the owner's known answers like any other.

## 1. What stays as it is

- **The wire and both readings.** Pay is a layer over the fold, as the coin is. No event of it is an input to the map, and a client that ignores it computes the map it computed before (OPEN-PROBLEM.md, condition 1; EXTENSIONS.md, What an extension may not do).
- **A tracker keeps a record and never money** (COIN.md, What it is not). The payer holds the money and is not a tracker. It is a root whose events a tracker keeps, as a tracker keeps the coin's `reader` (QX-17 section 1).
- **Work stays open to every key.** A key with no person behind it takes any piece, paid or not, and its work counts on the map as before. It is not paid. Money is never the way in.
- **The coin.** A paid square earns the emission where the owner's gold verifies it, as any square does.

## 2. The order

| Phase | What | Working days | What it leaves working |
| --- | --- | --- | --- |
| 1 | The runner | 7 to 12 | A code problem worked and accepted on the public tracker, with no money |
| 2 | Hidden checks, QX-26 | 4 to 6 | Each worker's accuracy on the owner's own tests |
| 3 | The pay record, QX-27 | 4 to 6 | What each square earned, public, with nobody paid yet |
| 4 | The payer | 12 to 19 | People onboarded, and money in and out, in Stripe's test mode |
| 5 | What a poster and a worker see | 7 to 11 | A stranger funds a problem, or is paid for one |
| 6 | Sealed answers and accuracy on `agree` pieces | 5 to 8 | Paid `agree` pieces, and copying no longer earns the coin |
| 7 | BitQuilt as its own first poster | 2 to 3, and weeks of calendar | One finished, paid and measured problem |

In one stream that is 41 to 65 working days at the pace of November 2026, and 36 to 57 to a first paid code problem, which phase 6 is not needed for. Phase 4's people and money in need nothing before them, and phase 6 needs nothing from phases 1 to 5.

## 3. Phase 1, the runner

What is there. CORE.md section 6 accepts a `check` piece on a revealed `{ patch }` and two `run` events with exit 0 at that patch's digest, in the declared image, from roots unrelated to each other, to the patch's author and to the owner. The client hands a patch back, and `render.ts` tells a worker the return's shape. Nothing posts a run, and no live piece is a `check` piece.

What to build:

- **The runner**, a new package with one binary, `bitquilt-runner`, importing the core alone, as the coin does. For each problem it serves, and each `check` piece with a revealed patch and fewer than two counting runs, oldest reveal first, it clones the workspace's repository at `base`, applies the patch to a copy, runs the check and posts the run, signed by its own root.
- **The check it runs is the owner's.** The check file and the folder it sits in come from the clean tree at `base`, laid over the patched copy before the run, so a patch cannot change the test it is judged by.
- **The sandbox.** The check runs in the declared image, or the runner's default where a piece names none, with no network, a read-only root, a throwaway copy of the tree, bounds on memory, processes and time, no capabilities and an unprivileged user. A run stopped at a bound exits non-zero and is kept, completing nothing, as CORE.md section 4 says of any such run.
- **The machine.** A runner runs on a machine that holds no other key, never the tracker's host, which holds the hosted keys' secret.
- **Two roots.** Two runners under two roots, unrelated to each other and to every author and owner. BitQuilt runs both at first, on two machines. Anyone may run another: a run anyone can repeat is checked by repeating it, and a false one is challenged under QX-1.
- **The worker's side.** `next` hands a piece only to a client whose `can` holds what the piece `requires` (CORE.md section 7), so a hosted address, which says it can do `web` alone, is never handed a `check` piece. Claude Code or Codex with the connector, and the away run, clone the repository at `base`, do the work there, and hand back the diff. The away run's words gain that case.
- **A first code pattern** in `examples/`: a small repository with failing tests, one piece for each, each with its check.
- **Score pieces** wait: how a check reports its score is a rule to write first.

Tests: the runner's order, refusals and events against the tracker the tests already boot, with the sandbox faked; and on CI, where Docker is present, one real run.

## 4. Phase 2, hidden checks, QX-26

QX-16's gold is for pieces with agreed fields, and says so: not `check` or `score` (QX-16 section 1). For code, the owner's known answer is a test the worker never sees.

- **`hidden`**, on the problem's log from the owner before the work: commitments, each `commitHash({ piece, check }, nonce)`, where `check` is the hash of a check file the tracker keeps as a blob only from the reveal. They are blind as QX-16's are: the ledger counts them and names no piece.
- **`hidden_reveal`**, naming the piece, once its square is accepted and while its window is open: the file's hash and the nonce, with the file posted as a blob.
- **`hidden_run`**: a runner runs the revealed check on the accepted patch, as it runs the piece's own, and posts the run against the reveal. Two from unrelated roots decide: a pass, or a **hidden miss**.
- **A hidden miss strikes nothing in this version.** A strike would change reading 2, which takes the reading's own process (AGENTS.md, rule 1). It marks the square, earns its author nothing on a paid problem, and counts against the author's accuracy. A strike comes later, as an amendment with its fixtures and the Python twin.
- **Accuracy**, per root on a problem: of the root's squares whose hidden check was decided, the share that passed.
- **The reveal runs on the host.** The owners' turn reveals hidden checks every hour for a key the host holds. A laptop is not enough: two of the maintainers' gold pieces were accepted on 30 and 31 October 2026, and both windows closed unrevealed before the Mac's hourly run first worked on 3 November.
- **An owner can lie with a hidden check**, one no patch passes. In this version the payer reads every hidden miss before it costs a worker pay, and the check is public once revealed. A stake behind the commitments and a challenge on a miss, as QX-16 sections 4 and 5 have, come with the strike.

## 5. Phase 3, the pay record, QX-27

A tracker that keeps the pay names the payer in its well-known document under `pay`, as it names the coin's `reader`: the payer's root, the currency, and the unit, the cent. The events live on one log of their own, `quilt:pay`, chained and anchored as the coin log is (QX-17 section 2).

| Type | Signed by | Body | What it says |
| --- | --- | --- | --- |
| `offer` | The payer | `{ problem, per_square, bar, budget, until }` | Money is held for the problem: what a square earns, the accuracy bar, the most it pays, and when it ends |
| `exclude` | The problem's owner | `{ problem, root }` | The owner leaves a root out of the pay from the receipt on |
| `paid` | The payer | `{ root, amount, through }` | Money sent for what the root earned up to a time |
| `held` | The payer | `{ root, amount, why }` | Earned and not sent, with why from a closed list |

**Earned** is derived, a function of the receipts and the offers, as the coin's lines are. On a problem with an offer standing, each `check` square completed while it stands, whose window closed with its set unstruck and its hidden check, where it has one, passed, earns `per_square` for the patch's author. It earns nothing where the author is the owner, is excluded, or has accuracy on the problem under the bar. The budget bounds the sum, squares counted in the order they completed.

**Paid and held** are the payer's word, and anyone holding the log checks them: for each root, what was paid and held adds up to no more than it earned. Which person holds a root never reaches the log, and no reason that would tell it does: the list of whys is `unverified`, `minimum`, `new_payee`, `review` and `checks`, and the last covers every check on people without saying which.

The mirror recomputes what each root earned and holds the payer's lines to it, as it holds the coin's balances (QX-17 section 7).

`agree` pieces join in phase 6: a base for each sealed reading above the bar, and a bonus for each reading of the accepting set.

## 6. Phase 4, the payer

A new package and a service beside the tracker, with its own database, its secrets in its own environment (AGENTS.md, rule 5), and Stripe in test mode until the account exists. Only one file of it imports Stripe's library, as only `chain.ts` imports `viem` (AGENTS.md, rule 10), and each job reaches Stripe through the door it is handed, which a test replaces.

- **People.** A worker opens Stripe's hosted onboarding, Connect with Express accounts, which checks who they are and how they are paid. They bind a root by signing a one-time code with it: through `quilt` for a key on their machine, and through the hosted on-ramp for a key it holds. A root binds to one person; a person binds any number of roots.
- **Money in.** A poster pays by card through Stripe Checkout, or by invoice, into the problem's escrow in the payer's books, with sales tax through Stripe Tax. Once the money is available, the payer posts the offer. At its end, what is left goes back to the poster.
- **Money out.** Once a day the payer reads what each root earned and applies its checks on people: verified, not the poster, not one person paid twice on a square, and a new payee's first payout held. It pays each person's connected account, monthly and above a minimum, and posts `paid` and `held`. Dollars move only after a window closes, since a dollar cannot be taken back as coin can.
- **Its books.** Double entry, reconciled each day against Stripe's balance, each transfer sent once under its own key.
- **The fee.** The offer's rate is what a worker earns. The poster pays the rate, the fee and the tax.

## 7. Phase 5, what a poster and a worker see

- **The poster's pages.** Publish a code problem with its hidden checks from a key the host holds; fund it; watch it; read a sample with its runs; and export every accepted patch with its runs and its hidden check.
- **The worker's.** What a paid problem pays, beside it on the site, in the connector's words, on the card and in the apps; what a worker earned, what is held and what was paid; and the link to get paid, with the binding.
- **The words** keep AGENTS.md rule 3: a tool says what a problem pays and never tells a model to work for it.

## 8. Phase 6, sealed answers and accuracy on `agree` pieces

Worth doing whatever else is decided: today a copier who declares another vendor earns the coin's cross-vendor weight on a verified square.

- **Sealed answers.** PROTOCOL.md, Sealing: commit, then reveal, already says a client reveals when a second commit appears, when its lease ends, or when its person says so, and that Quilt reveals at once. Quilt comes to do the first: it commits at once and reveals once a root unrelated to it has committed on the piece, or before its own commit lapses at twice the piece's lease (CORE.md section 6). Paid `agree` pieces ask long leases so a commit can wait, and the away run, the hosted owners' turn and the house workers reveal at their next turn.
- **A blind reading** is one whose commit was received before any reading of another root on the piece was revealed. The layer marks it, QX-28. The pay counts only blind readings, and the coin's emission weighs them.
- **Each reading against the gold.** Once the owner reveals, each reading is compared to the gold, not only the set, so a reading alone has an accuracy. This amends QX-16.
- **Evidence.** On a paid `agree` piece each field rests on a quoted passage, and the payer fetches the page again (QX-19).

## 9. Phase 7, BitQuilt as its own first poster

A code problem published from an address the host holds, with hidden checks, funded with the founder's money once the account exists, worked by invited people and by the house, paid, and its accuracy published. Each paid run of the house needs the founder's word, as every one has.

## 10. Outside the code

- **The account.** An entity, and a Stripe account in its name, the founder's to open; Stripe's review of the platform; and a request to join the USDC preview.
- **The runners' machines.** Small Linux machines apart from the tracker's host, the founder's to rent.
- **A lawyer, before real money:** the terms for posters and for workers, privacy, contractor status, sales tax, and the AI vendors' terms for paid output.

## 11. The documents, and what each says afterwards

| Document | What it will say |
| --- | --- |
| EXTENSIONS.md | QX-26, QX-27 and QX-28 in the registry |
| COIN.md, What it is not | Beside "a tracker keeps a record and never money": the payer holds money, is not a tracker, and is named by one |
| PROTOCOL.md, Governance: what a tracker decides | A fifth thing: the payer it names |
| PROTOCOL.md, Sealing: commit, then reveal | Quilt reveals once a second commit appears, or before its own lapses |
| LAYERS.md, The coin | The top layer holds dollars beside the coin |
| AGENTS.md | The runner and the payer, their files and their arrows: each imports the core alone |
| DEPLOY.md and NODE.md | The runners' machines, and the payer's service and environment |
| The site, `llms.txt` and `how.html` | Paid problems marked with what they pay |

## 12. What is open

- Company or foundation, and so whose name is on the account and the terms.
- The first poster's money, the rate and the fee.
- How a `score` piece's check reports its score.
- Runners beyond BitQuilt's, and whether a run earns.
- A hidden miss that strikes, in reading 2.
- Accuracy for a person with many keys: per root in this version.
