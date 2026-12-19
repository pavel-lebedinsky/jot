#!/usr/bin/env bash
# Usage: scripts/setup.sh [options]
#
# Installs everything needed to develop Jot: npm packages (exactly as locked
# in package-lock.json), the Rust components used by the checks, and the Rust
# crates. Finishes by running scripts/doctor.sh.
#
# Options:
#   --install-rust   Install the Rust toolchain with rustup if it is missing
#                    (Homebrew on macOS, otherwise the official rustup.rs
#                    installer).
#   --update         Update npm packages and Rust crates to the newest
#                    versions allowed by package.json and Cargo.toml,
#                    rewriting the lock files.
#   -h, --help       Show this help.

source "$(dirname "$0")/lib.sh"

INSTALL_RUST=0
UPDATE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --install-rust) INSTALL_RUST=1 ;;
    --update) UPDATE=1 ;;
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
  shift
done

install_rust() {
  step "Installing Rust"
  if [ "$(os_name)" = macos ] && has brew; then
    run brew install rustup
  else
    run sh -c 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path'
  fi
  # Pick up the freshly installed binaries.
  for dir in $RUSTUP_DIRS; do
    [ ! -d "$dir" ] || PATH="$dir:$PATH"
  done
  export PATH
  run rustup default stable
}

has node || die "Node.js is required; install Node $MIN_NODE_MAJOR+ first (scripts/doctor.sh explains)"

if ! has cargo; then
  if [ "$INSTALL_RUST" = 1 ]; then
    install_rust
  else
    die "Rust is not installed; rerun with --install-rust or see https://rustup.rs"
  fi
fi

if has rustup; then
  step "Rust components"
  run rustup component add clippy rustfmt
fi

step "npm packages"
if [ "$UPDATE" = 1 ]; then
  run npm update
else
  run npm ci
fi

step "Rust crates"
if [ "$UPDATE" = 1 ]; then
  run cargo update --manifest-path "$TAURI_DIR/Cargo.toml"
else
  run cargo fetch --manifest-path "$TAURI_DIR/Cargo.toml"
fi

echo
"$ROOT_DIR/scripts/doctor.sh"
