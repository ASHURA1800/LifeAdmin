/* End-to-end check of the 25 MB upload limit:
   25 MB + 1 byte is refused and never reaches storage; 25 MB exactly and 25 MB − 1 byte
   both save, with the stored blob the same size as the uploaded file. */
import { clickText, close, evaluate, resetApp, saveScreenshot, setValue, sleep } from "./cdp.mjs";

const FILE_INPUT = '[role="dialog"] input[type="file"]';

/* A PDF-shaped file of an exact size, built in the page so no large fixture is committed. */
const attachSizedFile = (name, bytes) =>
  evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(FILE_INPUT)});
    if (!input) return false;
    const head = new TextEncoder().encode("%PDF-1.4\\n");
    const transfer = new DataTransfer();
    transfer.items.add(new File([head, new Uint8Array(${JSON.stringify(bytes)} - head.length)], ${JSON.stringify(name)}, { type: "application/pdf" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
const dialogState = () =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return null;
    return {
      error: (dialog.querySelector('[role="alert"]')?.textContent || "").trim(),
      fileAttached: [...dialog.querySelectorAll("button")].some((node) => (node.textContent || "").trim() === "Replace"),
    };
  })()`);
const appData = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const docs = await all("documents");
    const blobs = await all("blobs");
    return { docs: docs.map((d) => ({ title: d.title, blobId: d.blobId })), blobs: blobs.map((b) => ({ id: b.id, size: b.blob.size })) };
  })()`);
const openDialog = async () => {
  await clickText("Add document");
  await sleep(600);
};
/* Save the file currently in the open dialog, then read back what was stored for its title. */
const saveCurrent = async (name, bytes, title) => {
  await attachSizedFile(name, bytes);
  await sleep(1800);
  const state = await dialogState();
  await setValue("#doc-title", title);
  await clickText("Save document");
  await sleep(3500);
  const data = await appData();
  const doc = data.docs.find((d) => d.title === title);
  const blob = data.blobs.find((b) => b.id === doc?.blobId);
  return {
    bytes,
    accepted: Boolean(state?.fileAttached) && !state?.error,
    error: state?.error || null,
    blobSize: blob?.size ?? null,
    sizeIntact: blob?.size === bytes,
    documentCount: data.docs.length,
  };
};

// The limit enforced by src/lib/files.ts (MAX_UPLOAD_BYTES = 25 * 1024 * 1024).
const LIMIT = 25 * 1024 * 1024;
const results = { limitBytes: LIMIT };

await resetApp();

// Never OCR a 25 MB file; this test is about the size gate.
results.scanToggledOff = await evaluate(`(() => {
  const el = document.querySelector('button[role="switch"][aria-label="Scan on upload"]');
  if (!el) return "missing";
  if (el.getAttribute("aria-checked") === "true") el.click();
  return el.getAttribute("aria-checked");
})()`);
await sleep(400);

await evaluate('location.hash = "#/documents"');
await sleep(900);
await openDialog();

// 1. One byte over the limit: refused with the size message, nothing attached.
await attachSizedFile("over-limit.pdf", LIMIT + 1);
await sleep(1200);
const over = await dialogState();
results.overLimit = {
  bytes: LIMIT + 1,
  refused: Boolean(over?.error) && !over?.fileAttached,
  error: over?.error ?? null,
};

// Nothing may reach storage while the upload is refused.
const afterRefusal = await appData();
results.nothingStored = { documents: afterRefusal.docs.length, blobs: afterRefusal.blobs.length };

// 2. Exactly the limit is allowed — the inclusive boundary — and keeps its bytes.
results.exactLimit = await saveCurrent("exactly-limit.pdf", LIMIT, "Exactly 25 MB document");

// 3. One byte under the limit also saves, as a second document.
await openDialog();
results.underLimit = await saveCurrent("under-limit.pdf", LIMIT - 1, "Just under 25 MB document");

const { exactLimit, underLimit } = results;
results.passed =
  results.overLimit.refused &&
  results.nothingStored.documents === 0 &&
  results.nothingStored.blobs === 0 &&
  exactLimit.accepted &&
  exactLimit.sizeIntact &&
  underLimit.accepted &&
  underLimit.sizeIntact &&
  underLimit.documentCount === 2;

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/upload-size-limit.png");
close();
