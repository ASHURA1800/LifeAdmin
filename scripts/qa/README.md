# End-to-end QA harnesses

These scripts drive a real Chromium over the DevTools protocol against the running app. They
exercise the security-sensitive paths (vault crypto, attachment encryption, backup export and
restore) rather than unit-level behaviour, and each prints a JSON result object.

They are intentionally standalone: no test framework, only the fixtures under `fixtures/`
(`receipt.png`, `page.html.pdf`, `hello.pdf`), and nothing is written into app storage outside a
throwaway browser profile.

## Prerequisites

- Bun (what this repository already uses) or Node 18+
- Chromium
- The app running on its dev server: `bun run dev -- --host 127.0.0.1` (port 5273)

## Running

Start the app, then run the whole suite with one command:

```bash
bun run dev -- --host 127.0.0.1 --port 5273   # leave running
bun scripts/qa/run-all.mjs
```

`run-all.mjs` starts headless Chromium on a throwaway profile, waits for the DevTools endpoint,
runs the harnesses in order, prints each script's JSON and then a PASS/FAIL summary, and
exits non-zero if anything failed. It removes the browser and profile afterwards — including on
Ctrl-C, which stops the running harness and the browser rather than leaving either behind.
Chromium's own output goes to `/tmp/la-qa-chromium.log`. `CHROME_BIN` overrides the browser binary,
`CDP_PORT` the debugging port and `APP` the app origin. The runner prints the DevTools endpoint it
uses. It prefers port 9223; if another app already holds that port it starts Chromium on a free one
instead of letting Chromium fall back to IPv6-only, where the readiness check would reach the other
app. A `CDP_PORT` you set yourself is used or reported as busy — it is never silently replaced.

To run one harness on its own, start Chromium yourself and run the script:

```bash
chromium --headless=new --remote-debugging-port=9223 \
  --user-data-dir=/tmp/la-qa-profile --no-first-run about:blank &

bun scripts/qa/rekey-check.mjs
```

Each script clears the app's origin data (IndexedDB, localStorage, cache storage) at startup and
reloads, so runs are independent of each other and of whatever the profile held before — no
need to recreate `--user-data-dir` between runs. Stop Chromium when you are done. Set `CDP` to
reuse an already running browser (e.g. `CDP=http://127.0.0.1:9222`); `run-all.mjs` then skips
starting its own.

Expect roughly 20–60 seconds per script: each enable/verify/change performs PBKDF2, at 600,000
iterations for new keys (and 210,000 for the legacy fixtures the compatibility checks use).

## Structure

`run-all.mjs` is the runner described above. `cdp.mjs` holds the shared Chrome DevTools plumbing: it connects to the endpoint in `CDP`, enables
the Page and Runtime domains, sets a 1440×1000 viewport and exports the helpers every script needs
— `send`, `evaluate`, `sleep`, `text`, `clickText`, `clickInDialog`, `clickCard`, `setValue`,
`setFile`, `waitFor`, `resetApp()` (clear the app origin and land on Settings), `saveScreenshot()`
and `close()`. Importing it connects, so each script only describes its own flow and its own
IndexedDB reads. `APP` overrides the app origin.

## What each script covers

| Script | Covers |
| --- | --- |
| `rekey-check.mjs` | Seeds example data, enables encryption, changes the passphrase, reloads: ciphertext changes for every row, old passphrase is rejected, new passphrase recovers all records, rows stay ciphertext-only at rest. |
| `rekey-attachment.mjs` | Uploads a real image, enables encryption (migrating the attachment), changes the passphrase (re-keying it in place), reloads, unlocks, and confirms the stored file decrypts and paints (`naturalWidth > 0`). |
| `interrupted-migration.mjs` | Runs two scenarios — storage failing during the vault-row stage of recovery and during the attachment stage. Each seeds records and an attachment, aborts the enable-encryption migration at its first vault write and reloads. A correct passphrase must unlock the vault even while that store's writes fail, reporting the unfinished migration with a warning that survives a reload instead of locking the user out; a later unlock must finish the migration, clear the warning and leave no vault row, attachment or document flag in plaintext, with the re-encrypted attachment still previewing. |
| `backup-roundtrip.mjs` | Exports an encrypted backup through the real download path, asserts the file contains no readable records, wipes the device, rejects a wrong backup passphrase, restores with the right one, and reopens the restored attachment. |
| `vault-kdf.mjs` | Versioned key derivation. Seeds a vault the way the pre-versioning build wrote it (one 210k key, a verifier, a security record with no `kdf`), reloads and unlocks: the rows must reappear, the record must become version 2 with 600k iterations and no `upgradingFrom`, every ciphertext must change, and the old 210k key must no longer decrypt them. Reloading and unlocking again proves the new record is consistent. Then it seeds a half-finished upgrade (new key recorded, one row still under the old key) and requires an unlock to open both rows and clear `upgradingFrom`. Finally it imports a backup sealed at 210k with no `kdf` field (must restore), a crafted backup declaring 5,000,000,000 iterations (must be refused with `unsupported key-derivation cost` in well under the timeout, proving the cost is capped before any derivation runs), and a vault record whose `version` is newer than this build (must be refused with `newer version of LifeAdmin`, not the passphrase error, with its row untouched). |
| `pdf-preview.mjs` | Restores a backup carrying a real PDF and opens the document: the first page must be painted to a canvas (non-zero size with visible text pixels), no `iframe` may exist anywhere in the page, and no preview error may appear — so a PDF is never handed to a framed document. It then enables the vault, confirms the attachment and its document are ciphertext at rest, reloads to a locked vault (no canvas, only the unlock notice), unlocks, and requires the decrypted PDF to paint again with the same checks. |
| `backup-hostile.mjs` | Imports hostile backups — an envelope from a newer build (reported as `newer version of LifeAdmin`) and an unusable version number (`Unsupported backup format or version`), `__proto__` keys in a record, wrong field types, the same record id repeated in one collection, a document pointing at a missing attachment, an HTML attachment whose record claims to be a PDF, a backup file larger than the 128 MiB import cap, a warranty pointing at a document the backup does not carry, a replace-mode vault item linking to a document that exists only on the device, a file that is not JSON, and a backup missing its settings — and asserts each is refused with a readable message, with documents, reminders, warranties, vault rows and attachments unchanged and no prototype polluted; a merge restore linking to an existing on-device document must instead import, a replace restore carrying both a document and a warranty linked to it must succeed and clear the previous data, and a valid backup must still import, so the refusals are specific rather than blanket and mode-aware. Also covers encrypted files: a hostile payload sealed under the correct passphrase must be rejected by the payload validation (proving decryption is not treated as trust), and a tampered or truncated ciphertext must fail authentication, all with storage untouched. It also injects a write failure midway through a valid restore (by patching `IDBObjectStore.prototype.put`) and asserts the restore rolls back entirely, with no half-written records and a usable database afterwards. |
| `locked-import.mjs` | Turns encryption on, reloads so the vault is locked, and asserts the Restore dialog warns up front, that both merge and replace restores are refused with `Unlock the vault before restoring a backup.` and nothing written (replace must not clear existing records) — then unlocks, imports the same file with the notice gone, and checks the vault item is stored encrypted and still visible after a reload and a fresh unlock. |
| `upload-allowlist.mjs` | Refuses an HTML file named `invoice.pdf` (reported as `text/html`) and an SVG in the document dialog — nothing attached, nothing written to IndexedDB — then uploads a real PNG, saves it, and confirms the stored document and blob are `image/png` with PNG bytes. |
| `upload-size-limit.mjs` | Builds PDFs of exact sizes in the page: 25 MB + 1 byte is refused with the size message and nothing is written to IndexedDB, then 25 MB exactly and 25 MB − 1 byte each save as their own document with the stored blob the same size. |
| `ocr-production.mjs` | Builds and serves the production bundle, uploads the receipt image and waits for the on-device Tesseract worker: the document must be analysed, saved with its PNG blob and more than 20 characters of extracted text, and no `securitypolicyviolation` may fire — confirming the CSP allows the local wasm compile (`'wasm-unsafe-eval'`) and the worker (`worker-src 'self' blob:`). Uses `fixtures/receipt.png`, builds each run (`QA_SKIP_BUILD=1` reuses `dist/`) and serves on port 4174 (`OCR_PREVIEW_PORT`). |
| `export-oversize.mjs` | Seeds an attachment just over three quarters of the 128 MiB import cap (its base64 form pushes the exported JSON above the cap) and exports unencrypted through the real dialog. A cancel must show the size warning against the limit, offer `Download anyway` instead of a plain download, write no file, and leave `lastBackupAt` at its previous value; reopening must not carry the prepared blob over. Then `Download anyway` must write a single file above the cap whose head is the `lifeadmin-backup` envelope, whose base64 bulk matches the seeded attachment and whose JSON closes, close the dialog, and advance `lastBackupAt`. Runs against the dev server (no build) and deletes its temporary download. |
| `amount-review.mjs` | Seeds records the way the old decimal bug stored them (42.50 saved as 425000) beside a legitimate whole-dollar bill and an exact 12.99 subscription. Settings must flag only the suspicious rows, show each saved value next to its divided-by-100 suggestion plus text found in the document, and change a record only when its row is accepted: the kept whole-dollar bill, the ignored 12.99 subscription and nothing else move, the payment line is corrected on its own, the list empties, Settings reports nothing flagged, and every accepted correction survives a reload. Dismissing with × and with Done must only close the dialog: no toast, no write to any store, and the row plus the "5 to review" flag must still be there after a reload. |
| `offline-pwa.mjs` | Builds the production bundle, serves it with `vite preview`, seeds records, then goes offline through CDP network emulation, stops the preview server, disables the HTTP cache and reloads: the service worker must boot the app, keep it controlled, and the records must still read from IndexedDB and render from its cache. The built HTML must also carry the production CSP (`script-src 'self'`, `frame-src 'none'`). |

## Unit property-based fuzz

`scripts/unit/archive-fuzz.test.ts` uses fast-check to generate:

- Arbitrary JSON (2000 runs) — must either parse as a valid `BackupEnvelope` or throw a specific, readable error (never an internal exception).
- Mutated valid envelopes (1000 runs) — one random field corrupted per case; must be rejected with a known message or parse as valid (benign extra fields are allowed).
- Oversize input — refused by the size check before parsing.

This found two parser bugs:

1. `if (env.encrypted)` treated any truthy value as encrypted (e.g., `"yes"`), leading to a crash when accessing encrypted-only fields. Fixed to `env.encrypted === true` plus explicit `env.encrypted !== false` rejection.
2. Plain envelope `data` was not validated as an object; `"not-object"` was accepted and returned. Fixed with `typeof env.data === "object" && !Array.isArray(env.data)`.

## Standalone checks

`kdf-downgrade.mjs` is deliberately **not** in `run-all.mjs`: it needs to serve two different bundles on
one origin, so it starts its own static server and its own headless browser.

```bash
bun scripts/qa/kdf-downgrade.mjs
```

It creates a vault with the current build (re-sealed at the current KDF cost), swaps the served bundle
for the pre-KDF one from commit `034669c`, and asserts that the old build shows the locked notice,
rejects the **correct** passphrase with `That passphrase does not match.`, displays no records and
writes nothing (row ciphertexts, salt, verifier and the `kdf` block are compared before and after). It
also imports a backup carrying `kdf` (must be refused with `This backup could not be decrypted…`) and
finally reloads the current build to prove the vault still unlocks.

No Rust rebuild is involved. Only that commit's frontend bundle (`bun run build`) is produced, the
first time, and cached in `.qa/legacy-kdf-<ref>/` (gitignored); later runs reuse it and finish in about
45 seconds. Delete that directory to rebuild it. `KDF_LEGACY_REF=<commit>` checks another revision —
the script refuses a ref that already understands KDF metadata, because it could not stand in for an
old build.

## Notes

- Results are printed as JSON; a screenshot is written to `/tmp` for all but the first script.
  `upload-allowlist.mjs` and `upload-size-limit.mjs` also print a single `passed` boolean
  summarising their checks.
- `backup-hostile.mjs` writes its malformed backups into `/tmp/la-hostile-backups` at runtime
  rather than committing them, so each hostile shape stays readable in the script itself.
- `backup-hostile.mjs` and `vault-kdf.mjs` seal their legacy fixtures with WebCrypto in the
  documented on-disk format (PBKDF2-SHA256, 210 000 iterations, AES-256-GCM,
  `base64(iv(12) || ciphertext || tag)` and no `kdf` field)
  instead of importing app code, so a format change shows up as a fixture that will not decrypt.
- `interrupted-migration.mjs` cuts the migration deterministically: a hook on
  `IDBObjectStore.prototype.put` throws on the first vault-row write (the way a crash would, and
  the only reliable point — a reload does not stop the running migration) and records the fact in
  `sessionStorage`, which survives the reload. It asserts the interrupted state really was
  partially plaintext before checking recovery, so it cannot pass by interrupting nothing.
- `offline-pwa.mjs` verifies the offline promise against the real production build, which is the
  only place the service worker runs (`import.meta.env.PROD`). It needs no dev server; it builds
  with `vite build` (skip with `QA_SKIP_BUILD=1`), serves on port 4173 (`PREVIEW_PORT`) and stops
  the preview server when done. It runs last because it leaves the browser on its own origin.
- `vite.config.ts` injects the Content-Security-Policy meta into the production build only, so the
  dev server keeps its inline refresh preamble and HMR socket. The policy allows same-origin code,
  the OCR engine's WebAssembly (`'wasm-unsafe-eval'`), same-origin/blob workers and inline style
  attributes, and blocks frames, objects, base changes and form submissions.
- Backup import is capped at 128 MiB from the file's size, before it is read; the same cap is
  re-checked on the text inside `parseBackupFile`. `backup-hostile.mjs` creates a sparse 128 MiB + 1
  byte file so the refusal is exercised without writing a large fixture to disk.
- `export-oversize.mjs` seeds its attachment directly into IndexedDB: the 25 MiB upload limit would refuse a large enough file at the picker, and the harness is about the export, not the picker. It exports unencrypted so the cost is base64 of the attachment rather than base64 plus AES-GCM, and it compares the downloaded file's size against the exact base64 length of the seeded bytes instead of reading 130 MB into the harness process.
- `upload-size-limit.mjs` generates its files in the page, so it commits no 25 MB fixture. It is
  the slowest of the set: it stores roughly 50 MB in the throwaway profile, which takes a few
  seconds per save.
- Allowlist detail: the browser derives a file's type from its extension when it is picked from
  disk, so an HTML file saved as `invoice.pdf` arrives as `application/pdf` and is accepted. The
  harness records that case (`extensionTypedHtmlPdf`) rather than asserting it, and confirms
  such bytes are stored as an opaque blob and never executed as markup. The refused cases are the
  ones the allowlist can see: an allowlisted extension with a declared type that is not on the list
  (HTML reported as `text/html`), and a disallowed extension such as `.svg`.
- These harnesses only touch the throwaway Chromium profile and the app origin they clear, and
  they never read or modify the developer's real browser data.
- The older screenshot/design capture scripts stay in the gitignored `.qa/` folder; they are
  local working tools, not part of the verification record.
