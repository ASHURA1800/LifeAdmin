/* End-to-end check of the attachment re-key path:
   upload a file → enable encryption → change passphrase → reload → unlock → open the file. */
import { clickCard, clickText, close, enableProTier, evaluate, resetApp, saveScreenshot, send, setFile, setValue, sleep, text } from "./cdp.mjs";

const RECEIPT = new URL("./fixtures/receipt.png", import.meta.url).pathname;
const snapshotData = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const docs = await all("documents");
    const blobs = await all("blobs");
    const out = [];
    for (const b of blobs) {
      const raw = await b.blob.text();
      out.push({ id: b.id, encrypted: b.encrypted, mime: b.mime, size: b.blob.size, prefix: raw.slice(0, 16), full: raw });
    }
    return { docs: docs.map((d) => ({ title: d.title, blobId: d.blobId, encrypted: d.encrypted })), blobs: out };
  })()`);

const OLD = "correct horse battery staple";
const NEW = "a fresh rekey passphrase 42";
const TITLE = "Attachment rekey test";
const results = {};

await resetApp();
await enableProTier();

// Keep OCR out of the way; this test is about the stored file, not extraction.
results.scanToggledOff = await evaluate(`(() => {
  const el = document.querySelector('button[role="switch"][aria-label="Scan on upload"]');
  if (!el) return "missing";
  if (el.getAttribute("aria-checked") === "true") el.click();
  return el.getAttribute("aria-checked");
})()`);
await sleep(400);

// 1. Upload a document with an attachment.
await evaluate('location.hash = "#/documents"');
await sleep(900);
await clickText("Add document");
await sleep(500);
await setFile('input[type="file"]', RECEIPT);
await sleep(900);
await setValue("#doc-title", TITLE);
await sleep(200);
await clickText("Save document");
await sleep(1800);

const plain = await snapshotData();
const doc = plain.docs.find((d) => d.title === TITLE);
const blobBefore = plain.blobs.find((b) => b.id === doc?.blobId);
results.upload = {
  documentSaved: Boolean(doc),
  blobStored: Boolean(blobBefore),
  blobEncryptedBefore: blobBefore?.encrypted,
};

// 2. Enable encryption — migrates the attachment.
await evaluate('location.hash = "#/vault"');
await sleep(900);
await clickText("Set passphrase");
await sleep(500);
await setValue("#enc-pass", OLD);
await setValue("#enc-pass2", OLD);
await clickText("Turn on encryption");
await sleep(3000);

const encryptedAtRest = await snapshotData();
const blobAfterEnable = encryptedAtRest.blobs.find((b) => b.id === doc.blobId);
results.afterEnable = {
  encrypted: blobAfterEnable?.encrypted,
  documentFlag: encryptedAtRest.docs.find((d) => d.title === TITLE)?.encrypted,
  looksLikeCiphertext: blobAfterEnable ? !blobAfterEnable.full.startsWith("PNG") : null,
};

// 3. Change the passphrase — re-keys the attachment in place.
await clickText("Change passphrase");
await sleep(500);
await setValue("#chg-current", OLD);
await setValue("#chg-next", NEW);
await setValue("#chg-confirm", NEW);
await clickText("Update passphrase");
await sleep(3500);

const rekeyedData = await snapshotData();
const blobAfterRekey = rekeyedData.blobs.find((b) => b.id === doc.blobId);
results.afterRekey = {
  stillEncrypted: blobAfterRekey?.encrypted,
  bytesChanged: Boolean(blobAfterRekey && blobAfterEnable && blobAfterRekey.full !== blobAfterEnable.full),
  documentFlag: rekeyedData.docs.find((d) => d.title === TITLE)?.encrypted,
};

// 4. Reload and unlock with the new passphrase only.
await send("Page.reload");
await sleep(2200);
results.lockedAfterReload = (await text()).includes("Your vault is locked");
await setValue("#unlock-pass", OLD);
await clickText("Unlock vault");
await sleep(1400);
results.oldPassphraseRejected = (await text()).includes("does not match");
await setValue("#unlock-pass", NEW);
await clickText("Unlock vault");
await sleep(1800);

// 5. Open the attachment from the documents screen.
await evaluate('location.hash = "#/documents"');
await sleep(900);
const opened = await clickCard(TITLE);
await sleep(2500);
results.preview = await evaluate(`(() => {
  const img = document.querySelector('img[src^="blob:"]');
  return {
    modalOpen: ${"Boolean(document.querySelector('[role=\\\"dialog\\\"]'))"},
    imgPresent: Boolean(img),
    imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
    previewError: (document.body.innerText.match(/Preview unavailable[^\\n]*/) || [])[0] || null,
  };
})()`);
results.previewClicked = opened;
results.finalBlobEncrypted = (await snapshotData()).blobs.every((b) => b.encrypted);

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/rekey-attachment.png");
close();
