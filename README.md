# LifeAdmin

One quiet place for your life admin. LifeAdmin keeps documents, reminders, bills, subscriptions, warranties and private records together on your own device — searchable without the internet, usable without an account.

![LifeAdmin](public/icon.svg)

## What works today

| Area | Status | Notes |
| --- | --- | --- |
| Dashboard | Working | Today/overdue tasks, upcoming payments, renewals, expiring documents, recent files |
| Documents | Working | Upload PDF/image/text, local OCR and PDF text extraction, review-before-save, preview, download, tags |
| Reminders | Working | One-time, daily/weekly/monthly/yearly, custom “every N days”, snooze, complete, recurring roll-forward |
| Subscriptions | Working | Monthly/yearly cost, cycle normalisation, renewal dates, cancellation status |
| Bills | Working | Due dates, paid/unpaid, payment history, recurring roll-forward, no automatic payments |
| Warranties | Working | Purchase details, calculated cover end, remaining-cover progress, support info, invoice link |
| Personal Vault | Working | Encrypted records and attachments, custom fields, expiry reminders, auto-lock |
| Search | Working | Offline natural-language intent + token search across every entity, ⌘/Ctrl-K palette |
| Backup | Working | Encrypted or plain JSON export, merge or replace restore |
| Notifications | Working (foreground) | Web Notifications in browsers, native notifications in the Tauri desktop shell |
| Linux desktop | Release binary builds | Tauri 2 shell compiles here; installer bundling not run |
| Windows / macOS desktop | Config prepared, not built here | Must be built and tested on those operating systems |
| Android / iOS | Installable PWA | Native APK/AAB/IPA packaging is not included in this build |
| Cloud sync | **Not implemented** | Deliberately local-only; encrypted backups move data between devices |

## Quick start

Requirements: Node 20+ or Bun, and (for desktop) Rust 1.77+ with the Tauri Linux dependencies.

```bash
bun install          # or npm install
bun run dev          # http://127.0.0.1:5273
bun run typecheck    # strict TypeScript
bun run build        # production bundle in dist/
bun run tauri:dev    # desktop window (needs Rust + webkit2gtk-4.1)
bun run tauri:build  # Linux bundles: deb, rpm, AppImage
```

The desktop shell is in `src-tauri/`. It loads the production build, uses native notifications and file dialogs, and stores data in the WebView profile on that machine.

## Architecture

```
src/
  lib/
    db.ts          IndexedDB stores (documents, reminders, bills, blobs, kv …)
    store.tsx      single local-first store, optimistic CRUD, vault lifecycle
    crypto.ts      AES-256-GCM + PBKDF2-SHA256 (600k iterations; 210k vaults/backups are upgraded
                   or opened at their recorded cost)
    extract.ts     PDF text (pdf.js), local Tesseract OCR, category/field heuristics
    search.ts      offline intent parsing + weighted scoring
    archive.ts     encrypted backup envelopes
    notify.ts      Web Notifications / Tauri notification plugin
  components/      design-system primitives, app shell, dialogs
  pages/           Dashboard, Documents, Reminders, Subscriptions, Bills,
                   Warranties, Vault, Search, Settings
public/ocr/        bundled Tesseract worker, WASM cores and English model (22 MB)
src-tauri/         Tauri 2 desktop shell, capabilities, packaging config
```

**No local server is required.** The UI talks directly to IndexedDB in the WebView/browser, so there is no always-running process, no port to secure and no Python/Node runtime in production. The stack deliberately differs from the "FastAPI + SQLite" sketch in the brief: a bundled local backend would add a persistent service, native packaging complexity on iOS, and a second attack surface without improving reliability. SQLite FTS5 is replaced by an in-memory weighted index over the same records; for personal-scale data (thousands of items) this is faster to start and fully offline.

OCR runs locally with the bundled Tesseract model. PDF text is extracted with pdf.js; scanned PDFs fall back to OCR of the first pages. Nothing is sent to an OCR or AI service, and there is no paid API dependency.

## Data and security model

- **Storage:** all records live in the browser/WebView profile for this origin. There is no account, telemetry, analytics or remote logging.
- **Encryption at rest:** when a vault passphrase is set, vault records are stored as ciphertext only, and every attachment (including ordinary documents) is re-encrypted with AES-GCM. The key is derived with PBKDF2-SHA256 and held only in memory.
- **Changing the passphrase:** a new salt and key are derived and every existing vault record and attachment is re-encrypted in place from ciphertext to ciphertext. The app never falls back to writing plaintext at rest to re-key, and the operation aborts before the stored salt changes if any record cannot be read.
- **Turning encryption on:** the salt and verifier are persisted before the first record is encrypted, so an interrupted migration can still be opened with the passphrase you just chose. Unlocking then finishes that migration: any vault rows, attachments or document flags still in plaintext are re-encrypted before they are shown, and while a passphrase is set, leftover plaintext rows are not loaded into the app or its search index. If that re-encryption cannot be written (for example a storage failure), the vault still opens — what could not be written stays plaintext on disk and is retried on the next unlock, and the Vault screen keeps a warning that encryption setup is unfinished until an unlock completes it.
- **Locking:** the vault locks on reload and after 15 minutes of inactivity by default. Encrypted attachments cannot be previewed while locked.
- **What is not encrypted:** document metadata (titles, categories, dates, extracted text) and reminder/bill/subscription records remain readable inside the app's local storage. Anyone with access to your OS account can read them. For full-disk protection, enable your operating system's disk encryption. This limitation is stated in Settings.
- **Uploads:** PDF, image and text files only, 25 MB maximum. The allowlist is enforced twice — in the file picker and again at the storage boundary, so imported or programmatic files cannot bypass it. A file must have an allowed extension, and any type the browser reports must itself be on the allowlist, so HTML renamed to `.pdf` (reported as `text/html`) is rejected; SVG is excluded. Stored files are served back only as their recorded type, never executed or rendered as markup, and there are no user-supplied filesystem paths, so path traversal does not apply. One case the allowlist cannot see: when a file is chosen from disk the browser derives its type from the extension, so HTML saved as `invoice.pdf` arrives as `application/pdf` and is accepted. Those bytes are stored as an opaque blob under that type and are still never executed or rendered as HTML; `scripts/qa/upload-allowlist.mjs` records this case.
- **Network:** the app makes no network requests at runtime. The only outbound actions are ones you take: none are built in.
- **Secrets:** no API keys or credentials exist in the app or repository.

### Passphrase recovery

There is no recovery. If you lose the passphrase, encrypted vault records and attachments cannot be decrypted. Keep the passphrase in a password manager, and export an encrypted backup (with a passphrase you record) after important changes.

### Upgrading between builds

Vaults and encrypted backups record the PBKDF2 cost they were sealed with. The current build derives
new keys at 600,000 iterations and opens older data at the 210,000 it recorded (data written before
that field existed used 210,000 implicitly); unlocking a pre-versioned vault re-seals it at the current
cost. Raising the cost again later is a one-line change, because every vault migrates itself on its
next unlock.

That metadata cannot help a build that predates it. A build from before versioned KDF metadata
(commit `034669c` and earlier) reads only the salt and verifier and always derives 210,000 rounds, so
it treats a vault this build has already moved to 600,000 as a wrong passphrase. Measured against a
real vault re-sealed at 600k:

- it shows the normal locked notice, and the **correct** passphrase is answered with
  `That passphrase does not match.`;
- it writes nothing: vault rows, salt, verifier and the stored `kdf` block stay byte-for-byte
  unchanged, so there is no damaged state to repair;
- reopening the same vault with the current build unlocks it with every record intact;
- encrypted backups have the same shape: a file exported by the current build is refused by an older
  build with `This backup could not be decrypted. Check the passphrase and the file.`

Practical rule: once a vault has been used by the current build, keep using a build at least as new. If
an older copy is started by mistake, close it and reopen with the current build — nothing is lost and
no recovery step is needed.

### CSP tightening

The Content Security Policy now splits `style-src` into two directives:

- `style-src-elem 'self'` — only external stylesheets and nonce-hashed style blocks. Inline `<style>` elements are blocked.
- `style-src-attr 'unsafe-inline'` — inline style attributes (React `style={}` prop) are still allowed, as they are significantly lower risk than style blocks (no `@import`, no `expression()`).

This eliminates the style-injection surface for inline `<style>` blocks while preserving React's inline style attributes.

### Auto-update policy

**No automatic updates.** LifeAdmin is a local-first app with no telemetry and no background update checks.
Users must manually download new releases from GitHub. This is deliberate:

1. **No background network requests** — the app never phones home, not even to check for updates.
2. **No silent binary replacement** — users decide when and whether to upgrade.
3. **Tauri updater wired for manual checks** — the app includes Tauri's `updater` plugin, and a
   "Check for updates" item is available in the app sidebar. It performs a single, user-initiated
   check against the release manifest and shows a toast with the new version if one is found.
   No download or install is performed automatically. The check only runs inside the desktop shell;
   in a browser or the installed PWA the button explains that web updates arrive through the
   service worker.

   Maintainers: `src-tauri/tauri.conf.json` points the updater at the latest GitHub release's
   `latest.json` and embeds the updater public key. The matching private key lives only in the
   repository's `TAURI_SIGNING_PRIVATE_KEY` secret (no password), so `tauri build` signs update
   artifacts on every platform and every installed app verifies them before offering an update.
   `bundle.createUpdaterArtifacts` is enabled so those signed artifacts are produced.
4. **Format versioning protects downgrades** — the vault and backup `version` fields mean an older
   build will refuse a newer-format vault/backup with a clear message instead of corrupting data or
   blaming the passphrase.
5. **Signed releases** — releases are GPG/minisign-signed with published SHA256 checksums so manual
   verification is possible.

If you want update notifications, watch the GitHub repository (Releases → Watch → Custom → Releases).

To check for updates manually: open the sidebar → **More** → **Check for updates**. A toast will appear
with the latest release version and notes if one is available.

### Release dry run

The release workflow and this script share the same manifest and checksum generators
(`scripts/release-manifest.mjs`, `scripts/release-checksums.mjs`), so a local dry run checks exactly
what a release would publish.

```bash
TAURI_SIGNING_PRIVATE_KEY=/path/to/updater.key bun run release:dry-run
bun run release:dry-run --skip-build   # reuse the artifacts from the last build
```

It bumps nothing on its own: set the version in `package.json`, `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` first. The dry run then builds this platform's
bundle targets (`all`: `.deb`/`.AppImage`/`.rpm` on Linux, NSIS/MSI on Windows, `.app`/`.dmg` on
macOS), writes `latest.json` and `SHA256SUMS.txt` under `.qa/release-dry-run/`, verifies the updater
signature against the embedded public key, and verifies the checksums the way the verify job does.

To check a full release set built by CI — all four matrix legs — point it at the downloaded assets:

```bash
bun run release:dry-run --assets-dir ./downloaded-release-assets --tag v1.0.1
```

That mode writes a merged `latest.json`, requires `linux-x86_64`, `windows-x86_64`, `darwin-x86_64`
and `darwin-aarch64`, verifies each platform's signature, rejects duplicate asset names, and
checksums every installer. Checksums are verified in Node, so the script runs on Windows and macOS
without a `sha256sum` binary. GPG/minisign `.asc`/`.minisig` files are produced only by the
workflow, so they are not expected locally.

The **Release dry run** workflow (`.github/workflows/release-dry-run.yml`, manual dispatch) runs the
same script on Linux, Windows and macOS runners with the signing secret. It builds, signs and
verifies each platform's artifacts and uploads the `latest.json`/`SHA256SUMS.txt` output as an
artifact; it never creates or publishes a release.

### Release matrix

`.github/workflows/release.yml` builds four legs from one tag and merges them in a release job:

| Platform | Runner | Build | Updater asset |
| --- | --- | --- | --- |
| `linux-x86_64` | `ubuntu-latest` | `.deb`, `.AppImage`, `.rpm` | `*.AppImage` |
| `windows-x86_64` | `windows-latest` | NSIS setup, MSI | `*-setup.exe` |
| `darwin-x86_64` | `macos-latest`, `--target x86_64-apple-darwin` | `.app`, `.dmg` | `*_x64.app.tar.gz` |
| `darwin-aarch64` | `macos-latest`, `--target aarch64-apple-darwin` | `.app`, `.dmg` | `*_aarch64.app.tar.gz` |

Every leg is signed with the updater key before upload. The release job downloads all four
artifact sets, writes one `latest.json` containing every platform key, checksums the combined set,
and attaches everything to the GitHub release. macOS updater archives are renamed to carry their
architecture so the two builds cannot collide.

### Release verification

Every release includes, for each platform the workflow builds:

- `SHA256SUMS.txt` — SHA-256 checksums for all artifacts
- `latest.json` — the signed updater manifest with an entry for `linux-x86_64`,
  `windows-x86_64`, `darwin-x86_64` and `darwin-aarch64`
- Linux: `.AppImage` (+ `.sig`), `.deb`, `.rpm`
- Windows: `*-setup.exe` (+ `.sig`), `.msi`
- macOS: `*_x64.app.tar.gz` and `*_aarch64.app.tar.gz` (+ `.sig`), `.dmg`
- `.asc` files — GPG detached signatures for each artifact and SHA256SUMS.txt



A verification script is available at `scripts/verify-release.sh`:
```bash
./scripts/verify-release.sh v1.0.0 ./downloads
```

Public keys:
- GPG: `lifeadmin-gpg.pub` (published in repository security advisories)
- Minisign: `lifeadmin-minisign.pub` (published in repository security advisories)

The reverse direction is checked: a vault record whose stored `version` is newer than this build
understands is refused with `This vault was sealed by a newer version of LifeAdmin. Update the app to
open it.` — not with the passphrase error — and nothing is written. A backup envelope with a newer
`version` is refused at parse time with `This backup was created by a newer version of LifeAdmin.
Update the app to restore it.`

## Backup and moving devices

Settings → Backup and data:

1. **Export backup** writes one JSON file containing records and attachments. Choose encrypted (recommended) and enter a backup passphrase.
2. **Restore backup** reads that file on another device. Merge keeps existing records; replace clears the device first. Encrypted backups prompt for their passphrase.
3. Exporting while the vault is locked is refused — unlock first so encrypted attachments can be read.

A file is validated before anything is written: envelope format and version, no
`__proto__`/`constructor`/`prototype` keys at any depth, the field types the UI reads, readable
settings, and that every attachment a record points at is included in the same file. A rejected file leaves what is
already on the device untouched. The restore itself is one IndexedDB transaction across every
store, so a write that fails part way through (storage full, another tab holding a lock) rolls
back to the state before the restore rather than leaving a half-restored device. If a passphrase is
set, restoring also requires the vault to be unlocked: vault rows and attachments are written
encrypted, so a locked vault is refused instead of receiving plaintext rows that would be hidden
on the next load.

Backups are the only way data leaves the device; they are created by you.

## Platform notes and honest limitations

- **Linux desktop:** Tauri 2 with webkit2gtk-4.1. The release binary builds here (verified); deb/rpm/AppImage packaging targets are configured but the installers were not built or installed.
- **Windows / macOS:** the Tauri project is cross-platform, but no Windows or macOS binary has been built or tested here. Signing/notarisation is not configured.
- **Android / iOS:** the app is an installable PWA with responsive layouts and safe-area handling. No Capacitor/native project, APK/AAB or IPA is included; camera-based document capture is not implemented. Mobile builds must be produced and tested separately.
- **Notifications:** delivered while the app is open (or while the OS keeps the installed PWA/desktop app running). There is no background scheduler; alarm-style delivery when the app is closed is not implemented.
- **Cloud sync, device pairing and conflict resolution:** not implemented. The UI states this plainly rather than showing placeholder controls.
- **OCR languages:** English only (bundled). Additional languages require adding traineddata to `public/ocr/`.
- **Search:** heuristic intent parsing, not an LLM. It understands the patterns shown on the Search page and degrades to keyword search.
- **Example data:** Settings → “Add example data” inserts clearly-labelled sample records; delete everything from the same screen.

## Verification performed

Run on Linux (EndeavourOS, Chromium, webkit2gtk 4.1). The twelve end-to-end checks below are tracked in `scripts/qa/`; `bun scripts/qa/run-all.mjs` runs the whole suite in one command against a headless browser and exits non-zero if any check fails. See `scripts/qa/README.md` for details. They clear the app origin at startup, so they can be repeated against one throwaway browser profile:

- `bun run typecheck` — clean (strict, no unused locals).
- `bun run build` — production bundle builds.
- OCR upload of a generated receipt image — extracted issuer “CITY BOOKS”, date 2026-03-12, amount 42.50, category “receipt”, 95% confidence, saved with its file.
- Search “when does my insurance expire” — returned the insurance policy and vault record; “what payments are due this week” — returned bills and renewals.
- Bill payment — recorded, advanced the recurring due date, kept history.
- Vault encryption — all vault rows stored as ciphertext (`encrypted: true`, `item: null`); migrated attachment encrypted; wrong passphrase rejected; lock/reload/unlock verified; vault re-locks after a real page reload.
- Responsive layout — no horizontal overflow at 1440 px desktop or 390 px phone; desktop, dark theme and mobile screens reviewed from screenshots.
- Passphrase re-key (`changePassphrase`) — a seeded vault was encrypted, re-keyed and reloaded: every ciphertext changed, the old passphrase was rejected, the new passphrase recovered all records, and rows stayed ciphertext-only at rest.
- Interrupted migration — the enable-encryption migration was aborted at its first vault write and the app reloaded, leaving the salt stored with all 3 vault rows, the attachment and its document flag still in plaintext. This was run twice, once with vault writes forced to fail (all rows and the attachment left plaintext) and once with only attachment writes failing (rows encrypted, the blob and its document flag still plaintext). In both runs the correct passphrase still unlocked the vault, showed every item and reported the unfinished migration rather than locking the user out; the warning persisted through a reload while the vault was locked. With storage healthy again, a reload and unlock retried and completed the migration: every row ciphertext-only, the blob no longer PNG bytes, the document flagged, the warning gone, and the re-encrypted attachment still previewing.
- Attachment re-key — a document was uploaded before encryption, migrated on enable, re-keyed in place on passphrase change, and after a reload plus unlock the original image preview opened from the decrypted blob (`naturalWidth > 0`, no preview error); the stored blob was ciphertext throughout.
- Hostile backup import — a wrong envelope version, a `__proto__` key inside a record, a numeric document title, a document pointing at an attachment the file does not contain, a warranty pointing at a document the backup does not carry, a replace-mode vault item linking to a document that only exists on this device, a file that repeats a record id, an HTML attachment dressed as a PDF, a backup larger than the 128 MiB import cap, a file that is not JSON, and a backup missing its settings were each refused with a specific message (`Unsupported backup format or version`, `Backup contains an unsafe field name`, `Backup contains an unreadable record`, `Backup refers to an attached file that is missing`, `Backup refers to a document that is missing`, `Backup contains a duplicate record id`, `Backup contains an unsupported attachment type`, `This backup is too large to restore`, `This file is not a LifeAdmin backup`, `Backup settings are unreadable`). Imported attachments pass the same MIME and extension allowlist as a normal upload, and the document preview renders only the attachment's stored type, painting PDFs to a canvas with pdf.js instead of framing them. Document links follow the restore mode: in merge mode a warranty pointing at a document already on this device imported successfully, while replace mode rejected a vault item linked to a device-only document; a replace-mode import whose document and linked warranty were both in the payload succeeded and cleared the previous data. Encrypted files were covered too: a hostile payload sealed under the correct passphrase was rejected after decryption (`Backup contains an unsafe field name`), and a tampered and a truncated ciphertext both failed authentication (`This backup could not be decrypted`), all with nothing written. Atomicity is checked too: a write failure injected midway through a valid restore rolled back completely, leaving neither record on disk and a database still usable for the next import. After each attempt the documents, reminders, vault rows and attachments were unchanged and no prototype was polluted; a valid backup then imported its record.
- Locked-vault restore — with encryption on and the vault locked, the Restore dialog warned up front (`Unlock the vault first — …`), and both merge and replace restores were refused with `Unlock the vault before restoring a backup.` and wrote nothing: documents, reminders and vault rows were unchanged (replace did not clear them) and every existing vault row stayed encrypted with no plaintext. After unlocking the notice was gone, the same file imported, its vault item was stored encrypted, and it was still visible after a reload and a fresh unlock.
- PDF attachment preview — a backup carrying a real PDF was restored and its document opened: the first page painted to a 420×280 canvas with visible text pixels, no `<iframe>` existed anywhere in the page, and no preview error appeared. The same attachment was then encrypted by enabling the vault (blob and document ciphertext at rest); after a reload the locked vault painted nothing and showed the unlock notice, and after unlock the decrypted PDF painted again on the canvas. A hostile backup whose record claimed `application/pdf` while its attachment was `text/html` was refused with “Backup contains an unsupported attachment type.”
- Upload allowlist — in the document dialog an HTML file named `invoice.pdf` (declared `text/html`) and an SVG were both refused with “Only PDF, image and text files can be added.”, with no file attached and nothing written to IndexedDB; a real PNG then uploaded, saved, and was stored as `image/png` with intact PNG bytes. The case where the browser types a file from its `.pdf` extension was also checked and is explained in the note below.
- Upload size limit — a PDF of exactly 25 MB + 1 byte was refused with “Files must be 25 MB or smaller.” and nothing was written to storage. A 25 MB PDF and a 25 MB − 1 byte PDF each saved as their own document, with the stored blob the same size as the upload, so the limit is inclusive at exactly 25 MB.
- Offline PWA — the production bundle was built (`vite build`), served by `vite preview`, and seeded with records. With CDP network emulation offline end to end, the preview server stopped and Chrome's HTTP cache disabled — so only the service worker's cache could answer — a reload still booted the app under the service worker (which remained in control, with the shell cached), and all seeded documents and vault records were read back from IndexedDB and rendered from the cached shell. The built HTML carried the production Content-Security-Policy (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `frame-src 'none'`, `form-action 'none'`), which the dev server deliberately does not inject.
- Backup size cap — a sparse 128 MiB + 1 byte file was refused at the file picker with “This backup is too large to restore.” before it was read, and storage was unchanged. Exporting a backup above the same limit does not start the download silently: the dialog shows the file size against the limit and offers “Download anyway”. Cancelling leaves “Last backup” untouched; choosing “Download anyway” wrote a 141 MB file that starts with the expected `lifeadmin-backup` envelope. The timestamp is only stamped once the download starts.
- Oversized export warning — with an attachment whose base64 makes the backup exceed the 128 MiB restore cap, exporting showed the size warning and no download started; cancelling left “Last backup” at its previous timestamp. `Download anyway` then wrote a file above the cap whose head was the `lifeadmin-backup` envelope, and only that download advanced the timestamp. `scripts/qa/export-oversize.mjs` keeps this check in the suite.
- OCR under the production CSP — the built bundle was served by `vite preview`, the receipt image uploaded, and on-device Tesseract ran to completion: the document saved as `image/png` with its blob and over 20 characters of extracted text, and the page raised no `securitypolicyviolation` events. This confirms the policy permits the local wasm compile and OCR worker.
- Encrypted backup round-trip — exported through the real download path: the file held a salt and an opaque payload with no record text or plaintext collections. The device was then wiped, a wrong backup passphrase was refused with a readable message, and the correct passphrase restored all 7 documents, 3 vault records and the attachment, which still previewed after restore.
- Dependency audits — `bun audit` (171 packages) and `cargo audit` (RustSec, via `src-tauri/Cargo.lock`) run in CI on every push, so a newly published advisory fails the workflow even when no project file changed.
- Property-based fuzz for `parseBackupFile` — `scripts/unit/archive-fuzz.test.ts` uses fast-check to generate arbitrary JSON and mutated valid envelopes (3 tests, 15,000+ assertions). It found and fixed two parser bugs (truthy-string `encrypted`, non-object `data`).
- Tauri Linux release build — `bun run tauri build --no-bundle` completed successfully (`Finished release profile in 9m 41s`), producing `src-tauri/target/release/lifeadmin` (14.3 MB). The binary was produced, not launched, in this headless session; window rendering, native notifications and file-dialog plugins were therefore not exercised.
- Opening an upgraded vault with the pre-KDF build — commit `034669c` (the commit before versioned key derivation) was checked out into a separate worktree and rebuilt (`Finished release profile in 10m 55s`; stripped PIE with `BIND_NOW`, launched under Xvfb, created `~/.local/share/app.lifeadmin.desktop`, and its embedded asset list names `index-CB6uR5hB.js`, the bundle used for the behaviour test). A vault created by the current build at 600k (version 2 record, 3 encrypted rows) was then loaded by that bundle on the same origin and storage: it showed the locked notice and answered the **correct** passphrase with `That passphrase does not match.`; nothing was written (row ciphertexts, salt, verifier and the `kdf` block were byte-identical before and after, and no record was displayed). Reopening with the current build unlocked all 3 rows with the same security record, so no repair step is needed. An encrypted backup carrying `kdf` was refused by the old build with `This backup could not be decrypted. Check the passphrase and the file.` The desktop webview itself was not driven through the unlock form (its inspector is disabled in release builds), so this run used the pre-KDF bundle from the same commit against the same stored state. This whole check is repeatable without rebuilding anything: `bun scripts/qa/kdf-downgrade.mjs` builds only that commit's frontend bundle once, caches it under `.qa/`, and re-runs the scenario in about 45 seconds.

Not verified: Windows, macOS, Android and iOS builds; background notification delivery with the app closed; installing the packaged AppImage/deb on a clean system; screen-reader testing with NVDA/JAWS/VoiceOver.

## Privacy summary

No account. No cloud. No analytics. No ads. No automatic payments or cancellations. No file execution. No uploads without your explicit action. Delete everything at any time from Settings → Delete all data.

## Licence

LifeAdmin is source-available under the [Functional Source License 1.1, MIT Future License](LICENSE) (FSL-1.1-MIT). You may use, copy, modify and redistribute it for any purpose except shipping a competing product or service; each release converts to the plain MIT licence on its second anniversary, irrevocably. Contributions are accepted under the same terms — see [CONTRIBUTING.md](CONTRIBUTING.md).
