#!/usr/bin/env bash
# Is this Mac account set up as docs/PRODUCTION-ACCESS.md says? It looks at names of files, accounts and settings only: it opens
# no key, backup or password, prints none, and changes nothing.
#   scripts/access/check-mac.sh development     in the account Claude works in
#   scripts/access/check-mac.sh owner           in your own account
set -uo pipefail
who=${1:-}; users=${USERS:-/Users}; bad=0
ok() { echo "ok       $*"; }
no() { echo "NOT YET  $*"; bad=1; }
know() { echo "look     $*"; }
have() { command -v "$1" >/dev/null 2>&1; }
found() { find "$1" -maxdepth "$2" \( -name Library -o -name node_modules \) -prune -o \( "${@:3}" \) -print 2>/dev/null | sed "s#^$HOME#~#" | head -5; }
secrets() { found "$HOME" 4 -name '*.tar.age' -o -name 'age-key*' -o -name '*.agekey' -o -name '.square-ump-restore' -o -name 'backup-opened' -o -name 'opened-backup'; }

case "$who" in
development)
  if id -Gn | tr ' ' '\n' | grep -qx admin; then no "This account is an administrator: make it Standard"; else ok "A Standard account"; fi
  for d in "$users"/*; do [ -d "$d" ] && [ "$d" != "$HOME" ] && [ "$(basename "$d")" != Shared ] || continue
    if ls "$d" >/dev/null 2>&1; then no "The files of $(basename "$d") can be listed from here: run chmod 700 ~ in that account"; else ok "The files of $(basename "$d") are closed"; fi; done
  shared=$(found "$users/Shared" 3 -name '*.tar.age' -o -name 'age-key*'); if [ -n "$shared" ]; then no "Backup files in the shared folder: $shared"; else ok "No backup files in the shared folder"; fi
  s=$(secrets); if [ -n "$s" ]; then no "Backups or keys here: $s"; else ok "No backups or keys here"; fi
  as=$(ssh -o BatchMode=yes -o ConnectTimeout=8 -T git@github.com 2>&1 | sed -n 's/^Hi \([^!]*\)!.*/\1/p')
  case "$as" in oxleytech-dev) ok "Git reaches GitHub as oxleytech-dev" ;; '') no "Git does not reach GitHub with an SSH key yet" ;; *) no "Git reaches GitHub as $as" ;; esac
  if have gh && gh auth status >/dev/null 2>&1; then no "The GitHub tool (gh) is signed in here. Its token can also replace secrets and switch workflows off: gh auth logout"; else ok "gh is not signed in, so this account can push and nothing else"; fi
  a=$(have security && security find-internet-password -s github.com 2>/dev/null | sed -n 's/.*"acct"<blob>="\(.*\)"/\1/p'); if [ -n "${a:-}" ]; then no "A GitHub sign-in is in this Keychain ($a)"; else ok "No GitHub sign-in in this Keychain"; fi
  v=$(env | cut -d= -f1 | grep -E '^(SUPABASE_(ACCESS_TOKEN|DB_PASSWORD|SERVICE_ROLE_KEY)|CLOUDFLARE_|CF_API|AWS_|GH_TOKEN|GITHUB_TOKEN|BACKUP_|TARGET_URL|RESEND_)' | tr '\n' ' '); if [ -n "$v" ]; then no "Keys in this account's settings: $v"; else ok "No keys in this account's settings"; fi
  for f in .supabase/access-token .wrangler .aws/credentials .config/rclone/rclone.conf Library/Preferences/.wrangler; do [ ! -e "$HOME/$f" ] || no "A service is signed in here: ~/$f"; done
  know "By eye: Chrome and the Claude app here are signed in to staging and oxleytech-dev only" ;;
owner)
  if have fdesetup; then if fdesetup status 2>/dev/null | grep -q 'FileVault is On'; then ok "FileVault is on"; else no "FileVault is off: System Settings, Privacy & Security"; fi; fi
  m=$(stat -c %a "$HOME" 2>/dev/null || stat -f %Lp "$HOME"); if [ "$m" = 700 ]; then ok "Your files are closed to other accounts"; else no "Other accounts can look into your files (now $m): chmod 700 ~"; fi
  x=$(grep -rlE '"name": *"Claude' "$HOME/Library/Application Support/Google/Chrome" --include=manifest.json 2>/dev/null | head -1); if [ -n "$x" ]; then no "The Claude extension is still in Chrome"; else ok "No Claude extension in Chrome"; fi
  if [ -d "$HOME/Library/Application Support/Claude" ]; then no "The Claude app has been used in this account: sign out, take its folders off, then move that folder to the Trash"; else ok "No Claude app data"; fi
  if have gh && gh auth status >/dev/null 2>&1; then know "gh is signed in as you. Fine for check-github.mjs; then gh auth logout"; else ok "gh is not signed in"; fi
  s=$(secrets); if [ -n "$s" ]; then no "Backups or keys on this disk: $s"; else ok "No backups or keys lying about"; fi
  [ ! -d "$HOME/.codex" ] || know "~/.codex: another AI tool has been used in this account" ;;
*) echo "scripts/access/check-mac.sh development | owner" >&2; exit 2 ;;
esac
exit $bad
