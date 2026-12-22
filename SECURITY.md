# Security policy

LifeAdmin stores identity documents, bills, warranties and private vault
records on the user's own device. It has no application server and no
telemetry; account sign-in uses Supabase Auth, while records stay local. The
realistic threats are local and client-side.

## Reporting a vulnerability

Use GitHub's private reporting: **Security → Advisories → Report a
vulnerability** on this repository. If that is unavailable, open an issue that
says only that you have a security report and how to reach you; do not describe
the flaw publicly.

Please include the version, the platform (browser, PWA, Linux/Windows/macOS desktop), reproduction steps and the impact you believe it has. A proof of
concept is welcome, but never attach a real backup file, real documents or a
passphrase. Redact everything personal.

This is a single-maintainer project: reports are handled on a best-effort basis,
normally within a week, with no bug bounty. You will be credited in the fix
unless you ask not to be.

## In scope

- Cross-site scripting or markup execution through uploads, OCR text, record
  fields, search, or backup import.
- Bypasses of the file-type allowlist, the 25 MiB upload limit or the 128 MiB
  backup limit.
- Reading vault rows, attachments or backup payloads without the passphrase, or
  plaintext left behind after enabling encryption, re-keying or an interrupted
  migration.
- Reading the device's post-quantum identity out of local storage without the vault
  passphrase while encryption is on, or the panel creating a replacement identity
  over a locked one.
- Forging, decrypting or downgrading a post-quantum transfer bundle: a bundle must
  open only for the device key it was addressed to, and its Ed25519 + ML-DSA-65
  signature must fail after any edit to the ciphertext, sender, context, version
  or algorithm names.
- Backup import that writes outside the intended stores, corrupts the database,
  pollutes prototypes, follows links to missing records, or leaves a partial
  restore after a failure.
- Content-Security-Policy gaps in the production build or the Tauri shell that
  allow remote code, framed documents or object embedding.
- Service-worker behaviour that serves stale or foreign content, or leaks one
  origin's data to another.
- Path traversal or arbitrary file write through the desktop file dialogs.

## Out of scope

- An attacker who already has your unlocked device, your OS account or your
  passphrase. Encryption protects data at rest, not a compromised session.
- Loss of data because a passphrase was forgotten: there is no recovery key by
  design, and the app says so.
- Denial of service by filling your own disk, or by importing a file you chose.
- Vulnerabilities in Chromium, WebKitGTK, Tesseract, pdf.js or Tauri itself:
  report those upstream, though a note here is welcome if LifeAdmin needs to
  mitigate.
- Missing hardening headers on a static host you configured yourself, when the
  built app already carries its own policy.

## Design constraints that reports are judged against

- Data leaves the device only through a backup the user exports.
- Backups, uploads and OCR output are untrusted input and are validated before
  use; decryption is never treated as proof of authenticity.
- Attachments are stored as opaque blobs and rendered by type: images in an
  `<img>`, PDFs painted to a canvas with pdf.js, never in an iframe.
- The production build injects a Content-Security-Policy that forbids inline
  script, frames, objects, base changes and form submissions.
- Restores run in a single IndexedDB transaction so a failure rolls back.
- A transfer bundle is decrypted only after its hybrid signature verifies, and the
  plaintext is then validated exactly like a backup. A valid signature proves the
  sending key, not the sending person: fingerprints are compared out of band.
- This device's post-quantum identity is stored sealed with the vault key whenever
  vault encryption is on, and it is re-sealed on every key change (enable, change
  passphrase, KDF upgrade, disable). A sealed row that cannot be opened is left
  untouched rather than overwritten, so a locked vault never costs the key that
  earlier bundles were encrypted to.

## Supported versions

The latest published release is the only supported version. Older versions are not supported. Fixes are released in new versions.
