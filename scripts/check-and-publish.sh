#!/bin/bash
# The 30-minute check (Naor 23.12.2026: "צריך לבדוק עדכונים כל חצי שעה"), run on מרלוג by launchd
# (ops/launchd/com.salhacham.check.plist, every 1800s). Two tiers:
#
#   light (every tick, ~10s): scripts/check-newer.mjs lists the price-transparency portals - the same listing a fetch
#     does, nothing downloaded, never a chain's website - and names the chains whose PriceFull or PromoFull is stamped
#     later than the one their published catalogue was built from (or than a file already found unchanged).
#   heavy (only when a chain is newer): scripts/daily-refresh.sh --newer=<chains> - fetch those chains (plus any failed
#     one), and when their prices or promotions really changed: products:build, npm test, commit, push. A newer file
#     with the same content builds nothing, commits nothing and writes no run report. At most one publish per 60 minutes
#     from this check (CHECK_MIN_GAP_MIN), except for a chain whose published file is from an earlier day.
#
# One run at a time: a tick while any run holds its lock does nothing (the every-store stage of the daily run excepted,
# as for the --only-failed job: that stage touches no catalogue). Healthchecks are those of the --only-failed job.
# Every tick logs one line to ~/Library/Logs/salhacham/checks-<date>.log; nothing goes to git unless a run publishes.
set -uo pipefail
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export LANG="${LANG:-en_US.UTF-8}"
export HOME="${HOME:-/Users/$(id -un)}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="${SALHACHAM_LOG_DIR:-$HOME/Library/Logs/salhacham}"
mkdir -p "$LOG_DIR"
CHECK_LOG="$LOG_DIR/checks-$(date +%Y-%m-%d).log"
REFRESH="${SALHACHAM_REFRESH:-$REPO/scripts/daily-refresh.sh}"
CHECK_NEWER="${SALHACHAM_CHECK_NEWER:-$REPO/scripts/check-newer.mjs}" # both overridable for test/check-and-publish-2312.test.js
say() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$CHECK_LOG"; }
cd "$REPO" || exit 1

# The lock probe of the --only-failed job, made before any portal is listed so a busy tick costs nothing.
if [ -d "$LOG_DIR/.retry.lock" ]; then say "skip: a retry run is in progress"; exit 0; fi
if [ -d "$LOG_DIR/.run.lock" ] && [ "$(cat "$LOG_DIR/.run.lock/stage" 2>/dev/null)" != pipeline ]; then
  say "skip: a run is in progress (since $(stat -f %Sm "$LOG_DIR/.run.lock" 2>/dev/null))"; exit 0
fi

out="$(CHECK_SEEN_FILE="$LOG_DIR/.seen-files.json" node "$CHECK_NEWER" 2>&1)"; rc=$?
summary="$(printf '%s\n' "$out" | grep -E '^(checked|newer:|nothing newer)' | tr '\n' ' ')"
case "$rc" in
  10) say "nothing newer - $summary"; exit 0 ;;
  0) ;;
  *) say "check failed (exit $rc) - $(printf '%s\n' "$out" | tail -3 | tr '\n' ' ')"; exit 0 ;;
esac
NEWER="$(printf '%s\n' "$out" | sed -n 's/^newer: //p' | tail -1)"
STALE="$(printf '%s\n' "$out" | sed -n 's/^stale: //p' | tail -1)"
# At most one publish per CHECK_MIN_GAP_MIN from this check (main session 23.12.2026: 60 minutes, for the commit volume -
# every data commit adds ~14 MB to the repository). daily-refresh.sh --newer writes the time of its last data commit to
# $CHECK_MARK. A chain whose published file is from an earlier day (stale) publishes at once. The 05:55 run and the
# --only-failed slots do not read or write the mark.
CHECK_MARK="$LOG_DIR/.check-published-at"
GAP_MIN="${CHECK_MIN_GAP_MIN:-60}"
if [ -z "$STALE" ] && [ -r "$CHECK_MARK" ]; then
  last="$(cat "$CHECK_MARK" 2>/dev/null)"; now="$(date +%s)"
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  # A mark from the future (the clock was set back) holds nothing: it would otherwise hold every publish until then.
  if [ "$now" -ge "$last" ] && [ $(( now - last )) -lt $(( GAP_MIN * 60 )) ]; then
    say "held: newer $NEWER, but this check published $(( (now - last) / 60 )) min ago (minimum ${GAP_MIN} min) - the next tick looks again"
    exit 0
  fi
fi
say "newer: $NEWER${STALE:+ (from an earlier day: $STALE)} - $(printf '%s\n' "$out" | grep ' NEWER ' | sed -E 's/ +/ /g; s/ \([0-9.]+s\)$//' | tr '\n' ';')"
"$REFRESH" --newer="$(printf '%s' "$NEWER" | tr ' ' ',')"
rrc=$?
say "refresh exit $rrc"
exit 0
