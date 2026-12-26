#!/bin/bash
# Fallback poll: deploy the newest standalone-<sha> release (max created_at)
# from the GitHub releases API. Used alongside the ntfy push receiver;
# openmastery-deploy serializes with flock and is idempotent.
# Installed on the VPS at /usr/local/bin/openmastery-autodeploy.
set -euo pipefail
BASE=/srv/openmastery
# Cache-bust the API call: a cached list that misses the just-published
# release once picked an older one and downgraded current.
json="$(curl -fsSL -m 25 -H "User-Agent: openmastery-autodeploy" \
  -H "Cache-Control: no-cache" \
  "https://api.github.com/repos/Open-System-Lab/openmastery/releases?per_page=30&nocache=$(date +%s)")"
sha="$(printf '%s' "$json" | jq -r '
  [.[] | select(.draft == false) | select(.tag_name | test("^standalone-[0-9a-f]{7}$"))
       | {t: .created_at, s: (.tag_name | sub("^standalone-"; ""))}]
  | sort_by(.t) | last | .s // empty')"
case "$sha" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;
  *) echo "unexpected latest release from api: $sha"; exit 1 ;;
esac
cur="$(readlink "$BASE/current" || true)"
if [ "$cur" = "$BASE/releases/$sha" ]; then
  exit 0
fi
cursha="${cur##*/}"
cur_created="$(printf '%s' "$json" | jq -r --arg t "standalone-$cursha" '[.[]|select(.tag_name==$t)|.created_at]|first // empty')"
cand_created="$(printf '%s' "$json" | jq -r --arg t "standalone-$sha" '[.[]|select(.tag_name==$t)|.created_at]|first // empty')"
if [ -n "$cur_created" ] && [ -n "$cand_created" ] && [ "$cur_created" \> "$cand_created" ]; then
  echo "skip $sha (older than current $cursha)"
  exit 0
fi
# Never downgrade even when the current tag is missing from a stale list:
# a genuinely newer release was created after the current release was
# unpacked/deployed (symlink target directory mtime).
cand_ts="$(date -u -d "${cand_created:-1970-01-01T00:00:00Z}" +%s 2>/dev/null || echo 0)"
cur_ts="$(stat -Lc %Y "$BASE/current" 2>/dev/null || echo 0)"
if [ "$cand_ts" -lt "$cur_ts" ]; then
  echo "skip $sha (created before current $cursha was deployed)"
  exit 0
fi
echo "$(date -u +%FT%TZ) deploying $sha (was ${cur##*/})"
/usr/local/bin/openmastery-deploy "$sha"
