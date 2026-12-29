# Reads the state after each migration (files named by number, in order) and says which migration last set each thing.
#   <number> <thing>|<fingerprint>     it is there, and that migration's definition of it still stands
#   <number> gone <thing>              that migration removed it
#   touched <number>: ...              how much each migration set, how much of that still stands, and who replaced the rest
function base(p) { sub(/.*\//, "", p); return p }
FNR == 1 { finish(); now = base(FILENAME); order[++files] = now }
{ i = index($0, "|"); if (i) { k = substr($0, 1, i - 1); v = substr($0, i + 1) } else { i = index($0, ":"); k = "rights " substr($0, 1, i - 1); v = substr($0, i + 1) }
  here[k] = 1
  if (!(k in val) || val[k] != v) { n = (k ~ /^data [0-9]+/) ? substr(k, 6, 4) : now; val[k] = v; by[k] = n; did[n, k] = 1 } }
function finish(   k) { if (!now) return; for (k in val) if (!(k in here)) { delete val[k]; by[k] = now; did[now, k] = 1 }; delete here }
END { finish()
  for (k in by) print by[k] (k in val ? " " k (k ~ /^rights/ ? ":" : "|") val[k] : " gone " k) | "LC_ALL=C sort -k2"
  close("LC_ALL=C sort -k2")
  for (d in did) { split(d, a, SUBSEP); all[a[1]]++; if (by[a[2]] == a[1]) own[a[1]]++; else after[a[1], by[a[2]]] = 1 }
  for (i = 1; i <= files; i++) { m = order[i]; s = ""; for (j = i + 1; j <= files; j++) if ((m, order[j]) in after) s = s " " order[j]
    print "touched " m ": " all[m] + 0 ", standing " own[m] + 0 (s ? ", the rest replaced by" s : "") } }
