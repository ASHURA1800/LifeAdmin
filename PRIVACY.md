# Privacy Policy

LifeAdmin is an offline-first personal organiser. This document describes, plainly, what data the
application handles and where it goes. It describes the current app behaviour; if the behaviour ever changes, this file will change with it.

## Summary

- **No analytics, telemetry, advertising or remote logging.** The app does not phone home.
- **Your records stay on your device** in the application's local storage unless *you* export them
  or explicitly enable an opt-in sync destination.
- **On-device processing.** AI classification, entity extraction and search run locally, either in
  the WebView or in the native Rust process. No document text is uploaded for analysis.
- **Zero-knowledge by design.** Vault records and backups are encrypted on your device with a key
  derived from your passphrase. The developers never hold that key.

## What is stored, and where

LifeAdmin keeps its data in the platform's application storage for its own origin (for example the
Tauri WebView data directory on desktop, or browser storage when run as a web app):

- documents, reminders, bills, subscriptions, warranties, vault records and attachments;
- app settings such as display name, currency and notification preferences;
- security metadata such as KDF parameters, salts and a passphrase verifier (never the passphrase
  itself);
- the local post-quantum identity (a hybrid key pair) used for encrypted device-to-device transfer.

Nothing in the list above is transmitted anywhere by default.

## Encryption

- When the vault passphrase is enabled, data is encrypted at rest with keys derived using
  PBKDF2-SHA256 (Web Crypto) or Argon2id (native path) and AEAD ciphers (AES-256-GCM or
  ChaCha20-Poly1305).
- Backups are encrypted envelopes. The passphrase to open them is known only to you; losing it
  means the backup cannot be recovered.
- Cross-device bundles use hybrid post-quantum cryptography: X25519 + ML-KEM-768 for key
  encapsulation, Ed25519 + ML-DSA-65 for signatures, HKDF-SHA256 for key derivation, and
  AES-256-GCM for the payload. A bundle opens only for the device identity it was addressed to.

## AI features

The AI engine runs in two layers:

- **Layer 0** — regex, statistics and fuzzy matching, always available and entirely local.
- **Layer 1** — an optional small transformer model loaded from local files (or bundled resources)
  and executed with Candle inside the native process.

All inference is performed on your device. Document text is not sent to any server for
classification, entity extraction, embeddings or search.

## Google Drive sync (opt-in)

Google Drive sync is **off by default** and only runs after you explicitly connect an account.

- The app uses OAuth 2.0 with the `drive.file` scope, which grants access only to files the app
  itself creates — not to the rest of your Drive.
- Only an already-encrypted backup blob is uploaded. The bytes stored in Drive are ciphertext; the
  app never uploads plaintext records.
- OAuth tokens are stored in the app's local data directory, in the same trust boundary as the
  encrypted local store. You can disconnect at any time, which removes the stored tokens and sync
  metadata.

No other network destinations are contacted for your data. Release and dependency checks are
separate, explicit actions, not background telemetry.

## What the app does not do

- It does not upload your records or create a profile of your app activity. Account sign-in uses Supabase Auth.
- It does not collect crash reports, usage metrics or device identifiers.
- It does not execute uploaded files.
- It does not pay, cancel or change anything on your behalf.

## Your control

- Export a backup at any time from Settings.
- Delete all local data from Settings ("Delete all data").
- Disconnect Google Drive from Settings at any time.
- Run the app fully offline; AI Layer 0 and all record management keep working.

## Contact

Privacy questions and feedback can go through GitHub Issues. The in-app **Settings → Beta and feedback** section can copy a diagnostics template that contains no personal record data.

## Changes

Because the app is local-first, there is no server-side data to migrate. If a future version adds a
feature that sends data off-device, it will be opt-in, documented here first, and off unless you
enable it.
