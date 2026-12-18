#!/usr/bin/env bash
# Usage: scripts/doctor.sh [options]
#
# Checks that the development environment can build and test Jot, and says
# how to fix anything that is missing. Exits non-zero if a required check
# fails; optional tools only produce warnings.
#
# Options:
#   -h, --help    Show this help.

source "$(dirname "$0")/lib.sh"

while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) print_help && exit 0 ;;
    *) unknown_option "$1" ;;
  esac
done

FAILURES=0
problem() {
  fail "$1"
  [ $# -lt 2 ] || info "fix: $2"
  FAILURES=$((FAILURES + 1))
}

# Prints "x.y.z" from the first version-looking token in a command's output.
version_of() {
  "$@" 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n 1
}

step "Operating system"
OS="$(os_name)"
case "$OS" in
  macos)
    ok "macOS $(sw_vers -productVersion) ($(uname -m))"
    if xcode-select -p >/dev/null 2>&1; then
      ok "Xcode command line tools: $(xcode-select -p)"
    else
      problem "Xcode command line tools are missing" "xcode-select --install"
    fi
    ;;
  linux)
    ok "Linux ($(uname -m))"
    if has pkg-config; then
      for lib in webkit2gtk-4.1 librsvg-2.0; do
        if pkg-config --exists "$lib"; then
          ok "$lib $(pkg-config --modversion "$lib")"
        else
          problem "$lib development files are missing" \
            "see https://tauri.app/start/prerequisites/#linux"
        fi
      done
    else
      problem "pkg-config is missing" "install pkg-config with your package manager"
    fi
    ;;
  windows)
    ok "Windows ($(uname -s))"
    warn "WebView2 and the MSVC build tools cannot be checked from here;"
    info "see https://tauri.app/start/prerequisites/#windows"
    ;;
  *)
    problem "unsupported operating system: $(uname -s)"
    ;;
esac

step "Node.js"
if has node; then
  NODE_VERSION="$(node --version)"
  NODE_MAJOR="$(echo "$NODE_VERSION" | sed -E 's/^v([0-9]+).*/\1/')"
  if [ "$NODE_MAJOR" -ge "$MIN_NODE_MAJOR" ]; then
    ok "node $NODE_VERSION"
  else
    problem "node $NODE_VERSION is too old (need $MIN_NODE_MAJOR+)" "install Node $MIN_NODE_MAJOR+ (e.g. nvm install $MIN_NODE_MAJOR)"
  fi
else
  problem "node is not installed" "install Node $MIN_NODE_MAJOR+ from https://nodejs.org or with nvm"
fi
if has npm; then
  ok "npm $(npm --version)"
else
  problem "npm is not installed" "it ships with Node.js"
fi

step "Rust"
if has cargo && has rustc; then
  ok "rustc $(version_of rustc --version)"
  ok "cargo $(version_of cargo --version)"
  if cargo clippy --version >/dev/null 2>&1; then
    ok "clippy $(version_of cargo clippy --version)"
  else
    problem "clippy is missing" "rustup component add clippy"
  fi
  if cargo fmt --version >/dev/null 2>&1; then
    ok "rustfmt $(version_of cargo fmt --version)"
  else
    problem "rustfmt is missing" "rustup component add rustfmt"
  fi
  MISSING_DIRS="$(PATH="$ORIGINAL_PATH" rust_dirs_missing_from_path)"
  if [ -n "$MISSING_DIRS" ]; then
    warn "Rust works in these scripts but is not on your shell's PATH:"
    for dir in $MISSING_DIRS; do
      info "add to your shell profile: export PATH=\"$dir:\$PATH\""
    done
  fi
else
  problem "Rust is not installed" "scripts/setup.sh --install-rust (or see https://rustup.rs)"
fi

step "Project dependencies"
if [ -d node_modules ]; then
  if [ package-lock.json -nt node_modules/.package-lock.json ]; then
    problem "node_modules is older than package-lock.json" "scripts/setup.sh"
  else
    ok "npm packages installed"
  fi
  if TAURI_CLI="$(npx --no-install tauri --version 2>/dev/null)"; then
    ok "$TAURI_CLI"
  else
    problem "the Tauri CLI is missing from node_modules" "scripts/setup.sh"
  fi
else
  problem "npm packages are not installed" "scripts/setup.sh"
fi

step "Project metadata"
if has node; then
  PKG_VERSION="$(node -p 'require("./package.json").version')"
  CONF_VERSION="$(app_version)"
  CARGO_VERSION="$(sed -nE 's/^version = "(.*)"/\1/p' "$TAURI_DIR/Cargo.toml" | head -n 1)"
  if [ "$PKG_VERSION" = "$CONF_VERSION" ] && [ "$PKG_VERSION" = "$CARGO_VERSION" ]; then
    ok "version $PKG_VERSION in package.json, Cargo.toml and tauri.conf.json"
  else
    problem "versions differ: package.json $PKG_VERSION, Cargo.toml $CARGO_VERSION, tauri.conf.json $CONF_VERSION" \
      "scripts/bump-version.sh <version>"
  fi
fi

step "Optional tools"
if has shellcheck; then
  ok "shellcheck $(version_of shellcheck --version) (lints these scripts)"
else
  warn "shellcheck not found; scripts/check.sh will skip linting shell scripts"
  [ "$OS" != macos ] || info "install: brew install shellcheck"
fi
if has git; then
  ok "git $(version_of git --version)"
else
  warn "git not found"
fi

echo
if [ "$FAILURES" -eq 0 ]; then
  printf '%sEnvironment is ready.%s\n' "$GREEN" "$RESET"
else
  printf '%s%d problem(s) found.%s\n' "$RED" "$FAILURES" "$RESET" >&2
  exit 1
fi
