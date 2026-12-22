#!/usr/bin/env bash
# The lock (age), on GitHub's machines: this exact file from its maker. The version Ubuntu has is too old for today's keys (age1pq1…).
set -euo pipefail
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
curl -fsSL --retry 3 -o "$t/age.tgz" https://github.com/FiloSottile/age/releases/download/v1.3.1/age-v1.3.1-linux-amd64.tar.gz
echo "bdc69c09cbdd6cf8b1f333d372a1f58247b3a33146406333e30c0f26e8f51377  $t/age.tgz" | sha256sum --check --quiet
tar -C "$t" -xzf "$t/age.tgz"
sudo install -m 755 "$t/age/age" "$t/age/age-keygen" /usr/local/bin/
