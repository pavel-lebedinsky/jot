#!/usr/bin/env bash
# Usage: scripts/package.sh [options]
#
# Creates distribution packages for the current platform and collects them,
# with SHA-256 checksums, in release/<version>/:
#
#   macOS     .dmg disk image and a zipped .app
#   Linux     .deb, .rpm and .AppImage
#   Windows   .msi and NSIS setup .exe
#
# Runs scripts/check.sh first, so a broken build is never packaged.
#
# macOS code signing and notarization use Tauri's standard environment
# variables (APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID);
# see https://tauri.app/distribute/sign/macos/. Without them the app is
# unsigned and other Macs will refuse to open it until it is allowed in
# System Settings > Privacy & Security.
#
# Options:
#   --skip-checks       Package without running the checks first.
#   --universal         macOS only: one build for Apple Silicon and Intel.
#   --target <triple>   Build for another Rust target.
#   -h, --help          Show this help.

source "$(dirname "$0")/lib.sh"

SKIP_CHECKS=0
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-checks) SKIP_CHECKS=1 ;;
    --universal) TARGET=universal-apple-darwin ;;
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

OS="$(os_name)"
VERSION="$(app_version)"
NAME="$(app_product_name)"
OUT_DIR="$RELEASE_DIR/$VERSION"

ARGS=()
BUNDLE_DIR="$TARGET_ROOT"
if [ -n "$TARGET" ]; then
  if [ "$TARGET" = universal-apple-darwin ]; then
    [ "$OS" = macos ] || die "--universal is only available on macOS"
    run rustup target add aarch64-apple-darwin x86_64-apple-darwin
  elif has rustup; then
    run rustup target add "$TARGET"
  fi
  ARGS+=(--target "$TARGET")
  BUNDLE_DIR="$BUNDLE_DIR/$TARGET"
fi
BUNDLE_DIR="$BUNDLE_DIR/release/bundle"

if [ "$SKIP_CHECKS" = 0 ]; then
  "$ROOT_DIR/scripts/check.sh" --fail-fast
fi

if [ "$OS" = macos ] && [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
  warn "APPLE_SIGNING_IDENTITY is not set: the package will not be signed or notarized"
fi

step "Packaging $NAME $VERSION"
# Start from an empty bundle directory so no stale packages are collected.
rm -rf "$BUNDLE_DIR"
started="$(now)"
# The odd expansion keeps bash 3.2 happy when ARGS is empty under `set -u`.
run npx tauri build ${ARGS[@]+"${ARGS[@]}"}

step "Collecting packages in ${OUT_DIR#"$ROOT_DIR"/}"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

if [ "$OS" = macos ]; then
  ARCH="${TARGET:-$(uname -m)}"
  ARCH="${ARCH%%-*}"
  [ "$ARCH" != arm64 ] || ARCH=aarch64
  # ditto keeps the bundle's symlinks, permissions and signature intact.
  run ditto -c -k --keepParent "$BUNDLE_DIR/macos/$NAME.app" "$OUT_DIR/${NAME}_${VERSION}_${ARCH}.app.zip"
fi
find "$BUNDLE_DIR" -type f \
  \( -name '*.dmg' -o -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' \
  -o -name '*.msi' -o -path '*/nsis/*.exe' \) \
  -exec cp {} "$OUT_DIR/" \;

(
  cd "$OUT_DIR"
  if has sha256sum; then
    sha256sum -- * >SHA256SUMS
  else
    shasum -a 256 -- * >SHA256SUMS
  fi
)

echo
ok "Packaged in $(($(now) - started))s:"
for file in "$OUT_DIR"/*; do
  info "$(du -h "$file" | cut -f 1)	${file#"$ROOT_DIR"/}"
done
