# LifeAdmin

One quiet place for your life admin. LifeAdmin keeps documents, reminders, bills, subscriptions, warranties, and private records together on your own device.

This is the public information repository for LifeAdmin. The application source code is private. This repository holds product information, policies, screenshots, verification keys, and release downloads.

![LifeAdmin dashboard](assets/screenshots/app-dashboard.png)

| Documents | Sign in |
| --- | --- |
| ![LifeAdmin documents](assets/screenshots/app-documents.png) | ![LifeAdmin sign in](assets/screenshots/app-signin.png) |

## Download

**Latest release: [LifeAdmin v1.0.8](https://github.com/ASHURA1800/LifeAdmin/releases/tag/v1.0.8)**

| Platform | File |
| --- | --- |
| Linux (AppImage) | [LifeAdmin_1.0.8_amd64.AppImage](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_amd64.AppImage) |
| Linux (Debian/Ubuntu) | [LifeAdmin_1.0.8_amd64.deb](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_amd64.deb) |
| Linux (Fedora/RHEL) | [LifeAdmin-1.0.8-1.x86_64.rpm](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin-1.0.8-1.x86_64.rpm) |
| Windows | [LifeAdmin_1.0.8_x64-setup.exe](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_x64-setup.exe) |
| Windows (MSI) | [LifeAdmin_1.0.8_x64_en-US.msi](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_x64_en-US.msi) |
| macOS (Intel) | [LifeAdmin_1.0.8_x64.dmg](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_x64.dmg) |
| macOS (Apple silicon) | [LifeAdmin_1.0.8_aarch64.dmg](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/LifeAdmin_1.0.8_aarch64.dmg) |
| Android | [app-universal-release-unsigned.apk](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/app-universal-release-unsigned.apk) |
| Android (bundle) | [app-universal-release.aab](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/app-universal-release.aab) |

Other releases: [v1.0.7](https://github.com/ASHURA1800/LifeAdmin/releases/tag/v1.0.7) and [v1.0.6](https://github.com/ASHURA1800/LifeAdmin/releases/tag/v1.0.6).

Checksums and updater files are attached to each release:

- [SHA256SUMS.txt for v1.0.8](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/SHA256SUMS.txt)
- [latest.json updater manifest for v1.0.8](https://github.com/ASHURA1800/LifeAdmin/releases/download/v1.0.8/latest.json)

The Android APK is unsigned. Check the SHA-256 value before you install a download.

## Install

- **Linux AppImage:** run `chmod +x LifeAdmin_1.0.8_amd64.AppImage`, then open it.
- **Linux deb:** install the DEB file with your system package manager.
- **Linux rpm:** install the RPM file with your system package manager.
- **Windows:** run the setup file. You can also use the MSI file.
- **macOS:** open the DMG and move LifeAdmin to Applications.
- **Web app:** open the website and sign in with your LifeAdmin account.

## What works today

| Area | Status | Notes |
| --- | --- | --- |
| Dashboard | Working | Today and overdue tasks, upcoming payments, renewals, expiring documents, recent files |
| Documents | Working | Upload PDF, image, or text files; local OCR and PDF text extraction; preview; download; tags |
| Reminders | Working | One-time and repeating reminders, snooze, complete, recurring roll-forward |
| Subscriptions | Working | Monthly and yearly cost, billing cycle, renewal dates, cancellation status |
| Bills | Working | Due dates, paid status, payment history, recurring bills; no automatic payments |
| Warranties | Working | Purchase details, cover end date, remaining-cover progress, support details |
| Personal Vault | Working | Encrypted records and attachments, custom fields, expiry reminders, auto-lock |
| Search | Working | Offline search across records, with natural-language intent support |
| Backup | Working | Encrypted or plain JSON export, merge or replace restore |
| Device transfer | Working | Signed and encrypted post-quantum transfer bundles between devices |
| Notifications | Working while app is open | Browser notifications, or native notifications in the desktop app |
| Account sign-in | Working | Supabase Auth with email and Google sign-in on the website |
| Cloud record sync | Not implemented | Records stay local by design; encrypted backups and transfer bundles move data |

## Privacy and security

- **Local records:** documents, bills, reminders, and other records stay in local storage on your device.
- **Account sign-in:** the account system uses Supabase Auth to protect access. Records are not uploaded.
- **Encryption:** vault records and attachments are encrypted at rest when a vault passphrase is set. Backups can be encrypted with your own passphrase.
- **Local processing:** OCR, text extraction, search, and the on-device Assistant run locally. No document text is sent to an AI service.
- **No telemetry:** there are no analytics, ads, or remote logging.
- **No recovery key:** if you forget an encrypted vault or backup passphrase, it cannot be recovered.

Read [PRIVACY.md](PRIVACY.md) for the privacy policy and [SECURITY.md](SECURITY.md) for vulnerability reporting and the security model.

## Verification and keys

Each release includes `SHA256SUMS.txt` for its installer files and a Tauri updater manifest in `latest.json` with signed updater archives. The website verifies the download manifest with the ML-DSA-87 public key in [`keys/release-pubkey.json`](keys/release-pubkey.json).

Check a release on Linux or macOS:

```bash
sha256sum -c SHA256SUMS.txt
```

On Windows, use `Get-FileHash` and compare each value with `SHA256SUMS.txt`.

## Platform notes and limitations

- **Linux:** desktop app built with Tauri 2 and WebKitGTK. Linux is the main tested platform.
- **Windows and macOS:** installers are provided, but these builds were not tested in the local test environment. Code signing and notarisation are not configured.
- **Android and iOS:** installable web app (PWA). An unsigned Android APK and AAB are provided for testing; no iOS IPA is provided. Camera-based document capture is not implemented.
- **Notifications:** delivered while the app is open or running. There is no background alarm scheduler when the app is closed.
- **Cloud sync:** not implemented. Data moves with backups and encrypted device-to-device transfer.
- **OCR:** English only in the bundled build.
- **Search:** uses local intent rules and keyword search, not a cloud AI service.
- **Example data:** Settings can add clearly labelled sample records so you can try the app.

## Feedback and security reports

- Use [GitHub Issues](https://github.com/ASHURA1800/LifeAdmin/issues) for general bugs and feature requests. Never attach personal documents, backups, or passphrases.
- Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

LifeAdmin is distributed under the [Functional Source License 1.1, MIT Future License](LICENSE). The application source code is kept private. Copyright 2026 ASHURA1800.
