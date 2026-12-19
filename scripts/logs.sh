#!/usr/bin/env bash
# Usage: scripts/logs.sh [options]
#
# Shows the app's log file (written by both dev and release builds).
#
# Options:
#   -f, --follow       Keep printing new lines as they are written.
#   -n, --lines <n>    Number of lines to show (default 50).
#   --path             Print the log directory and exit.
#   -h, --help         Show this help.

source "$(dirname "$0")/lib.sh"

FOLLOW=0
LINES=50
PRINT_PATH=0
while [ $# -gt 0 ]; do
  case "$1" in
    -f | --follow) FOLLOW=1 ;;
    -n | --lines)
      [ $# -ge 2 ] || die "$1 needs a value"
      LINES="$2"
      shift
      ;;
    --path) PRINT_PATH=1 ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

case "$LINES" in
  '' | *[!0-9]*) die "--lines needs a number, got \"$LINES\"" ;;
esac

LOG_DIR="$(app_log_dir)"
if [ "$PRINT_PATH" = 1 ]; then
  echo "$LOG_DIR"
  exit 0
fi

# The most recently written log file (the plugin rotates them). The names
# are chosen by the app, so parsing `ls` is safe here.
# shellcheck disable=SC2012
LOG_FILE="$(ls -t "$LOG_DIR"/*.log 2>/dev/null | head -n 1 || true)"
[ -n "$LOG_FILE" ] || die "no log files in $LOG_DIR yet; run the app first"

step "$LOG_FILE"
if [ "$FOLLOW" = 1 ]; then
  exec tail -n "$LINES" -f "$LOG_FILE"
fi
tail -n "$LINES" "$LOG_FILE"
