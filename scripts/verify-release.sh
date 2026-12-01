#!/usr/bin/env bash
# verify-release.sh — verify LifeAdmin release artifacts
#
# Usage:
#   ./scripts/verify-release.sh <version> [artifact-dir]
#
# Example:
#   ./scripts/verify-release.sh v1.0.0 ./downloads
#
# This script:
# 1. Downloads or uses local artifacts for the given version
# 2. Verifies SHA256SUMS.txt
# 3. Verifies GPG signatures (if GPG public key available)
# 4. Verifies minisign signatures (if minisign public key available)
#
# Public keys are expected at:
#   ./lifeadmin-gpg.pub (GPG)
#   ./lifeadmin-minisign.pub (minisign)
# Or set GPG_PUBKEY_PATH / MINISIGN_PUBKEY_PATH environment variables.

set -euo pipefail

VERSION="${1:-}"
ARTIFACT_DIR="${2:-./release-assets}"

if [[ -z "$VERSION" ]]; then
  echo "Usage: $0 <version> [artifact-dir]"
  echo "Example: $0 v1.0.0 ./downloads"
  exit 1
fi

GPG_PUBKEY="${GPG_PUBKEY_PATH:-./lifeadmin-gpg.pub}"
MINISIGN_PUBKEY="${MINISIGN_PUBKEY_PATH:-./lifeadmin-minisign.pub}"

echo "=== LifeAdmin Release Verification for $VERSION ==="
echo "Artifact directory: $ARTIFACT_DIR"
echo

if [[ ! -d "$ARTIFACT_DIR" ]]; then
  echo "Error: Artifact directory $ARTIFACT_DIR does not exist"
  exit 1
fi

cd "$ARTIFACT_DIR"

# Check for required files
for file in SHA256SUMS.txt; do
  if [[ ! -f "$file" ]]; then
    echo "Error: Required file $file not found in $ARTIFACT_DIR"
    exit 1
  fi
done

echo "=== 1. Verifying SHA256 checksums ==="
sha256sum -c SHA256SUMS.txt
echo "✓ All checksums match"
echo

# GPG verification
if [[ -f "$GPG_PUBKEY" ]]; then
  echo "=== 2. Verifying GPG signatures ==="
  gpg --import "$GPG_PUBKEY" 2>/dev/null || true
  for sig in *.asc; do
    if [[ -f "$sig" ]]; then
      artifact="${sig%.asc}"
      if [[ -f "$artifact" ]]; then
        echo "Verifying $sig for $artifact..."
        gpg --batch --verify "$sig" "$artifact"
        echo "✓ $sig verified"
      else
        echo "⚠ Artifact $artifact not found for signature $sig"
      fi
    fi
  done
  echo
else
  echo "=== 2. GPG verification skipped (no public key at $GPG_PUBKEY) ==="
  echo
fi

# Minisign verification
if [[ -f "$MINISIGN_PUBKEY" ]]; then
  echo "=== 3. Verifying minisign signatures ==="
  for sig in *.minisig; do
    if [[ -f "$sig" ]]; then
      artifact="${sig%.minisig}"
      if [[ -f "$artifact" ]]; then
        echo "Verifying $sig for $artifact..."
        minisign -Vm "$artifact" -P "$MINISIGN_PUBKEY" -x "$sig"
        echo "✓ $sig verified"
      else
        echo "⚠ Artifact $artifact not found for signature $sig"
      fi
    fi
  done
  echo
else
  echo "=== 3. Minisign verification skipped (no public key at $MINISIGN_PUBKEY) ==="
  echo
fi

echo "=== All available verifications passed ==="
echo
echo "To install the AppImage:"
echo "  chmod +x LifeAdmin_${VERSION#v}_amd64.AppImage"
echo "  ./LifeAdmin_${VERSION#v}_amd64.AppImage"