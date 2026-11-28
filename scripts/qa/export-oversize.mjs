/* End-to-end check of the oversized-backup export warning:
   seed one attachment just over three quarters of the 128 MiB import cap (base64 in the backup
   is 4/3 of the raw bytes, so the exported file lands above the cap), then export twice through
   the real dialog. Cancelling must show the size warning, download nothing and leave "Last
   backup" untouched; "Download anyway" must write a real envelope larger than the cap and stamp
   lastBackupAt. Runs against the dev server, so it needs no production build and stays fast. */
import fs from "node:fs/promises";
import { APP, clickInDialog, clickText, close, evaluate, resetApp, saveScreenshot, send, sleep, waitFor } from "./cdp.mjs";

/* Mirrors MAX_BACKUP_BYTES in src/lib/archive.ts; a backup above it can be written but not restored. */
const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
const SEED_BYTES = 98 * 1024 * 1024;
const ENCODED_BYTES = Math.ceil(SEED_BYTES / 3) * 4;
const DOWNLOADS = "/tmp/la-export-oversize";
const ORIGIN = new URL(APP).origin;
/* An earlier backup, so "unchanged" means a real timestamp rather than only a null default. */
const PREVIOUS_BACKUP_AT = "2025-01-02T03:04:05.000Z";
const DIALOG = 'document.querySelector(\'[role="dialog"]\')';
const DIALOG_CLOSED = `${DIALOG} === null`;
const WARNING_SHOWN = `(${DIALOG}?.innerText || "").includes("Download anyway")`;

/* Write the attachment straight into IndexedDB: an upload large enough to overflow the cap would
   be refused by the 25 MiB picker, and this harness tests the export, not the picker. The same
   transaction moves "Last backup" back so a cancel has a baseline to prove it did not touch. */
const seed = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("lifeadmin");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const now = new Date().toISOString();
    const blob = new Blob([new Uint8Array(${SEED_BYTES})], { type: "application/octet-stream" });
    await new Promise((res, rej) => {
      const tx = db.transaction(["documents", "blobs", "kv"], "readwrite");
      tx.objectStore("documents").put({
        id: "doc-oversize", title: "Oversize export doc", category: "other",
        fileName: "oversize.bin", mimeType: "application/octet-stream", sizeBytes: ${SEED_BYTES},
        blobId: "blob-oversize", extractedText: "", issuer: null, issuedOn: null, expiresOn: null,
        amountCents: null, currency: "USD", notes: "", tags: [], reviewState: "confirmed",
        encrypted: false, createdAt: now, updatedAt: now,
      });
      tx.objectStore("blobs").put({ id: "blob-oversize", blob, encrypted: false, mime: "application/octet-stream", createdAt: now });
      const existing = tx.objectStore("kv").get("settings");
      existing.onsuccess = () =>
        tx.objectStore("kv").put({
          id: "settings",
          value: { onboarded: true, ...(existing.result?.value ?? {}), lastBackupAt: ${JSON.stringify(PREVIOUS_BACKUP_AT)} },
        });
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  })()`);

const lastBackupAt = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("lifeadmin");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const row = await new Promise((res, rej) => {
      const q = db.transaction("kv", "readonly").objectStore("kv").get("settings");
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    return row?.value?.lastBackupAt ?? null;
  })()`);

/* Downloading stamps the backup asynchronously; poll instead of racing that write. */
const waitForNewBackupAt = async () => {
  for (let i = 0; i < 40; i++) {
    const value = await lastBackupAt();
    if (value && value !== PREVIOUS_BACKUP_AT) return value;
    await sleep(250);
  }
  return lastBackupAt();
};

const dialog = () =>
  evaluate(`(() => {
    const node = ${DIALOG};
    const buttons = [...(node?.querySelectorAll("button") || [])].map((b) => (b.textContent || "").trim());
    const warning = ((node?.innerText || "").match(/This backup is [^\\n]*restore limit[^\\n]*/) || [])[0] || "";
    return {
      open: Boolean(node),
      warning,
      downloadAnyway: buttons.includes("Download anyway"),
      normalDownload: buttons.includes("Download backup"),
    };
  })()`);

const backupFiles = async () =>
  (await fs.readdir(DOWNLOADS).catch(() => [])).filter((name) => name.endsWith(".json"));

const readRange = async (file, length, position) => {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
};

/* The end of a complete file: last base64 chunk, its backup entry, the blobs array, the payload
   and the envelope. A file truncated mid-download would stop inside the string. */
const CLOSES = /[A-Za-z0-9+/=]{16,}"\s*\}\s*\]\s*\}\s*\}\s*$/;

/* Wait for a file that has stopped growing *and* closes as JSON: a large blob download arrives in
   chunks, so a pause in the write alone does not mean the file is complete. */
const waitForDownload = async () => {
  let previous = -1;
  for (let i = 0; i < 240; i++) {
    const [name] = await backupFiles();
    if (name) {
      const path = `${DOWNLOADS}/${name}`;
      const { size } = await fs.stat(path);
      if (size > 200 && size === previous && CLOSES.test(await readRange(path, 200, size - 200))) {
        return { path, name, size };
      }
      previous = size;
    }
    await sleep(500);
  }
  throw new Error("the oversized backup download did not finish");
};

await fs.rm(DOWNLOADS, { recursive: true, force: true });
await fs.mkdir(DOWNLOADS, { recursive: true });
/* Browser.setDownloadBehavior is the one that still routes downloads in recent Chromium; the older
   Page command is only a fallback. */
await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS, eventsEnabled: true }).catch(async () => {
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS });
});

const results = {};
try {
  await resetApp(ORIGIN);
  // A cold browser can still be committing the first navigation when resetApp returns, and
  // IndexedDB is unavailable on that about:blank document.
  const ready = await waitFor(
    `location.origin === ${JSON.stringify(ORIGIN)} && document.readyState === "complete"`,
    15_000,
  );
  if (!ready) throw new Error(`the app did not load at ${ORIGIN}; start the dev server first`);
  await seed();

  // Reload so the store reads the seeded settings, and confirm the old backup date is rendered.
  await send("Page.reload");
  results.previousBackupShown = await waitFor(
    `document.body.innerText.includes("Export backup") && !document.body.innerText.includes("Last backup: never")`,
    15_000,
  );

  // Unencrypted: the file size, not the crypto, is what this harness checks.
  const openExport = async () => {
    await clickText("Export backup");
    if (!(await waitFor(`${DIALOG} !== null`, 5000))) throw new Error("the export dialog did not open");
    await waitFor('document.querySelector(\'button[role="switch"][aria-label="Encrypt backup"]\') !== null');
    await evaluate(`(() => {
      const el = document.querySelector('button[role="switch"][aria-label="Encrypt backup"]');
      if (el?.getAttribute("aria-checked") === "true") el.click();
    })()`);
    if (!(await waitFor('document.querySelector("#exp-pass") === null', 3000))) {
      throw new Error("the export dialog stayed encrypted");
    }
  };
  const startExport = async () => {
    if (!(await clickInDialog("Download backup"))) throw new Error("no 'Download backup' button");
    // Base64 of the seeded attachment is the bulk of the work; the warning appears when it is done.
    if (!(await waitFor(WARNING_SHOWN, 180_000))) throw new Error("the oversize warning did not appear");
  };

  // 1. Cancel: the warning appears, nothing is downloaded, "Last backup" keeps its old value.
  await openExport();
  await startExport();
  results.cancelDialog = await dialog();
  await sleep(2000); // an absence check needs a window in which the download could have started
  results.cancelDownloads = await backupFiles();
  results.cancelClosed = await clickInDialog("Cancel") && (await waitFor(DIALOG_CLOSED));
  results.cancelBackupAt = await lastBackupAt();

  // 2. Download anyway: a real envelope above the cap lands on disk and the timestamp advances.
  await openExport();
  results.reopenedDialog = await dialog();
  await startExport();
  if (!(await clickInDialog("Download anyway"))) throw new Error("no 'Download anyway' button");
  const file = await waitForDownload();
  const head = await readRange(file.path, 400, 0);
  results.download = {
    name: file.name,
    size: file.size,
    aboveCap: file.size > MAX_BACKUP_BYTES,
    /* The seeded bytes must actually be in the file: base64 is exactly 4/3 of them plus padding. */
    carriesSeededAttachment: file.size >= ENCODED_BYTES && file.size < ENCODED_BYTES + 200_000,
    envelope:
      head.trimStart().startsWith("{") &&
      ['"format": "lifeadmin-backup"', '"version": 1', '"encrypted": false', '"data": {'].every((field) =>
        head.includes(field),
      ),
  };
  results.downloadClosed = await waitFor(DIALOG_CLOSED);
  results.toast = await waitFor('document.body.innerText.includes("Oversized backup downloaded")', 5000);
  results.downloadBackupAt = await waitForNewBackupAt();
  results.downloadedFiles = await backupFiles();

  const { cancelDialog, download } = results;
  const stamped = results.downloadBackupAt;
  results.passed =
    results.previousBackupShown === true &&
    Boolean(cancelDialog.warning) &&
    cancelDialog.downloadAnyway === true &&
    cancelDialog.normalDownload === false &&
    results.cancelDownloads.length === 0 &&
    results.cancelClosed === true &&
    results.cancelBackupAt === PREVIOUS_BACKUP_AT &&
    // No prepared blob survives the closed dialog: reopening offers a plain download again.
    !results.reopenedDialog.warning &&
    results.reopenedDialog.downloadAnyway === false &&
    results.reopenedDialog.normalDownload === true &&
    download.aboveCap === true &&
    download.carriesSeededAttachment === true &&
    download.envelope === true &&
    results.downloadClosed === true &&
    results.toast === true &&
    results.downloadedFiles.length === 1 &&
    typeof stamped === "string" &&
    stamped !== PREVIOUS_BACKUP_AT &&
    !Number.isNaN(Date.parse(stamped));

  console.log(JSON.stringify(results, null, 2));
  await saveScreenshot("/tmp/export-oversize.png");
} finally {
  // A 130 MB temporary file is evidence only while the harness runs.
  await fs.rm(DOWNLOADS, { recursive: true, force: true }).catch(() => {});
  close();
}
