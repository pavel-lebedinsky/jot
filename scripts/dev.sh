#!/usr/bin/env bash
# Usage: scripts/dev.sh [options] [-- tauri-dev-args...]
#
# Runs Jot in development mode: the frontend is served by Vite with hot
# reload, and the Rust backend is rebuilt and restarted when it changes.
# Stop with Ctrl+C.
#
# Development builds use the same session as installed builds (see
# scripts/clean.sh --session to start from an empty one).
#
# Options:
#   -h, --help    Show this help.
#   --            Pass the remaining arguments to `tauri dev`
#                 (e.g. `-- --release` for an optimized backend).

source "$(dirname "$0")/lib.sh"

while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) print_help && exit 0 ;;
    --)
      shift
      break
      ;;
    *) unknown_option "$1" ;;
  esac
done

require_node_modules
has cargo || die "Rust is not installed; run scripts/setup.sh --install-rust"

step "Starting $(app_product_name) in development mode"
run npx tauri dev "$@"
