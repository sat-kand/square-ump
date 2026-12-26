#!/usr/bin/env bash
# Has this check already passed on exactly the same files? If so its link is printed and "passed=yes" is given to the workflow,
# which then leaves that step out. Anything not certain counts as no, and the check runs.
#   scripts/ci/passed-before.sh <workflow file> <name of the step> <every file and folder the step reads...>
# The files are compared by git, contents and all. The workflow and this script always count among them, so a change to
# either runs the check again. An earlier result counts only when:
#   - it is a push to this repository (never a pull request, a copy of the repo or a run by hand), of this workflow;
#   - the step itself ran there and passed: a run that left it out does not vouch for another;
#   - it is less than 7 days old, as the machine, browser and database versions move on.
# Only for checks that give the same answer wherever they run. Never for one that looks at a real site or database.
set -uo pipefail
flow=$1 step=$2; shift 2
cd "$(git rev-parse --show-toplevel)" || exit 0
[ "${GITHUB_EVENT_NAME:-}" = push ] || { echo "Not a push: the check runs."; exit 0; }
[ "$#" -gt 0 ] || { echo "No files were named: the check runs."; exit 0; }
since=$(date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ) || exit 0
api() { gh api "repos/$GITHUB_REPOSITORY/actions/$1" 2>/dev/null; }

asked=0
for c in $(git rev-list -n 30 HEAD); do
  git diff --quiet "$c" HEAD -- "$@" ".github/workflows/$flow" scripts/ci || continue
  asked=$((asked + 1)); [ $asked -le 15 ] || break
  runs=$(api "workflows/$flow/runs?head_sha=$c&event=push&status=success&per_page=20") || continue
  while read -r id url; do
    [ -n "$id" ] || continue
    ok=$(api "runs/$id/jobs" | jq -r --arg s "$step" '[.jobs[] | select(.conclusion == "success") | .steps[] | select(.name == $s and .conclusion == "success")] | length') || continue
    [ "${ok:-0}" -gt 0 ] 2>/dev/null || continue
    echo "passed=yes" >> "$GITHUB_OUTPUT"
    printf '**%s**: passed. Everything it reads is the same as in %s, where it ran.\n\n' "$step" "$url" | tee -a "$GITHUB_STEP_SUMMARY"
    exit 0
  done < <(jq -r --arg r "$GITHUB_REPOSITORY" --arg c "$c" --arg t "$since" '.workflow_runs[]
    | select(.head_repository.full_name == $r and .head_sha == $c and .event == "push" and .conclusion == "success" and .created_at > $t) | "\(.id) \(.html_url)"' <<< "$runs" 2>/dev/null)
done
echo "No earlier result fits: the check runs."
