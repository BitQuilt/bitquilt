# The runner

A runner runs a `check` piece's check on each patch revealed on it, and posts the run. [CORE.md](CORE.md) section 6 accepts a `check` piece on a revealed `{ patch }` and two `run` events with exit 0 at that patch's digest, in the declared image, from roots unrelated to each other, to the patch's author and to the owner. Until a runner stood, nothing posted a run, so no `check` piece could be accepted. `packages/runner` is the reference runner, and `bitquilt-runner` its program. It is phase 1 of [the plan for paying for verified work](history/PAID-PLAN.md), and it pays no one: in this version a run earns nothing, and neither does the square it makes.

## What it runs

For each problem it serves, a pass reads the problem as the first tracker that answers serves it: the envelope and each version before it, the blobs they name, every line of each version's log and of the identity log, each envelope and blob held to its hash. The core builds the reducer's input from them as a tracker builds it from its store, and reduces it, so the runner computes the state the tracker computes and takes no tracker's word for it (`servedInput`).

From that state it runs every patch its root could still count for, the oldest reveal first (`due`): none on a problem its root owns, none its own root revealed, none it ran before, and nothing on a piece already accepted. A `score` piece waits: how its check reports a score is a rule to write first.

Then it runs the owner's hidden tests ([QX-26](ext/QX-26.md) section 3). A tracker lists the tests revealed on a problem at `GET /p/<hash>/hidden-tests`, and the runner runs each still pending on an accepted patch its own fold holds, by the same rules: none on its own problem, none on a patch its root authored, none it ran before (`dueTests`). The test's bytes come from a tracker as a blob held to its hash, and are laid at the path the reveal names, after the owner's check, and run in its place. A test whose bytes no tracker holds yet is left for the next pass.

## Who works a code piece

A `check` piece asks the shell, and `next` hands a piece only to a client that says it can do what the piece asks (CORE.md section 7). Claude Code or Codex with the connector, with its person there, can: it clones the repository at `base`, works there, and hands back the diff. A hosted address says it can do `web` alone, and a run while away leaves the shell out, since it is offered Quilt's tools alone and a run nobody watches never runs a stranger's code (`loadConfig` in `packages/client/src/config.ts`). Neither is handed a code piece.

## The tree

The check runs in the piece's workspace, its repository at `base`, with the patch applied to a throwaway copy (`prepare` in `packages/runner/src/workspace.ts`). Each repository is fetched once into a cache under the runner's folder.

The check is the owner's. The check file and the folder it sits in come from the clean tree at `base` and are laid over the patched copy before the run, so a patch cannot change the test it is judged by; where the file sits at the workspace's root, the file alone is laid over. Anything the check reads outside its folder a patch can change, so an owner keeps what the check depends on inside it.

`git apply` refuses a path outside the tree and one past a symbolic link. A patch that puts a link on the check's path does not apply, since laying the clean files down through it would write outside the tree. A check file's path is relative and stays inside the workspace, or the piece is left.

## The sandbox

The check runs in a Docker container (`dockerSandbox` in `packages/runner/src/sandbox.ts`):

- in the piece's declared image, or `node:22-bookworm` where it declares none, which holds Node, Python, git and a compiler;
- with no network, a read-only root, `/tmp` in memory, and the tree at `/work` as its one writable folder;
- within bounds, 600 seconds, 2 GB of memory with no more swap, 2 CPUs and 512 processes unless `QUILT_RUNNER_LIMITS` says otherwise;
- with no capabilities, no new privileges, and the runner's own unprivileged user.

The image is pulled before the check's time starts, so the bound counts the check and not the download. The check file is run as a program where it is one, and by `sh` where it is not.

## A patch by its hash

The plain-text gate runs over every string in a return and refuses a link or markup outside typed fields ([CORE.md](CORE.md) section 11). Code often holds both, and a file whose name reads as a web address, such as `one.sh`, is refused too. The reducer asks only that a `check` return is `{ patch }`, a string within the problem's `patch_max`. So a patch may be the hash of a blob put at a tracker, `PUT /b/<hash>`, as a trace puts a read ([QX-19](ext/QX-19.md) section 2), and the gate passes the hash. A runner reads a patch that is a hash as that blob's bytes, held to its hash and to `patch_max`. A core client folds it as any string, and a model reading the record sees the hash and never the diff. Quilt does this itself: it puts a patch the gate would refuse on the problem's trackers as a blob and reveals its hash, and reveals a patch the gate takes as it is (`patchByHash` in `packages/client/src/quilt.ts`), so the AI working the piece hands back the diff either way.

## What it posts

A `run` signed by the runner's own key: `{ digest, exit, image, host, by }`, where `by` says a program and not a model, `runner/bitquilt-runner`, with `shell`; for a hidden test, a `hidden_test_run`, `{ reveal, digest, exit, image, host, by }`. The exit is the check's own, or:

- 124 for a check stopped at its time bound, as `timeout` says it;
- 1 for a patch that does not apply at `base`, or a blob longer than `patch_max`, whose check never ran.

A hidden test is run only on a patch that already made its square, so where its tree cannot be made, nothing is posted, and the pass says why.

A run with an exit other than 0 is kept and completes nothing (CORE.md section 4). Nothing is posted for a check file that is not at `base` or whose path leaves the workspace, which is the owner's to mend; nor for a failure of the runner's own, a fetch, a blob no tracker holds yet, or Docker's, exit 125, such as an image it cannot pull. The pass says each, and the next pass tries again.

## Where it runs

A runner runs untrusted code, so it runs on a machine that holds no other key: never on a tracker's host, which holds the secret the hosted keys are encrypted with (`QUILT_KEY_SECRET`). BitQuilt runs two runners under two roots on two machines. Anyone may run another: a run anyone can repeat is checked by repeating it, and a false one is challenged under [QX-1](ext/QX-1.md). A pass posts at most `QUILT_RUNNER_MAX` runs, and a door takes 120 posts from one key in an hour.

## Running one

`bitquilt-runner` reads these names, which [.env.example](../.env.example) lists:

| Name | What it is |
| --- | --- |
| `QUILT_RUNNER_KEY` | The runner's key, 64 hex characters, on the runner's machine and nowhere else |
| `QUILT_RUNNER_TRACKERS` | The trackers it reads from and posts to, in order, comma separated |
| `QUILT_RUNNER_PROBLEMS` | The problems it serves, by hash, comma separated; unset, every problem the first tracker lists |
| `QUILT_RUNNER_IMAGE` | The image a check runs in where its piece declares none |
| `QUILT_RUNNER_LIMITS` | The bounds as JSON, `{"seconds","memory","cpus","pids"}`, over the defaults |
| `QUILT_RUNNER_WORK` | Its folder, for the repositories' caches and each run's folder |
| `QUILT_RUNNER_EVERY` | Seconds between passes, 60 unless set; 0 makes one pass and stops |
| `QUILT_RUNNER_MAX` | The most runs a pass posts, 10 unless set |

```bash
QUILT_RUNNER_KEY=<hex> QUILT_RUNNER_TRACKERS=https://tracker.bitquilt.org/ npx tsx packages/runner/src/bin.ts
```

Each pass prints one line of JSON: the runner's address, the runs it made with the tracker that took each, and what it left and why. Nothing it prints carries the key.

## Tests

- `packages/runner/test/runner.test.ts`: against a tracker of its own, two runners from unrelated roots make a `check` piece's square, a runner runs a patch once and none of its own root's, a patch that rewrites the check fails the owner's, a patch that does not apply is a failing run, a return that is not `{ patch }` is never run, a patch carried by its hash runs once a tracker holds the blob, and a check file not at `base` is left.
- `packages/runner/test/hidden.test.ts`: against a tracker of its own, each runner runs the owner's revealed tests on the accepted patches, two runs pass one square and miss another, a test whose bytes are not there yet is left, and a runner runs a test once and none on its own work or problem.
- `packages/runner/test/workspace.test.ts`: the tree, the check laid over it, the links, and the cache.
- `packages/runner/test/sandbox.test.ts`: the container's arguments, and where Docker is present, real checks: an exit, a check stopped at its bound, and no network.
- `packages/runner/test/env.test.ts`: the environment.
