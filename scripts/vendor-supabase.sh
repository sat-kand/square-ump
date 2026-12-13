#!/bin/sh
# Rebuilds js/vendor-supabase.js: the Supabase client bundled into one file, served from the app's own site.
# Usage: sh scripts/vendor-supabase.sh 2.120.0   (then test, and update the version in the file's first line)
set -e
V="${1:?give the @supabase/supabase-js version}"
D="$(mktemp -d)"; R="$(pwd)"
cd "$D" && npm init -y >/dev/null && npm install -s "@supabase/supabase-js@$V" esbuild
echo "export { createClient } from '@supabase/supabase-js';" > entry.js
npx esbuild entry.js --bundle --format=esm --minify --platform=browser --target=es2020 --outfile=out.mjs
{ printf '%s\n' "// @supabase/supabase-js $V, bundled into one file so the app loads it from its own site (no outside CDN can change it)." "// MIT License, Copyright (c) 2020 Supabase. Rebuild with: sh scripts/vendor-supabase.sh <version>"; cat out.mjs; } > "$R/js/vendor-supabase.js"
cd "$R/vendor" && npm pkg set "dependencies.@supabase/supabase-js=$V" && npm install --package-lock-only --no-fund -s   # so the security scan checks this version
echo "js/vendor-supabase.js rebuilt with supabase-js $V"
