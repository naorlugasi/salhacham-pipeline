# shellcheck shell=bash
# The --only-failed retry job does not own the daily healthcheck: a successful retry ping would reset the
# check's "expected every ~24h" timer and hide a failure of the next morning's daily run. But with retries
# silent, a day on which the daily run and every retry failed looked like one failed run - 16-17.12.2026,
# 24 failed runs, two days unpublished. So the last retry slot of a day that published nothing sends one
# /fail (main session's decision, 17.12.2026). The next daily success ping clears it.
#
# RETRY_LAST_SLOT_HOUR must match the last slot of ops/launchd/com.salhacham.retry.plist (20:00 since 1.12).
# If the plist gains a later slot, raise it here; if it drops 20:00, lower it, or the /fail is never sent.
RETRY_LAST_SLOT_HOUR="${RETRY_LAST_SLOT_HOUR:-20}"

# retry_day_failed_ping <kind> <hour now> <last publish date YYYY-MM-DD or empty> <today YYYY-MM-DD>
#   exit 0 = this retry should ping healthchecks with /fail; exit 1 = stay silent (the old behaviour).
retry_day_failed_ping() {
  local kind="$1" hour="$2" last="$3" today="$4"
  [ "$kind" = fail ] || return 1
  hour="${hour#0}"; case "$hour" in ''|*[!0-9]*) return 1 ;; esac
  [ "$hour" -ge "$RETRY_LAST_SLOT_HOUR" ] || return 1
  [ "$last" != "$today" ]
}

# A red `npm test` is a code fault: no retry can fix it, so waiting for the 20:00 slot only hides it (23.12.2026: nine
# failed runs from 06:49, the first alert would have come at 20:00). A run - daily or retry - whose npm test failed
# sends /fail at once, once a day for this cause (the marker file). Chain-down retries stay silent (17.12).
# Main session's decision, 23.12.2026.
# test_fail_ping_due <tests failed: 1|0> <marker file of today>
#   exit 0 = send /fail now; exit 1 = this cause was already sent today, or the tests did not fail.
test_fail_ping_due() { [ "$1" = 1 ] && [ ! -e "$2" ]; }
