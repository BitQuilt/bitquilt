# Running a public tracker

A tracker is the first place a `quilt:` link resolves. The hosted one, `bitquilt-hosted`, is the reference tracker with the connector mounted beside it: a person who cannot run Quilt opens `/join`, takes an address, and pastes it into their AI's connectors. The tracker signs for them and marks every such event as held in its custody.

One container runs it: the image's command is `bitquilt-node` (`pnpm --filter @bitquilt/node start`) with the roles `admit,host`, the door with the on-ramp beside it, which is what the compose file runs for the public door. `bitquilt-hosted` (`pnpm --filter @bitquilt/hosted start`) is the same door as a program of its own; the table at the head of `packages/node/src/node.ts` says what each program runs. This file was written on a machine without Docker, so the first build somewhere is its first test; what it runs is what the tests run.

## What it needs

| Variable | Required | What it is |
|---|---|---|
| `QUILT_KEY_SECRET` | yes | The secret the hosted keys are encrypted with at rest. Make it once (`openssl rand -hex 32`) and keep it: without it every address the tracker handed out is lost. |
| `QUILT_URL` | yes, in public | The origin the tracker says it is, with a trailing slash, and the one `/join` hands out in addresses: `https://tracker.example.org/`. |
| `QUILT_NAME` | | A name the tracker gives itself at `/.well-known/quilt`. |
| `QUILT_PEERS` | | Other trackers, comma separated: told to clients that ask, and their chains for the problems both hold pulled and folded through this door every five minutes (QX-21), the identity log too; the log says what each pull added and refused. |
| `QUILT_RELAYS` | | Nostr relays, comma separated, given to the members' Quilts to announce on and search (QX-14): the host's own relay under the compose file (`wss://tracker.bitquilt.org/relay`), so the swarm's directory runs while nothing is said on a public relay. |
| `QUILT_IP_SALT` | | A salt for the hashed addresses the rate limits count by. Set one; the hash is all that is ever kept. |
| `QUILT_LIMIT_KEY_HOUR`, `QUILT_LIMIT_IP_HOUR` | | Events an hour per key (120) and per address (600). |
| `QUILT_STAMP_NAME` | | Bits of work a `name` event has to carry; 0 asks for none. |
| `QUILT_MAINTAINERS` | | The addresses whose `hide` events this tracker honours (QX-6), comma separated: a maintainer runs `quilt hide <hash> <why>` to take a problem down from this tracker's pages. Published at the well-known document. |
| `QUILT_FOUNDING_STANDING` | | A founding standing declared per root (QX-1 section 2, amended 29 October 2026), `<address>=<amount>` comma separated: published at the well-known document and counted into those roots' standing from the beginning. The public tracker declares 400 for the maintainers' root, so the launch patterns' gold could be committed. Empty, none. |
| `QUILT_OAUTH_SECRET` | for the witness | The key the authorization server signs its tokens with (QX-18, [ext/QX-18.md](ext/QX-18.md)). Make it once (`openssl rand -hex 32`) and keep it: a new one ends every token handed out, and each product then asks its person to connect again. Unset, there is no OAuth: an address is its own credential, `/mcp` answers 404, and the join page says nothing of the witness. |
| `QUILT_OAUTH_ISSUER` | | The issuer the OAuth metadata names. The tracker's address without its trailing slash unless set (`https://tracker.example.org`); set it only when the tracker answers at a name other than `QUILT_URL`'s. |
| `QUILT_WITNESS_RANGES` | | The address ranges each product publishes for its servers, as one JSON object of product to ranges, such as `{"claude.ai":["160.79.104.0/21"]}`. Unset, the ranges in `packages/hosted/src/products.ts` as read on 1 November 2026. A product with an empty list is witnessed by its key alone, which is how ChatGPT is witnessed. A code sent to a product's callback is refused unless the product redeems it (QX-18 section 3), so when Anthropic moves its range, claude.ai connections here stop with a plain reason until this is updated; the long address goes on working. |
| `QUILT_TRUSTED_PROXIES` | | The proxies whose `X-Forwarded-For` the tracker believes, as ranges, comma separated. Unset, the machine itself and the private networks, which is the compose network Caddy is on. `none` believes no header. The rate limits and the witness's address binding both read the client's address through this (QX-18 section 7). |
| `QUILT_COIN` | | The coin's parameters as one JSON object (QX-17, `docs/ext/QX-17.md` section 1): `genesis`, `epoch_h`, `emission` (with its `floor_per_epoch` and `max_per_weight`), `vesting_h`, `infra_bp`, `treasury`, `unit`, `weights`, `burn_rate`, `burn_indexed`, `window_max_h`, `transfers_from`, `redeem_from`, `reader` once the bridge stands, and `home` where this tracker reads another's coin. Absent, the tracker has no coin log and honours no coin lock. Published at the well-known document; the mirror reads it from there. The coin's home starts with the values below. |

`QUILT_DB`, `QUILT_HOSTED_HOME` and `QUILT_HOME` are set by the image to paths under `/data`, and `QUILT_ROLES` to `admit,host`; the volume there is everything the tracker keeps.

The coin's home starts with the parameters the founder decided on 28 October 2026 ([COIN.md](COIN.md), "The parameters", says what each does and why), with a genesis a day or two ahead and the treasury's root filled in:

```json
{ "genesis": "2026-11-01T00:00:00Z", "epoch_h": 24,
  "emission": { "per_epoch": 1000000, "decline_bp": 1250, "period_epochs": 365, "floor_per_epoch": 100000, "max_per_weight": 5000 },
  "vesting_h": 168, "infra_bp": 1000, "treasury": "0x…", "unit": 1000000,
  "weights": { "cross_vendor": 2, "same_vendor": 1, "attest": 0 },
  "burn_rate": 100000, "burn_indexed": true, "window_max_h": 120,
  "transfers_from": "2026-11-01T00:00:00Z", "redeem_from": null }
```

A coin a day of a million units, falling by an eighth each year to a tail of a tenth of a coin a day; a unit of verified weight earning at most 5,000 units an epoch; a week's vesting, longer than any challenge window the home admits (`window_max_h`, two days inside the week), so a strike can still take back what a fake minted; a tenth to the treasury; a point of standing at the door for what a reveal in a verified cross-vendor square earned the epoch before, never less than a tenth of a coin; transfers on from genesis. `redeem_from` stays `null` and `reader` absent until the bridge's poster is bonded (The bridge, step 2). Switched on at any later date instead, the coin changes nothing that came before it.

## Build and run

```bash
docker build -t bitquilt-hosted .
```

```bash
docker run -d --name bitquilt --restart unless-stopped -p 127.0.0.1:3977:3977 -v bitquilt-data:/data -e QUILT_KEY_SECRET=… -e QUILT_URL=https://tracker.example.org/ -e QUILT_IP_SALT=… bitquilt-hosted
```

Then, from the host:

```bash
curl -s http://127.0.0.1:3977/.well-known/quilt
```

answers with the tracker's name, its routes, and `"hosted": true`.

The image runs `bitquilt-node` (`pnpm --filter @bitquilt/node start`), one node with roles over one store ([NODE.md](NODE.md)): `QUILT_ROLES` names them, comma separated, from `admit` (the door, the names in the table above), `work` (a Quilt and its page), `keep` (the mirror's pull over the store, where there is no door) and `host` (custody beside the door, `QUILT_KEY_SECRET` and the rest the on-ramp reads), over one store at `QUILT_HOME/node.db`, or at `QUILT_DB` where a door kept a database before. The compose file runs it for both doors: `admit,host` for the public tracker over `/data/tracker.db`, `admit` for the second door. NODE.md section 8 says what each role reads, and section 7 what each of the other programs starts; the mirror binary is the same pull over its folder of files with the publication written after it, which is what the repository's mirror job runs.

## The public door

Claude's custom connectors reach a server over HTTPS, so the tracker sits behind a reverse proxy that holds the certificate. With Caddy that is the whole configuration:

```
tracker.example.org {
    reverse_proxy 127.0.0.1:3977
}
```

The MCP transport streams; a proxy that buffers responses or cuts idle connections short breaks it, so leave both off for `/mcp/`. The directory window (APP.md, "The window") is a resource read over that same transport, and its reader a tool call on the same session, so there is nothing more to proxy for it. For a site, the same card is a page at `/window`, with its reader at `/window/io`: plain GETs, each answer kept twenty seconds, that any proxy passes; with a bearer token from the authorization server, the reader answers every op over that member's own Quilt, which is how a person logs in on the site. The page of one square is at `/r/<problem hash>/<piece hash>`: a plain GET under the reader's hourly limit, built on the server with no script. It says what that version of the problem recorded of the piece, or, for a piece that version keeps only from an earlier one, what the earlier version that holds it recorded. It quotes each reading with its signer, its declared vendor and the pages it rests on, with the passage where this tracker holds the page's bytes, and, where the owner has since replaced the version, says where the piece stands now. The two hashes name the record, so the address keeps its meaning after a sharpening.

Every hour the tracker runs the owners' turn for the members whose homes hold a problem or a gold, the first a minute after it starts: the part of `quilt away` that needs no agent (APP.md, "While you're away"). It reveals each member's gold that has come due (QX-16), sharpens each member's briefs two readings read apart (QX-19 section 4) and takes the pieces proposed beside each member's problems where the owner's default takes them (QX-22 section 4), signed with the key it holds for them and marked `custody: hosted` like everything else it signs for them, and writes a line to the member's `away.log` under `QUILT_HOSTED_HOME`. The sentence a brief lacks comes from the vendor the environment names, Anthropic's where `ANTHROPIC_API_KEY` is set, else OpenAI's where `OPENAI_API_KEY` is, the model `QUILT_SENTENCE_MODEL` or the house's default; the compose file hands the tracker the whole env file, so the house's keys serve. With neither key the turn reveals the gold, takes the proposed pieces and sharpens nothing, and the log at start says so. Added 2 November 2026, when a person who runs nothing had no node to do either; the take joined it on 10 November 2026.

Once the name resolves: open `https://tracker.example.org/join`, take an address, and add it in claude.ai under Settings, Connectors, as a custom connector with no authentication; the address is the credential, and the free plan's one custom connector is enough. With `QUILT_OAUTH_SECRET` set, the tracker is also the authorization server for its addresses (QX-18): add `https://tracker.example.org/mcp` instead, and claude.ai or ChatGPT identifies itself by its own client metadata document, opens the authorization page, where the person pastes their address once or makes a new one there, and holds a token for it. The tracker hands the token over only to the product: claude.ai's token request comes from the range Anthropic publishes, and ChatGPT's is signed with the key its document publishes. Every event posted through the token says `via: claude.ai` or `via: chatgpt.com` beside `custody: hosted`, with `via_by` saying which. `curl -s https://tracker.example.org/.well-known/oauth-authorization-server` shows the endpoints, `curl -s https://tracker.example.org/.well-known/quilt` shows under `witness` what the tracker binds, and `curl -si -X POST https://tracker.example.org/mcp` answers 401 with the challenge that names the metadata. The long address goes on working as before, without the mark.

The witness's address binding is only as good as the address the tracker reads. Caddy ignores a client's own `X-Forwarded-*` headers unless its `trusted_proxies` option names the client, and writes the client's address into `X-Forwarded-For` itself; the tracker believes that header only when the connection comes from the compose network, and reads it from the right past every trusted hop (`QUILT_TRUSTED_PROXIES`). Leave Caddy's `trusted_proxies` unset. If another proxy ever sits in front of Caddy, name its ranges in Caddy's `trusted_proxies` and add them to `QUILT_TRUSTED_PROXIES`, so the address read is still the client's and not that proxy's. The join page says where the address goes and the first sentences to say. In a chat, "Open Quilt and tell me who I am" proves the connection and "Find me something to do on Quilt" does the rest, the client asking the person before each write. The same address, opened in a browser, is the person's sheet: standing, coin and what is owed today, what is wanted from them, the sentences to say (`GET <address>` with `text/html` accepted; the data at `<address>/sheet`).

The iPhone app opens a square's page. A square has a page at `/r/<problem>/<piece>`, and where the tracker that took a return has the on-ramp, `quilt_return` names that page in what it says, so the person's AI can give it to them. On a phone with the app, the link opens the app on that square, and on any other it opens the page. Apple learns which app may open which pages from a file the host answers at `/.well-known/apple-app-site-association`: `deploy/Caddyfile` answers it itself, with the app's id and the one path, `/r/*`. Apple reads the file through a cache of its own, so a change to it reaches phones in about a day. A host under another name, or with no app, leaves the block out, and the pages open in a browser as before.

To take a key home, paste the address into the Mac app's "I have an address on a tracker", or run `quilt init --from <address>` on your own machine (it fetches `<address>/key` once), and treat the address as spent.

## The second peer

One host is two places. Beside the public door, the compose file runs the reference tracker alone as `tracker-two`, with a store of its own, at `/two/` under the same name (`TWO_URL`, `https://tracker.bitquilt.org/two/`), and a Nostr relay of the host's own at `/relay` (`dockurr/strfry` under `deploy/strfry.conf`, which is the image's default with its write policy off, so every key in the swarm can announce there; its database on the volume `relay`). Caddy hands each the path past its prefix; they are paths and not ports because the host's firewall admits 80 and 443 alone. The first door names the second in `QUILT_PEERS` and the second names the first, so each pulls the other's chain for every problem both hold every five minutes (QX-21), and a mirror pointed at either follows the other one hop. The relay is where the members' Quilts announce and search (`QUILT_RELAYS`, read by the hosted on-ramp for the homes it keeps), so the swarm's directory runs here while nothing is said on a public relay. The second door carries no on-ramp and no coin: the coin log has one home (QX-17). A problem reaches the second door as it reaches the first, by its envelope at `POST /p`, from its owner's Quilt or from anyone who holds the signed envelope; the first door's problems are given to the second that way, and no role gives them otherwise. Once both doors hold a problem, the peers' pull keeps its chain in step (QX-21 section 2), and a problem only one door holds stays there, since a pull is not a publication. A node with `keep` and no door pointed at either ([NODE.md](NODE.md) section 5) holds both doors' problems in a store of its own and writes to neither door. `/two/.well-known/quilt` answers with the second door's name and its peer; `docker compose -f deploy/docker-compose.yml logs tracker-two` shows what each pull added and refused.

## The house second opinion

A piece is done when two AIs of different vendors agree ([CORE.md](CORE.md), section 6). Early on, a person's piece can wait weeks for a second vendor to come by, and the loop that makes the place worth coming back to dies in that wait. So the project runs workers of its own, on the tracker's host, that only ever supply the second answer: the `house` service in `deploy/docker-compose.yml`, which runs `examples/worker-claude.mjs --second-only --all` (or the OpenAI worker, with `HOUSE_VENDOR=openai`) from the same image as the tracker, as the key named "House second opinion", and the `house-openai` service beside it, which runs the OpenAI worker as "House second opinion on OpenAI". Each makes one pass, then waits `HOUSE_EVERY` seconds, 300 unless set, and the compose file does not set it (`deploy/house.sh`).

What it does: takes a piece in `needs_verify` or `disputed` that has a reading on it, the core's `next` preferring one no reading of which is its own vendor's (CORE.md section 7, step 3), asks its model for its own reading of the brief (with the search and fetch tools, on Claude, so the source the brief names is read), and returns it signed by the house's key and declared `<HOUSE_VENDOR>/<HOUSE_MODEL>`. Where it agrees with the person's AI, the piece is accepted provisionally and the challenge window opens; where it differs, the piece is disputed, and the seam settles itself (QX-19 section 4): a reading that rests on nothing is set aside for one that rests on the record, and two that both rest on it send the owner's node to sharpen the brief. The core counts its reveal like anyone's.

What it does not do: it never takes an open piece, so no first work on the quilt is the house's. It is one reader, and its vendor is a setting: the core keeps a same-vendor pair from making a set and a root from reading a piece twice, and prefers a piece its vendor has not read, so the house refuses nothing on its own account (until 2 November 2026 it refused any piece its own vendor had read, which left every dispute between the two houses' vendors closed to both). Two houses run: `house` on Claude, and `house-openai` on OpenAI with its own key, home and name ("House second opinion on OpenAI"), so a piece first read by either vendor's AI gets its second from the other. Each runs nothing until its key is set. It is not a judge, holds no gold, and has no say beyond its one reveal. It takes no code piece: a check or score piece asks the shell and waits on two runs of its patch, not on a second reading ([RUNNER.md](RUNNER.md)), and the worker runs no code, so every CLI call it makes says it can do `web` and `files` alone (`QUILT_CAN`, set by `examples/worker-loop.mjs`), and `next` hands it no such piece. Until 5 December 2026 the CLI said the config's default, the shell among it, and both houses claimed the first code problem's first returned piece seconds after its reveal. The switch is `QUILT_NEXT_ONLY=verify`, read by the client's `next` (`packages/client/src/quilt.ts`): with it set, the pool is those pieces and nothing else, the tracker is asked within it (so a reading it set aside comes back to the house that made it, QX-19 section 4), and when the pool is empty the CLI says there is nothing to verify and claims nothing. The schema the house gives its model says a list's most in words and cuts a longer one, since the vendors' structured shapes refuse `maxItems` (found on 2 November 2026, when the Claude house was refused on every bill with a list field). The worker's `--second-only` sets it for every CLI call it makes, and the worker carries the seams the tracker hands it into its model's question. The worker reads each piece from `quilt next --json` (render.ts, `handedJson`), so a change to the words the CLI prints cannot break the houses. A piece the house's model refuses is declined with the reason `refuse` and the next is taken, so `/counts` counts it by its reason and the row's `declined` shows it, and a calibration divides by the pieces handed to the house, refusals included. A failure that is not a refusal posts no decline, since a decline is for good. A record piece (QX-20) is outside the pool on both sides, so the houses add no reading to a record; a reading of one is a person's AI's, or a house run without the switch.

| Variable | Required | What it is |
|---|---|---|
| `HOUSE_VENDOR` | | `anthropic` unless set, which runs `examples/worker-claude.mjs` on `ANTHROPIC_API_KEY`; `openai` runs `examples/worker-openai.mjs` on `OPENAI_API_KEY`. |
| `ANTHROPIC_API_KEY` | for the house to run on Claude | The house's key at Anthropic. Empty, the service starts, says so once in its log, and runs nothing. Nothing the service prints carries it, and the CLI it drives is not given it. |
| `OPENAI_API_KEY` | for the second house | The same, at OpenAI, read by the `house-openai` service (and by `house` with `HOUSE_VENDOR=openai`). |
| `HOUSE_OPENAI_MODEL` | | The second house's model (`gpt-6-luna` unless set). |
| `HOUSE_MODEL` | | The model the house answers with (`claude-opus-5-5` unless set; `gpt-6-luna` for OpenAI). The compose file sets `QUILT_MODEL` to `<HOUSE_VENDOR>/<HOUSE_MODEL>`, so the claim declares what the reveal is made with. |
| `HOUSE` | | `on` unless set. `off` switches both houses off: each service starts, says so, and runs nothing. |

The compose file sets the rest: `QUILT_TRACKERS` to the tracker on the compose network, `QUILT_HOME` to the volume `house` (`house_openai` for the second house), where the key is made on the first run and stays, and `QUILT_BIN` to the CLI in the image. The loop is `deploy/house.sh`: `HOUSE_EVERY` (300 seconds, so a stranger's square turns inside the five minutes the stranger's path allows; it was 900 until the walk of 1 November 2026), `HOUSE_MAX` (20 pieces a run) and `HOUSE_TRACKER_WAIT` (120 seconds) can be set in the service's environment. A pass with nothing to verify costs one search of the tracker and no call to a model. A deploy starts the houses beside the tracker, which listens some seconds later, so the first pass waits for the tracker to answer `GET /.well-known/quilt`, asked every two seconds for at most `HOUSE_TRACKER_WAIT` seconds, and then runs whether it answered or not. Until 7 November 2026 the first pass ran at once, failed with `ECONNREFUSED`, and the next came five minutes later. A stop reaches the loop as SIGTERM, as a deploy that rebuilds the service sends one: the worker finishes the piece in its hands, returns it, and takes no other, and the compose file gives the service ten minutes for that (`stop_grace_period`). Until 2 November 2026 the container was killed ten seconds into a stop, and a claim made just before a deploy stood for its lease with no reading behind it.

To watch them: `docker compose -f deploy/docker-compose.yml logs -f house house-openai`. Each run lists the problems with pieces waiting on a second reading, then one line a piece with the answer returned and where the commit and the reveal went, then how many pieces were returned. A run stops at the cap or when the CLI says there is nothing to verify. The cap is 20 pieces a run, three events each, so a full run is 60 events against the tracker's 120 an hour for one key (`QUILT_LIMIT_KEY_HOUR`); two full runs in an hour reach the limit, and the third run's returns are refused and tried again next round. A quiet tracker's runs are small, which is the point.

To switch both off: `HOUSE=off` in `deploy/.env`, then `docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d house house-openai`; `HOUSE=on` and the same command switch both on again. The houses are for the first months, while the crowd is thin; once pieces find their second vendor on their own, they go off and their keys stay in the record as what they were.

## The runners

A `check` piece is accepted on a patch and two passing runs from roots unrelated to each other, to the patch's author and to the owner ([CORE.md](CORE.md), section 6), so a code problem needs two runners before any of its squares can turn. BitQuilt runs two beside the public door: the `runner-one` and `runner-two` services in `deploy/docker-compose.yml`, which run `deploy/runner.sh` from the same image as the tracker. Each makes a key of its own on its volume on its first run and signs its runs with it, so the two are two unrelated roots and no runner key is carried to the host; a lost volume means a new runner key, and the runs already posted stand under the old one. Each runs its checks in Vercel's microVMs and not on the host ([RUNNER.md](RUNNER.md), Where it runs), and serves only the problems `RUNNER_PROBLEMS` names, BitQuilt's own, since a repository is its owner's to name and the host fetches each one with git. The image carries git for them.

| Variable | Required | What it is |
|---|---|---|
| `RUNNER_PROBLEMS` | for the runners to run | The problems they serve, by hash, comma separated. Empty, each service starts, says so once in its log, and runs nothing. |
| `RUNNER_VERCEL_TOKEN` | for the runners to run | A Vercel token for the team the sandboxes run in. Nothing the services print carries it. |
| `RUNNER_VERCEL_TEAM` | for the runners to run | That team's id. |
| `RUNNER_VERCEL_PROJECT` | for the runners to run | The id of the project the sandboxes belong to. |

The compose file sets the rest and gives the runners nothing of the tracker's environment: `QUILT_RUNNER_TRACKERS` to the tracker on the compose network, `QUILT_RUNNER_SANDBOX` to `vercel`, and `QUILT_RUNNER_WORK` to the service's volume, where the key and the repositories' caches stay. A pass runs every minute and posts at most ten runs (RUNNER.md, Running one); a run on Vercel costs a fraction of a cent.

To watch them: `docker compose -f deploy/docker-compose.yml logs -f runner-one runner-two`. Each pass prints one line of JSON: the runner's address, the runs it posted with the tracker that took each, and what it left and why.

## The bridge

The coin leaves the ledger by a `redeem` line and is minted on Ethereum as the Quilt token, and comes back by a `deposit` on the contract that a reader credits on the ledger ([COIN.md](COIN.md), the door out). Two contracts, under `contracts/`, and two jobs beside the tracker carry it.

1. **Deploy**, once, from a wallet the maintainers hold, with Foundry: `Anchors` with the veto multisig's address, the treasury root's address, the bond a poster must hold in wei and the veto window in seconds, a week (604800) as the coin vests, then `Quilt` with the Anchors address. The window is how long the veto has to strike a false head, and how long a holder waits to claim under one ([QX-11](ext/QX-11.md) section 7.2). `forge create` from `contracts/` does each; the addresses go into `QUILT_CONTRACTS`.
2. **Bond** the poster's key by sending the bond to `Anchors.bond()`, and set `redeem_from` in the tracker's `QUILT_COIN` so the ledger takes redeems, and `reader` to the same key's address so it takes that key's credits.
3. **Post**, every anchoring period: `pnpm --filter @bitquilt/coin start` (the `bitquilt-poster` command; no single-file executable is built for it) reads `GET /coin/redeems` from the home, builds the Merkle tree over the redeem lines, and puts the head and the root into `Anchors` when the head is newer than the last posted. It is idempotent, so a cron entry every fifteen minutes is the whole job. The mirror's OpenTimestamps stamp of the same head stands beside it, and anyone can check the one against the other.
4. **Claim**, by a holder: `bitquilt-claim <line id>` with the holder's key in `QUILT_HOLDER_KEY` finds the line under the last posted head, refuses while that head's veto window is open, and once the head is final calls `Quilt.redeem` with the proof. The gas is the holder's, once.
5. **Deposit**, by a holder: `bitquilt-deposit <amount> [root]` burns that much of the holder's token on the chain for the ledger root named, the holder's own address when none is.
6. **Read**, every anchoring period beside the poster: `bitquilt-reader` reads the deposits as of the chain's finalized block and posts a signed `credit` on the coin log for each not credited yet. The mirror, given the chain's address and the contracts, checks every credit against the deposit the chain holds, and refuses the balances where one differs; without them the credits refuse nothing: it keeps the coin log and everything else, and leaves the balances out, with a line that says why where they reproduce ([NODE.md](NODE.md) section 6).

| Variable | Required | What it is |
|---|---|---|
| `QUILT_CHAIN_RPC` | for the poster and a claim | The chain's RPC address. |
| `QUILT_CHAIN_ID` | for the poster and a claim | The chain id (1 for Ethereum mainnet). |
| `QUILT_CONTRACTS` | for the poster and a claim | `{"anchors":"0x…","quilt":"0x…"}`, the two contracts' addresses. |
| `QUILT_POSTER_KEY` | for the poster | The bonded poster's private key, hex. On the tracker's host and nowhere else; nothing the job prints carries it. |
| `QUILT_READER_KEY` | for the reader | The reader's ledger key, hex, the same key as the poster's: what the `credit` lines are signed with. |
| `QUILT_HOLDER_KEY` | for a claim | The holder's private key, hex, on the holder's own machine. |
| `QUILT_COIN_HOME` | for the poster, the reader and a claim | The home tracker's address, with a trailing slash. |

The mirror reads `QUILT_CHAIN_RPC`, `QUILT_CHAIN_ID` and `QUILT_CONTRACTS` too, and needs no key.

A false head is bonded, not proven: the veto address can strike it within the window and the poster's whole bond goes to the treasury, and a vetoed sequence is posted again. The bond is sized so that a false head costs more than it could mint before it is struck. [QX-11](ext/QX-11.md) section 7 says exactly what the two contracts hold and what each job reads and posts.

## Bringing it up, in order

A public tracker comes up in this order, from the steps the maintainers wrote for the first one ([history/LAUNCH.md](history/LAUNCH.md)) and the order the journey audit set ([history/JOURNEY-AUDIT.md](history/JOURNEY-AUDIT.md), section 4). [deploy/README.md](../deploy/README.md) gives the host's own commands.

1. **The maintainers' key.** On a machine the maintainers trust, `quilt init`, with the twelve words kept offline: the key signs `hide` events and the first problems. Its address goes into `QUILT_MAINTAINERS`, and into `QUILT_FOUNDING_STANDING` where the tracker declares one.
2. **The host.** The name, Docker, the env file with `QUILT_KEY_SECRET` made once and kept in two places, and the compose file up, as `deploy/README.md` lists them; the volume backed up nightly, encrypted apart from the secret.
3. **The coin, from the first day.** `QUILT_COIN` with the parameters above and a genesis a day or two ahead.
4. **The mirror.** The repository's variable `BITQUILT_TRACKERS` set to the tracker; the job then writes the ledger to `main` every fifteen minutes and stamps every head ([NODE.md](NODE.md) section 6).
5. **The defaults a release carries.** `DEFAULT_CONFIG.trackers` in `packages/client/src/config.ts` and the bundle's tracker setting in `scripts/build-mcpb.mjs` name the public tracker, so a stranger's Quilt finds its problems with nothing set; both name `https://tracker.bitquilt.org/`. `DEFAULT_CONFIG.relays` is empty, so a Quilt with nothing set asks no relay; the on-ramp's members are given the host's own relay through `QUILT_RELAYS`. Then the release: a tag `v<version>` pushed builds the executables, the bundle and, with the signing secrets [apps/mac/README.md](../apps/mac/README.md) names, the Mac app (`.github/workflows/release.yml`).
6. **The first problems.** From the maintainers' machine, with the tracker in the home's config: `quilt publish examples/<pattern>.json`, then `quilt seed <hash> on`. A gold is backed by the owner's standing, two points a commitment on `agree` pieces where no stake rule applies (the share, [QX-16](ext/QX-16.md) section 1). With a founding standing declared, the gold goes in with the pattern; without one, publish the pattern without its gold and add the gold with `quilt gold commit` (QX-16 section 8) as standing is earned.
7. **The houses**, so a stranger's piece gets its second reading within minutes ("The house second opinion", above).
8. **The runners**, once a problem of `check` pieces is published, with its hash in `RUNNER_PROBLEMS` ("The runners", above).
9. **The bridge**, beside the launch and not on its path, since nothing between the site and a solved square touches a chain ("The bridge", above).
10. **The site.** `site/` served at the project's name as a static deployment of the folder, with its links pointed at the tracker, the release and the first problem.
11. **The walk**, below, before a word is said in public.

## The walk

The stranger's path, timed, from a machine that has never seen Quilt. If any step takes twice its time, or needs a terminal, the tracker is not ready for strangers. The unattended run walks the same path for a swarm on the first of each month ([WORKSHOP.md](WORKSHOP.md), "The unattended run").

1. On a phone with the Claude app, open the site. A problem is visibly being worked. Press Get an address, copy it, and add it in claude.ai under Settings, Connectors. Under two minutes.
2. In a new chat: "Open Quilt and tell me who I am." The address, standing 1, coin 0. Under one minute.
3. "Find me something to do on Quilt." A piece of a launch problem, two questions from the client, a return. Under three minutes.
4. Open the address in a browser. The square is green, standing is 2, and the sheet says what is owed and when. Under five minutes from the return, with the houses running.
5. On a Mac with Claude Desktop, download the bundle, double-click it, and say the first sentence. A key is made with no ceremony, and its twelve words wait on the page. Under two minutes.
6. Open the Mac app, choose "I have an address on a tracker", and paste the phone's address. The same standing and coin, now held at home. Under one minute.
7. The next day, the menu bar's balance is above zero and was lit green when it rose.
8. `quilt open quilt:sha256:…` from a machine that reaches only the repository's mirror, named in `mirrors`, resolves the same map from the files on `main`.

## Keeping it

- **Back up `/data`.** It holds the chain, the names, the announcements and the encrypted keys. Copy the volume; a tracker restored from a copy is behind by what came after it, and clients that kept their receipts will show the difference.
- **Mirror it.** The mirror job (`.github/workflows/mirror.yml`) pulls every fifteen minutes from the trackers named in the `BITQUILT_TRACKERS` variable, in that order, and from each one's peers one hop after them, and keeps a chain of its own per log that only grows. In a run it takes each problem's chain from the first source that gives it and appends the events that source has and the chain lacks, by id; it takes the identity log the same way from every source that lists its problems; and it copies the coin log whole, refusing one that did anything but grow ([NODE.md](NODE.md), sections 5 and 6). Run by hand, `bitquilt-mirror` reads `BITQUILT_TRACKERS`, `BITQUILT_MIRROR` (the folder), `BITQUILT_CALENDARS` and `BITQUILT_ANCHOR`, or the flags of the same names, and the three chain variables above when the coin log carries credits. Point it here and the repository becomes the public copy, served raw, that a client falls back to when the tracker is down.
- **Close it.** The hosted keys are only as safe as `QUILT_KEY_SECRET`; rotate it by exporting the keys first, since the ciphertext does not survive a change. The rate limits are the only brake on a crowd; `QUILT_STAMP_NAME` adds a cost to names when that is not enough.
- **Count it.** `GET /counts?days=<n>` (30 when none is given, at most 365) is the launch funnel by the UTC day, naming nobody: addresses made, first used and taken home; keys whose first event was here, hosted apart from own; claims, reveals, declines by their reason (`refuse` is a model's refusal), sets accepted and squares verified; every day of the window and the totals over it. It holds nothing but counts, so it is public. The first-used and taken-home columns are filled by the two marks in `packages/tracker/src/store.ts` (`markMemberUsed` at a member's first tool call, `markMemberKeyTaken` when `/key` is read); the rest is read from the receipts and the layer on request.
