# The runner

A runner runs a `check` piece's check on each patch revealed on it, and posts the run. [CORE.md](CORE.md) section 6 accepts a `check` piece on a revealed `{ patch }` and two `run` events with exit 0 at that patch's digest, in the declared image, from roots unrelated to each other, to the patch's author and to the owner. Until a runner stood, nothing posted a run, so no `check` piece could be accepted. `packages/runner` is the reference runner, and `bitquilt-runner` its program. It is phase 1 of [the plan for paying for verified work](history/PAID-PLAN.md), and it pays no one: in this version a run earns nothing, and neither does the square it makes.

## What it runs

For each problem it serves, a pass reads the problem as the first tracker that answers serves it: the envelope and each version before it, the blobs they name, every line of each version's log and of the identity log, each envelope and blob held to its hash. The core builds the reducer's input from them as a tracker builds it from its store, and reduces it, so the runner computes the state the tracker computes and takes no tracker's word for it (`servedInput`).

From that state it runs every patch its root could still count for, the oldest reveal first (`due`): none on a problem its root owns, none its own root revealed, none it ran before, and nothing on a piece already accepted. A `score` piece waits: how its check reports a score is a rule to write first.

Then it runs the owner's hidden tests ([QX-26](ext/QX-26.md) section 3). A tracker lists the tests revealed on a problem at `GET /p/<hash>/hidden-tests`, and the runner runs each still pending on an accepted patch its own fold holds, by the same rules: none on its own problem, none on a patch its root authored, none it ran before (`dueTests`). The test's bytes come from a tracker as a blob held to its hash, and are laid at the path the reveal names, after the owner's check, and run in its place. A test whose bytes no tracker holds yet is left for the next pass.

## Who works a code piece

A `check` piece asks the shell, and `next` hands a piece only to a client that says it can do what the piece asks (CORE.md section 7). Claude Code or Codex with the connector, with its person there, can: it clones the repository at `base`, works there, and hands back the diff. A hosted address says it can do `web` alone, a house worker says `web` and `files` (`QUILT_CAN`, which `examples/worker-loop.mjs` sets for every call it makes), since it answers with one call to its model and runs no code, and a run while away leaves the shell out, since it is offered Quilt's tools alone and a run nobody watches never runs a stranger's code (`loadConfig` in `packages/client/src/config.ts`). None of them is handed a code piece.

## The tree

The check runs in the piece's workspace, its repository at `base`, with the patch applied to a throwaway copy (`prepare` in `packages/runner/src/workspace.ts`). Each repository is fetched once into a cache under the runner's folder. A patch that lacks its last newline is given it before it is applied: a shell's command substitution drops the newline a diff ends on, and git calls a patch without it corrupt.

The check is the owner's. The check file and the folder it sits in come from the clean tree at `base` and are laid over the patched copy before the run, so a patch cannot change the test it is judged by; where the file sits at the workspace's root, the file alone is laid over. Anything the check reads outside its folder a patch can change, so an owner keeps what the check depends on inside it.

`git apply` refuses a path outside the tree and one past a symbolic link. A patch that puts a link on the check's path does not apply, since laying the clean files down through it would write outside the tree. A check file's path is relative and stays inside the workspace, or the piece is left.

## The sandbox

The check runs in one of two sandboxes, as `QUILT_RUNNER_SANDBOX` says: a Docker container on the runner's own machine, the default, or a microVM of Vercel's. In either, the check file is run as a program where it is one, and by `sh` where it is not, and its time bound starts once the sandbox and the tree are ready, so the bound counts the check and not the setting up.

In Docker (`dockerSandbox` in `packages/runner/src/sandbox.ts`), the check runs:

- in the piece's declared image, or `node:22-bookworm` where it declares none, which holds Node, Python, git and a compiler;
- with no network, a read-only root, `/tmp` in memory, and the tree at `/work` as its one writable folder;
- within bounds, 600 seconds, 2 GB of memory with no more swap, 2 CPUs and 512 processes unless `QUILT_RUNNER_LIMITS` says otherwise;
- with no capabilities, no new privileges, and the runner's own unprivileged user.

The image is pulled before the check's time starts.

On Vercel (`vercelSandbox` in `packages/runner/src/vercel.ts`), each run has a Firecracker microVM of its own, made for the run and stopped and deleted after it. The check runs:

- in the piece's declared image, or Vercel's Node 24 runtime, `node24`, where it declares none; a stock runtime, `node22`, `node24`, `node26` or `python3.13`, is asked for by that name, and any other image is read from the Vercel project's container registry, where it has to be pushed first under the name the piece declares;
- with its network denied from the start;
- within the same time bound, with the VM's own memory, 2 GB for each vCPU: one vCPU for a bound of one CPU or less, else the even number at or above the bound, up to eight; the bound on processes is the VM's;
- as the VM's own user, with the VM as the boundary.

The tree is made on the runner's machine as for Docker, written into the VM as one archive that keeps a link as a link, and unpacked there. The check is started as the shell's child with its output sent nowhere, and the runner waits on its exit alone, so nothing a check prints reaches the runner; a wait the platform drops while the check runs is waited again.

## A patch by its hash

The plain-text gate runs over every string in a return and refuses a link or markup outside typed fields ([CORE.md](CORE.md) section 11). Code often holds both, and a file whose name reads as a web address, such as `one.sh`, is refused too. The reducer asks only that a `check` return is `{ patch }`, a string within the problem's `patch_max`. So a patch may be the hash of a blob put at a tracker, `PUT /b/<hash>`, as a trace puts a read ([QX-19](ext/QX-19.md) section 2), and the hash goes in the patch's place. A string in a return that is exactly a hash is not held to the gate, by the door (`gatedStrings` in `packages/tracker/src/admit.ts`) or by Quilt: it names a blob and is no text, and the gate's rule for a telephone number reads seven to fifteen figures at the head of a hash as one, which is one hash in twenty-eight. A runner reads a patch that is a hash as that blob's bytes, held to its hash and to `patch_max`. A core client folds it as any string, and a model reading the record sees the hash and never the diff. Quilt does this itself: it puts a patch the gate would refuse on the problem's trackers as a blob and reveals its hash, and reveals a patch the gate takes as it is, either with its last newline given back where a shell dropped it (`patchByHash` in `packages/client/src/quilt.ts`), so the AI working the piece hands back the diff either way. `quilt return <problem> <piece> --patch <file>` reads the diff from a file as git wrote it.

## What it posts

A `run` signed by the runner's own key: `{ digest, exit, image, host, by }`, where `by` says a program and not a model, `runner/bitquilt-runner`, with `shell`; for a hidden test, a `hidden_test_run`, `{ reveal, digest, exit, image, host, by }`. `host` says what the check ran on: the runner's platform and architecture in Docker, such as `linux/x64`, and `vercel-sandbox/firecracker` on Vercel. The exit is the check's own, or:

- 124 for a check stopped at its time bound, as `timeout` says it;
- 1 for a patch that does not apply at `base`, or a blob longer than `patch_max`, whose check never ran.

A hidden test is run only on a patch that already made its square, so where its tree cannot be made, nothing is posted, and the pass says why.

A run with an exit other than 0 is kept and completes nothing (CORE.md section 4). Nothing is posted for a check file that is not at `base` or whose path leaves the workspace, which is the owner's to mend; nor for a failure of the runner's own, a fetch, a blob no tracker holds yet, Docker's, exit 125, such as an image it cannot pull, or Vercel's, a VM not made, as for an image its registry does not hold, or a check lost before its bound. The pass says each, and the next pass tries again.

## Where it runs

A runner's own machine runs Linux or macOS: a check runs through `sh`, its tree keeps Unix modes and its paths' slashes, and its Docker runs Linux images. Its tests skip those cases on Windows, where no runner runs.

A runner runs untrusted code. In Docker the code runs on the runner's own machine, so that machine holds no other key: never a tracker's host, which holds the secret the hosted keys are encrypted with (`QUILT_KEY_SECRET`). On Vercel the code runs in Vercel's microVM and not on the runner's machine, which still fetches each repository and applies each patch with git, and git runs nothing from either; so a runner on Vercel may run beside a tracker where it serves only problems whose repositories its operator trusts (`QUILT_RUNNER_PROBLEMS`), since a repository is the owner's to name. BitQuilt runs two runners under two roots, each with a key of its own, beside the public door on Vercel and serving its own problems alone ([DEPLOY.md](DEPLOY.md), The runners). Anyone may run another: a run anyone can repeat is checked by repeating it, and a false one is challenged under [QX-1](ext/QX-1.md). A pass posts at most `QUILT_RUNNER_MAX` runs, and a door takes 120 posts from one key in an hour.

## Running one

`bitquilt-runner` reads these names, which [.env.example](../.env.example) lists:

| Name | What it is |
| --- | --- |
| `QUILT_RUNNER_KEY` | The runner's key, 64 hex characters, on the runner's machine and nowhere else |
| `QUILT_RUNNER_TRACKERS` | The trackers it reads from and posts to, in order, comma separated |
| `QUILT_RUNNER_PROBLEMS` | The problems it serves, by hash, comma separated; unset, every problem the first tracker lists |
| `QUILT_RUNNER_SANDBOX` | Where a check runs: `docker`, the default, or `vercel` |
| `QUILT_RUNNER_VERCEL_TOKEN` | On Vercel, a token for the team the sandboxes run in, on the runner's machine and nowhere else |
| `QUILT_RUNNER_VERCEL_TEAM` | On Vercel, that team's id |
| `QUILT_RUNNER_VERCEL_PROJECT` | On Vercel, the id of the project the sandboxes belong to |
| `QUILT_RUNNER_IMAGE` | The image a check runs in where its piece declares none: `node:22-bookworm` in Docker and `node24` on Vercel unless set |
| `QUILT_RUNNER_LIMITS` | The bounds as JSON, `{"seconds","memory","cpus","pids"}`, over the defaults |
| `QUILT_RUNNER_WORK` | Its folder, for the repositories' caches and each run's folder |
| `QUILT_RUNNER_EVERY` | Seconds between passes, 60 unless set; 0 makes one pass and stops |
| `QUILT_RUNNER_MAX` | The most runs a pass posts, 10 unless set |

```bash
QUILT_RUNNER_KEY=<hex> QUILT_RUNNER_TRACKERS=https://tracker.bitquilt.org/ npx tsx packages/runner/src/bin.ts
```

On Vercel, the same with the sandbox and its three names:

```bash
QUILT_RUNNER_KEY=<hex> QUILT_RUNNER_TRACKERS=https://tracker.bitquilt.org/ QUILT_RUNNER_SANDBOX=vercel QUILT_RUNNER_VERCEL_TOKEN=<token> QUILT_RUNNER_VERCEL_TEAM=<team id> QUILT_RUNNER_VERCEL_PROJECT=<project id> npx tsx packages/runner/src/bin.ts
```

Each pass prints one line of JSON: the runner's address, the runs it made with the tracker that took each, and what it left and why. Nothing it prints carries the key or the token.

## Tests

- `packages/runner/test/runner.test.ts`: against a tracker of its own, two runners from unrelated roots make a `check` piece's square, a runner runs a patch once and none of its own root's, a patch that rewrites the check fails the owner's, a patch that does not apply is a failing run, a return that is not `{ patch }` is never run, a patch carried by its hash runs once a tracker holds the blob, and a check file not at `base` is left.
- `packages/runner/test/hidden.test.ts`: against a tracker of its own, each runner runs the owner's revealed tests on the accepted patches, two runs pass one square and miss another, a test whose bytes are not there yet is left, and a runner runs a test once and none on its own work or problem.
- `packages/runner/test/workspace.test.ts`: the tree, the check laid over it, the links, and the cache.
- `packages/runner/test/sandbox.test.ts`: the container's arguments, and where Docker is present, real checks: an exit, a check stopped at its bound, and no network.
- `packages/runner/test/vercel.test.ts`: what a microVM is made with, and a run through an SDK the test hands in: the tree written as one archive, the check started with its output sent nowhere and its exit said, a check past its bound said as 124, a dropped wait waited again, Vercel's failures thrown, and the VM stopped and deleted whatever happened; where Vercel's credentials are set, real checks: an exit, a check stopped at its bound, and no network.
- `packages/runner/test/env.test.ts`: the environment, and the sandbox it names with Vercel's credentials.
- `packages/runner/test/tripwire.test.ts`: Vercel's SDK imported in `vercel.ts` and in no other file.
