/* End-to-end check of the encrypted backup round-trip:
   seed data + attachment → enable encryption → export encrypted backup → wipe the device →
   restore from that file → confirm records and the attachment come back. */
import fs from "node:fs/promises";
import { clickCard, clickInDialog, clickText, close, evaluate, resetApp, saveScreenshot, send, setFile, setValue, sleep, text, waitFor } from "./cdp.mjs";

const RECEIPT = new URL("./fixtures/receipt.png", import.meta.url).pathname;
const DOWNLOADS = "/tmp/la-backup-downloads";

const appData = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const docs = await all("documents");
    const vault = await all("vault");
    const blobs = await all("blobs");
    const kv = await all("kv");
    const security = kv.find((row) => row.id === "security");
    return {
      documents: docs.map((d) => ({ title: d.title, blobId: d.blobId })),
      vaultCount: vault.length,
      vaultEncrypted: vault.every((row) => row.encrypted === true && row.item === null),
      blobs: blobs.map((b) => ({ id: b.id, encrypted: b.encrypted })),
      saltStored: Boolean(security?.value?.salt),
    };
  })()`);
const waitForDownload = async () => {
  for (let i = 0; i < 40; i++) {
    const files = await fs.readdir(DOWNLOADS).catch(() => []);
    const done = files.filter((f) => f.endsWith(".json"));
    if (done.length) {
      const path = `${DOWNLOADS}/${done[0]}`;
      const body = await fs.readFile(path, "utf8");
      if (body.trim().endsWith("}")) return { name: done[0], text: body };
    }
    await sleep(250);
  }
  throw new Error("backup download did not appear");
};

await fs.rm(DOWNLOADS, { recursive: true, force: true });
await fs.mkdir(DOWNLOADS, { recursive: true });
await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS }).catch(async () => {
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS });
});

const VAULT_PASS = "backup roundtrip vault";
const BACKUP_PASS = "backup roundtrip file";
const DOC_TITLE = "Backup roundtrip doc";
const results = {};

await resetApp();

// Seed records, including one attached file.
await clickText("Add example data");
await sleep(400);
await clickText("Add examples");
await sleep(1200);

await evaluate(`(() => {
  const el = document.querySelector('button[role="switch"][aria-label="Scan on upload"]');
  if (el && el.getAttribute("aria-checked") === "true") el.click();
  return Boolean(el);
})()`);
await sleep(300);

await evaluate('location.hash = "#/documents"');
await sleep(900);
await clickText("Add document");
await sleep(500);
await setFile('input[type="file"]', RECEIPT);
await sleep(900);
await setValue("#doc-title", DOC_TITLE);
await clickText("Save document");
await sleep(1800);

// Encrypt the vault (also encrypts the attachment).
await evaluate('location.hash = "#/vault"');
await sleep(900);
await clickText("Set passphrase");
await sleep(500);
await setValue("#enc-pass", VAULT_PASS);
await setValue("#enc-pass2", VAULT_PASS);
await clickText("Turn on encryption");
await sleep(3000);

const before = await appData();
results.before = { documents: before.documents.length, vault: before.vaultCount, blobs: before.blobs.length };

// Export an encrypted backup through the real download path.
await evaluate('location.hash = "#/settings"');
await sleep(900);
await clickText("Export backup");
await sleep(500);
await setValue("#exp-pass", BACKUP_PASS);
await setValue("#exp-pass2", BACKUP_PASS);
await clickText("Download backup");
const file = await waitForDownload();
const envelope = JSON.parse(file.text);
results.exported = {
  fileName: file.name,
  encrypted: envelope.encrypted === true,
  hasSalt: typeof envelope.salt === "string" && envelope.salt.length > 0,
  payloadIsCiphertext: typeof envelope.payload === "string" && !envelope.payload.includes("{") && !envelope.payload.includes('"id"'),
  noPlaintextInFile: !file.text.includes("CITY BOOKS") && !file.text.includes(DOC_TITLE) && !file.text.includes("Passport"),
  plaintextCollectionsAbsent: !("data" in envelope),
};

// Wipe the device completely.
await sleep(600);
await clickText("Delete all data");
await sleep(400);
await clickText("Delete everything");
await sleep(2000);
if ((await text()).includes("Welcome")) {
  await clickText("skip");
  await sleep(800);
}
await evaluate('location.hash = "#/settings"');
await sleep(600);
const wiped = await appData();
results.wiped = { documents: wiped.documents.length, vault: wiped.vaultCount, encryptionOff: !wiped.saltStored };

// Restore: a wrong passphrase must be reported clearly, then the right one must work.
await clickText("Restore backup");
await sleep(500);
await setFile('input[type="file"][accept*="json"]', `${DOWNLOADS}/${file.name}`);
results.backupFileParsed = await waitFor('document.querySelector("#imp-pass") !== null');
await setValue("#imp-mode", "replace");
await setValue("#imp-pass", "not the backup passphrase");
results.wrongRestoreClicked = await clickInDialog("Restore");
await sleep(2500);
const wrongMsg = await evaluate(`(document.querySelector('[role="dialog"] [role="alert"]')?.textContent || "").trim()`);
results.wrongPassphrase = { rejected: Boolean(wrongMsg), message: wrongMsg };

await setValue("#imp-pass", BACKUP_PASS);
results.restoreClicked = await clickInDialog("Restore");
await sleep(3500);

const after = await appData();
results.restored = {
  documents: after.documents.length,
  docTitlePresent: after.documents.some((d) => d.title === DOC_TITLE),
  vault: after.vaultCount,
  blobs: after.blobs.length,
  countsMatch: after.documents.length === before.documents.length && after.vaultCount === before.vaultCount,
};

// The restored attachment must still open.
await sleep(400);
await evaluate('location.hash = "#/documents"');
await sleep(1000);
results.previewClicked = await clickCard(DOC_TITLE);
await sleep(2500);
results.preview = await evaluate(`(() => {
  const img = document.querySelector('img[src^="blob:"]');
  return {
    imgPresent: Boolean(img),
    imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
    previewError: (document.body.innerText.match(/Preview unavailable[^\\n]*/) || [])[0] || null,
  };
})()`);

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/backup-roundtrip.png");
close();
