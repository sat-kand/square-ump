#!/usr/bin/env bash
# Tells the monitor (Healthchecks.io) that a good backup of production is stored. If it hears nothing for 36 hours, it emails
# the owner: also when GitHub never started the run. Sends no data, only the call. Run by backup.yml, in a job of its own after
# the backup, so a monitor that cannot be reached shows as its own failure and never as a failed backup.
#   MONITOR_URL   the check's private address, a secret: it is never printed
#   REQUIRED      yes once the owner has set the backup's configuration up; before that, no address means there is no monitor yet
set -euo pipefail
url=${MONITOR_URL:-}
if [ -z "$url" ]; then
  [ "${REQUIRED:-yes}" = yes ] || { echo "::notice::The backup is stored. There is no monitor yet, so nobody was told."; exit 0; }
  echo "::error::The backup is stored, but the monitor was not told: BACKUP_PROD_MONITOR_URL is missing."; exit 1
fi
[[ $url =~ ^https://hc-ping\.com/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "::error::The backup is stored, but the monitor was not told: its address is not one of Healthchecks.io's (https://hc-ping.com/…)."; exit 1; }
# What curl says could hold the address, so only its number is shown. It never follows to another address.
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 --retry 4 --retry-delay 2 --retry-connrefused "$url" 2>/dev/null) || true
[ "$code" = 200 ] || { echo "::error::The backup is stored, but the monitor was not told (answer ${code:-none}). An email from Healthchecks.io may follow though the backup is good."; exit 1; }
echo "The monitor was told."
