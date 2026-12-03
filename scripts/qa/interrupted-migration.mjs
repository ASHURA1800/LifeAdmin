/* End-to-end check of an interrupted enable-encryption migration, in two stages:

   vault  — recovery fails while re-encrypting vault rows, so rows and attachments stay plaintext.
   blobs  — recovery finishes the rows but fails on the attachment, so only the blob and its
            document flag stay plaintext.

   Each scenario seeds data plus an attachment, aborts the migration at its first vault write and
   reloads, then forces the chosen store to fail during unlock. The correct passphrase must still
   open the vault, the persistent warning must appear and survive a reload while locked, and a
   later unlock must finish the migration, clear the warning and leave nothing in plaintext.

   The interruption is real: an IDBObjectStore.put hook aborts the migration at its first
   vault-row write, which is the moment the app is between "salt stored" and "rows re-encrypted". */
import { clickCard, clickText, close, enableProTier, evaluate, resetApp, saveScreenshot, send, setFile, setValue, sleep, text, waitFor } from "./cdp.mjs";

const RECEIPT = new URL("./fixtures/receipt.png", import.meta.url).pathname;
const PASS = "interrupted migration passphrase";
const DOC_TITLE = "Interrupted attachment";
const WARNING = "Encryption setup is unfinished";
const FILE_INPUT = '[role="dialog"] input[type="file"]';

const atRest = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const vault = await all("vault");
    const blobs = await all("blobs");
    const documents = await all("documents");
    const kv = await all("kv");
    const out = [];
    for (const b of blobs) {
      out.push({ id: b.id, encrypted: b.encrypted, head: [...new Uint8Array(await b.blob.slice(0, 2).arrayBuffer())] });
    }
    return {
      vault: vault.map((row) => ({ id: row.id, encrypted: row.encrypted === true, hasPlaintext: Boolean(row.item), ciphertextLength: row.ciphertext?.length ?? 0 })),
      blobs: out,
      documents: documents.map((doc) => ({ id: doc.id, hasBlob: Boolean(doc.blobId), encrypted: doc.encrypted === true })),
      security: kv.find((row) => row.id === "security")?.value ?? null,
      encryptionEnabled: Boolean(kv.find((row) => row.id === "settings")?.value?.encryptionEnabled),
    };
  })()`);
const allEncrypted = (state) => ({
  vault: state.vault.every((row) => row.encrypted && !row.hasPlaintext && row.ciphertextLength > 0),
  blobs: state.blobs.every((blob) => blob.encrypted && blob.head[0] !== 0x89),
  documents: state.documents.every((doc) => !doc.hasBlob || doc.encrypted),
});
/* Abort the migration at its first vault write, the way a crash would, and record that it
   happened. The scenario then reloads, leaving the migration unfinished. */
const abortMigrationAtFirstWrite = () =>
  evaluate(`(() => {
    sessionStorage.removeItem("__qaInterruptedMigration");
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "vault") {
        IDBObjectStore.prototype.put = put;
        sessionStorage.setItem("__qaInterruptedMigration", "1");
        throw new Error("QA: interrupted migration");
      }
      return put.apply(this, args);
    };
    return "armed";
  })()`);
/* The flag lives in sessionStorage because the page that fires it reloads itself. */
const hookFired = () => evaluate('sessionStorage.getItem("__qaInterruptedMigration") === "1"');
/* Make every write to one store fail, to land a failure at a chosen stage of the recovery. */
const failWritesTo = (store) =>
  evaluate(`(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === ${JSON.stringify(store)}) throw new Error("QA: storage failure");
      return put.apply(this, args);
    };
    return ${JSON.stringify(store)};
  })()`);

async function scenario(failStore) {
  const results = { failStore };
  await resetApp();
  await enableProTier();

  // Seed records, plus one attachment that the migration still has to encrypt.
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
  await setFile(FILE_INPUT, RECEIPT);
  await sleep(900);
  await setValue("#doc-title", DOC_TITLE);
  await clickText("Save document");
  await sleep(1800);
  const before = await atRest();
  results.seeded = { vault: before.vault.length, blobs: before.blobs.length };

  // Interrupt the migration at its first vault write, then reopen the app.
  await evaluate('location.hash = "#/vault"');
  await sleep(900);
  await abortMigrationAtFirstWrite();
  await clickText("Set passphrase");
  await sleep(500);
  await setValue("#enc-pass", PASS);
  await setValue("#enc-pass2", PASS);
  await clickText("Turn on encryption");
  await sleep(1500);
  await send("Page.reload");
  await sleep(2200);
  results.reloaded = await waitFor('document.body.innerText.includes("Your vault is locked")', 15_000);
  const interrupted = await atRest();
  results.hookFired = await hookFired();
  const interruptedBody = await text();
  results.interrupted = {
    vaultRows: interrupted.vault.length,
    plaintextRows: interrupted.vault.filter((row) => row.hasPlaintext).length,
    plaintextBlobs: interrupted.blobs.filter((blob) => !blob.encrypted).length,
    saltStored: Boolean(interrupted.security?.salt),
    encryptionFlagOn: interrupted.encryptionEnabled,
    warningShown: interruptedBody.includes(WARNING),
    itemsHiddenWhileLocked: !interruptedBody.includes("Passport"),
  };

  // Unlock while the chosen store fails: the vault must still open, with the warning shown.
  await failWritesTo(failStore);
  await setValue("#unlock-pass", PASS);
  await clickText("Unlock vault");
  await sleep(3000);
  const blockedBody = await text();
  const blocked = await atRest();
  results.failedRecovery = {
    unlocked: blockedBody.includes("Add record") && blockedBody.includes("Passport"),
    reported: blockedBody.includes("could not be re-encrypted"),
    warningShown: blockedBody.includes(WARNING),
    rowsEncrypted: blocked.vault.filter((row) => row.encrypted).length,
    rowsTotal: blocked.vault.length,
    plaintextBlobs: blocked.blobs.filter((blob) => !blob.encrypted).length,
    documentsFlagged: blocked.documents.every((doc) => !doc.hasBlob || doc.encrypted),
  };

  // The warning is derived from disk, so it must survive a reload while the vault is locked.
  await send("Page.reload");
  await sleep(2200);
  results.retryLocked = await waitFor('document.body.innerText.includes("Your vault is locked")', 15_000);
  results.warningAfterReload = (await text()).includes(WARNING);

  // With storage healthy again, this unlock must finish the migration and clear the warning.
  await setValue("#unlock-pass", PASS);
  await clickText("Unlock vault");
  await sleep(3000);
  const retriedBody = await text();
  const after = await atRest();
  const settled = allEncrypted(after);
  results.retry = {
    unlocked: retriedBody.includes("Add record") && retriedBody.includes("Passport"),
    warningCleared: !retriedBody.includes(WARNING),
    itemsPresent: after.vault.length === before.vault.length,
    allVaultRowsEncrypted: settled.vault,
    allBlobsEncrypted: settled.blobs,
    documentsFlagged: settled.documents,
  };

  // The re-encrypted attachment must still decrypt and paint in the UI.
  await evaluate('location.hash = "#/documents"');
  await sleep(1200);
  await clickCard(DOC_TITLE);
  await sleep(2500);
  results.preview = await evaluate(`(() => {
    const img = document.querySelector('img[src^="blob:"]');
    return {
      imgPresent: Boolean(img),
      imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      previewError: (document.body.innerText.match(/Preview unavailable[^\\n]*/) || [])[0] || null,
    };
  })()`);

  // The stage determines which half of the migration is still pending after the failure.
  const stageHeld =
    failStore === "vault"
      ? results.failedRecovery.rowsEncrypted === 0
      : results.failedRecovery.rowsEncrypted === results.failedRecovery.rowsTotal &&
        !results.failedRecovery.documentsFlagged;

  results.passed =
    results.hookFired === true &&
    results.reloaded === true &&
    results.interrupted.saltStored === true &&
    results.interrupted.plaintextRows > 0 &&
    results.interrupted.plaintextBlobs > 0 &&
    results.interrupted.warningShown === true &&
    results.interrupted.itemsHiddenWhileLocked === true &&
    results.failedRecovery.unlocked === true &&
    results.failedRecovery.reported === true &&
    results.failedRecovery.warningShown === true &&
    results.failedRecovery.plaintextBlobs > 0 &&
    stageHeld &&
    results.retryLocked === true &&
    results.warningAfterReload === true &&
    results.retry.unlocked === true &&
    results.retry.warningCleared === true &&
    results.retry.itemsPresent === true &&
    results.retry.allVaultRowsEncrypted === true &&
    results.retry.allBlobsEncrypted === true &&
    results.retry.documentsFlagged === true &&
    results.preview.imgLoaded === true;
  return results;
}

const scenarios = [];
for (const failStore of ["vault", "blobs"]) scenarios.push(await scenario(failStore));
const results = { scenarios };
results.passed = scenarios.every((entry) => entry.passed);

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/interrupted-migration.png");
close();
