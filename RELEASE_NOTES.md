# LifeAdmin ${{ github.ref_name }}

## Changes

<!-- Release notes will be populated from commit messages or manually edited -->

## Downloads

| Platform | File | GPG Signature | Minisign Signature |
|----------|------|---------------|-------------------|
| Linux (AppImage) | `LifeAdmin_<version>_amd64.AppImage` | `.asc` | `.minisig` |
| Linux (deb) | `lifeadmin_<version>_amd64.deb` | `.asc` | `.minisig` |
| Linux (rpm) | `lifeadmin-<version>-1.x86_64.rpm` | `.asc` | `.minisig` |

## Verification

### SHA256 checksums
```bash
sha256sum -c SHA256SUMS.txt
```

### GPG signatures
```bash
# Import the public key first (one-time)
gpg --import lifeadmin-gpg.pub

# Verify each artifact
gpg --verify LifeAdmin_<version>_amd64.AppImage.asc LifeAdmin_<version>_amd64.AppImage
gpg --verify SHA256SUMS.txt.asc SHA256SUMS.txt
```

### Minisign signatures
```bash
# Verify each artifact
minisign -Vm LifeAdmin_<version>_amd64.AppImage -P lifeadmin-minisign.pub -x LifeAdmin_<version>_amd64.AppImage.minisig
minisign -Vm SHA256SUMS.txt -P lifeadmin-minisign.pub -x SHA256SUMS.txt.minisig
```

## Public keys

- GPG: `lifeadmin-gpg.pub` (fingerprint: `XXXX XXXX XXXX XXXX XXXX  XXXX XXXX XXXX XXXX XXXX`)
- Minisign: `lifeadmin-minisign.pub` (key ID: `XXXXXXXXXXXXXXXX`)

Keys are also available at: https://github.com/ASHURA1800/LifeAdmin/security/advisories

## Installation

### AppImage (recommended, runs anywhere)
```bash
chmod +x LifeAdmin_<version>_amd64.AppImage
./LifeAdmin_<version>_amd64.AppImage
```

### Debian/Ubuntu
```bash
sudo dpkg -i lifeadmin_<version>_amd64.deb
# or
sudo apt install ./lifeadmin_<version>_amd64.deb
```

### Fedora/RHEL
```bash
sudo rpm -i lifeadmin-<version>-1.x86_64.rpm
# or
sudo dnf install ./lifeadmin-<version>-1.x86_64.rpm
```

## Auto-update policy

**No automatic updates.** LifeAdmin is a local-first app with no telemetry and no update channel. Users must manually download new releases from GitHub. See [README.md](README.md#auto-update-policy) for details.

## Security

This release includes:
- Argon2id key derivation (configurable, default 600,000 iterations)
- AES-256-GCM encryption for vault and attachments
- Versioned format with downgrade protection
- CSP-hardened WebView
- Signed release artifacts

See [SECURITY.md](SECURITY.md) for the full security model.