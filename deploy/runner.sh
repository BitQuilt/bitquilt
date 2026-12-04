#!/bin/sh
# BitQuilt's runners (docs/DEPLOY.md, "The runners"; docs/RUNNER.md): the `runner-one` and `runner-two` services in
# docker-compose.yml each run this from the same image as the tracker, and it starts bitquilt-runner. Each signs its runs
# with a key of its own, made on its volume on the first run and never printed, so the two runners are two unrelated
# roots and no key is carried to the host; a lost volume means a new runner key, nothing more. Each runs its checks in
# Vercel's microVMs, so no untrusted code runs on this host, and serves only the problems QUILT_RUNNER_PROBLEMS names,
# BitQuilt's own, since a repository is its owner's to name and this host fetches it with git. With a Vercel name or the
# problems unset, nothing runs and the log says so. Nothing here prints a key or the token.
set -u
cd "$(dirname "$0")/.."
say() { echo "runner $(date -u +%Y-%m-%dT%H:%M:%SZ): $*"; }
SLEEP=
trap '[ -n "$SLEEP" ] && kill "$SLEEP" 2>/dev/null; exit 0' TERM INT

# Nothing runs where a name is unset: the service starts, says which, and waits for a stop.
idle() {
  say "$1 is empty: nothing runs until it is set in deploy/.env and the service is brought up again"
  while :; do sleep 86400 & SLEEP=$!; wait "$SLEEP"; done
}
[ -n "${QUILT_RUNNER_VERCEL_TOKEN:-}" ] || idle RUNNER_VERCEL_TOKEN
[ -n "${QUILT_RUNNER_VERCEL_TEAM:-}" ] || idle RUNNER_VERCEL_TEAM
[ -n "${QUILT_RUNNER_VERCEL_PROJECT:-}" ] || idle RUNNER_VERCEL_PROJECT
[ -n "${QUILT_RUNNER_PROBLEMS:-}" ] || idle RUNNER_PROBLEMS

# The first run: a key on the volume, 32 random bytes as hex, readable by this service alone.
KEY="${QUILT_RUNNER_WORK:?QUILT_RUNNER_WORK names the volume the key lives on}/key"
if [ ! -s "$KEY" ]; then
  say "no key under $QUILT_RUNNER_WORK, making one"
  (umask 077 && node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' >"$KEY.new") &&
    mv "$KEY.new" "$KEY" || { say "the key was not made"; exit 1; }
fi
QUILT_RUNNER_KEY=$(cat "$KEY")
export QUILT_RUNNER_KEY
say "checks run on Vercel for $QUILT_RUNNER_PROBLEMS, read from and posted to $QUILT_RUNNER_TRACKERS"
exec pnpm -s --filter @bitquilt/runner start
