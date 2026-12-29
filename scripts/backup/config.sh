#!/usr/bin/env bash
# Which key locks production's backup, and where it is stored: only the ones the owner approved.
# approved-config.sha256 holds one SHA-256 of the three together. It sits on main, behind the owner's review, so changing a
# setting on GitHub alone stops the backup instead of sending it somewhere else. No value is ever printed.
#
#   scripts/backup/config.sh calculate <your key file>
#                                          the owner, on their own computer: works out the public key from the key that opens
#                                          backups, asks for the other two and prints the fingerprint
#   scripts/backup/config.sh mode          "approved", or "before" while there is no approved fingerprint yet
#   scripts/backup/config.sh check         stops unless BACKUP_PROD_PUBLIC_KEY, _R2_ACCOUNT and _BUCKET are the approved ones
#   source scripts/backup/config.sh; use_config        the same check, then PUBLIC_KEY, BUCKET and R2_ENDPOINT for backup.sh
#
# "before" is how it was until now: the repository's variables. Which of the two holds is decided by the file alone, never by
# a value that is missing, so an approved backup cannot fall back. Works with the bash 3.2 of a Mac.
APPROVED=${APPROVED:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/approved-config.sha256}

config_stop() { echo "::error::No backup of production was made. $*" >&2; return 1; }
config_sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1; }
config_fingerprint() { printf 'v1\n%s\n%s\n%s\n' "$1" "$2" "$3" | config_sha; }

# The shape of each: says which one is wrong and how, never what it holds.
config_shape() { # key account bucket
  local bad=0 n v
  for n in "public key:$1" "storage account:$2" "bucket:$3"; do
    v=${n#*:}; n=${n%%:*}
    if [ -z "$v" ]; then echo "The $n is missing." >&2; bad=1
    elif [[ $v =~ [[:space:]] ]]; then echo "The $n has a space or a line break in it." >&2; bad=1; fi
  done
  [ $bad = 0 ] || return 1
  case "$1" in AGE-SECRET-KEY*|age-secret-key*) echo "That is the key that OPENS backups. It must never be on GitHub: remove it there, and make a new pair." >&2; return 1 ;; esac
  { [[ $1 =~ ^age1[0-9a-z]+$ ]] && [ ${#1} -ge 60 ]; } || { echo "The public key does not look like one (age1…)." >&2; bad=1; }
  [[ $2 =~ ^[0-9a-f]{32}$ ]] || { echo "The storage account is not a Cloudflare account ID (32 of 0-9 and a-f)." >&2; bad=1; }
  [[ $3 =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || { echo "The bucket is not a bucket's name." >&2; bad=1; }
  [ $bad = 0 ]
}

config_mode() { if [ -e "$APPROVED" ] || [ -L "$APPROVED" ]; then echo approved; else echo before; fi; }

config_check() {
  local want
  want=$(cat "$APPROVED" 2>/dev/null) || { config_stop "There is no approved fingerprint to check with."; return 1; }
  [[ $want =~ ^[0-9a-f]{64}$ ]] || { config_stop "approved-config.sha256 is not one SHA-256."; return 1; }
  config_shape "${BACKUP_PROD_PUBLIC_KEY:-}" "${BACKUP_PROD_R2_ACCOUNT:-}" "${BACKUP_PROD_BUCKET:-}" || { config_stop "Its settings in the environment production-backup are not complete (above)."; return 1; }
  [ "$(config_fingerprint "$BACKUP_PROD_PUBLIC_KEY" "$BACKUP_PROD_R2_ACCOUNT" "$BACKUP_PROD_BUCKET")" = "$want" ] \
    || { config_stop "The public key, storage account or bucket is not the one the owner approved. Nothing was read or sent."; return 1; }
}

use_config() {
  if [ "$(config_mode)" = approved ]; then
    config_check || return 1
    export PUBLIC_KEY=$BACKUP_PROD_PUBLIC_KEY BUCKET=$BACKUP_PROD_BUCKET R2_ENDPOINT="https://$BACKUP_PROD_R2_ACCOUNT.r2.cloudflarestorage.com"
  else
    [ -n "${OLD_PUBLIC_KEY:-}" ] && [ -n "${OLD_R2_ACCOUNT:-}" ] && [ -n "${OLD_BUCKET:-}" ] || { config_stop "Missing: BACKUP_PUBLIC_KEY, BACKUP_R2_ACCOUNT or BACKUP_BUCKET."; return 1; }
    export PUBLIC_KEY=$OLD_PUBLIC_KEY BUCKET=$OLD_BUCKET R2_ENDPOINT="https://$OLD_R2_ACCOUNT.r2.cloudflarestorage.com"
  fi
}

[ "${BASH_SOURCE[0]}" = "$0" ] || return 0
set -euo pipefail
case "${1:-}" in
  mode) config_mode ;;
  check) config_check; echo "The key, the storage account and the bucket are the ones the owner approved." ;;
  calculate)
    # From the owner's own key, so what gets approved is what that key can open. It is not shown, kept or sent; nor is what is typed.
    [ -f "${2:-}" ] || { echo "Name the key file you open backups with: scripts/backup/config.sh calculate <your key file>" >&2; exit 2; }
    key=$(age-keygen -y "$2" 2>/dev/null) || { echo "That file could not be read as a key (is age 1.3 or newer installed?)." >&2; exit 1; }
    read -rsp 'Cloudflare account ID: ' account; echo >&2; read -rsp 'Bucket name: ' bucket; echo >&2
    config_shape "$key" "$account" "$bucket" || exit 1
    echo "Fingerprint (this line can be shared):" >&2; config_fingerprint "$key" "$account" "$bucket" ;;
  *) echo "scripts/backup/config.sh calculate <your key file> | mode | check" >&2; exit 2 ;;
esac
