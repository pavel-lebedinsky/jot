#!/usr/bin/env bash
#
# Builds throwaway Git repositories for trying Jot's Git features by hand
# (docs/plans/git-e2e.md says which to open for each test). Nothing here
# touches your own repositories or Git config.
#
#   scripts/git-fixtures.sh [folder]      default: a new folder under $TMPDIR
#
# Prints the folder, with one sub-folder per scenario.

source "$(dirname "$0")/lib.sh"

command -v git >/dev/null || die "git is not installed"

OUT="${1:-$(mktemp -d "${TMPDIR:-/tmp}/jot-git-fixtures.XXXXXX")}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

# Commits use a fixed identity and ignore the user's own configuration.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME="Ann Author" GIT_AUTHOR_EMAIL="ann@example.com"
export GIT_COMMITTER_NAME="Ann Author" GIT_COMMITTER_EMAIL="ann@example.com"

g() { git -c init.defaultBranch=main -c commit.gpgsign=false "$@"; }

# commit_as <days ago> <message>: commit everything, dated in the past.
commit_as() {
  local when
  when="$(date -u -v-"$1"d +%Y-%m-%dT%H:%M:%S 2>/dev/null || date -u -d "$1 days ago" +%Y-%m-%dT%H:%M:%S)"
  GIT_AUTHOR_DATE="$when" GIT_COMMITTER_DATE="$when" g commit -q -am "$2"
}

# --------------------------------------------------------------- plain ----

step "plain: not a repository, and one with no commits"
mkdir -p "$OUT/not-a-repo"
printf 'No Git here.\n' >"$OUT/not-a-repo/notes.txt"
mkdir -p "$OUT/empty-repo"
g -C "$OUT/empty-repo" init -q
printf 'first file\n' >"$OUT/empty-repo/a.txt"

# ---------------------------------------------------------------- work ----

step "work: history, renames, a remote, and every kind of change"
REMOTE="$OUT/origin.git"
WORK="$OUT/work"
g init -q --bare "$REMOTE"
g init -q "$WORK"
cd "$WORK"
g remote add origin "$REMOTE"

mkdir -p src docs
printf 'line 1\nline 2\nline 3\nline 4\nline 5\n' >src/app.ts
printf '# Project\n' >README.md
printf 'keep me\n' >src/util.ts
printf 'to be deleted\n' >src/old.ts
printf 'rename me\nrename me\nrename me\nrename me\n' >docs/before.md
printf 'node_modules/\n*.log\n' >.gitignore
g add -A
commit_as 40 "Initial commit"

printf 'line 1\nline 2 changed\nline 3\nline 4\nline 5\n' >src/app.ts
commit_as 20 "Change line 2 of app"

g mv docs/before.md docs/after.md
commit_as 10 "Rename docs/before.md to docs/after.md"

printf 'line 1\nline 2 changed\nline 3\nline 4\nline 5\nline 6\n' >src/app.ts
commit_as 3 "Add line 6

A body with several lines.

It has a second paragraph, and some unicode: é 中文."

g push -q -u origin main
g branch feature/login
g branch "feature/a-very-long-branch-name-that-should-be-cut-short-in-the-status-bar-ellipsis"
g branch release/1.0
# Branches named like a folder (src/, docs/): Git calls such a name
# ambiguous unless revisions end with `--`.
g branch src
g branch docs

# Changes in the working tree, one of each kind.
printf 'line 1\nline 2 changed\nLINE 3 EDITED\nline 4\nline 5\nline 6\n' >src/app.ts
rm src/old.ts
g mv src/util.ts src/helpers.ts
printf 'brand new, staged\n' >src/staged-new.ts
g add src/staged-new.ts
printf 'untracked\n' >src/untracked.ts
printf 'ignored\n' >debug.log
mkdir -p node_modules/pkg
printf 'ignored too\n' >node_modules/pkg/index.js
printf 'hidden but listed\n' >.hidden-note

# One commit ahead of the remote, for Push.
g stash -q -u
printf 'local only\n' >src/local-only.ts
g add src/local-only.ts
commit_as 1 "A commit that is not pushed yet"
g stash pop -q --index

# A second clone that is ahead of the remote, for Pull and rejected pushes.
OTHER="$OUT/other"
g clone -q "$REMOTE" "$OTHER"
printf 'from the other clone\n' >"$OTHER/other-clone.txt"
g -C "$OTHER" add -A
g -C "$OTHER" commit -q -m "Pushed from the other clone"
g -C "$OTHER" push -q

# ----------------------------------------------------------- conflicts ----

step "merge-conflict: a merge waiting to be resolved"
CONFLICT="$OUT/merge-conflict"
g init -q "$CONFLICT"
cd "$CONFLICT"
printf 'one\ntwo\nthree\n' >story.txt
printf 'untouched\n' >other.txt
g add -A
commit_as 5 "Base"
g switch -q -c side
printf 'one\ntwo from side\nthree\n' >story.txt
commit_as 4 "Side edit"
g switch -q main
printf 'one\ntwo from main\nthree\n' >story.txt
commit_as 3 "Main edit"
g merge side >/dev/null 2>&1 || true

step "rebase-conflict: a rebase stopped on a conflict"
REBASE="$OUT/rebase-conflict"
g init -q "$REBASE"
cd "$REBASE"
printf 'a\nb\nc\n' >f.txt
g add -A
commit_as 5 "Base"
g switch -q -c topic
printf 'a\nb topic\nc\n' >f.txt
commit_as 4 "Topic edit"
g switch -q main
printf 'a\nb main\nc\n' >f.txt
commit_as 3 "Main edit"
g switch -q topic
g rebase main >/dev/null 2>&1 || true

# --------------------------------------------------------------- hooks ----

step "hook: a pre-commit hook that rejects every commit"
HOOK="$OUT/hook"
g init -q "$HOOK"
cd "$HOOK"
printf 'x\n' >a.txt
g add -A
commit_as 2 "First"
printf 'changed\n' >a.txt
cat >.git/hooks/pre-commit <<'HOOK'
#!/bin/sh
echo "pre-commit: lint failed (this is the fixture hook)" >&2
exit 1
HOOK
chmod +x .git/hooks/pre-commit

step "detached: HEAD at an old commit"
DETACHED="$OUT/detached"
g clone -q "$WORK" "$DETACHED" 2>/dev/null
g -C "$DETACHED" checkout -q --detach HEAD~1

step "blame: a file with several authors and ages"
BLAME="$OUT/blame"
g init -q "$BLAME"
cd "$BLAME"
printf 'old line\n' >story.txt
g add -A
GIT_AUTHOR_NAME="Old Timer" commit_as 900 "Start the story"
printf 'old line\nmiddle line\n' >story.txt
GIT_AUTHOR_NAME="Mid Career" commit_as 60 "Add a middle"
printf 'old line\nmiddle line\nnew line\n' >story.txt
GIT_AUTHOR_NAME="Newcomer" commit_as 1 "Add an ending"

cd "$ROOT_DIR"
ok "fixtures are in $OUT"
printf '\n%s\n' "$OUT"
