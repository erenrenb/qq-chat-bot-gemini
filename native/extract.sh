#!/usr/bin/env bash
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
line=$(awk '/^__ARCHIVE_BELOW__$/ { print NR+1; exit }' "$0")
tail -n +"$line" "$0" | tar -xzf - -C "$root"
if [ ! -d "$root/patches" ] && [ -f "$root/native/update-image-provider.sh" ]; then
  bash "$root/native/update-image-provider.sh" "$@"
  exit 0
fi
if [ "${1-}" = --check ]; then
  for script in "$root"/native/*.sh; do bash -n "$script"; done
  test -s "$root/templates/qq-access-config.json"
  test -s "$root/patches/dsh-qq-access/index.mjs"
  test -s "$root/patches/dsh-qq-access/lib/minimax-image.mjs"
  test -s "$root/templates/dsh-douyin-life.tgz"
  echo 'Gemini QQ package is readable.'
  exit 0
fi
bash "$root/native/install.sh" "$@"
exit 0
__ARCHIVE_BELOW__
