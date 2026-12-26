#!/usr/bin/env bash
# May the staging tests be left out of this push? Prints yes or no. Yes only when every commit of the push says [text only]
# or changes nothing but .md files, and none touches the database, the functions, the tests, the workflows or how the site is
# served. The words in one commit's message cannot speak for the others in the push. Not certain: no, and the tests run.
#   scripts/ci/wording-only.sh <commit before the push> <commit now>
set -uo pipefail
before=${1:-} now=${2:-HEAD}
no() { echo "no"; echo "The staging tests run: $1." >&2; exit 0; }
git cat-file -e "$before^{commit}" 2>/dev/null || no "what was there before is not known"
git merge-base --is-ancestor "$before" "$now" || no "the branch was not simply added to"
commits=$(git rev-list "$before..$now") || no "the commits could not be read"
[ -n "$commits" ] || no "there is nothing new"
files=$(git diff --name-only --no-renames "$before" "$now") || no "the files could not be read"
grep -vE '\.md$' <<< "$files" | grep -qE '^(supabase|functions|e2e|scripts|\.github)/|^(sw\.js|_headers|package\.json)$' && no "it changes more than wording"
for c in $commits; do
  git show -s --format=%B "$c" | grep -qF '[text only]' && continue
  [ -z "$(git diff-tree -m --root --no-commit-id --name-only -r "$c" | grep -vE '\.md$')" ] || no "$(git rev-parse --short "$c") is not marked [text only]"
done
echo "yes"
