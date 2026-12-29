#!/usr/bin/env bash
# Waits until a site shows a commit (its /version.json says which), for at most 15 minutes. Used before testing staging.
#   scripts/ci/wait-for-deploy.sh <site> <commit>
set -uo pipefail
for i in $(seq 1 90); do
  got=$(curl -fsS --max-time 10 "$1/version.json?t=$RANDOM" 2>/dev/null | jq -r '.sha // empty' 2>/dev/null || true)
  echo "attempt $i: the site is on '${got:-?}', want '$2'"
  if [ "$got" = "$2" ]; then sleep 20; exit 0; fi       # the last old files can be handed out for a few seconds more
  sleep 10
done
echo "The site did not show this commit within 15 minutes (is the Cloudflare Pages build failing?)"
exit 1
