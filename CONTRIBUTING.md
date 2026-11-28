# Contributing to LifeAdmin

Thanks for helping. LifeAdmin is a local-first personal record keeper: your data
stays on your device, and the app has no account, no server and no telemetry.
Contributions that weaken that promise will not be merged.

## Before you start

- Open an issue for anything larger than a bug fix or small improvement, so the
  design is agreed before you write code.
- Security problems go through [SECURITY.md](SECURITY.md), never a public issue.
- Never paste real personal documents, passphrases, licence keys or addresses
  into an issue, a screenshot or a test fixture. Use the sample data in
  `scripts/qa/fixtures/` or generated data.

## Set up

```bash
bun install
bun run dev -- --host 127.0.0.1 --port 5273
```

Requires Bun and a Chromium binary for the end-to-end suite. The Tauri desktop
shell additionally needs the Rust toolchain and `webkit2gtk-4.1`.

## Before opening a pull request

1. `bun run typecheck` must be clean (strict TypeScript, no unused locals).
2. `bun run build` must succeed.
3. Run the end-to-end suite against the dev server: `bun scripts/qa/run-all.mjs`.
   It starts its own headless Chromium, prints a PASS/FAIL summary and exits
   non-zero on failure. Expect several minutes; it is not optional for changes
   to backup, encryption, uploads, the service worker or the production CSP.
4. If you change behaviour that a harness covers, extend that harness rather
   than adding a parallel one. Results must stay JSON with a `passed` field, and
   screenshots stay in `/tmp` (see `scripts/qa/README.md`).

## What a change must preserve

- **Local only.** No network calls to third parties, no analytics, no accounts,
  no remote fonts or CDNs. Everything the app needs ships with it.
- **Data ownership.** Export, restore, delete and unlock must keep working.
  Never gate access to a user's existing records behind a paid tier or a
  network check.
- **Encryption at rest.** Vault rows, attachments and the document encrypted
  flag are ciphertext when a passphrase is set. If you add a field that holds
  personal data, say in the PR whether it is covered and why.
- **Untrusted input.** Backup files, uploads and OCR text are hostile until
  validated. HTML is never executed; PDFs are painted, not framed.
- **Migrations.** Schema or data-format changes must be forward-only, resumable
  and safe if interrupted; `scripts/qa/interrupted-migration.mjs` is the model.
- **Honest documentation.** Do not claim a platform, feature or test result that
  was not actually verified. Update the limitations section when something is
  still unverified.

## Style

- Match the existing code: functional components, hooks, small modules under
  `src/lib`, Tailwind utilities, no new dependencies unless the PR explains why
  the platform or an existing package cannot do the job.
- Keep user-facing copy plain and calm. No dark patterns, no upsell inside a
  flow that touches the user's data.
- Commits: one topic each, imperative subject line, body explaining *why*.

## Licensing of contributions

Contributions are accepted under the project licence, FSL-1.1-MIT (see
`LICENSE`). Sign off your commits to confirm you wrote the code or have the
right to submit it:

```bash
git commit -s -m "Fix backup import size check"
```

The `Signed-off-by` line is the Developer Certificate of Origin
(https://developercertificate.org). Do not add a copyright assignment; you keep
your copyright.

## Paid features

A paid tier is planned, split so that data ownership stays free. Until that
split is published in `docs/` and the entitlement layer exists, do not add
licence checks, payment code or gated features: they will be rejected so the
free build stays clean. Proposals for paid features are welcome as issues.
