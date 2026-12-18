#!/usr/bin/env bash
# Usage: scripts/clean.sh [options]
#
# Deletes generated files. With no options it removes build outputs only:
# dist/ (frontend build), release/ (packages) and src-tauri/target.noindex/ (Rust
# build cache, usually the largest).
#
# Options:
#   --deps        Also remove node_modules/ (reinstall with scripts/setup.sh).
#   --session     Also delete the app's saved session: open tabs and UNSAVED
#                 TEXT. Asks for confirmation. Use it to test a first launch.
#   --logs        Also delete the app's log files.
#   --all         All of the above.
#   -n, --dry-run Show what would be deleted, delete nothing.
#   -y, --yes     Do not ask for confirmation.
#   -h, --help    Show this help.

source "$(dirname "$0")/lib.sh"

DEPS=0
SESSION=0
LOGS=0
DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --deps) DEPS=1 ;;
    --session) SESSION=1 ;;
    --logs) LOGS=1 ;;
    --all) DEPS=1 SESSION=1 LOGS=1 ;;
    -n | --dry-run) DRY_RUN=1 ;;
    -y | --yes) ASSUME_YES=1 ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

REMOVED=0
remove() {
  local path="$1"
  if [ ! -e "$path" ]; then
    return 0
  fi
  local size
  size="$(du -sh "$path" 2>/dev/null | cut -f 1)"
  if [ "$DRY_RUN" = 1 ]; then
    info "would remove $path ($size)"
  else
    rm -rf "$path"
    ok "removed $path ($size)"
  fi
  REMOVED=$((REMOVED + 1))
}

step "Build outputs"
remove "$ROOT_DIR/dist"
remove "$RELEASE_DIR"
remove "$TARGET_ROOT"
remove "$TAURI_DIR/target" # from versions before target.noindex
remove "$TAURI_DIR/gen/schemas"

if [ "$DEPS" = 1 ]; then
  step "Dependencies"
  remove "$ROOT_DIR/node_modules"
fi

if [ "$SESSION" = 1 ]; then
  step "Saved session"
  DATA_DIR="$(app_data_dir)"
  if [ -e "$DATA_DIR" ]; then
    if [ "$DRY_RUN" = 1 ] || confirm "Delete $DATA_DIR, including any unsaved text in open tabs?"; then
      remove "$DATA_DIR"
    else
      info "kept $DATA_DIR"
    fi
  fi
fi

if [ "$LOGS" = 1 ]; then
  step "Logs"
  remove "$(app_log_dir)"
fi

[ "$REMOVED" -gt 0 ] || info "nothing to remove"
