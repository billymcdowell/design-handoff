#!/bin/sh
# Downloads the PocketBase release pinned in the Dockerfile into backend/pocketbase,
# after checking it against the release's checksums.txt. Used by the API tests
# and for running the backend without Docker.
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$here/.." && pwd)
version=$(sed -n 's/^ARG PB_VERSION=//p' "$root/Dockerfile")
[ -n "$version" ] || { echo "PB_VERSION not found in Dockerfile" >&2; exit 1; }

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "Unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64|amd64) arch=amd64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
esac

if [ -x "$here/pocketbase" ] && "$here/pocketbase" --version | grep -q " $version\$"; then
  echo "PocketBase $version already in $here/pocketbase"
  exit 0
fi

zip="pocketbase_${version}_${os}_${arch}.zip"
base="https://github.com/pocketbase/pocketbase/releases/download/v${version}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

curl -fsSL "$base/$zip" -o "$tmp/$zip"
curl -fsSL "$base/checksums.txt" -o "$tmp/checksums.txt"
expected=$(grep " $zip\$" "$tmp/checksums.txt" | cut -d' ' -f1)
if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$tmp/$zip" | cut -d' ' -f1)
else
  actual=$(shasum -a 256 "$tmp/$zip" | cut -d' ' -f1)
fi
[ -n "$expected" ] && [ "$expected" = "$actual" ] || { echo "Checksum mismatch for $zip" >&2; exit 1; }

if command -v unzip >/dev/null 2>&1; then
  unzip -q -o "$tmp/$zip" pocketbase -d "$tmp/out"
else
  python3 -I -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extract("pocketbase", sys.argv[2])' "$tmp/$zip" "$tmp/out"
fi
mv "$tmp/out/pocketbase" "$here/pocketbase"
chmod +x "$here/pocketbase"
echo "PocketBase $version installed in $here/pocketbase"
