#!/usr/bin/env bash
# Tests one exact commit of square-ump with tests its author cannot change: main's. Part of the separate repository
# square-ump-trusted-tests (README.md here). Runs code nobody has reviewed yet, so only on a throwaway machine without secrets.
#   run.sh <commit> <main's commit, or main> <where the results go>
# Three questions: do its own tests pass, started from here and not from its own workflow? Do main's versions of the tests it
# changed or removed still pass on it? And the same for the database's tests.
set -euo pipefail
REPO=${REPO:-https://github.com/sat-kand/square-ump.git} commit=$1 base=$2 out=$3
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "Name the commit in full (40 characters)" >&2; exit 2; }
w=$(mktemp -d); mkdir -p "$out"; out=$(cd "$out" && pwd)
git clone -q --no-checkout "$REPO" "$w/git"; cd "$w/git"
[ "$base" = main ] && base=$(git rev-parse origin/main); [[ $base =~ ^[0-9a-f]{40}$ ]] || { echo "main has to be a full commit" >&2; exit 2; }
for c in "$base" "$commit"; do git cat-file -e "$c^{commit}" 2>/dev/null || git fetch -q origin "$c"; done
if git merge-base --is-ancestor "$base" "$commit"; then contains=yes; else contains=no; fi
unpack() { mkdir -p "$2" && git archive "$1" | tar -xf - -C "$2"; }
unpack "$commit" "$w/own"; unpack "$commit" "$w/old"; unpack "$base" "$w/main"
# Only what a test needs: no token, address or name of the machine goes along.
clean() { env -i PATH="$PATH" HOME="$w/home" TMPDIR=/tmp LANG=C.UTF-8 ${PGHOST:+PGHOST="$PGHOST"} ${PGPORT:+PGPORT="$PGPORT"} ${PGUSER:+PGUSER="$PGUSER"} GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=user.email GIT_CONFIG_VALUE_0=t@example.test GIT_CONFIG_KEY_1=user.name GIT_CONFIG_VALUE_1=T "$@"; }
mkdir "$w/home"; for d in own old; do (cd "$w/$d" && git init -q && git add -A && git -c user.email=t@example.test -c user.name=T commit -qm x); done

(cd "$w/own" && clean timeout 600 node --test --test-reporter=tap tests/*.test.mjs) > "$out/own.tap" 2>&1 || true
# main's tests that are different or gone here, with everything they stand on.
changed=(); for f in "$w"/main/tests/*.test.mjs; do n=$(basename "$f"); cmp -s "$f" "$w/own/tests/$n" || changed+=("tests/$n"); done
rm -rf "$w/old/tests"; cp -R "$w/main/tests" "$w/old/tests"; : > "$out/old.tap"
[ ${#changed[@]} = 0 ] || (cd "$w/old" && clean timeout 600 node --test --test-reporter=tap "${changed[@]}") > "$out/old.tap" 2>&1 || true
db() { (cd "$w/$1" && clean timeout 900 bash supabase/tests/run-rls.sh) > "$out/$2" 2>&1 || true; }
db own own-db.md
if diff -rq "$w/main/supabase/tests" "$w/own/supabase/tests" >/dev/null; then echo same > "$out/old-db.md"
else
  # What the migrations leave is new with every migration, so those lists are the commit's own; every rule about who may do what is main's.
  rm -rf "$w/old/supabase/tests"; cp -R "$w/main/supabase/tests" "$w/old/supabase/tests"
  for f in access.txt state.txt state.sql access-list.sql stub.sql tracking.sh usage-figures.mjs state.awk; do [ ! -e "$w/own/supabase/tests/$f" ] || cp "$w/own/supabase/tests/$f" "$w/old/supabase/tests/$f"; done
  db old old-db.md
fi
printf '{"commit":"%s","base":"%s","contains":"%s","changed":%s}\n' "$commit" "$base" "$contains" "${#changed[@]}" > "$out/about.json"
rm -rf "$w"
