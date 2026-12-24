#!/bin/bash
# Daily price refresh for סל חכם, run on Naor's Mac by launchd (ops/launchd/com.salhacham.prices.plist)
# or by hand:  scripts/daily-refresh.sh
#
#   caffeinate -i (whole run) → git pull → prices:fetch (retrying failed chains) → products:build →
#   npm test → commit + push data/products.json, data/catalogs and data/pipeline-status.json if they
#   changed → then, after the publish and without affecting it: pipeline/run.mjs (every store of every
#   chain -> DuckDB) (no request ever goes to a chain's website: the catalog is built only from the
#   published price files) → ping healthchecks.io (HEALTHCHECK_URL in ~/.config/salhacham/pipeline.env).
#
# Per-chain failure (decision 22.9, docs/PLAN-PER-CHAIN-AND-PRICE-HISTORY.md חלק א): a chain whose
# portal still fails after the retries no longer aborts the run. It is recorded in
# data/pipeline-status.json (scripts/lib/pipelineStatus.mjs) as "failed" (products:build then builds
# it from that chain's last good data/prices/<chain>/catalog.full.json) or "missing" (no catalog file
# at all - dropped from the comparison, as before). The run fails only when EVERY chain failed, or when
# a build/test/commit/push step fails.
#
#   --only-failed: retry mode for chains still down after the morning run (ops/launchd/com.salhacham.
#   retry.plist, hourly 08:00-12:00, then every 2h to 20:00). Reads data/pipeline-status.json; if nothing is failed/missing,
#   logs and exits 0 without taking the lock or pulling. Otherwise it re-fetches only those chains and
#   publishes exactly like the daily run (same publish_catalog function, just given fewer chain ids),
#   then exits - it never runs the every-store DuckDB pipeline.
#
# Any failed step: no commit, the error goes to the log, exit code != 0 (and a /fail ping).
# Log: ~/Library/Logs/salhacham/<YYYY-MM-DD>.log (every run of the day appends to the same file).
# See docs/RUNNER-MAC.md.
set -uo pipefail

# --- re-exec under caffeinate so the Mac does not idle-sleep while we run ---------------------------
if [ -z "${SALHACHAM_CAFFEINATED:-}" ] && command -v caffeinate >/dev/null 2>&1; then
  SALHACHAM_CAFFEINATED=1 exec caffeinate -i "$0" "$@"
fi

# --- environment (launchd starts us with a nearly empty PATH) ------------------------------------
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export LANG="${LANG:-en_US.UTF-8}"
export HOME="${HOME:-/Users/$(id -un)}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
BRANCH="${SALHACHAM_BRANCH:-claude/cart-transfer-redirect-mvp-wyxm2l}"
LOG_DIR="$HOME/Library/Logs/salhacham"
ENV_FILE="$HOME/.config/salhacham/pipeline.env"
LOCK_DIR="$LOG_DIR/.run.lock"
RUN_LOCK="$LOCK_DIR" # the lock this run holds; an --only-failed run next to a daily every-store stage takes .retry.lock
PENDING_MARK="$LOG_DIR/.publish-pending"   # exists while the last run fetched but did not publish
PENDING_AT_START=0; [ -e "$PENDING_MARK" ] && PENDING_AT_START=1
CATCHUP_MARK="$LOG_DIR/.catchup-$(date +%Y-%m-%d)" # the once-a-day every-store catch-up of an --only-failed run (1.12)
CATCHUP_CHAINS=""
FAIL_MARKER="ops/runs/PUBLISH-FAILING.md" # in git while the catalog is not being published (17.12.2026, see the lib)
# shellcheck source=lib/publish-failing-marker.sh
if [ -r "$REPO/scripts/lib/publish-failing-marker.sh" ]; then . "$REPO/scripts/lib/publish-failing-marker.sh"
else update_publish_failing_marker() { cat >/dev/null; echo "warn: scripts/lib/publish-failing-marker.sh missing - marker not updated"; }; fi
# shellcheck source=lib/retry-fail-ping.sh
if [ -r "$REPO/scripts/lib/retry-fail-ping.sh" ]; then . "$REPO/scripts/lib/retry-fail-ping.sh"
else retry_day_failed_ping() { return 1; }; test_fail_ping_due() { return 1; }; fi
TESTS_FAILED=0 # set to 1 when npm test fails in this run: see test_fail_ping_due in scripts/lib/retry-fail-ping.sh
STATUS_FILE="data/pipeline-status.json"
DATA_PATHS=(data/products.json data/products data/products-index.json data/catalogs "$STATUS_FILE" data/sal-israel.json data/sal-israel-history.jsonl data/review-queue.json data/branch-index.json data/piece-weights.json)
# (data/piece-weights.json, contract §2.7, 14.12.2026: build-products writes it on every build. It is not in DISCARD_PATHS
# below: until its first publish it is untracked, and `git checkout --` with an untracked path refuses the whole list.
# The next build overwrites it anyway. Missing from this list until 15.12, so the 15.12 build wrote it and never committed it.)
# What a new run may throw away before it starts: the generated catalogs, never the status file - it is
# the memory of the last fetch, and a run that fetched but could not publish (red test, push failure)
# leaves its "ok" entries only there (22.9: discarding it re-marked two recovered chains as failed).
DISCARD_PATHS=(data/products.json data/products data/products-index.json data/catalogs data/sal-israel.json data/sal-israel-history.jsonl data/review-queue.json data/branch-index.json)
PULL_RETRIES="${PULL_RETRIES:-3}"
PULL_RETRY_WAIT="${PULL_RETRY_WAIT:-30}"
FETCH_RETRIES="${FETCH_RETRIES:-3}"
FETCH_RETRY_WAIT="${FETCH_RETRY_WAIT:-60}"
MODE="daily"
# --newer=<chain,chain>: retry mode for chains scripts/check-and-publish.sh found newer on their portal (Naor 23.12.2026,
# "check for updates every half hour"). Those chains are fetched with any failed ones; when nothing failed and nothing is
# pending, a fetch that brought the same prices and promotions as the published catalogue builds and publishes nothing
# and writes no run report (the content gate in publish_catalog).
NEWER=""
FAILED_TARGETS=""
QUIET_REPORT=0
SEEN_FILE="$LOG_DIR/.seen-files.json"
CHECK_MARK="$LOG_DIR/.check-published-at" # a --newer run's last data commit, for the 60-minute gap of scripts/check-and-publish.sh
for arg in "$@"; do
  case "$arg" in
    --only-failed) MODE="retry" ;;
    --newer=*) MODE="retry"; NEWER="$(printf '%s' "${arg#--newer=}" | tr ',' ' ' | sed 's/^ *//; s/ *$//')" ;;
  esac
done
mkdir -p "$LOG_DIR"
DATE="$(date +%Y-%m-%d)"
LOG="$LOG_DIR/$DATE.log"
# Every run appends what it concluded to ops/runs/<date>.md and pushes it, so the notes are readable
# from any machine with a `git pull` instead of only in this Mac's ~/Library/Logs (Naor, 22.9).
REPORT_DIR="ops/runs"
REPORT="$REPORT_DIR/$DATE.md"
LOG_MARK="$(wc -l < "$LOG" 2>/dev/null || echo 0)"
# shellcheck disable=SC1090
[ -r "$ENV_FILE" ] && set -a && . "$ENV_FILE" && set +a

# --- logging / healthcheck helpers ---------------------------------------------------------------
ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { printf '%s %s\n' "$(ts)" "$*" | tee -a "$LOG"; }
ping_hc() { # $1 = "" (success) | start | fail
  # The retry job (--only-failed) does not own the daily healthcheck: a successful retry ping would
  # reset its "expected every ~24h" timer and could hide a real failure of the next 05:55 run.
  # One exception, at the last retry slot of a day that published nothing: see scripts/lib/retry-fail-ping.sh.
  local kind="${1:-}"
  local test_mark="$LOG_DIR/.test-fail-pinged-$DATE"
  if [ "$MODE" = "retry" ]; then
    if [ "$kind" = fail ] && test_fail_ping_due "$TESTS_FAILED" "$test_mark"; then
      log "npm test failed - sending healthchecks /fail now (no retry can fix a red suite; once a day)"
    else
      retry_day_failed_ping "$kind" "$(date +%H)" "$(git -C "$REPO" log -1 --format=%cd --date=format:%Y-%m-%d -- data/products.json 2>/dev/null)" "$DATE" || return 0
      log "--only-failed: last retry slot and nothing published today - sending healthchecks /fail"
    fi
  fi
  # The daily run pings /fail on any failure; a red suite it reported is not reported again by the retries.
  [ "$kind" = fail ] && [ "$TESTS_FAILED" = 1 ] && touch "$test_mark" 2>/dev/null
  [ -n "${HEALTHCHECK_URL:-}" ] || return 0
  # DNS on this Mac occasionally stalls for tens of seconds, so allow generous retries.
  curl -fsS -m 20 --retry 5 --retry-delay 5 --retry-all-errors -o /dev/null "${HEALTHCHECK_URL}${kind:+/$kind}" 2>&1 | tee -a "$LOG" >/dev/null
  [ "${PIPESTATUS[0]}" = 0 ] || log "warn: healthcheck ping '${kind:-success}' failed"
}
# All chain ids fetch-prices.mjs knows about today (SOURCES is exported from the script itself, the
# same pattern as pipeline/retailers.mjs's RETAILERS below).
all_price_chains() { node -e "import('./scripts/fetch-prices.mjs').then((m) => console.log(Object.keys(m.SOURCES).join(' ')))" 2>/dev/null; }
# Chains whose data/prices/<chain>/catalog.full.json on disk has no items (20.12.2026): on 19-20.12 four chains' encrypted
# "...gz.locked" files parsed to 0 items and were recorded "ok", so the retry job never looked at them again. An empty
# catalogue is retried like a failed chain; the fetch then either gets a real file or refuses and restores the last good one.
empty_catalog_chains() { node -e "const fs=require('fs');for(const c of process.argv.slice(1)){try{if(!(JSON.parse(fs.readFileSync('data/prices/'+c+'/catalog.full.json','utf8')).items||[]).length)console.log(c)}catch{}}" "$@" 2>/dev/null; }

# --- retry mode: bail out before the lock or a pull when there is nothing to retry -----------------
if [ "$MODE" = "retry" ]; then
  cd "$REPO" || { echo "cannot cd to $REPO" >&2; exit 1; }
  command -v node >/dev/null || { echo "node not found on PATH ($PATH)" >&2; exit 1; }
  # shellcheck disable=SC2046
  RETRY_TARGETS="$({ node scripts/lib/pipelineStatus.mjs bad-chains "$STATUS_FILE" $(all_price_chains) 2>/dev/null | awk '{print $1}'; empty_catalog_chains $(all_price_chains); } | awk '!seen[$0]++' | tr '\n' ' ' | sed 's/ *$//')"
  FAILED_TARGETS="$RETRY_TARGETS"
  # A chain a day behind (24.12.2026): Shuk City published 24.12 at 06:06, three minutes after the morning fetch had kept
  # 23.12's file with status ok, and the retry slots looked only at failed chains - the chain stayed a day old all day.
  # A plain retry slot now lists the portals of the chains whose published file is from an earlier day (none on most
  # slots, so usually no request at all) and re-fetches the ones that list a newer file.
  if [ -z "$NEWER" ]; then
    BEHIND_NEWER="$(CHECK_LIST_TIMEOUT_MS=60000 node scripts/check-newer.mjs --behind 2>/dev/null | awk '/^newer: /{sub(/^newer: /, ""); print}')"
    if [ -n "$BEHIND_NEWER" ]; then
      log "--only-failed: published a day behind, and the portal now lists a newer file: $BEHIND_NEWER"
      # shellcheck disable=SC2086
      RETRY_TARGETS="$(printf '%s\n' $RETRY_TARGETS $BEHIND_NEWER | awk 'NF && !seen[$0]++' | tr '\n' ' ' | sed 's/ *$//')"
    fi
  fi
  # shellcheck disable=SC2086
  [ -n "$NEWER" ] && RETRY_TARGETS="$(printf '%s\n' $RETRY_TARGETS $NEWER | awk 'NF && !seen[$0]++' | tr '\n' ' ' | sed 's/ *$//')"
  # A run that fetched but did not publish (red test, push failure) leaves PENDING_MARK behind; the
  # retry then publishes even when no chain is down - otherwise a test fixed at 11:42 would wait for
  # tomorrow's 05:55 (it happened on 22.9: four runs, nothing published, every chain fine).
  # Every-store catch-up (1.12.2026): some chains publish their branch files after the morning stage is over -
  # Osher Ad stood at 2/24 every morning and 24/24 by the afternoon. Once a day, from 12:00, a retry loads the
  # chains still under 90% of the stores seen in the last 14 days. Read-only probe: if the daily stage still
  # holds the DuckDB, the probe fails and there is no catch-up this slot.
  if [ "$(date +%H)" -ge 12 ] && [ ! -e "$CATCHUP_MARK" ] && command -v duckdb >/dev/null 2>&1 && [ -f data/pipeline/prices.duckdb ]; then
    CATCHUP_CHAINS="$(duckdb -readonly data/pipeline/prices.duckdb -noheader -list -c "select chain_id from prices_current group by 1 having count(distinct store_id) filter (where run_date = date '$(date +%Y-%m-%d)') < 0.9 * count(distinct store_id) filter (where run_date >= date '$(date +%Y-%m-%d)' - 14) order by 1" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//')"
  fi
  if [ -z "$RETRY_TARGETS" ] && [ ! -e "$PENDING_MARK" ] && [ -z "$CATCHUP_CHAINS" ]; then
    log "--only-failed: no chain is failed or missing in $STATUS_FILE and nothing is pending - nothing to do"
    exit 0
  fi
  # Probe the lock BEFORE announcing anything. The real arbitration is the mkdir further down, but that
  # happens after these lines, so a retry blocked by a running daily run used to log "retrying mck
  # hazihinam" and then exit 75 without fetching a thing. On 26.9 three of those lines went into the run
  # report while the morning run held the lock for 28 hours, and both מרלוג and the pipeline session spent
  # time on a resource-overlap theory that the log had invented. A probe is racy and that is fine: if two
  # runs both see it free, the mkdir still lets exactly one through.
  # ...except a daily run that is past its publish and only collecting every store: that stage touches no
  # catalog and no git until its report, so the retry runs alongside it under a lock of its own. On 29.9 the
  # every-store stage held the lock until 08:54 and Osher Ad, failed at 05:59, waited for the 09:00 slot.
  if [ -d "$LOCK_DIR" ] && [ "$(cat "$LOCK_DIR/stage" 2>/dev/null)" = pipeline ]; then
    RUN_LOCK="$LOG_DIR/.retry.lock"
    # Its own log file too. Both runs used to append to <date>.log, and the daily run's report - its slice of the
    # log from its own start - then carried every line of the retry as well: on 2.10 the 08:13 section repeated
    # the whole 08:02 retry, publish and push included, as if the daily run had done them twice.
    LOG="$LOG_DIR/$DATE.retry.log"
    LOG_MARK="$(wc -l < "$LOG" 2>/dev/null || echo 0)"
    log "--only-failed: the daily run is in its every-store stage - retrying alongside it"
  elif [ -d "$LOCK_DIR" ]; then
    log "--only-failed: another run holds $LOCK_DIR (started $(stat -f %Sm "$LOCK_DIR" 2>/dev/null)) - not retrying $RETRY_TARGETS"
    exit 75
  fi
  [ -n "$NEWER" ] && log "--only-failed: the 30-minute check found newer files for $NEWER"
  [ -n "$RETRY_TARGETS" ] && log "--only-failed: retrying $RETRY_TARGETS"
  [ -e "$PENDING_MARK" ] && log "--only-failed: a previous run did not publish (since $(stat -f %Sm "$PENDING_MARK" 2>/dev/null)) - publishing"
fi

START_TS=$(date +%s)
STATUS=1
finish() {
  local rc=$?
  if [ "$STATUS" = 0 ]; then rc=0; elif [ "$rc" = 0 ]; then rc=1; fi
  if [ "$rc" = 0 ]; then log "=== done OK in $(( $(date +%s) - START_TS ))s ==="
  else log "=== FAILED (exit $rc) after $(( $(date +%s) - START_TS ))s - nothing published ==="; fi
  if [ -n "${REPO:-}" ] && cd "$REPO" 2>/dev/null; then
    # Before the report, so the marker rides in the same commit and push (a run that died before publishing
    # counts as failed here even though its pending mark is touched only below).
    # A chain whose new catalogue was refused (0 items, or under half of its last good one: fetch-prices.mjs
    # catalogueRefusal, 20.12.2026) published on its last good catalogue, so the run itself is OK - but it is silent
    # data loss, not a portal that is down for an hour: a top-level ERROR line, the marker and a /fail ping.
    REFUSED_NOW="$(node scripts/lib/pipelineStatus.mjs refused-chains "$STATUS_FILE" 2>/dev/null)"
    # ...and every chain running on an empty or restored catalogue, however its fetch failed (20.12.2026: "portal listed
    # 0 files" was an ordinary failure, so nothing was refused and nothing was raised).
    # shellcheck disable=SC2046
    DEGRADED_NOW="$(node scripts/restore-catalog-from-published.mjs --list-degraded $(all_price_chains) 2>/dev/null | while read -r c; do printf '%s\n' "$REFUSED_NOW" | grep -q "^$c " || echo "$c on an empty or restored catalogue (data/prices/$c/catalog.full.json)"; done)"
    REFUSED_NOW="$(printf '%s\n%s\n' "$REFUSED_NOW" "$DEGRADED_NOW" | grep .)"
    [ -n "$REFUSED_NOW" ] && log "ERROR: catalogue refused or restored - these chains stay on their last good catalogue until their files parse again: $(printf '%s\n' "$REFUSED_NOW" | awk '{print $1}' | tr '\n' ' ')"$'\n'"$REFUSED_NOW"
    if git rev-parse --abbrev-ref HEAD 2>/dev/null | grep -qx "$BRANCH"; then
      tail -n +$((LOG_MARK + 1)) "$LOG" 2>/dev/null \
        | update_publish_failing_marker "$([ -n "$REFUSED_NOW" ] && echo 1 || echo "$rc")" "$FAIL_MARKER" "${PENDING_MARK:-/nonexistent}" "$MODE" \
        | while IFS= read -r l; do log "$l"; done
    fi
    # A 30-minute check whose newer files changed nothing leaves no report and no commit (see QUIET_REPORT).
    if [ "${QUIET_REPORT:-0}" != 1 ]; then
      write_report "$([ "$rc" = 0 ] && echo "done OK" || echo "FAILED (exit $rc)")"
      commit_report
    fi
  fi
  # A run that ended without publishing must leave the pending mark, even when it died before it ever
  # reached the publish stage - that mark is what makes the --only-failed job try again the same day.
  # On 1.10 the 05:55 run died on git pull, left no mark, and every retry from 08:00 to 16:00 said
  # "nothing is pending": two days went by with nothing published.
  if [ "$rc" != 0 ] && [ -n "${PENDING_MARK:-}" ] && [ ! -e "$PENDING_MARK" ]; then
    touch "$PENDING_MARK" 2>/dev/null && log "publish pending: the --only-failed job will retry it at its next slot"
  fi
  rm -f "$RUN_LOCK/stage" 2>/dev/null
  rmdir "$RUN_LOCK" 2>/dev/null
  [ "$rc" = 0 ] && [ -z "${REFUSED_NOW:-}" ] && ping_hc || ping_hc fail
  exit "$rc"
}
# The report is distilled from this run's own slice of the day log: the lines a person would read
# to know what happened - what was fetched, what failed, what was published, what the stores look
# like. The full log stays on the Mac; only the conclusions go to git.
write_report() {
  local slice result
  slice="$(tail -n +$((LOG_MARK + 1)) "$LOG" 2>/dev/null)"
  [ -n "$slice" ] || return 0
  result="$1"
  mkdir -p "$REPORT_DIR"
  [ -f "$REPORT" ] || printf '# ריצות %s\n\nמה כל ריצה של מרלוג הסיקה באותו יום. נכתב אוטומטית על ידי `scripts/daily-refresh.sh`; הלוג המלא נשאר ב-`~/Library/Logs/salhacham/%s.log` על המק.\n' "$DATE" "$DATE" > "$REPORT"
  {
    printf '\n## %s - %s run: %s\n\n' "$(date '+%H:%M')" "$MODE" "$result"
    printf '%s\n' "$slice" | grep -E '(--- (git pull|prices:fetch|products:build|npm test) finished|^machine: |chains ok:|--only-failed:|warn:|ERROR:|pushed [0-9a-f]|pushing [0-9]|no change in|nothing to push|nothing to commit|=== (done OK|FAILED)|pipeline: still running|pipeline: retry|pipeline: no progress|pipeline finished|pipeline: catch-up|freshness [0-9]{4}|branch-fill [0-9]{4}|pipeline incomplete| FAILED: |^[a-z_]+ +listed [0-9]+, PriceFull stores|אין פרסום היום|^not ok |^ *error: |publish-failing marker|store churn: [0-9]|catalogue restore: )' \
      | sed -E 's/^[0-9]{4}-[0-9]{2}-[0-9]{2} ([0-9:]{8}) /\1 /; s/^/- /' | cut -c1-400
  } >> "$REPORT"
}

# Commit and push the report on its own: it must reach git even on a run that published nothing
# (a red test, a portal that never answered) - that is exactly the run worth reading about.
commit_report() {
  git rev-parse --abbrev-ref HEAD 2>/dev/null | grep -qx "$BRANCH" || return 0
  [ -n "$(git status --porcelain -- "$REPORT_DIR" 2>/dev/null)" ] || return 0
  # The first run of a new day creates ops/runs/<date>.md, and `git commit -- <path>` does not stage
  # an untracked file ("nothing added to commit"): every 23.9 report stayed on this Mac only.
  git add -- "$REPORT_DIR" 2>&1 | tee -a "$LOG"
  git -c user.name="${GIT_AUTHOR_NAME:-$(git config user.name)}" -c user.email="${GIT_AUTHOR_EMAIL:-$(git config user.email)}" \
      commit --quiet -m "ops: $MODE run report $DATE" -- "$REPORT_DIR" 2>&1 | tee -a "$LOG"
  push_branch || log "warn: the run report is committed locally; the next run will push it"
}

# Push whatever is ahead of origin - this run's commit, or one a previous run could not push.
push_branch() {
  local AHEAD pushed i
  AHEAD="$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 0)"
  if [ "$AHEAD" = 0 ]; then
    log "nothing to push"
  else
    log "pushing $AHEAD commit(s) to origin/$BRANCH"
    pushed=0
    for i in 1 2 3; do
      if git push --quiet origin "HEAD:$BRANCH" 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ]; then pushed=1; break; fi
      log "git push attempt $i/3 failed"
      # The branch is shared with Naor's own sessions. A push that lost the race is not a network
      # blip: it needs today's data commit replayed on top of what landed meanwhile, and the tests
      # re-run against that new code before it may go out.
      git fetch --quiet origin "$BRANCH" 2>&1 | tee -a "$LOG"
      if ! git merge-base --is-ancestor "origin/$BRANCH" HEAD 2>/dev/null; then
        log "origin moved ahead - rebasing the data commit onto $(git rev-parse --short "origin/$BRANCH")"
        git rebase --autostash --quiet "origin/$BRANCH" 2>&1 | tee -a "$LOG"
        if [ "${PIPESTATUS[0]}" != 0 ]; then
          git rebase --abort 2>/dev/null
          log "ERROR: rebase conflicted - the commit stays local, the next run will retry"
          break
        fi
        if ! npm test --silent >/dev/null 2>&1; then
          TESTS_FAILED=1
          log "ERROR: the tests fail against the rebased branch - not pushing today's data"
          break
        fi
        log "rebased and the tests still pass"
      fi
      [ "$i" = 3 ] || sleep 30
    done
    if [ "$pushed" != 1 ]; then
      log "ERROR: git push failed 3 times - the commit stays local and the next run will push it"
      return 1
    fi
    log "pushed $(git rev-parse --short HEAD) to origin/$BRANCH"
  fi
  return 0
}

# One line describing the machine's memory: total RAM, free pages and, crucially, whether it has swapped.
# Nobody could answer "how much RAM does the runner have" on 27.9 without asking, so every run now says.
memory_line() {
  local total free swap
  total="$(sysctl -n hw.memsize 2>/dev/null)"; [ -n "$total" ] && total="$(( total / 1073741824 ))GB" || total="?"
  free="$(vm_stat 2>/dev/null | awk '/Pages free/ {gsub(/\./,"",$3); printf "%dMB", $3*4096/1048576}')"
  swap="$(sysctl -n vm.swapusage 2>/dev/null | sed 's/  */ /g')"
  echo "RAM ${total}, free ${free:-?}, swap: ${swap:-unknown}"
}

SOFT=0   # while 1, a failed step returns instead of ending the run (the publish stage)
fail() { log "ERROR: $*"; STATUS=1; [ "$SOFT" = 1 ] && return 1; exit 1; }
# run <name> <cmd...>: run a step, tee its output to the log, fail the run if it exits != 0
run() {
  local name="$1"; shift
  log "--- $name: $*"
  local t0=$(date +%s)
  "$@" 2>&1 | tee -a "$LOG"
  local rc=${PIPESTATUS[0]}
  local secs=$(( $(date +%s) - t0 ))
  log "--- $name finished in ${secs}s (exit $rc)"
  # A step that takes minutes where it takes seconds is the shape that cost a day of publishing on 26.9:
  # products:build ran 52,015s where it normally runs 81, and a sample of the stuck process was all RegExp -
  # which is what a machine in swap looks like as much as what a pathological pattern looks like. Nothing on
  # the record could separate the two. Record the machine's state while it is still true. Measured elsewhere
  # the build peaks near 700MB on a 24GB machine, so free memory near zero here is the answer.
  if [ "$secs" -gt 600 ]; then
    log "warn: $name took ${secs}s where it usually takes seconds - machine state now: $(memory_line)"
  fi
  [ "$rc" = 0 ] || fail "$name failed with exit $rc"
}

# --- start ---------------------------------------------------------------------------------------
if ! mkdir "$RUN_LOCK" 2>/dev/null; then
  log "another run holds $RUN_LOCK (started $(stat -f %Sm "$RUN_LOCK" 2>/dev/null)) - exiting"; exit 75
fi
trap finish EXIT
log "=== ${MODE} price refresh $DATE starting (pid $$, repo $REPO, node $(node --version 2>/dev/null || echo missing)) ==="
log "machine: $(memory_line)"
ping_hc start
cd "$REPO" || fail "cannot cd to $REPO"
command -v node >/dev/null || fail "node not found on PATH ($PATH)"
# playwright is deliberately not in package.json (Vercel would install it on every deploy): keep a
# local, unsaved copy and (re)install it when a manual `npm install` has pruned it.
if [ ! -d node_modules/playwright ]; then
  log "playwright missing from $REPO/node_modules - installing (not saved to package.json)"
  run "npm install playwright" npm install --no-save --no-package-lock --no-audit --no-fund playwright@1.59
  run "playwright install chromium" npx playwright install chromium
fi

# --- git: must be on the production branch with a clean tree; generated data may be left over -----
CUR="$(git rev-parse --abbrev-ref HEAD)"
[ "$CUR" = "$BRANCH" ] || fail "repo is on branch '$CUR', expected '$BRANCH' - refusing to run"
if [ -n "$(git status --porcelain -- "${DISCARD_PATHS[@]}")" ]; then
  log "discarding uncommitted generated catalogs left over from a previous run (the status file is kept)"
  git checkout -- "${DISCARD_PATHS[@]}" 2>&1 | tee -a "$LOG"
  git clean -fdq -- "${DISCARD_PATHS[@]}" 2>&1 | tee -a "$LOG"
fi
DIRTY="$(git status --porcelain --untracked-files=no)"
[ -z "$DIRTY" ] && log "working tree clean" || log "warn: uncommitted changes outside the generated data (only the data paths get committed):"$'\n'"$DIRTY"
# A blip on the home network used to cost the whole day: on 30.9 the pull failed once at 05:55 and
# nothing was published until 11:30, while the downloads themselves have three layers of retries.
pull_branch() {
  local i diverged
  for i in $(seq 1 "$PULL_RETRIES"); do
    if git pull --ff-only --quiet origin "$BRANCH" 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ]; then
      [ "$i" = 1 ] || log "git pull succeeded on attempt $i/$PULL_RETRIES"
      return 0
    fi
    log "git pull attempt $i/$PULL_RETRIES failed"
    # Not every failure is the network. A commit a previous run committed but could not push leaves
    # the branch diverged, and --ff-only can then never succeed, however long we wait: replay it on
    # top of origin instead. The tests run later in this same run, before anything is published.
    if git fetch --quiet origin "$BRANCH" 2>/dev/null; then
      diverged="$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 0)"
      if [ "$diverged" != 0 ]; then
        log "the branch is diverged ($diverged local commit(s)) - rebasing onto origin/$BRANCH"
        # --autostash: data/pipeline-status.json is deliberately left uncommitted after a run that fetched but did
        # not publish (see DISCARD_PATHS), and a plain rebase refuses any unstaged change - it then reported a
        # "conflict" and gave up the day. On 1.10 the same rebase needed rebase.autoStash by hand.
        if git rebase --autostash --quiet "origin/$BRANCH" 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ]; then
          log "rebased onto $(git rev-parse --short "origin/$BRANCH")"
          return 0
        fi
        git rebase --abort 2>/dev/null
        log "ERROR: the rebase conflicted - a person has to resolve it"
        return 1
      fi
    fi
    [ "$i" = "$PULL_RETRIES" ] || sleep "$PULL_RETRY_WAIT"
  done
  return 1
}
log "--- git pull: origin/$BRANCH"
t0=$(date +%s)
pull_branch || fail "git pull failed $PULL_RETRIES times (network down?) - nothing published"
log "--- git pull finished in $(( $(date +%s) - t0 ))s"

# --- publish the catalog -------------------------------------------------------------------------
# Everything here is soft: a portal that never answered, a data-quality test that went red or a push
# that failed stops the publish, but the every-store pipeline below still runs - its files rotate
# daily on the portals, so a blocked publish must not cost a day of store prices as well.
publish_catalog() { # $1 (optional): space-separated chain ids to fetch; empty/unset = every chain
  local targets="${1:-}"
  local GATE=0 FP_BEFORE=""
  # The content gate of a --newer run: only when the run fetches nothing but the newer chains (no failed chain, nothing
  # pending) - those cases publish whatever they fetched, as before.
  # A chain a day behind is not gated (24.12.2026): its new day's file is published even with the same prices, so its
  # sourceDate - what /health and the freshness line read - moves to today.
  # shellcheck disable=SC2086
  if [ -n "$NEWER" ] && [ -z "$FAILED_TARGETS" ] && [ "$PENDING_AT_START" = 0 ] \
     && [ "$(node scripts/check-newer.mjs --behind --no-list $NEWER 2>/dev/null)" = "behind:" ]; then
    GATE=1
    # shellcheck disable=SC2086
    FP_BEFORE="$(node scripts/lib/catalog-fingerprint.mjs hash $NEWER 2>/dev/null)"
  fi
  local attempt t0 FETCH_LOG FAILED AHEAD pushed i BAD BAD_IDS TOTAL BAD_COUNT OK_COUNT ALL_CHAINS
  FETCH_LOG="$(mktemp -t salhacham-fetch)"
  log "--- prices:fetch${targets:+ ($targets)}"
  t0=$(date +%s)
  if [ -z "$targets" ]; then
    npm run --silent prices:fetch 2>&1 | tee -a "$LOG" "$FETCH_LOG"
  else
    # shellcheck disable=SC2086
    node scripts/fetch-prices.mjs $targets 2>&1 | tee -a "$LOG" "$FETCH_LOG"
  fi
  # prices:fetch prints "<chain> FAILED: ..." per chain; portal hiccups are common, so retry only the
  # failed chains a few times before accepting them as down for this run (they keep their last good
  # catalog.full.json - see data/pipeline-status.json below).
  attempt=0
  while :; do
    FAILED="$(awk '/ FAILED: /{print $1}' "$FETCH_LOG" | tr '\n' ' ' | sed 's/ $//')"
    [ -n "$FAILED" ] || break
    attempt=$((attempt + 1))
    if [ "$attempt" -gt "$FETCH_RETRIES" ]; then
      log "prices:fetch: chains still failing after $FETCH_RETRIES retries: $FAILED"
      break
    fi
    log "prices:fetch: retry $attempt/$FETCH_RETRIES for: $FAILED (in ${FETCH_RETRY_WAIT}s)"
    sleep "$FETCH_RETRY_WAIT"
    : > "$FETCH_LOG"
    # shellcheck disable=SC2086
    node scripts/fetch-prices.mjs $FAILED 2>&1 | tee -a "$LOG" "$FETCH_LOG"
  done
  rm -f "$FETCH_LOG"
  log "--- prices:fetch finished in $(( $(date +%s) - t0 ))s"

  # data/pipeline-status.json (written by scripts/fetch-prices.mjs) is now authoritative for exactly
  # the chains this invocation touched (plus whatever earlier chains it already knew about). Only
  # every chain we asked for failing stops the run; anything else publishes with what it has.
  ALL_CHAINS="${targets:-$(all_price_chains)}"
  # Keyed on the state on disk, not on how the fetch failed (main session 20.12.2026): every chain whose catalog.full.json
  # is missing, empty or under half of its last good published catalogue is put back on that catalogue, marked failed
  # with its true dates (scripts/restore-catalog-from-published.mjs). On 20.12 22:25 the portal listed 0 files for the
  # four locked chains, the fetch failed on the ordinary path, nothing was "refused", and their empty catalogues stayed.
  # Every chain, not only this run's targets; a chain with a healthy catalogue costs one git show.
  # shellcheck disable=SC2046
  RESTORED="$(node scripts/restore-catalog-from-published.mjs $(all_price_chains) 2>&1)"
  [ -n "$RESTORED" ] && printf '%s\n' "$RESTORED" | sed 's/^/catalogue restore: /' | tee -a "$LOG"
  # shellcheck disable=SC2086
  if node scripts/lib/pipelineStatus.mjs all-failed "$STATUS_FILE" $ALL_CHAINS && ! printf '%s\n' "$RESTORED" | grep -q ' - restored '; then
    # An --only-failed run re-fetches only the chains that were down. When they are all still down and the last
    # publish went through, nothing is lost: the site keeps that publish. Reporting it as a failed run set the
    # pending mark, and on 29-30.11 every slot from 09:00 to 20:00 ended "FAILED - nothing published" for one
    # chain (mck) while the other thirteen were current (1.12.2026).
    if [ "$MODE" = "retry" ] && [ "$PENDING_AT_START" = 0 ]; then
      log "warn: --only-failed: $ALL_CHAINS still failing - nothing new to publish, the last publish stands"
      return 2
    fi
    log "ERROR: prices:fetch: every chain failed - nothing to publish"
    return 1
  fi
  # shellcheck disable=SC2086
  BAD="$(node scripts/lib/pipelineStatus.mjs bad-chains "$STATUS_FILE" $ALL_CHAINS)"
  TOTAL="$(echo "$ALL_CHAINS" | wc -w | tr -d ' ')"
  BAD_COUNT="$(printf '%s\n' "$BAD" | grep -c .)"
  OK_COUNT=$((TOTAL - BAD_COUNT))
  BAD_IDS="$(printf '%s\n' "$BAD" | awk '{print $1}' | tr '\n' ',' | sed 's/,$//')"
  if [ "$BAD_COUNT" -gt 0 ]; then
    log "warn: chains still failing, publishing with each one's last good catalog.full.json:"$'\n'"$BAD"
  fi
  log "chains ok: $OK_COUNT, failed: $BAD_COUNT${BAD_IDS:+ ($BAD_IDS)}"
  # shellcheck disable=SC2086
  if [ "$GATE" = 1 ] && [ -n "$FP_BEFORE" ] && [ "$(node scripts/lib/catalog-fingerprint.mjs hash $NEWER 2>/dev/null)" = "$FP_BEFORE" ]; then
    node scripts/lib/catalog-fingerprint.mjs remember "$SEEN_FILE" $NEWER 2>&1 | tee -a "$LOG"
    log "30-minute check: the newer files of $NEWER carry the same prices and promotions as the published catalogue - nothing to build or publish"
    [ "$BAD_COUNT" = 0 ] && QUIET_REPORT=1
    return 2
  fi

  # אינדקס הזיהוי של קבצי הסניפים (docs/PIPELINE-CONTRACT.md §2.6): נבנה מה-DuckDB של כל הסניפים, שברגע הזה
  # עדיין מחזיק את הטעינה של הריצה הקודמת - וזה בדיוק מה שרוצים. כישלון = אזהרה בלבד, הקובץ האחרון נשאר.
  # ריצה יומית בלבד: ריצת --only-failed יכולה לרוץ לצד שלב כל-הסניפים שכותב לאותו DuckDB. לפני שעון הבנייה
  # האיטית, כדי שזמנו לא ייספר לבנייה.
  if [ "$MODE" != "retry" ]; then
    node scripts/build-branch-index.mjs 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ] || log "warn: branch-index: not computed (exit ${PIPESTATUS[0]}) - the last published file stays"
    # מחירי סניפים למה שקובץ האונליין של הרשת משמיט (נאור 1.12.2026, "כן תציג את המוצר מהסניפים"; config/branch-fill.json):
    # data/prices/<chain>/branch-fill.json, ש-products:build מוסיף לקטלוג עם priceSource "branches". כישלון = אזהרה, הקובץ האחרון נשאר.
    node scripts/build-branch-fill.mjs 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ] || log "warn: branch-fill: not computed (exit ${PIPESTATUS[0]}) - the last files stay"
  fi
  # A build that runs long has twice looked like a runaway regex and once turned out to be the machine
  # (26.9: 52,015s after 13.5h of failing network). The pipeline session asked for the machine's state
  # next to the stack sample, because that is what tells the two apart - so take both, automatically.
  ( sleep "${BUILD_SLOW_AFTER:-60}"
    npid="$(pgrep -f 'node scripts/build-products.mjs' | head -1)"
    [ -n "$npid" ] || exit 0
    dir="$LOG_DIR/build-slow-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$dir"
    { date; echo "--- process"; ps -o pid,etime,time,%cpu,%mem,rss -p "$npid"
      echo "--- vm_stat"; vm_stat; echo "--- swap"; sysctl vm.swapusage
      echo "--- load"; uptime; } > "$dir/machine.txt" 2>&1
    sample "$npid" 10 -file "$dir/sample.txt" >/dev/null 2>&1
    log "warn: products:build is past ${BUILD_SLOW_AFTER:-60}s - machine state and stack sample in $dir" ) &
  BUILD_WATCH=$!
  run "products:build" npm run --silent products:build || { kill "$BUILD_WATCH" 2>/dev/null; return 1; }
  kill "$BUILD_WATCH" 2>/dev/null
  # הסל של ישראל (docs/SAL-ISRAEL.md, plan §3.2): מחושב מהקטלוגים בלבד, אין תלות ב-DuckDB - עובד גם
  # תחת --only-failed. כישלון שלו הוא אזהרה בלבד, לפי הכלל "מוצר/שלב לא חוסם פרסום": האתר ממשיך להציג
  # את data/sal-israel.json האחרון שפורסם.
  node scripts/sal-israel.mjs 2>&1 | tee -a "$LOG"; [ "${PIPESTATUS[0]}" = 0 ] || log "warn: sal-israel: not computed (exit ${PIPESTATUS[0]}) - the site keeps the last published file"
  run "npm test" npm test --silent || { TESTS_FAILED=1; return 1; }

  if [ -z "$(git status --porcelain -- "${DATA_PATHS[@]}")" ]; then
    log "no change in ${DATA_PATHS[*]} - nothing to commit"
  else
    git add -A -- "${DATA_PATHS[@]}"
    log "changed files:"; git diff --cached --stat | tail -20 | tee -a "$LOG"
    run "git commit" git -c user.name="${GIT_AUTHOR_NAME:-$(git config user.name)}" -c user.email="${GIT_AUTHOR_EMAIL:-$(git config user.email)}" \
        commit --quiet -m "data: daily price refresh $DATE" || return 1
    DATA_COMMITTED=1
  fi
  # Push whatever is ahead of origin - today's commit, or one a previous run committed but could not
  # push (network hiccup). A short retry covers DNS/Wi-Fi blips.
  push_branch || return 1
  # The 60-minute gap of the 30-minute check counts from a publish it caused (main session 23.12.2026).
  [ -n "$NEWER" ] && [ "${DATA_COMMITTED:-0}" = 1 ] && date +%s > "$CHECK_MARK"
  return 0
}


SOFT=1
if [ "$MODE" = "retry" ]; then
  # shellcheck disable=SC2086
  if [ -z "$RETRY_TARGETS" ] && [ "$PENDING_AT_START" = 0 ]; then
    log "--only-failed: no chain to re-fetch - only the every-store catch-up ($CATCHUP_CHAINS)"
    PUBLISH_OK=1
  else
    publish_catalog "$RETRY_TARGETS"; PRC=$?
    # 2 = every retried chain is still down and nothing was pending: the last publish stands (see publish_catalog)
    if [ "$PRC" = 0 ] || [ "$PRC" = 2 ]; then PUBLISH_OK=1; else PUBLISH_OK=0; log "warn: the catalog was not published"; fi
  fi
else
  if publish_catalog; then PUBLISH_OK=1; else PUBLISH_OK=0; log "warn: the catalog was not published - running the store pipeline anyway"; fi
fi
# Settle the run's outcome now, not after the every-store stage. That stage is informational and never changes
# it, but STATUS used to be set only on the last line, so a run stopped during the stage (it is the long part)
# ended as "FAILED - nothing published", set the pending mark and sent healthchecks a /fail - after it had
# published. On 27.9 that is what 5fb48a1 looked like in the log.
if [ "$PUBLISH_OK" = 1 ]; then STATUS=0; rm -f "$PENDING_MARK"; else touch "$PENDING_MARK"; log "publish pending: the --only-failed job will retry it at its next slot"; fi
SOFT=0

# --- every-store pipeline (DuckDB): informational, runs after the catalog is published ------------
# --only-failed never reaches this stage: it is a targeted retry of the morning fetch/build/publish,
# not a second collection of every store, and it must not run the (long, browser-touching) chain
# scrape or the DuckDB load a second time in the same day.
if [ "$MODE" = "retry" ]; then
  if [ -n "$CATCHUP_CHAINS" ] && [ "$RUN_LOCK" = "$LOCK_DIR" ]; then
    touch "$CATCHUP_MARK"
    log "--only-failed: every-store catch-up for chains still incomplete today: $CATCHUP_CHAINS (per-chain budget 600s)"
    node pipeline/run.mjs --chains "$(echo $CATCHUP_CHAINS | tr ' ' ',')" --chain-timeout 600 2>&1 | tee -a "$LOG"
    CU_COUNTS="$(duckdb -readonly data/pipeline/prices.duckdb -noheader -list -c "select chain_id || ':' || count(distinct store_id) filter (where run_date = date '$DATE') || '/' || count(distinct store_id) filter (where run_date >= date '$DATE' - 14) from prices_current group by 1 order by 1" 2>/dev/null | tr '\n' ' ')"
    log "pipeline: catch-up finished. stores loaded today/known: ${CU_COUNTS:-unknown}"
    node scripts/lib/freshness.mjs "$STATUS_FILE" "$DATE" "$CU_COUNTS" --write 2>&1 | tee -a "$LOG"
  else
    log "--only-failed: done, skipping the every-store pipeline (daily run only)"
  fi
elif command -v duckdb >/dev/null 2>&1; then
  echo pipeline > "$LOCK_DIR/stage" # lets the hourly --only-failed retry run alongside (see its lock probe)
  PIPELINE_RETRIES="${PIPELINE_RETRIES:-2}"
  PIPELINE_RETRY_WAIT="${PIPELINE_RETRY_WAIT:-60}"
  DB="data/pipeline/prices.duckdb"
  TODAY="$(date +%Y-%m-%d)"
  all_chains() { node -e "import('./pipeline/retailers.mjs').then((m) => console.log(Object.keys(m.RETAILERS).join(' ')))" 2>/dev/null; }
  loaded_chains() { [ -f "$DB" ] || return 0; duckdb "$DB" -noheader -list -c "select distinct chain_id from prices_current where run_date = date '$TODAY'" 2>/dev/null; }
  # A chain counts as incomplete when it has no rows for today, or when today's load covers less
  # than 90% of the stores that chain is known to have (a portal that dropped half its files).
  incomplete_chains() { [ -f "$DB" ] || return 0; duckdb "$DB" -noheader -list -c "select chain_id from prices_current group by 1 having count(distinct store_id) filter (where run_date = date '$TODAY') < 0.9 * count(distinct store_id) filter (where run_date >= date '$TODAY' - 14)" 2>/dev/null; }
  missing_chains() {
    local loaded chain out=""
    loaded=" $(loaded_chains | tr '\n' ' ') "
    for chain in $(all_chains); do case "$loaded" in *" $chain "*) ;; *) out="$out $chain" ;; esac; done
    for chain in $(incomplete_chains); do case " $out " in *" $chain "*) ;; *) out="$out $chain" ;; esac; done
    echo "${out# }"
  }
  coverage() { [ -f "$DB" ] || return 0; duckdb "$DB" -noheader -list -c "select chain_id || ' ' || count(distinct store_id) filter (where run_date = date '$TODAY') || '/' || count(distinct store_id) filter (where run_date >= date '$TODAY' - 14) from prices_current group by chain_id order by chain_id" 2>/dev/null | tr '\n' ' '; }
  # A portal that stops answering (Shufersal did on 20.9) would otherwise keep the pipeline waiting
  # for hours: every invocation is bounded, and whatever did not load is picked up by the loop below.
  # 90 minutes (29.9, was 60): the whole stage took 40 on a good morning (27.9), and pipeline/run.mjs now lets one
  # silent portal burn up to PIPELINE_CHAIN_TIMEOUT (20 minutes) before moving on - 60 minutes would cut the last
  # chain of exactly the morning the per-chain budget is for. This watchdog stays the net for a hang the budget
  # does not cover (a load, not a download).
  PIPELINE_TIMEOUT="${PIPELINE_TIMEOUT:-5400}"
  PIPELINE_KILLED=0
  # Did any chain publish a price file dated today? The catalog step already recorded each chain's own file
  # date in data/pipeline-status.json - a fact about the portals, independent of whether the store load ran.
  catalog_published_today() {
    [ -f "$STATUS_FILE" ] || return 1
    node -e "const s=require(process.argv[1]); const c=s.chains||s; process.exit(Object.values(c).some(v=>v&&String(v.sourceDate||'').startsWith(process.argv[2]))?0:1)" "$REPO/$STATUS_FILE" "$TODAY" 2>/dev/null
  }
  watchdog() { # $1 = pidfile of the node process, killed after PIPELINE_TIMEOUT
    ( sleep "$PIPELINE_TIMEOUT"
      local pid; pid="$(cat "$1" 2>/dev/null)"
      if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        log "pipeline: still running after ${PIPELINE_TIMEOUT}s - stopping it (a portal is not answering)"
        : > "$1.killed"
        # node runs the load through a `duckdb` child (execFileSync). Killing node alone left that child alive,
        # holding the lock on prices.duckdb, and every chain of the next retry failed on the lock in seconds:
        # on 29.9 the second retry "finished" with five chains still at zero rows.
        pkill -TERM -P "$pid" 2>/dev/null
        kill -TERM "$pid" 2>/dev/null
        sleep 5
        pkill -TERM -f "duckdb .*data/pipeline/prices.duckdb" 2>/dev/null
      fi ) &
  }
  bounded_pipeline() { # run pipeline/run.mjs with a time limit, logging as it goes
    local pidfile rc
    PIPELINE_PASSES=$((PIPELINE_PASSES + 1))
    pidfile="$(mktemp -t salhacham-pipe)"
    { node pipeline/run.mjs "$@" & echo $! > "$pidfile"; wait $!; } 2>&1 | tee -a "$LOG" &
    local job=$!
    watchdog "$pidfile"
    local watcher=$!
    wait "$job"; rc=$?
    kill "$watcher" 2>/dev/null
    # `rc` is tee's, not node's, so a killed run can still return 0 here - the mark is what says it was killed.
    if [ -e "$pidfile.killed" ]; then PIPELINE_KILLED=1; rc=124; fi
    rm -f "$pidfile" "$pidfile.killed"
    return "$rc"
  }
  PIPELINE_T0=$(date +%s)
  PIPELINE_PASSES=0
  log "--- pipeline: node pipeline/run.mjs (all stores -> $DB, limit ${PIPELINE_TIMEOUT}s per pass)"
  # Stores loaded today per chain, "chain:n chain:n ..." - compared between passes so a retry is spent only on a
  # chain that is still gaining stores. On 22.9, 23.9, 25.9, 29.9, 3.10 and 4.10 - every slow morning in the reports -
  # the stage ended "incomplete - osherad": its portal lists 24 stores and 3 never come, so each of the two retries
  # downloaded the chain again, waited the full per-chain budget on the same three files and gained nothing.
  # Those mornings took 100-180 minutes; a morning without it takes 30-40.
  loaded_counts() { [ -f "$DB" ] || return 0; duckdb "$DB" -noheader -list -c "select chain_id || ':' || count(distinct store_id) from prices_current where run_date = date '$TODAY' group by chain_id order by chain_id" 2>/dev/null | tr '\n' ' '; }
  count_of() { echo " $1 " | sed -n "s/.* $2:\([0-9]*\) .*/\1/p"; }
  PIPE_T0=$(date +%s); PIPE_START="$(date '+%Y-%m-%d %H:%M:%S')"
  bounded_pipeline
  PREV_COUNTS="$(loaded_counts)"
  attempt=0
  CHAIN_COUNT="$(all_chains | wc -w | tr -d ' ')"
  while :; do
    MISSING="$(missing_chains | sed 's/ *$//')"
    [ -n "$MISSING" ] || { log "--- pipeline finished in $(( $(date +%s) - PIPELINE_T0 ))s over $PIPELINE_PASSES pass(es). stores loaded today/known: $(coverage)"; break; }
    # On a Shabbat or a holiday the chains publish nothing: the portals still serve Friday's files,
    # the pipeline skips them as already downloaded, and every chain looks "missing". That is one
    # fact about the day, not eleven broken chains - no retry rounds, no per-chain warning.
    # ...but an empty table is also exactly what a run the watchdog killed on its first chain leaves behind. On
    # 28.9 the first portal hung for the full hour, nothing was loaded, every chain looked missing, and this
    # branch announced a holiday and skipped the retries that exist for a hung portal - on a day twelve chains
    # had published new files. So the holiday needs evidence: the run finished on its own AND the catalog step,
    # which already fetched every chain this morning, saw no price file dated today.
    if [ "$(echo "$MISSING" | wc -w | tr -d ' ')" -ge "$CHAIN_COUNT" ] && [ "${PIPELINE_KILLED:-0}" != 1 ] && ! catalog_published_today; then
      log "--- אין פרסום היום: no chain published a new price file (Shabbat or holiday) - the catalogs keep their last source date"
      break
    fi
    # A chain whose store count did not move in the last pass is not waiting on us; it is waiting on its portal.
    # It stays listed as incomplete, but it is not downloaded again today. A chain with no rows at all is always retried.
    if [ "$attempt" -gt 0 ]; then
      NOW_COUNTS="$(loaded_counts)"
      RETRY=""
      for chain in $MISSING; do
        before="$(count_of "$PREV_COUNTS" "$chain")"; now="$(count_of "$NOW_COUNTS" "$chain")"
        if [ -z "$now" ] || [ "${now:-0}" -gt "${before:-0}" ]; then RETRY="$RETRY $chain"; else log "pipeline: no progress for $chain in the last pass (${before:-0} -> ${now:-0} stores) - not retried today"; fi
      done
      PREV_COUNTS="$NOW_COUNTS"
      MISSING="${RETRY# }"
      [ -n "$MISSING" ] || { log "warn: pipeline incomplete for $TODAY ($(( $(date +%s) - PIPELINE_T0 ))s over $PIPELINE_PASSES pass(es)) - the portals did not publish the rest. stores loaded today/known: $(coverage)"; break; }
    fi
    attempt=$((attempt + 1))
    if [ "$attempt" -gt "$PIPELINE_RETRIES" ]; then
      log "warn: pipeline incomplete for $TODAY after $PIPELINE_RETRIES retries ($(( $(date +%s) - PIPELINE_T0 ))s over $PIPELINE_PASSES pass(es)) - $MISSING (catalog publish unaffected). stores loaded today/known: $(coverage)"
      break
    fi
    log "pipeline: retry $attempt/$PIPELINE_RETRIES for chains with no rows for $TODAY: $MISSING (in ${PIPELINE_RETRY_WAIT}s)"
    sleep "$PIPELINE_RETRY_WAIT"
    # Reverse the order on every retry. The pipeline works chain by chain, so the chain that hung is the one it was
    # on when the watchdog stopped it - usually the first of the list. Retrying in the same order would hang on it
    # again and load nothing behind it; reversed, every other chain loads first and the hung one goes last.
    # shellcheck disable=SC2086
    # A retry is for a portal that was briefly down, so its per-chain budget is half the first pass's -
    # except when a chain on the list has no rows at all today. Halving cost Shufersal the whole day: its store
    # listing takes 365-1830s when it works (11 of 14 successes since 27.9 took over 600), so from 6.10 every
    # 600s retry failed by construction and it stood at 0/417 on 8, 9 and 10.10. A partly loaded chain keeps
    # the half budget; a chain we would otherwise lose entirely gets the full one.
    RETRY_BUDGET=$(( ${PIPELINE_CHAIN_TIMEOUT:-1200} / 2 ))
    RETRY_COUNTS="$(loaded_counts)"
    for chain in $MISSING; do
      if [ -z "$(count_of "$RETRY_COUNTS" "$chain")" ]; then RETRY_BUDGET=${PIPELINE_CHAIN_TIMEOUT:-1200}; break; fi
    done
    log "pipeline: retry budget ${RETRY_BUDGET}s per chain$([ "$RETRY_BUDGET" = "${PIPELINE_CHAIN_TIMEOUT:-1200}" ] && echo " (full: a chain on the list has no rows today)")"
    bounded_pipeline --chains "$(echo $MISSING | tr ' ' '\n' | tail -r 2>/dev/null | tr '\n' ',' | sed 's/,$//')" --chain-timeout "$RETRY_BUDGET"
  done
  # A slow stage says why in the report. On 2.10 it took 2 h 10 min (32 min on 1.10) with no watchdog line, and
  # the likely reason - the Mac asleep, which pauses both the pipeline and the watchdog's `sleep` (caffeinate -i
  # does not stop a closed lid or a battery sleep) - was not visible from git. powerd's own log says it.
  PIPE_SECS=$(( $(date +%s) - PIPE_T0 ))
  if [ "$PIPE_SECS" -gt 2700 ]; then
    SLEEPS="$(pmset -g log 2>/dev/null | awk -v s="$PIPE_START" 'substr($0, 1, 19) >= s && ($4 == "Sleep" || $4 == "Wake" || $4 == "DarkWake") && $5 != "Requests" { r = ""; if (match($0, /due to [^:\/]*/)) r = " (" substr($0, RSTART + 7, RLENGTH - 7); if (r != "") r = substr(r, 1, 30) ")"; printf "%s %s%s; ", substr($2, 1, 5), $4, r }' | cut -c1-300)"
    log "warn: the every-store stage took $((PIPE_SECS / 60)) min (a good morning: 30-40) - sleep/wake while it ran: ${SLEEPS:-none recorded}"
  fi
  # Per-chain freshness (Naor 1.12.2026: "איזה קטלוגים לא מעודכנים להיום"): online file date and stores loaded
  # today/known, one line in the report plus a warn per stale chain; the counts go into the status file too.
  node scripts/lib/freshness.mjs "$STATUS_FILE" "$TODAY" "$(coverage | sed -E 's/([a-z_]+) ([0-9]+\/[0-9]+)/\1:\2/g')" --write 2>&1 | tee -a "$LOG"
else
  log "pipeline skipped: duckdb CLI not installed (brew install duckdb)"
fi

[ "${PUBLISH_OK:-0}" = 1 ] && STATUS=0 || STATUS=1
