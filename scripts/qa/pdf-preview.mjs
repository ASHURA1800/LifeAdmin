/* End-to-end check of the PDF attachment preview: restore a backup carrying a real PDF, open the
   document, and assert the first page is painted to a canvas with no iframe anywhere in the page.
   An attachment must never become a framed document of its own (the bypass a hostile backup could
   otherwise use to run HTML on the app's origin).

   The same document is then encrypted by enabling the vault, checked as ciphertext at rest, and
   previewed again after a reload + unlock, so the canvas path is covered for decrypted blobs too. */
import fs from "node:fs/promises";
import {
  clickInDialog,
  clickText,
  close,
  enableProTier,
  evaluate,
  resetApp,
  saveScreenshot,
  send,
  setFile,
  setValue,
  sleep,
} from "./cdp.mjs";

const PDF = new URL("./fixtures/hello.pdf", import.meta.url).pathname;
const DIR = "/tmp/la-pdf-preview";
const AT = "2026-01-01T00:00:00.000Z";
const TITLE = "PDF preview check";
const VAULT_PASS = "pdf preview vault pass";

const pdf = await fs.readFile(PDF);
const envelope = {
  format: "lifeadmin-backup",
  version: 1,
  encrypted: false,
  exportedAt: AT,
  data: {
    documents: [
      {
        id: "doc-pdf",
        title: TITLE,
        category: "other",
        fileName: "hello.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdf.byteLength,
        blobId: "blob-pdf",
        extractedText: "",
        issuer: null,
        issuedOn: null,
        expiresOn: null,
        amountCents: null,
        currency: "USD",
        notes: "",
        tags: [],
        reviewState: "confirmed",
        encrypted: false,
        createdAt: AT,
        updatedAt: AT,
      },
    ],
    reminders: [],
    subscriptions: [],
    bills: [],
    warranties: [],
    vault: [],
    blobs: [{ id: "blob-pdf", mime: "application/pdf", data: pdf.toString("base64") }],
    settings: { currency: "USD" },
  },
};

await fs.rm(DIR, { recursive: true, force: true });
await fs.mkdir(DIR, { recursive: true });
await fs.writeFile(`${DIR}/backup.json`, JSON.stringify(envelope));

const readPreview = () =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const canvas = dialog?.querySelector("canvas");
    let darkPixels = 0;
    if (canvas && canvas.width > 0) {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 10 && (pixels[i] < 240 || pixels[i + 1] < 240 || pixels[i + 2] < 240)) {
          darkPixels++;
        }
      }
    }
    return {
      canvas: Boolean(canvas),
      width: canvas?.width ?? 0,
      height: canvas?.height ?? 0,
      darkPixels,
      iframes: document.querySelectorAll("iframe").length,
      error: (dialog?.innerText || "").includes("could not be previewed"),
    };
  })()`);

const waitForPreview = async () => {
  let preview = null;
  for (let i = 0; i < 40; i++) {
    preview = await readPreview();
    if (preview.canvas && preview.width > 0 && preview.darkPixels > 0) break;
    await sleep(250);
  }
  return preview;
};
const painted = (preview) =>
  preview?.canvas === true &&
  preview.width > 0 &&
  preview.height > 0 &&
  preview.darkPixels > 0 &&
  preview.iframes === 0 &&
  preview.error === false;
const closeDialog = async () => {
  await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close dialog"]')?.click()`);
  await sleep(400);
};

const results = {};
await resetApp();
await enableProTier();

// 1. A plaintext imported PDF previews on the canvas.
await clickText("Restore backup");
await sleep(700);
await setFile('[role="dialog"] input[type="file"][accept*="json"]', `${DIR}/backup.json`);
await sleep(1200);
await clickInDialog("Restore");
await sleep(2500);

await evaluate('location.hash = "#/documents"');
await sleep(1200);
results.opened = await clickText(TITLE);
await sleep(800);
results.plain = await waitForPreview();
await closeDialog();

// 2. Enable the vault: the attachment and its document are migrated and re-encrypted.
await evaluate('location.hash = "#/vault"');
await sleep(900);
await clickText("Set passphrase");
await sleep(600);
await setValue("#enc-pass", VAULT_PASS);
await setValue("#enc-pass2", VAULT_PASS);
await clickText("Turn on encryption");
await sleep(3500);
results.encryptedAtRest = await evaluate(`(async () => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open("lifeadmin");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const all = (name) =>
    new Promise((res) => {
      const q = db.transaction(name, "readonly").objectStore(name).getAll();
      q.onsuccess = () => res(q.result);
    });
  const blob = (await all("blobs")).find((row) => row.id === "blob-pdf");
  const doc = (await all("documents")).find((row) => row.id === "doc-pdf");
  const head = blob ? await blob.blob.text() : "";
  return {
    blobEncrypted: blob?.encrypted === true,
    blobIsCiphertext: !head.startsWith("%PDF"),
    documentEncrypted: doc?.encrypted === true,
  };
})()`);

// 3. After a reload the vault is locked: the preview must not paint until it is unlocked.
await send("Page.reload");
await sleep(2200);
await evaluate('location.hash = "#/documents"');
await sleep(1000);
await clickText(TITLE);
await sleep(700);
results.locked = await evaluate(`(() => {
  const dialog = document.querySelector('[role="dialog"]');
  return {
    canvas: Boolean(dialog?.querySelector("canvas")),
    message: (dialog?.innerText || "").includes("Unlock the vault to preview or download it"),
  };
})()`);
await closeDialog();

// 4. Unlock, reopen, and the decrypted blob must paint again.
await evaluate('location.hash = "#/vault"');
await sleep(900);
await setValue("#unlock-pass", VAULT_PASS);
await clickText("Unlock vault");
await sleep(3500);
await evaluate('location.hash = "#/documents"');
await sleep(1000);
await clickText(TITLE);
await sleep(800);
results.afterUnlock = await waitForPreview();

results.passed =
  results.opened === true &&
  painted(results.plain) &&
  results.encryptedAtRest.blobEncrypted === true &&
  results.encryptedAtRest.blobIsCiphertext === true &&
  results.encryptedAtRest.documentEncrypted === true &&
  results.locked.canvas === false &&
  results.locked.message === true &&
  painted(results.afterUnlock);

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/pdf-preview.png");
close();
