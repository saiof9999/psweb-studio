#!/usr/bin/env bash
# Install a local PowerShell 7 for PSWeb into tools/pwsh (Linux only).
set -euo pipefail

VERSION="7.7.1"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/tools/pwsh"

if [ -x "$DEST/pwsh" ]; then
  echo "PowerShell is already in $DEST"
  exit 0
fi

if [ "$(uname -s)" != "Linux" ]; then
  echo "This script is for Linux. On Windows, install PowerShell 7 or use the built-in Windows PowerShell."
  echo "On macOS, run: brew install --cask powershell"
  exit 1
fi

case "$(uname -m)" in
  x86_64|amd64) ASSET="powershell-${VERSION}-linux-x64.tar.gz" ;;
  aarch64|arm64) ASSET="powershell-${VERSION}-linux-arm64.tar.gz" ;;
  *) echo "Unsupported CPU: $(uname -m). Download PowerShell 7 from https://github.com/PowerShell/PowerShell/releases"; exit 1 ;;
esac

URL="https://github.com/PowerShell/PowerShell/releases/download/v${VERSION}/${ASSET}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Downloading PowerShell ${VERSION}..."
curl -fL --retry 2 -o "$TMP/powershell.tar.gz" "$URL"
mkdir -p "$DEST"
tar -xzf "$TMP/powershell.tar.gz" -C "$DEST"
chmod +x "$DEST/pwsh"
echo "Installed PowerShell to $DEST/pwsh"
"$DEST/pwsh" -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
