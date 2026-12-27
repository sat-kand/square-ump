#!/usr/bin/env bash
# One backup: copies the database and the logos, proves the copy can be restored and is complete, locks it, stores it,
# checks what was stored, and only then removes copies older than KEEP_DAYS. Run by .github/workflows/backup.yml.
#   SOURCE_DB (connection, no password) SOURCE_PASSWORD  PUBLIC_KEY (age, "age1…": it can only lock)
#   STORE=no: everything but storing it, so no bucket and no keys to one are needed (staging, to try a change)
#   PLACE (folder in the bucket)  BUCKET  R2_ENDPOINT  AWS_ACCESS_KEY_ID  AWS_SECRET_ACCESS_KEY  LOGO_SITE
source "$(dirname "$0")/lib.sh"
: "${SOURCE_DB:?}" "${SOURCE_PASSWORD:?}" "${PUBLIC_KEY:?}" "${LOGO_SITE:?}"
STORE=${STORE:-yes}; case "$STORE" in yes) : "${PLACE:?}" "${BUCKET:?}" "${R2_ENDPOINT:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}";; no) ;; *) stop "STORE is yes or no";; esac
KEEP_DAYS=${KEEP_DAYS:-30}
[[ $PUBLIC_KEY == age1* ]] || stop "the public key must start with age1 (the key that starts AGE-SECRET-KEY must never be put on GitHub)"
export AWS_DEFAULT_REGION=auto AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
umask 077
work=$(mktemp -d); mkdir -p "$work/b/logos"
trap 'drop_db "$CHECK_DB"; rm -rf "$work"' EXIT
r2() { aws --endpoint-url "$R2_ENDPOINT" "$@"; }

say "Starting a temporary database"
start_db "$CHECK_DB"
# Supabase's certificate authority: SOURCE_DB names it, so only the real database is answered (a public certificate).
docker cp -q "$here/supabase-ca.crt" "$CHECK_DB:/tmp/supabase-ca.crt"
src() { docker exec -i -e PGPASSWORD="$SOURCE_PASSWORD" "$CHECK_DB" "$@"; }

# Everything below reads one frozen moment, even if someone saves while it runs.
say "Reading the database"
coproc LIVE { src psql "$SOURCE_DB" -XqAt -v ON_ERROR_STOP=1 2>"$work/live.err"; }
live_pid=$LIVE_PID; exec {live_in}>&"${LIVE[1]}" {live_out}<&"${LIVE[0]}"
ask() { # <sql on stdin> -> answer
  local line; { cat; printf '\n\\echo ~end~\n'; } >&"$live_in" 2>/dev/null || true
  while IFS= read -r -u "$live_out" line; do [ "$line" = '~end~' ] && return 0; printf '%s\n' "$line"; done
  safe_errors "$work/live.err"; return 1
}
echo "begin isolation level repeatable read read only; select pg_export_snapshot();" | ask > "$work/snapshot" || stop "could not read the database (is the password right?)"
snapshot=$(tail -1 "$work/snapshot")
dump() { src pg_dump "$SOURCE_DB" --snapshot="$snapshot" -Fc --no-owner "$@" 2>"$work/dump.err" || { safe_errors "$work/dump.err"; stop "could not copy the database"; }; }
dump -n public > "$work/b/public.dump"
dump -t auth.users -t auth.identities > "$work/b/auth.dump"
ask < "$here/fingerprint.sql" > "$work/b/fingerprint.txt" || stop "could not list what the database holds"
[ "$(grep -c '^table public\.' "$work/b/fingerprint.txt")" -ge 10 ] || stop "far fewer tables than expected"
echo "select name from storage.objects where bucket_id = 'association-logos' order by name;" | ask > "$work/logos.txt" || stop "could not list the logos"
size=$(echo "select pg_size_pretty(sum(pg_table_size(oid))) from pg_class where relkind = 'r' and relnamespace in ('public'::regnamespace, 'auth'::regnamespace);" | ask | tail -1)      # what a night downloads, at most
echo "\\q" >&"$live_in"; exec {live_in}>&- {live_out}<&-; wait "$live_pid" || true

odd=0; missed=0
while IFS= read -r name; do
  [ -n "$name" ] || continue
  # One odd file never stops the database from being backed up.
  if ! [[ $name =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)+$ && $name != *..* ]]; then odd=$((odd + 1)); continue; fi
  { mkdir -p "$work/b/logos/$(dirname "$name")" && curl -fsS --retry 3 -o "$work/b/logos/$name" "$LOGO_SITE/$name"; } || missed=$((missed + 1))
done < "$work/logos.txt"
say "Copied $(grep -c '^table ' "$work/b/fingerprint.txt") tables and $(grep -c . "$work/logos.txt" || true) logos (tables: $size)"

say "Restoring the copy to prove it works"
CHECK_DB=$CHECK_DB bash "$here/restore.sh" "$work/b"
in_db "$CHECK_DB" supabase_admin < "$here/fingerprint.sql" > "$work/restored.txt" 2>"$work/check.err" || { safe_errors "$work/check.err"; stop "could not read the restored copy"; }
if ! diff "$work/b/fingerprint.txt" "$work/restored.txt" > "$work/diff"; then
  sed -nE 's/^[<>] ([^|]*).*/  differs: \1/p' "$work/diff" | sort -u | head -20 >&2
  stop "the restored copy is not the same as the live database"
fi
say "Every table, row, rule and function matches"

file="$(TZ=Australia/Sydney date +%Y-%m-%d-%H%M).tar.age"
tar -C "$work/b" -cf - . | age -r "$PUBLIC_KEY" -o "$work/$file"
if [ "$STORE" = no ]; then say "Locked, $(du -h "$work/$file" | cut -f1), and not stored: this was a trial"; [ "$missed" -eq 0 ] || stop "$missed logo(s) could not be copied"; exit 0; fi
r2 s3 cp --only-show-errors "$work/$file" "s3://$BUCKET/$PLACE/$file"
r2 s3 cp --only-show-errors "s3://$BUCKET/$PLACE/$file" "$work/again"
cmp -s "$work/$file" "$work/again" || stop "what was stored is not what was sent"
say "Stored $PLACE/$file, locked, $(du -h "$work/$file" | cut -f1)"

# Only after a good new copy. If backups ever stop, the old ones stay.
oldest=$(TZ=Australia/Sydney date -d "$KEEP_DAYS days ago" +%Y-%m-%d); gone=0; kept=0
while IFS= read -r name; do
  [[ $name =~ ^([0-9]{4}-[0-9]{2}-[0-9]{2})-[0-9]{4}\.tar\.age$ ]] || continue
  if [[ ${BASH_REMATCH[1]} < $oldest ]]; then r2 s3 rm --only-show-errors "s3://$BUCKET/$PLACE/$name"; gone=$((gone + 1)); else kept=$((kept + 1)); fi
done < <(r2 s3 ls "s3://$BUCKET/$PLACE/" | awk '{print $4}')
say "Done: $kept kept, $gone older than $KEEP_DAYS days removed"
[ "$odd" -eq 0 ] || say "Warning: $odd logo file(s) with an unexpected name were left out"
# The backup above is stored either way; a logo that should have copied and did not still fails the run, so GitHub emails.
[ "$missed" -eq 0 ] || stop "$missed logo(s) could not be copied (the database backup was stored)"
