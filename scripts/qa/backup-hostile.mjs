/* End-to-end check of hostile backup imports: a file that is not JSON, a wrong envelope version,
   prototype keys, wrong value types, a dangling attachment reference, dangling document links on
   warranties and vault items (including a replace-mode link to a device-only document), missing
   settings, and a hostile payload sealed under the correct passphrase. Every case must be refused with a readable
   message and leave storage untouched, and a valid backup must still import — so refusal is
   specific rather than blanket. Tampered and truncated ciphertext must fail authentication, and a
   restore whose write fails midway must roll back completely and leave the database usable. */
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { clickInDialog, clickText, close, evaluate, resetApp, saveScreenshot, setFile, setValue, sleep } from "./cdp.mjs";

const DIR = "/tmp/la-hostile-backups";
const PASS = "hostile backup passphrase";
const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
const FILE_INPUT = '[role="dialog"] input[type="file"][accept*="json"]';
const AT = "2026-01-01T00:00:00.000Z";

const warranty = (over = {}) => ({
  id: "war-hostile",
  product: "Widget",
  store: "Shop",
  purchaseDate: AT,
  priceCents: 1000,
  currency: "USD",
  warrantyMonths: 12,
  warrantyEnd: "2027-01-01T00:00:00.000Z",
  serialNumber: "",
  supportInfo: "",
  notes: "",
  documentId: null,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const vaultItem = (over = {}) => ({
  id: "vault-hostile",
  title: "Secret",
  kind: "note",
  holder: "",
  reference: "",
  issuer: "",
  issuedOn: null,
  expiresOn: null,
  notes: "",
  fields: [],
  documentId: null,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const doc = (over = {}) => ({
  id: "doc-hostile",
  title: "Hostile doc",
  category: "other",
  fileName: "doc.pdf",
  mimeType: "application/pdf",
  sizeBytes: 16,
  blobId: null,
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
  ...over,
});
const envelope = (documents = [], over = {}, collections = {}) => ({
  format: "lifeadmin-backup",
  version: 1,
  encrypted: false,
  exportedAt: AT,
  data: {
    documents: collections.documents ?? documents,
    reminders: collections.reminders ?? [],
    subscriptions: collections.subscriptions ?? [],
    bills: collections.bills ?? [],
    warranties: collections.warranties ?? [],
    vault: collections.vault ?? [],
    blobs: collections.blobs ?? [],
    settings: collections.settings ?? { currency: "USD" },
  },
  ...over,
});
/* Serialising a record with an own "__proto__" key is what a hostile file contains. */
const protoText = (text, id) => text.replace(`"id":"${id}"`, `"__proto__":{"polluted":true},"id":"${id}"`);

/* Seal exactly as the app does: PBKDF2-SHA256 (210k) → AES-256-GCM, payload is
   base64(iv(12) || ciphertext || tag). Written independently so a format change fails loudly. */
const seal = (payload, passphrase) => {
  const salt = randomBytes(16);
  const key = pbkdf2Sync(passphrase, salt, 210_000, 32, "sha256");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([
    cipher.update(typeof payload === "string" ? payload : JSON.stringify(payload), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    format: "lifeadmin-backup",
    version: 1,
    encrypted: true,
    exportedAt: AT,
    salt: salt.toString("base64"),
    payload: Buffer.concat([iv, body]).toString("base64"),
  };
};
const tamper = (sealed) => {
  const bytes = Buffer.from(sealed.payload, "base64");
  bytes[bytes.length - 1] ^= 0xff;
  return { ...sealed, payload: bytes.toString("base64") };
};
const truncate = (sealed) => ({
  ...sealed,
  payload: Buffer.from(sealed.payload, "base64").subarray(0, 20).toString("base64"),
});

const valid = envelope([doc({ id: "doc-control", title: "Control import" })]);
const noSettings = envelope([doc({ id: "doc-nosettings" })]);
delete noSettings.data.settings;
const noSettingsText = JSON.stringify(noSettings);
const sealed = (payload) => seal(payload, PASS);

const cases = [
  { name: "not-json", expects: "not a LifeAdmin backup", body: "<!doctype html><p>not a backup</p>" },
  // A file from a future build is a format problem, not a corrupt or hostile one: say so plainly.
  { name: "newer-version", expects: "newer version of LifeAdmin", body: JSON.stringify(envelope([], { version: 2 })) },
  { name: "wrong-version", expects: "Unsupported backup format or version", body: JSON.stringify(envelope([], { version: 0 })) },
  {
    name: "proto-key",
    expects: "unsafe field name",
    body: protoText(JSON.stringify(envelope([doc({ id: "doc-proto", title: "Proto doc" })])), "doc-proto"),
  },
  { name: "wrong-types", expects: "unreadable record", body: JSON.stringify(envelope([doc({ title: 42 })])) },
  {
    name: "duplicate-record-id",
    expects: "duplicate record id",
    body: JSON.stringify(
      envelope([doc({ id: "doc-dup", title: "First copy" }), doc({ id: "doc-dup", title: "Second copy" })]),
    ),
  },
  { name: "missing-blob", expects: "attached file that is missing", body: JSON.stringify(envelope([doc({ blobId: "no-such-blob" })])) },
  {
    // The bypass the security review found: the record claims PDF, the attachment is a web page.
    name: "html-blob-as-pdf",
    expects: "unsupported attachment type",
    body: JSON.stringify(
      envelope(
        [doc({ id: "doc-html", mimeType: "application/pdf", fileName: "invoice.pdf", blobId: "blob-html" })],
        {},
        {
          blobs: [
            { id: "blob-html", mime: "text/html", data: Buffer.from("<script>alert(1)</script>").toString("base64") },
          ],
        },
      ),
    ),
  },
  { name: "missing-settings", expects: "settings are unreadable", body: noSettingsText },
  {
    // Decryption succeeds, so the payload validation itself has to reject the contents.
    name: "encrypted-hostile-payload",
    passphrase: PASS,
    expects: "unsafe field name",
    body: JSON.stringify(sealed(protoText(JSON.stringify(envelope([doc({ id: "doc-enc-proto" })])), "doc-enc-proto"))),
  },
  { name: "tampered-ciphertext", passphrase: PASS, expects: "could not be decrypted", body: JSON.stringify(tamper(sealed(valid))) },
  { name: "truncated-ciphertext", passphrase: PASS, expects: "could not be decrypted", body: JSON.stringify(truncate(sealed(valid))) },
];

const appData = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const docs = await all("documents");
    const warranties = await all("warranties");
    return {
      documents: docs.length,
      documentIds: docs.map((d) => d.id),
      titles: docs.map((d) => d.title),
      vault: (await all("vault")).length,
      warranties: warranties.length,
      warrantyLinks: warranties.map((w) => w.documentId),
      reminders: (await all("reminders")).length,
      blobs: (await all("blobs")).length,
    };
  })()`);
const dialogError = () =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    return dialog ? (dialog.querySelector('[role="alert"]')?.textContent || "").trim() : "";
  })()`);

await fs.rm(DIR, { recursive: true, force: true });
await fs.mkdir(DIR, { recursive: true });
const fixture = async (name, body) => {
  const path = `${DIR}/${name}.json`;
  await fs.writeFile(path, body);
  return path;
};
const openRestore = async (file, passphrase, mode) => {
  await clickText("Restore backup");
  await sleep(600);
  await setFile(FILE_INPUT, file);
  await sleep(1200);
  if (passphrase) {
    await setValue("#imp-pass", passphrase);
    await sleep(300);
  }
  if (mode) {
    await setValue("#imp-mode", mode);
    await sleep(300);
  }
};

const results = { cases: [] };
await resetApp();

// Seed records so any wipe or partial write is visible.
await clickText("Add example data");
await sleep(400);
await clickText("Add examples");
await sleep(1200);
const before = await appData();
const unchanged = (after) =>
  after.documents === before.documents &&
  after.vault === before.vault &&
  after.warranties === before.warranties &&
  after.reminders === before.reminders &&
  after.blobs === before.blobs;
results.seeded = {
  documents: before.documents,
  warranties: before.warranties,
  vault: before.vault,
  reminders: before.reminders,
  blobs: before.blobs,
};

// Referential integrity: a dangling document link is rejected. In merge mode a link may point
// at a document already on the device; in replace mode it must be in the payload.
const deviceDocId = before.documentIds[0];
cases.push(
  {
    name: "dangling-warranty",
    expects: "document that is missing",
    body: JSON.stringify(envelope([], {}, { warranties: [warranty({ documentId: "no-such-doc" })] })),
  },
  {
    name: "replace-dangling-device-doc",
    expects: "document that is missing",
    mode: "replace",
    body: JSON.stringify(envelope([], {}, { vault: [vaultItem({ id: "vault-replace", documentId: deviceDocId })] })),
  },
);

for (const entry of cases) {
  await openRestore(await fixture(entry.name, entry.body), entry.passphrase, entry.mode);
  let error = await dialogError();
  if (!error) {
    await clickInDialog("Restore");
    await sleep(2500);
    error = await dialogError();
  }
  results.cases.push({
    name: entry.name,
    expects: entry.expects,
    error,
    rejected: Boolean(error) && error.includes(entry.expects),
    storageUnchanged: unchanged(await appData()),
  });
  await clickInDialog("Cancel");
  await sleep(500);
}

// An oversized file must be refused from its size alone, before it is read or parsed.
const oversize = `${DIR}/oversize.json`;
const handle = await fs.open(oversize, "w");
await handle.truncate(MAX_BACKUP_BYTES + 1);
await handle.close();
await openRestore(oversize);
const oversizeError = await dialogError();
results.oversize = {
  error: oversizeError,
  rejected: oversizeError.includes("too large to restore"),
  storageUnchanged: unchanged(await appData()),
};
await clickInDialog("Cancel");
await sleep(500);

// Merge mode may link a warranty to a document already on the device.
await openRestore(
  await fixture("merge-device-link", JSON.stringify(envelope([], {}, { warranties: [warranty({ id: "war-merge-device", documentId: deviceDocId })] }))),
);
await clickInDialog("Restore");
await sleep(2500);
const afterMergeLink = await appData();
results.mergeDeviceLink = {
  imported: afterMergeLink.warranties === before.warranties + 1,
  dialogClosed: await evaluate(`document.querySelector('[role="dialog"]') === null`),
};
await sleep(500);

// A hostile key must not have touched the shared prototypes.
results.prototypeClean = await evaluate(
  "(Object.prototype).polluted === undefined && ({}).polluted === undefined",
);

// A valid backup must still import, proving the refusals are specific rather than blanket.
await openRestore(await fixture("valid", JSON.stringify(valid)));
await clickInDialog("Restore");
await sleep(2500);
const afterControl = await appData();
results.control = {
  imported: afterControl.documents === before.documents + 1,
  titlePresent: afterControl.titles.includes("Control import"),
  dialogClosed: await evaluate(`document.querySelector('[role="dialog"]') === null`),
};

// A write failure after validation must roll the whole restore back, not leave a partial device.
await evaluate(`(() => {
  const real = IDBObjectStore.prototype.put;
  let calls = 0;
  IDBObjectStore.prototype.put = function (...args) {
    if (++calls === 2) throw new Error("injected write failure");
    return real.apply(this, args);
  };
  window.__restorePut = () => { IDBObjectStore.prototype.put = real; };
  return true;
})()`);
await openRestore(
  await fixture(
    "fault",
    JSON.stringify(
      envelope([doc({ id: "doc-fault-a", title: "Fault A" }), doc({ id: "doc-fault-b", title: "Fault B" })]),
    ),
  ),
);
await clickInDialog("Restore");
await sleep(2000);
const faultError = await dialogError();
await evaluate("window.__restorePut()");
const afterFault = await appData();
await clickInDialog("Cancel");
await sleep(500);

// The database must still be usable after the rollback.
await openRestore(await fixture("recovery", JSON.stringify(envelope([doc({ id: "doc-recovery", title: "Recovery import" })]))));
await clickInDialog("Restore");
await sleep(2500);
const afterRecovery = await appData();
results.faultRollback = {
  error: faultError,
  rejected: faultError.includes("injected write failure"),
  rolledBack: afterFault.documents === afterControl.documents,
  noPartialWrite: !afterFault.titles.includes("Fault A") && !afterFault.titles.includes("Fault B"),
  recovered:
    afterRecovery.documents === afterControl.documents + 1 && afterRecovery.titles.includes("Recovery import"),
};

// Replace mode accepts a link to a document carried in the same payload. This runs last because
// replace clears the seeded device, and it covers the allowed branch, not just the refusals.
await openRestore(
  await fixture(
    "replace-linked-doc",
    JSON.stringify(
      envelope([doc({ id: "doc-replace", title: "Replace link doc" })], {}, {
        warranties: [warranty({ id: "war-replace-link", documentId: "doc-replace" })],
      }),
    ),
  ),
  undefined,
  "replace",
);
await clickInDialog("Restore");
await sleep(2500);
const afterReplace = await appData();
results.replaceLink = {
  imported: afterReplace.documents === 1 && afterReplace.titles.includes("Replace link doc"),
  clearedExisting: afterReplace.reminders === 0 && afterReplace.vault === 0,
  linked: afterReplace.warranties === 1 && afterReplace.warrantyLinks.includes("doc-replace"),
  dialogClosed: await evaluate(`document.querySelector('[role="dialog"]') === null`),
};

results.passed =
  results.cases.every((entry) => entry.rejected && entry.storageUnchanged) &&
  results.oversize.rejected === true &&
  results.oversize.storageUnchanged === true &&
  results.faultRollback.rejected === true &&
  results.faultRollback.rolledBack === true &&
  results.faultRollback.noPartialWrite === true &&
  results.faultRollback.recovered === true &&
  results.prototypeClean === true &&
  results.control.imported === true &&
  results.control.titlePresent === true &&
  results.control.dialogClosed === true &&
  results.mergeDeviceLink.imported === true &&
  results.mergeDeviceLink.dialogClosed === true &&
  results.replaceLink.imported === true &&
  results.replaceLink.clearedExisting === true &&
  results.replaceLink.linked === true &&
  results.replaceLink.dialogClosed === true;

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/backup-hostile.png");
close();
