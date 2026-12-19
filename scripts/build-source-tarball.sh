#!/bin/sh
# Build the AGPL-3.0 source-offer tarball served at /source (OpenMastery gate 1).
# Usage: scripts/build-source-tarball.sh [out.tar.gz]
set -eu
out="${1:-source.tar.gz}"
prefix="openmastery-source"
tmp="$out.tmp"
trap 'rm -f "$tmp"' EXIT

git archive --format=tar.gz --prefix="$prefix/" -o "$tmp" HEAD
list=$(tar -tzf "$tmp")

fail() { echo "source-tarball: $*" >&2; exit 1; }
echo "$list" | grep -qx "$prefix/LICENSE" || fail "LICENSE missing"
echo "$list" | grep -qx "$prefix/NOTICE" || fail "NOTICE missing"
# No secrets: .env, data/, auth.json (committed .env*.example templates are fine).
bad=$(echo "$list" | grep -E "^$prefix/(\.env(\..*)?|auth\.json)$|^$prefix/data/" | grep -v '\.example$' || true)
[ -z "$bad" ] || fail "secret-like paths in tarball: $bad"
mv "$tmp" "$out"
trap - EXIT
echo "source-tarball: $out ($(git rev-parse --short HEAD), $(wc -l <<EOF
$list
EOF
) entries)"
