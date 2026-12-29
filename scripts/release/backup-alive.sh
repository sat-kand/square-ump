#!/usr/bin/env bash
# Did production's backup succeed in the last 36 hours, and is its schedule still on? Asks GitHub only; opens no backup.
set -uo pipefail
api() { gh api "repos/$GITHUB_REPOSITORY/actions/workflows/backup.yml$1" --jq "$2" 2>/dev/null; }
state=$(api '' .state) || { echo "::error::GitHub did not say how the backup is"; exit 1; }
[ "$state" = active ] || { echo "::error::The nightly backup is switched off ($state)"; exit 1; }
# A run by hand can be of staging, so only those that count for production: the schedule's, and by hand from main with its job passed.
since=$(date -u -d '36 hours ago' +%Y-%m-%dT%H:%M:%SZ)
for id in $(api "/runs?branch=main&status=success&created=%3E$since&per_page=20" '.workflow_runs[].id'); do
  [ "$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs" --jq '[.jobs[] | select(.name == "production" and .conclusion == "success")] | length' 2>/dev/null)" = 1 ] && { echo "A good backup of production was stored since $since."; exit 0; }
done
echo "::error::No good backup of production since $since"; exit 1
