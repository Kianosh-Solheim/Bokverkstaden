#!/usr/bin/env bash
# Hentar Typst-programmet som Bokverkstaden brukar til å setje boka.
# Bruk: scripts/fetch-typst.sh [target]   (t.d. aarch64-apple-darwin)
set -euo pipefail

VERSION="${TYPST_VERSION:-v0.15.1}"
TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) TARGET=aarch64-apple-darwin ;;
    Darwin-x86_64) TARGET=x86_64-apple-darwin ;;
    Linux-x86_64) TARGET=x86_64-unknown-linux-musl ;;
    Linux-aarch64) TARGET=aarch64-unknown-linux-musl ;;
    *) echo "Ukjend plattform" >&2; exit 1 ;;
  esac
fi

DIR="$(cd "$(dirname "$0")/.." && pwd)/vendor/typst"
mkdir -p "$DIR"
TMP="$(mktemp -d)"
URL="https://github.com/typst/typst/releases/download/${VERSION}/typst-${TARGET}.tar.xz"
echo "Hentar $URL"
curl -fsSL "$URL" -o "$TMP/typst.tar.xz"
tar -xJf "$TMP/typst.tar.xz" -C "$TMP"
cp "$TMP/typst-${TARGET}/typst" "$DIR/typst"
cp "$TMP/typst-${TARGET}/LICENSE" "$DIR/LICENSE" 2>/dev/null || true
chmod +x "$DIR/typst"
rm -rf "$TMP"
"$DIR/typst" --version || true
