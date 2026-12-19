#!/usr/bin/env bash
# Usage: scripts/run.sh [options]
#
# Runs the locally built app (from scripts/build.sh), building it first if
# it does not exist yet. Unlike scripts/dev.sh this is the real optimized app,
# exactly as users get it.
#
# Options:
#   --debug        Run the debug build instead of the release build.
#   --rebuild      Build before running even if a build exists.
#   --foreground   Run attached to this terminal, showing the app's log
#                  output; Ctrl+C quits the app.
#   -h, --help     Show this help.

source "$(dirname "$0")/lib.sh"

PROFILE=release
REBUILD=0
FOREGROUND=0
while [ $# -gt 0 ]; do
  case "$1" in
    --debug) PROFILE=debug ;;
    --rebuild) REBUILD=1 ;;
    --foreground) FOREGROUND=1 ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

OUT_DIR="$(target_dir "$PROFILE")"
NAME="$(app_product_name)"
if [ "$(os_name)" = macos ]; then
  APP="$OUT_DIR/bundle/macos/$NAME.app"
  BINARY="$APP/Contents/MacOS/jot"
else
  APP=""
  BINARY="$OUT_DIR/jot"
  [ "$(os_name)" != windows ] || BINARY="$BINARY.exe"
fi

if [ "$REBUILD" = 1 ] || [ ! -x "$BINARY" ]; then
  if [ "$PROFILE" = debug ]; then
    "$ROOT_DIR/scripts/build.sh" --debug
  else
    "$ROOT_DIR/scripts/build.sh"
  fi
fi

step "Running $NAME ($PROFILE)"
if [ "$FOREGROUND" = 1 ]; then
  run "$BINARY"
elif [ -n "$APP" ]; then
  # `open` launches it like Finder does: Dock icon, focus, no terminal attached.
  run open "$APP"
  info "Logs: scripts/logs.sh --follow"
else
  info "$ nohup $BINARY &"
  nohup "$BINARY" >/dev/null 2>&1 &
  info "Logs: scripts/logs.sh --follow"
fi
