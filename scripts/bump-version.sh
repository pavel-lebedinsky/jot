#!/usr/bin/env bash
# Usage: scripts/bump-version.sh <version | major | minor | patch>
#
# Sets the app version everywhere it is recorded: package.json,
# package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock and
# src-tauri/tauri.conf.json (which names the installers).
#
# Examples:
#   scripts/bump-version.sh patch    # 0.1.0 -> 0.1.1
#   scripts/bump-version.sh 1.0.0
#
# Options:
#   -h, --help    Show this help.

source "$(dirname "$0")/lib.sh"

REQUESTED=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) print_help && exit 0 ;;
    -*) unknown_option "$1" ;;
    *)
      [ -z "$REQUESTED" ] || die "only one version can be given"
      REQUESTED="$1"
      ;;
  esac
  shift
done
[ -n "$REQUESTED" ] || die "missing version (see $(basename "$0") --help)"

CURRENT="$(app_version)"
IFS=. read -r MAJOR MINOR PATCH <<EOF
${CURRENT%%-*}
EOF

case "$REQUESTED" in
  major) NEW="$((MAJOR + 1)).0.0" ;;
  minor) NEW="$MAJOR.$((MINOR + 1)).0" ;;
  patch) NEW="$MAJOR.$MINOR.$((PATCH + 1))" ;;
  *) NEW="$REQUESTED" ;;
esac

# Semantic version: x.y.z with an optional pre-release suffix like -beta.1.
SEMVER='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
[[ "$NEW" =~ $SEMVER ]] ||
  die "\"$NEW\" is not a valid version (expected x.y.z or x.y.z-pre)"
[ "$NEW" != "$CURRENT" ] || die "version is already $CURRENT"

step "Version $CURRENT -> $NEW"

run npm version "$NEW" --no-git-tag-version --allow-same-version >/dev/null

node -e '
  const fs = require("fs");
  const [file, version] = process.argv.slice(1);
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  config.version = version;
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
' "$TAURI_CONF" "$NEW"
# JSON.stringify spreads short lists over lines, which the format check rejects.
run npx prettier --write --log-level warn "$TAURI_CONF"
ok "src-tauri/tauri.conf.json"

# Only the first `version = ` line, which belongs to [package].
TMP="$(mktemp)"
awk -v version="$NEW" '
  !done && /^version = "/ { print "version = \"" version "\""; done = 1; next }
  { print }
' "$TAURI_DIR/Cargo.toml" >"$TMP"
mv "$TMP" "$TAURI_DIR/Cargo.toml"
ok "src-tauri/Cargo.toml"

if has cargo; then
  run cargo update --manifest-path "$TAURI_DIR/Cargo.toml" --offline --package jot >/dev/null 2>&1 ||
    warn "could not refresh Cargo.lock; it updates on the next cargo build"
  ok "src-tauri/Cargo.lock"
fi
ok "package.json, package-lock.json"

echo
info "Next: review the diff, commit, then tag the release, e.g."
info "  git commit -am \"Release $NEW\" && git tag v$NEW"
