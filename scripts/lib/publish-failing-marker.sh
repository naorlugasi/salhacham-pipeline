# shellcheck shell=bash
# ops/runs/PUBLISH-FAILING.md: a file in git that exists exactly while the catalog is not being published.
#
# On 16-17.12.2026 every run of מרלוג failed in products:build for two days - 24 runs, 24 quiet report commits,
# and nobody looked. The run reports are in git but nobody reads them unasked; one file whose mere presence
# means "prices are not going out" is something a session can check in one command at the start of a turn:
#   git fetch -q && git show origin/<branch>:ops/runs/PUBLISH-FAILING.md
# (main session's decision, 17.12.2026). The file is not under data/ and is not part of the published contract.
#
# update_publish_failing_marker <rc> <marker-file> <pending-mark-file> <mode>   (the run's log slice on stdin)
#   rc != 0, or the pending mark still there  -> write/refresh the marker: since when, how many failed runs,
#                                                the last ERROR line of this run
#   otherwise (the run published)             -> remove the marker if it is there
# Prints one line for the run log. Never fails: a marker that cannot be written must not cost a publish.
update_publish_failing_marker() {
  local rc="$1" marker="$2" pending="$3" mode="${4:-daily}" slice since count last now
  slice="$(cat)"
  now="$(date '+%Y-%m-%d %H:%M')"
  if [ "$rc" = 0 ] && [ ! -e "$pending" ]; then
    if [ -e "$marker" ]; then
      if rm -f "$marker" 2>/dev/null; then echo "publish-failing marker removed: the catalog was published"
      else echo "warn: could not remove $marker"; fi
    fi
    return 0
  fi
  since="$(sed -n 's/^since: //p' "$marker" 2>/dev/null | head -1)"
  count="$(sed -n 's/^failed runs: //p' "$marker" 2>/dev/null | head -1)"
  case "$count" in ''|*[!0-9]*) count=0 ;; esac
  count=$((count + 1))
  [ -n "$since" ] || since="$now"
  last="$(printf '%s\n' "$slice" | grep -E 'ERROR:' | tail -1)"
  [ -n "$last" ] || last="$(printf '%s\n' "$slice" | grep -E '=== FAILED' | tail -1)"
  [ -n "$last" ] || last="(no ERROR line in this run's log - see the run report)"
  last="$(printf '%s' "$last" | sed -E 's/^[0-9]{4}-[0-9]{2}-[0-9]{2} //' | cut -c1-300)"
  if mkdir -p "$(dirname "$marker")" 2>/dev/null && {
    printf '# The catalog is not being published, or a chain'"'"'s catalogue is refused\n\n'
    printf 'Written by scripts/daily-refresh.sh after every run that did not publish or refused a chain'"'"'s catalogue; the first run that publishes in full deletes this file.\n'
    printf 'Read the day'"'"'s report in ops/runs/ for the details.\n\n'
    printf 'since: %s\n' "$since"
    printf 'failed runs: %s\n' "$count"
    printf 'last run: %s (%s)\n' "$now" "$mode"
    printf 'last error: %s\n' "$last"
  } > "$marker" 2>/dev/null; then
    echo "publish-failing marker: $count failed run(s) since $since"
  else
    echo "warn: could not write $marker"
  fi
  return 0
}
