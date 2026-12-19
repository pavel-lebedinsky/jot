# Variables defined here are used by the scripts that source this file.
# shellcheck shell=bash disable=SC2034
#
# Shared helpers for the scripts in this directory. Source it first:
#
#   source "$(dirname "$0")/lib.sh"
#
# Sourcing enables strict mode, moves to the project root and makes a
# rustup-installed toolchain visible even if the shell profile was never
# updated (Homebrew's rustup is keg-only, for example).
#
# Written for bash 3.2, the version macOS ships.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="$ROOT_DIR/src-tauri"
TAURI_CONF="$TAURI_DIR/tauri.conf.json"
RELEASE_DIR="$ROOT_DIR/release"
# Cargo's output folder, set in src-tauri/.cargo/config.toml. The ".noindex"
# suffix keeps Spotlight from listing built apps as installed ones.
TARGET_ROOT="$TAURI_DIR/target.noindex"
MIN_NODE_MAJOR=22

# ---------------------------------------------------------------- output ----

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  BOLD=$'\033[1m' DIM=$'\033[2m' RED=$'\033[31m' GREEN=$'\033[32m'
  YELLOW=$'\033[33m' BLUE=$'\033[34m' RESET=$'\033[0m'
else
  BOLD='' DIM='' RED='' GREEN='' YELLOW='' BLUE='' RESET=''
fi

step() { printf '%s==>%s %s%s%s\n' "$BLUE" "$RESET" "$BOLD" "$*" "$RESET"; }
info() { printf '    %s\n' "$*"; }
ok() { printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '  %s!%s %s\n' "$YELLOW" "$RESET" "$*" >&2; }
fail() { printf '  %s✗%s %s\n' "$RED" "$RESET" "$*" >&2; }
die() {
  printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2
  exit 1
}

# Prints a command, then runs it.
run() {
  printf '    %s$ %s%s\n' "$DIM" "$*" "$RESET"
  "$@"
}

# Prints the comment block at the top of the calling script (its usage text).
print_help() {
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"
}

unknown_option() {
  die "unknown option: $1 (see $(basename "$0") --help)"
}

# Asks a yes/no question; `--yes` (ASSUME_YES=1) answers yes.
confirm() {
  if [ "${ASSUME_YES:-0}" = 1 ]; then
    return 0
  fi
  [ -t 0 ] || die "cannot ask \"$1\" without a terminal; pass --yes"
  local answer
  read -r -p "$1 [y/N] " answer
  case "$answer" in
    y | Y | yes | YES) return 0 ;;
    *) return 1 ;;
  esac
}

# ------------------------------------------------------------- platform ----

has() { command -v "$1" >/dev/null 2>&1; }

os_name() {
  case "$(uname -s)" in
    Darwin) echo macos ;;
    Linux) echo linux ;;
    MINGW* | MSYS* | CYGWIN*) echo windows ;;
    *) echo unknown ;;
  esac
}

RUSTUP_DIRS="$HOME/.cargo/bin /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin"

# Directories with Rust tools that are missing from the caller's PATH.
rust_dirs_missing_from_path() {
  local dir
  for dir in $RUSTUP_DIRS; do
    if [ -x "$dir/cargo" ]; then
      case ":$PATH:" in
        *":$dir:"*) ;;
        *) echo "$dir" ;;
      esac
    fi
  done
}

# The PATH before any script touched it, kept across nested script calls.
ORIGINAL_PATH="${JOT_ORIGINAL_PATH:-$PATH}"
export JOT_ORIGINAL_PATH="$ORIGINAL_PATH"
for _dir in $(rust_dirs_missing_from_path); do
  PATH="$_dir:$PATH"
done
unset _dir
export PATH

# ---------------------------------------------------------- app details ----

# Reads a top-level field from tauri.conf.json.
app_config() {
  node -e 'process.stdout.write(String(require(process.argv[1])[process.argv[2]]))' \
    "$TAURI_CONF" "$1"
}

app_version() { app_config version; }
app_identifier() { app_config identifier; }
app_product_name() { app_config productName; }

# Where the app keeps its session (see `app_data_dir` in Tauri).
app_data_dir() {
  local id
  id="$(app_identifier)"
  case "$(os_name)" in
    macos) echo "$HOME/Library/Application Support/$id" ;;
    linux) echo "${XDG_DATA_HOME:-$HOME/.local/share}/$id" ;;
    windows) echo "${APPDATA:?APPDATA is not set}/$id" ;;
    *) die "unsupported OS: $(uname -s)" ;;
  esac
}

# Where tauri-plugin-log writes (see `app_log_dir` in Tauri).
app_log_dir() {
  local id
  id="$(app_identifier)"
  case "$(os_name)" in
    macos) echo "$HOME/Library/Logs/$id" ;;
    linux) echo "${XDG_DATA_HOME:-$HOME/.local/share}/$id/logs" ;;
    windows) echo "${LOCALAPPDATA:?LOCALAPPDATA is not set}/$id/logs" ;;
    *) die "unsupported OS: $(uname -s)" ;;
  esac
}

# Cargo's output directory for a build profile ("release" or "debug").
target_dir() {
  echo "$TARGET_ROOT/$1"
}

require_node_modules() {
  [ -d "$ROOT_DIR/node_modules" ] || die "dependencies are not installed; run scripts/setup.sh"
}

# Seconds since the epoch, for timing steps.
now() { date +%s; }

cd "$ROOT_DIR"
