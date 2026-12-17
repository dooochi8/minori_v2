#!/bin/sh
set -eu

configuration="$1"
config="$2"

[ "$configuration" = "Release" ] || exit 0
grep -q '"server"' "$config" || exit 0

allowed='^[[:space:]]*"url": "https://minori-v2-dev\.[a-z0-9]([a-z0-9-]*[a-z0-9])?\.workers\.dev"[[:space:]]*$'
if [ "$(grep -c '"url"' "$config")" -eq 1 ] && grep -Eq "$allowed" "$config" && ! grep -q '"cleartext"' "$config"; then
  echo "note: Release build loads the development worker. Upload it as TestFlight Internal Only." >&2
  exit 0
fi

echo "error: capacitor.config.json names a server other than the development worker. Run pnpm ios:sync or pnpm ios:sync:testflight before a Release build." >&2
exit 1
