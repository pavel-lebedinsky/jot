#!/usr/bin/env bash
# Usage: scripts/check.sh [options]
#
# Runs every quality check CI runs and prints a summary:
#
#   types       TypeScript type-check (tsc)
#   lint        ESLint
#   format      Prettier and rustfmt, in check mode
#   tests       Frontend unit tests (Vitest)
#   clippy      Rust lints, warnings are errors
#   rust-tests  Rust unit tests
#   shell       shellcheck on scripts/*.sh (skipped if not installed)
#   ui          Layout of the real interface in WebKit (skipped if the browser
#               is not installed: npx playwright install webkit)
#
# Options:
#   --fix          Fix what can be fixed automatically first (Prettier,
#                  ESLint, rustfmt), then run the checks.
#   --fail-fast    Stop at the first failing check.
#   --skip-rust    Skip the Rust checks (faster when only the frontend changed).
#   -h, --help     Show this help.

source "$(dirname "$0")/lib.sh"

FIX=0
FAIL_FAST=0
SKIP_RUST=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fix) FIX=1 ;;
    --fail-fast) FAIL_FAST=1 ;;
    --skip-rust) SKIP_RUST=1 ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

require_node_modules
CARGO_MANIFEST="$TAURI_DIR/Cargo.toml"

# Each check is a single command or `&&` chain, so a failure anywhere fails it.
check_types() { run npx tsc; }
check_lint() { run npx eslint .; }
check_format() {
  run npx prettier --check . &&
    if [ "$SKIP_RUST" = 0 ]; then run cargo fmt --manifest-path "$CARGO_MANIFEST" --check; fi
}
check_tests() { run npx vitest run; }
check_clippy() { run cargo clippy --manifest-path "$CARGO_MANIFEST" --all-targets -- -D warnings; }
# The git tests build real repositories. Run them without this machine's
# system and user git settings (macOS's git, for one, names a new
# repository's first branch "main") and with Git for Windows' CRLF line
# endings instead (scripts/test.gitconfig), so they fail here as on CI.
# Git for Windows keeps settings it needs in its system file, so it keeps them.
check_rust_tests() {
  if [ "$(os_name)" = windows ]; then
    run cargo test --manifest-path "$CARGO_MANIFEST"
  else
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$ROOT_DIR/scripts/test.gitconfig" \
      run cargo test --manifest-path "$CARGO_MANIFEST"
  fi
}
check_shell() { run shellcheck --external-sources --source-path=SCRIPTDIR scripts/*.sh; }
check_ui() { run npx playwright test --config ui-checks/playwright.config.ts; }
has_webkit() {
  node -e 'const { webkit } = require("@playwright/test");
    process.exit(require("fs").existsSync(webkit.executablePath()) ? 0 : 1)'
}

if [ "$FIX" = 1 ]; then
  step "Fixing formatting and auto-fixable lint errors"
  run npx prettier --write --log-level warn .
  run npx eslint --fix .
  [ "$SKIP_RUST" = 1 ] || run cargo fmt --manifest-path "$CARGO_MANIFEST"
fi

CHECKS="types:check_types lint:check_lint format:check_format tests:check_tests"
if [ "$SKIP_RUST" = 0 ]; then
  has cargo || die "Rust is not installed; run scripts/setup.sh --install-rust, or pass --skip-rust"
  CHECKS="$CHECKS clippy:check_clippy rust-tests:check_rust_tests"
fi
CHECKS="$CHECKS shell:check_shell ui:check_ui"

SUMMARY=""
FAILED=0
for entry in $CHECKS; do
  name="${entry%%:*}"
  fn="${entry#*:}"
  if [ "$name" = shell ] && ! has shellcheck; then
    SUMMARY="$SUMMARY$(printf '  %s-%s %-11s skipped (shellcheck not installed)' "$YELLOW" "$RESET" "$name")"$'\n'
    continue
  fi
  if [ "$name" = ui ] && ! has_webkit; then
    SUMMARY="$SUMMARY$(printf '  %s-%s %-11s skipped (npx playwright install webkit)' "$YELLOW" "$RESET" "$name")"$'\n'
    continue
  fi
  step "$name"
  started="$(now)"
  if "$fn"; then
    status="${GREEN}✓${RESET}"
  else
    status="${RED}✗${RESET}"
    FAILED=$((FAILED + 1))
  fi
  SUMMARY="$SUMMARY$(printf '  %s %-11s %ss' "$status" "$name" "$(($(now) - started))")"$'\n'
  if [ "$FAILED" -gt 0 ] && [ "$FAIL_FAST" = 1 ]; then
    break
  fi
done

echo
step "Summary"
printf '%s' "$SUMMARY"
if [ "$FAILED" -gt 0 ]; then
  printf '%s%d check(s) failed.%s\n' "$RED" "$FAILED" "$RESET" >&2
  exit 1
fi
printf '%sAll checks passed.%s\n' "$GREEN" "$RESET"
