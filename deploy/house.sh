#!/bin/sh
# The house second opinion (docs/DEPLOY.md, "The house second opinion"): the `house` and `house-openai` services in
# docker-compose.yml each run this loop from the same image as the tracker. Every HOUSE_EVERY seconds (300, so a
# stranger's square turns inside the five minutes the stranger's path allows for it) it runs the worker of HOUSE_VENDOR
# (anthropic unless set, with ANTHROPIC_API_KEY; openai with OPENAI_API_KEY) with --second-only --all: the CLI under
# QUILT_NEXT_ONLY=verify hands out only pieces that have a reading on them, on every problem the tracker lists with
# such pieces, at most HOUSE_MAX (20) in a run. It never takes an open piece; which piece is the core's choice. A
# deploy starts it beside the tracker, so its first pass waits for the tracker to answer, at most HOUSE_TRACKER_WAIT
# seconds (120).
# The key it signs with lives under QUILT_HOME, on a volume; it is made on the first run and named once. Its twelve
# words are not printed: the key file is the key, and a lost volume means a new house key, nothing more. With no
# key nothing runs and the log says so; with HOUSE=off the same. Nothing here prints a key.
set -u
cd "$(dirname "$0")/.."
EVERY="${HOUSE_EVERY:-300}"
MAX="${HOUSE_MAX:-20}"
TRACKER_WAIT="${HOUSE_TRACKER_WAIT:-120}"
VENDOR="${HOUSE_VENDOR:-anthropic}"
case "$VENDOR" in
  anthropic) KEY_NAME=ANTHROPIC_API_KEY; WORKER=examples/worker-claude.mjs; MODEL="${HOUSE_MODEL:-claude-opus-5-5}" ;;
  openai) KEY_NAME=OPENAI_API_KEY; WORKER=examples/worker-openai.mjs; MODEL="${HOUSE_MODEL:-gpt-6-luna}" ;;
  *) echo "house: HOUSE_VENDOR is $VENDOR; anthropic and openai are the two it knows"; exit 2 ;;
esac
say() { echo "house $(date -u +%Y-%m-%dT%H:%M:%SZ): $*"; }
quilt() { ${QUILT_BIN:-quilt} "$@"; }

if [ "${HOUSE:-on}" = off ]; then
  say "HOUSE=off: the house second opinion is switched off, and nothing runs until the service is brought up with it on"
  while :; do sleep 86400; done
fi
if [ -z "$(printenv "$KEY_NAME")" ]; then
  say "$KEY_NAME is empty: nothing runs until it is set in deploy/.env and the service is brought up again"
  while :; do sleep 86400; done
fi

# The first run: a key under QUILT_HOME, and its name on the tracker's identity log. The address is the first line
# quilt init prints. With no terminal it prints the twelve words nowhere and keeps them beside the key.
if [ ! -f "${QUILT_HOME:?QUILT_HOME names where the key lives}/key" ]; then
  say "no key under $QUILT_HOME, making one"
  quilt init 2>&1 | head -1
  [ -f "$QUILT_HOME/key" ] || { say "the key was not made"; exit 1; }
  NAME="${HOUSE_NAME:-House second opinion}"
  if quilt name "$NAME" >/dev/null 2>&1; then say "the key is named $NAME"; else say "the name was not posted; quilt name can be run again by hand"; fi
fi
say "the house second opinion answers as $VENDOR/$MODEL, at most $MAX pieces every $EVERY seconds, on $QUILT_TRACKERS"

# A stop (docker stop, or a deploy that rebuilds the service) reaches this shell as TERM. The worker is told: it finishes
# the piece in its hands, returns it, and takes no other; this loop waits for it and then exits instead of sleeping. The
# compose file gives the service the time a reading takes. Killed inside a reading, a house leaves a claim that stands
# for its lease with no reveal behind it, which is what happened on 2 November 2026.
STOP=
CHILD=
stop() { STOP=1; [ -n "$CHILD" ] && kill -TERM "$CHILD" 2>/dev/null; }
trap stop TERM INT

# The tracker listens some seconds after a deploy starts this service beside it. A first pass that ran at once failed
# with ECONNREFUSED, and the next came a whole HOUSE_EVERY later. So the first pass waits for the tracker the worker
# searches, the first QUILT_TRACKERS names, to answer GET .well-known/quilt. Node's fetch asks every two seconds (the
# image has node and no curl), for at most HOUSE_TRACKER_WAIT seconds. Past that the pass runs as before, and its log
# says why it failed. A stop ends the wait and runs no pass.
TRACKER="${QUILT_TRACKERS%%,*}"
answers() {
  node -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(5000) })
    .then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "${TRACKER%/}/.well-known/quilt"
}
FROM=$(date +%s)
until [ -n "$STOP" ] || answers; do
  WAITED=$(($(date +%s) - FROM))
  if [ "$WAITED" -ge "$TRACKER_WAIT" ]; then
    say "$TRACKER has not answered in $WAITED seconds; the first pass runs all the same"
    break
  fi
  sleep 2 & wait $! || true
done
[ -n "$STOP" ] && exit 0
while :; do
  # What waited in the queue while no tracker answered (the name on the first run, a return during a restart) goes out first.
  quilt flush >/dev/null 2>&1 || true
  node "$WORKER" --second-only --all --max "$MAX" --model "$MODEL" & CHILD=$!
  wait "$CHILD"; RC=$?
  # A trap ends a wait early with a status past 128; the worker is still running, so wait for it again.
  while [ "$RC" -gt 128 ] && kill -0 "$CHILD" 2>/dev/null; do wait "$CHILD"; RC=$?; done
  CHILD=
  [ "$RC" -eq 0 ] || say "the worker exited with $RC"
  [ -n "$STOP" ] && { say "stopped, the piece in hand returned and no other taken"; exit 0; }
  sleep "$EVERY" & wait $! || true
  [ -n "$STOP" ] && exit 0
done
