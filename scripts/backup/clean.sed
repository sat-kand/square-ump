# Supabase's hosted Postgres marks columns with a private option (pg_attver) that no other Postgres accepts. Left out when a
# backup is restored. The rows themselves (between COPY and \.) are never touched.
/^COPY .* FROM stdin;$/,/^\\\.$/b
/^ALTER TABLE (ONLY )?[^ ]+ ALTER COLUMN [^ ]+ SET \(pg_attver='?[0-9]+'?\);$/d
