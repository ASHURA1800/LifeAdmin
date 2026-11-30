/* KDF versioning, end to end against the real app:
   - a vault sealed by the old build (210k, no metadata) must unlock and be re-sealed at 600k,
   - the re-sealed rows must no longer open with the old cost,
   - a backup written by the old build (210k, no `kdf`) must still import,
   - a backup declaring an absurd derivation cost must be refused quickly instead of hanging.
   Fixtures are built here with WebCrypto, exactly as documented on disk, so a format change
   shows up as a fixture that will not decrypt rather than one that quietly follows app code. */
import fs from "node:fs/promises";
import path from "node:path";
import {
  APP,
  clickInDialog,
  clickText,
  close,
  evaluate,
  resetApp,
  saveScreenshot,
  send,
  setFile,
  setValue,
  sleep,
  text,
  waitFor,
} from "./cdp.mjs";

const PASS = "legacy vault passphrase 7";
const LEGACY_ITERATIONS = 210_000;
const CURRENT_ITERATIONS = 600_000;
const FIXTURES = "/tmp/la-kdf-fixtures";
const LEGACY_DOC_TITLE = "Legacy utility bill";
const ORIGIN = new URL(APP).origin;

const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");
const fromBase64 = (value) => new Uint8Array(Buffer.from(value, "base64"));

async function derive(passphrase, salt, iterations) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value)),
  );
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return toBase64(out);
}

const readSecurity = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const row = await new Promise((res) => { const q = db.transaction("kv","readonly").objectStore("kv").get("security"); q.onsuccess = () => res(q.result); });
    return row ? row.value : null;
  })()`);

const vaultRows = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rows = await new Promise((res) => { const q = db.transaction("vault","readonly").objectStore("vault").getAll(); q.onsuccess = () => res(q.result); });
    return rows.map((r) => ({ id: r.id, encrypted: r.encrypted, item: r.item, ciphertext: r.ciphertext }));
  })()`);

await resetApp();

/* Replace the vault with rows written the way the old build wrote them: one 210k key, a verifier,
   and a security record carrying only salt + verifier. */
const legacy = await evaluate(`(async () => {
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = b64(saltBytes);
  const material = await crypto.subtle.importKey("raw", enc.encode(${JSON.stringify(PASS)}), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: ${LEGACY_ITERATIONS}, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const seal = async (value) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(value)));
    const out = new Uint8Array(iv.length + cipher.length);
    out.set(iv); out.set(cipher, iv.length);
    return b64(out);
  };
  const now = new Date().toISOString();
  const rows = [];
  for (const [index, title] of ["Legacy Passport", "Legacy Insurance"].entries()) {
    const plain = {
      id: "legacy-row-" + index, title, kind: "identity", holder: "A Person", reference: "REF-" + index,
      issuer: "Old Authority", issuedOn: null, expiresOn: null, notes: "sealed at 210k",
      fields: [], documentId: null, createdAt: now, updatedAt: now,
    };
    rows.push({
      id: plain.id, encrypted: true, ciphertext: await seal(JSON.stringify(plain)), item: null,
      createdAt: now, updatedAt: now,
    });
  }
  const verifier = await seal("lifeadmin.vault.v1");
  const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(["vault", "kv"], "readwrite");
  tx.objectStore("vault").clear();
  for (const row of rows) tx.objectStore("vault").put(row);
  tx.objectStore("kv").put({ id: "security", value: { salt, verifier } });
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  return { salt, verifier, ciphertexts: rows.map((row) => row.ciphertext) };
})()`);

await send("Page.reload");
await sleep(2500);
await send("Page.navigate", { url: `${ORIGIN}/#/vault` });
await sleep(1500);
const legacyLocked = (await text()).includes("Your vault is locked");

await setValue("#unlock-pass", PASS);
await clickText("Unlock vault");
// The first unlock performs 210k (open) + 210k + 600k (re-seal) derivations, so wait for the rows.
const unlockedAfterUpgrade = await waitFor(
  `document.body.innerText.includes("Legacy Passport")`,
  30_000,
);
const securityAfter = await readSecurity();
const rowsAfter = await vaultRows();

const securityUpgraded =
  securityAfter?.version === 2 &&
  securityAfter?.kdf?.iterations === CURRENT_ITERATIONS &&
  securityAfter?.upgradingFrom === null;
const rowsReSealed =
  rowsAfter.length === 2 &&
  rowsAfter.every((row) => row.encrypted && row.item === null) &&
  rowsAfter.every((row) => !legacy.ciphertexts.includes(row.ciphertext));

/* The old 210k key must no longer open the re-sealed rows. */
const oldCostRejected = await evaluate(`(async () => {
  const enc = new TextEncoder();
  const fromB64 = (v) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
  const material = await crypto.subtle.importKey("raw", enc.encode(${JSON.stringify(PASS)}), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromB64(${JSON.stringify(legacy.salt)}), iterations: ${LEGACY_ITERATIONS}, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const rows = ${JSON.stringify(rowsAfter.map((row) => row.ciphertext))};
  const raw = fromB64(rows[0]);
  try {
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, key, raw.subarray(12));
    return false;
  } catch {
    return true;
  }
})()`);

/* The upgraded record must survive a reload and a fresh unlock. */
await send("Page.reload");
await sleep(2500);
await send("Page.navigate", { url: `${ORIGIN}/#/vault` });
await sleep(1500);
await setValue("#unlock-pass", PASS);
await clickText("Unlock vault");
const survivesReload = await waitFor(
  `document.body.innerText.includes("Legacy Insurance")`,
  30_000,
);

/* Interrupted upgrade: the security record already points at the new key while one row is still
   sealed with the old one. Unlocking must open both and finish the move. */
const mixed = await evaluate(`(async () => {
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
  const newSaltBytes = crypto.getRandomValues(new Uint8Array(16));
  const oldSaltBytes = crypto.getRandomValues(new Uint8Array(16));
  const derive = async (saltBytes, iterations) => {
    const material = await crypto.subtle.importKey("raw", enc.encode(${JSON.stringify(PASS)}), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  };
  const newKey = await derive(newSaltBytes, ${CURRENT_ITERATIONS});
  const oldKey = await derive(oldSaltBytes, ${LEGACY_ITERATIONS});
  const seal = async (key, value) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(value)));
    const out = new Uint8Array(iv.length + cipher.length);
    out.set(iv); out.set(cipher, iv.length);
    return b64(out);
  };
  const now = new Date().toISOString();
  const item = (id, title) => JSON.stringify({
    id, title, kind: "identity", holder: "A Person", reference: "MIXED", issuer: "Mixed Authority",
    issuedOn: null, expiresOn: null, notes: "half-upgraded", fields: [], documentId: null,
    createdAt: now, updatedAt: now,
  });
  const rows = [
    { id: "mixed-new", encrypted: true, ciphertext: await seal(newKey, item("mixed-new", "Mixed New")), item: null, createdAt: now, updatedAt: now },
    { id: "mixed-old", encrypted: true, ciphertext: await seal(oldKey, item("mixed-old", "Mixed Old")), item: null, createdAt: now, updatedAt: now },
  ];
  const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(["vault", "kv"], "readwrite");
  tx.objectStore("vault").clear();
  for (const row of rows) tx.objectStore("vault").put(row);
  tx.objectStore("kv").put({ id: "security", value: {
    salt: b64(newSaltBytes),
    verifier: await seal(newKey, "lifeadmin.vault.v1"),
    version: 2,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: ${CURRENT_ITERATIONS} },
    upgradingFrom: { salt: b64(oldSaltBytes), verifier: await seal(oldKey, "lifeadmin.vault.v1"), iterations: ${LEGACY_ITERATIONS} },
  } });
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  return { oldCiphertext: rows[1].ciphertext };
})()`);

await send("Page.reload");
await sleep(2500);
await send("Page.navigate", { url: `${ORIGIN}/#/vault` });
await sleep(1500);
await setValue("#unlock-pass", PASS);
await clickText("Unlock vault");
const mixedRecovered = await waitFor(
  `document.body.innerText.includes("Mixed Old") && document.body.innerText.includes("Mixed New")`,
  30_000,
);
const securityAfterMixed = await readSecurity();
const mixedRows = await vaultRows();
// The row already sealed with the active key is skipped on purpose; the old-key row must move.
const mixedFinished =
  securityAfterMixed?.upgradingFrom === null &&
  securityAfterMixed?.kdf?.iterations === CURRENT_ITERATIONS &&
  mixedRows.find((row) => row.id === "mixed-old")?.ciphertext !== mixed.oldCiphertext &&
  mixedRows.every((row) => row.encrypted && row.item === null);

/* A backup written by the old build: sealed at 210k and carrying no `kdf` field. */
const now = new Date().toISOString();
const legacyDoc = {
  id: "legacy-doc-1",
  title: LEGACY_DOC_TITLE,
  category: "bill",
  fileName: "legacy.pdf",
  mimeType: "application/pdf",
  sizeBytes: 10,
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
  createdAt: now,
  updatedAt: now,
};
const payload = {
  documents: [legacyDoc],
  reminders: [],
  subscriptions: [],
  bills: [],
  warranties: [],
  vault: [],
  settings: { currency: "USD" },
  blobs: [],
};
const backupSalt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
const backupKey = await derive(PASS, backupSalt, LEGACY_ITERATIONS);
const legacyBackup = {
  format: "lifeadmin-backup",
  version: 1,
  encrypted: true,
  exportedAt: now,
  salt: backupSalt,
  payload: await seal(backupKey, JSON.stringify(payload)),
};
await fs.mkdir(FIXTURES, { recursive: true });
const legacyBackupPath = path.join(FIXTURES, "legacy-210k-backup.json");
await fs.writeFile(legacyBackupPath, JSON.stringify(legacyBackup, null, 2), "utf8");

await send("Page.navigate", { url: `${ORIGIN}/#/settings` });
await sleep(1500);
await clickText("Restore backup");
await sleep(700);
await setFile('input[type="file"]', legacyBackupPath);
await sleep(1200);
await setValue("#imp-pass", PASS);
await sleep(300);
await clickInDialog("Restore");
const legacyBackupRestored = await waitFor(
  `document.body.innerText.includes("Backup merged into this device")`,
  30_000,
);
await send("Page.navigate", { url: `${ORIGIN}/#/documents` });
await sleep(1500);
const legacyBackupImported = (await text()).includes(LEGACY_DOC_TITLE);

/* A crafted backup that asks for billions of rounds must be refused at parse time. */
const absurdBackupPath = path.join(FIXTURES, "absurd-cost-backup.json");
await fs.writeFile(
  absurdBackupPath,
  JSON.stringify(
    {
      ...legacyBackup,
      kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 5_000_000_000 },
    },
    null,
    2,
  ),
  "utf8",
);

await send("Page.navigate", { url: `${ORIGIN}/#/settings` });
await sleep(1500);
await clickText("Restore backup");
await sleep(700);
const startedAt = Date.now();
await setFile('input[type="file"]', absurdBackupPath);
const absurdRefused = await waitFor(
  `document.body.innerText.includes("unsupported key-derivation cost")`,
  8000,
);
const absurdMs = Date.now() - startedAt;
await clickInDialog("Cancel").catch(() => {});
await sleep(400);

/* A vault from a build with a newer format must be refused as such, not blamed on the passphrase. */
const newer = await evaluate(`(async () => {
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const material = await crypto.subtle.importKey("raw", enc.encode(${JSON.stringify(PASS)}), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: ${CURRENT_ITERATIONS}, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const seal = async (value) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(value)));
    const out = new Uint8Array(iv.length + cipher.length);
    out.set(iv); out.set(cipher, iv.length);
    return b64(out);
  };
  const now = new Date().toISOString();
  const ciphertext = await seal(JSON.stringify({
    id: "newer-row", title: "Future Passport", kind: "identity", holder: "A Person", reference: "FUTURE",
    issuer: "Future Authority", issuedOn: null, expiresOn: null, notes: "", fields: [], documentId: null,
    createdAt: now, updatedAt: now,
  }));
  const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(["vault", "kv"], "readwrite");
  tx.objectStore("vault").clear();
  tx.objectStore("vault").put({ id: "newer-row", encrypted: true, ciphertext, item: null, createdAt: now, updatedAt: now });
  tx.objectStore("kv").put({ id: "security", value: {
    salt: b64(saltBytes),
    verifier: await seal("lifeadmin.vault.v1"),
    version: 3,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: ${CURRENT_ITERATIONS} },
    upgradingFrom: null,
  } });
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  return { ciphertext };
})()`);

await send("Page.reload");
await sleep(2500);
await send("Page.navigate", { url: `${ORIGIN}/#/vault` });
await sleep(1500);
await setValue("#unlock-pass", PASS);
await clickText("Unlock vault");
await sleep(3500);
const newerBody = await text();
const newerVersionRefused = newerBody.includes("newer version of LifeAdmin");
const newerNotBlamedOnPassphrase = !newerBody.includes("does not match");
const newerRows = await vaultRows();
const newerRowsUntouched =
  newerRows.length === 1 &&
  newerRows[0].id === "newer-row" &&
  newerRows[0].ciphertext === newer.ciphertext;

const passed =
  legacyLocked &&
  unlockedAfterUpgrade &&
  securityUpgraded &&
  rowsReSealed &&
  oldCostRejected === true &&
  survivesReload &&
  mixedRecovered &&
  mixedFinished &&
  legacyBackupRestored &&
  legacyBackupImported &&
  absurdRefused &&
  absurdMs < 8000 &&
  newerVersionRefused &&
  newerNotBlamedOnPassphrase &&
  newerRowsUntouched;

console.log(
  JSON.stringify(
    {
      passed,
      legacyLocked,
      unlockedAfterUpgrade,
      securityUpgraded,
      securityIterations: securityAfter?.kdf?.iterations ?? null,
      upgradingFrom: securityAfter?.upgradingFrom ?? null,
      rowsReSealed,
      oldCostRejected,
      survivesReload,
      mixedRecovered,
      mixedFinished,
      legacyBackupRestored,
      legacyBackupImported,
      absurdRefused,
      absurdMs,
      newerVersionRefused,
      newerNotBlamedOnPassphrase,
      newerRowsUntouched,
    },
    null,
    2,
  ),
);
await saveScreenshot("/tmp/vault-kdf.png");
close();
