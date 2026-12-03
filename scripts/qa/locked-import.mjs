/* End-to-end check of restoring a backup while the vault is locked. Once a passphrase is set,
   vault rows and attachments can only be written encrypted, so an import must be refused with
   nothing written: it used to write plaintext vault rows that init() hides on the next load, so
   imported items disappeared after a reload (and sat on disk unencrypted until then). After
   unlocking, the same backup must import, stay encrypted at rest and survive a reload. */
import fs from "node:fs/promises";
import { clickInDialog, clickText, close, enableProTier, evaluate, resetApp, saveScreenshot, send, setFile, setValue, sleep, text, waitFor } from "./cdp.mjs";

const PASS = "locked import passphrase";
const VAULT_TITLE = "Imported foreign licence";
const FILE_INPUT = '[role="dialog"] input[type="file"][accept*="json"]';
const AT = "2026-01-01T00:00:00.000Z";
const FILE = "/tmp/la-locked-import.json";

await fs.writeFile(
  FILE,
  JSON.stringify({
    format: "lifeadmin-backup",
    version: 1,
    encrypted: false,
    exportedAt: AT,
    data: {
      documents: [],
      reminders: [],
      subscriptions: [],
      bills: [],
      warranties: [],
      vault: [
        {
          id: "vault-imported",
          title: VAULT_TITLE,
          kind: "license",
          holder: "Sam Rivera",
          reference: "IMP-7781",
          issuer: "Imported Authority",
          issuedOn: null,
          expiresOn: null,
          notes: "",
          fields: [],
          documentId: null,
          createdAt: AT,
          updatedAt: AT,
        },
      ],
      settings: { currency: "USD" },
      blobs: [],
    },
  }),
);

const atRest = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const vault = await all("vault");
    return {
      vault: vault.map((row) => ({ id: row.id, encrypted: row.encrypted === true, hasPlaintext: Boolean(row.item) })),
      documents: (await all("documents")).length,
      reminders: (await all("reminders")).length,
    };
  })()`);
const allEncrypted = (state) => state.vault.length > 0 && state.vault.every((row) => row.encrypted && !row.hasPlaintext);
const dialogNotice = (needle) =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    return Boolean(dialog && dialog.innerText.includes(${JSON.stringify(needle)}));
  })()`);
const dialogError = () =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    return dialog ? (dialog.querySelector('[role="alert"]')?.textContent || "").trim() : "";
  })()`);
const openRestore = async () => {
  await clickText("Restore backup");
  await sleep(600);
  await setFile(FILE_INPUT, FILE);
  await sleep(1000);
};
const unlockVault = async () => {
  await evaluate('location.hash = "#/vault"');
  await sleep(900);
  await setValue("#unlock-pass", PASS);
  await clickText("Unlock vault");
  await sleep(2500);
};

const results = {};
await resetApp();
await enableProTier();
await clickText("Add example data");
await sleep(400);
await clickText("Add examples");
await sleep(1200);

// Turn on encryption, so writing a vault row needs the in-memory key.
await evaluate('location.hash = "#/vault"');
await sleep(900);
await clickText("Set passphrase");
await sleep(500);
await setValue("#enc-pass", PASS);
await setValue("#enc-pass2", PASS);
await clickText("Turn on encryption");
await sleep(3000);
results.migration = allEncrypted(await atRest());

// Lock by reloading; the app starts without a key.
await send("Page.reload");
await sleep(2200);
results.lockedAfterReload = await waitFor('document.body.innerText.includes("Your vault is locked")', 15_000);

// Restoring while locked must be refused before anything is written.
await evaluate('location.hash = "#/settings"');
await sleep(900);
await openRestore();
const noticeShown = await dialogNotice("Unlock the vault first");
await clickInDialog("Restore");
await sleep(1500);
const lockedError = await dialogError();
await clickInDialog("Cancel");
await sleep(500);
const afterLocked = await atRest();
results.lockedImport = {
  noticeShown,
  error: lockedError,
  refused: lockedError.includes("Unlock the vault before restoring"),
  nothingWritten: !afterLocked.vault.some((row) => row.id === "vault-imported"),
  stillEncryptedOnly: allEncrypted(afterLocked),
};

// Replace mode is the destructive one: refusing it while locked must not clear anything first.
await openRestore();
await setValue("#imp-mode", "replace");
await sleep(300);
await clickInDialog("Restore");
await sleep(1500);
const replaceError = await dialogError();
await clickInDialog("Cancel");
await sleep(500);
const afterReplace = await atRest();
results.lockedReplace = {
  error: replaceError,
  refused: replaceError.includes("Unlock the vault before restoring"),
  dataIntact:
    afterReplace.documents === afterLocked.documents &&
    afterReplace.reminders === afterLocked.reminders &&
    afterReplace.vault.length === afterLocked.vault.length,
  nothingWritten: !afterReplace.vault.some((row) => row.id === "vault-imported"),
  stillEncryptedOnly: allEncrypted(afterReplace),
};

// Unlock, then the same backup must import and be written encrypted.
await unlockVault();
await evaluate('location.hash = "#/settings"');
await sleep(900);
await openRestore();
const noticeHidden = !(await dialogNotice("Unlock the vault first"));
await clickInDialog("Restore");
await sleep(2500);
const afterImport = await atRest();
results.unlockedImport = {
  noticeHidden,
  imported: afterImport.vault.some((row) => row.id === "vault-imported"),
  encryptedAtRest: afterImport.vault.find((row) => row.id === "vault-imported")?.encrypted === true,
  stillEncryptedOnly: allEncrypted(afterImport),
};

// The imported item must survive a reload and a fresh unlock, which is what the locked import lost.
await send("Page.reload");
await sleep(2200);
await waitFor('document.body.innerText.includes("Your vault is locked")', 15_000);
await unlockVault();
const body = await text();
results.afterReload = {
  visible: body.includes(VAULT_TITLE),
  encryptedAtRest: allEncrypted(await atRest()),
};

results.passed =
  results.migration === true &&
  results.lockedAfterReload === true &&
  results.lockedImport.noticeShown === true &&
  results.lockedImport.refused === true &&
  results.lockedImport.nothingWritten === true &&
  results.lockedImport.stillEncryptedOnly === true &&
  results.lockedReplace.refused === true &&
  results.lockedReplace.dataIntact === true &&
  results.lockedReplace.nothingWritten === true &&
  results.lockedReplace.stillEncryptedOnly === true &&
  results.unlockedImport.noticeHidden === true &&
  results.unlockedImport.imported === true &&
  results.unlockedImport.encryptedAtRest === true &&
  results.afterReload.visible === true &&
  results.afterReload.encryptedAtRest === true;

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/locked-import.png");
close();
