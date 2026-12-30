# Backup locked to the owner's key and storage, and a Settings save fix

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Settings**: a window left open for a while no longer writes its old values back over newer ones. Only what was changed in that window is saved.
- **Nightly backup**: it is made only when the key that locks it, the storage account and the bucket are the ones the owner approved. If one differs, no backup is made and the monitor emails the owner.

## What was asked, and how we know it works
The backup check was agreed with the owner as part of keeping production in the owner's hands. The owner worked the fingerprint out from the key that opens backups, on their own computer. Tests cover a wrong, missing or malformed value (SR-30). It is proved after the merge by one backup run by hand, downloaded and opened.
The Settings fix has a test that fails without it (U12).

## Agreed rules that change, and what was assumed
No permission changes.

## Privacy and customer data
No customer data is read, changed or deleted. No new personal detail is kept.

## Speed and running cost
No new page reads, service or cost.

## Known limits and open risks
- The fingerprint has been checked against the owner's key, but no backup has run with the new settings yet. Until one does, treat the next backup as unproved.
- Two changes to the same list in Settings, such as office bearers, still keep the later one.

## Try by hand
On staging, as an admin: open Settings in two windows, change the contact name in one and save, then change something else in the other and save. Both changes stay.

## Settings to change by hand
None before the merge: the four `BACKUP_PROD_…` secrets are already in the environment `production-backup`. After the merge, run the backup by hand (main, production), open the stored file, and only then remove the three old `BACKUP_…` variables.

## Way back
No SQL. Cloudflare rollback puts the app back. For the backup, a release without `approved-config.sha256` uses the three old variables again, which are kept until a backup has passed the new way.
