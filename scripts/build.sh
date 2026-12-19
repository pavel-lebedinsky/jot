#!/usr/bin/env bash
# Usage: scripts/build.sh [options]
#
# Builds the app for local use, without installers: Jot.app on macOS, the
# executable elsewhere. For distributable installers use scripts/package.sh.
#
# Options:
#   --debug             Unoptimized build with debug info (faster to compile).
#   --target <triple>   Build for another Rust target, e.g. x86_64-apple-darwin
#                       (installed with rustup if needed).
#   -h, --help          Show this help.

source "$(dirname "$0")/lib.sh"

PROFILE=release
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --debug) PROFILE=debug ;;
    --target)
      [ $# -ge 2 ] || die "--target needs a value"
      TARGET="$2"
      shift
      ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

require_node_modules
has cargo || die "Rust is not installed; run scripts/setup.sh --install-rust"

ARGS=()
[ "$PROFILE" = release ] || ARGS+=(--debug)
OUT_DIR="$TARGET_ROOT"
if [ -n "$TARGET" ]; then
  if has rustup; then run rustup target add "$TARGET"; fi
  ARGS+=(--target "$TARGET")
  OUT_DIR="$OUT_DIR/$TARGET"
fi
OUT_DIR="$OUT_DIR/$PROFILE"

if [ "$(os_name)" = macos ]; then
  ARGS+=(--bundles app)
else
  ARGS+=(--no-bundle)
fi

step "Building $(app_product_name) $(app_version) ($PROFILE)"
started="$(now)"
run npx tauri build "${ARGS[@]}"

echo
if [ "$(os_name)" = macos ]; then
  ok "Built $OUT_DIR/bundle/macos/$(app_product_name).app in $(($(now) - started))s"
else
  ok "Built $OUT_DIR/jot in $(($(now) - started))s"
fi
info "Run it with: scripts/run.sh$([ "$PROFILE" = release ] || echo ' --debug')"
