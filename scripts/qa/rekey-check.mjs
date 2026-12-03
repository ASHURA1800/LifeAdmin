/* Focused check: enable encryption, re-key via changePassphrase, prove old passphrase fails
   and new passphrase recovers the same vault rows, without plaintext ever being written. */
import { clickText, close, enableProTier, evaluate, resetApp, saveScreenshot, send, setValue, sleep, text } from "./cdp.mjs";

const vaultRows = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rows = await new Promise((res) => { const q = db.transaction("vault","readonly").objectStore("vault").getAll(); q.onsuccess = () => res(q.result); });
    return rows.map((r) => ({ id: r.id, encrypted: r.encrypted, item: r.item, ciphertext: r.ciphertext }));
  })()`);

const OLD = "correct horse battery staple";
const NEW = "a fresh rekey passphrase 42";

await resetApp();
await enableProTier();

// Seed vault records so migration and re-keying have real data.
await clickText("Add example data");
await sleep(400);
await clickText("Add examples");
await sleep(1200);

await evaluate('location.hash = "#/vault"');
await sleep(900);
if (!(await text()).includes("Set passphrase")) throw new Error("vault did not offer Set passphrase");
await clickText("Set passphrase");
await sleep(400);
await setValue("#enc-pass", OLD);
await setValue("#enc-pass2", OLD);
await clickText("Turn on encryption");
await sleep(3000);

const afterEnable = await vaultRows();
const before = new Map(afterEnable.map((r) => [r.id, r.ciphertext]));

// Re-key in place.
await clickText("Change passphrase");
await sleep(400);
await setValue("#chg-current", OLD);
await setValue("#chg-next", NEW);
await setValue("#chg-confirm", NEW);
await clickText("Update passphrase");
await sleep(3500);

const afterRekey = await vaultRows();
const rekeyed = afterRekey.length > 0 && afterRekey.every((r) => r.encrypted && r.item === null && r.ciphertext);
const ciphertextChanged = afterRekey.every((r) => before.get(r.id) !== r.ciphertext);

// Reload: the key lives only in memory, so the vault must be locked.
await send("Page.reload");
await sleep(2000);
const lockedAfterReload = (await text()).includes("Your vault is locked");

// Old passphrase must fail...
await setValue("#unlock-pass", OLD);
await clickText("Unlock vault");
await sleep(1500);
const oldRejected = (await text()).includes("does not match");

// ...and the new one must open the same records.
await setValue("#unlock-pass", NEW);
await clickText("Unlock vault");
await sleep(2000);
const body = await text();
const stillEncryptedAtRest = (await vaultRows()).every((r) => r.encrypted && r.item === null);

console.log(
  JSON.stringify(
    {
      rowsBefore: afterEnable.length,
      allEncryptedAfterEnable: afterEnable.every((r) => r.encrypted && r.item === null),
      rowsAfterRekey: afterRekey.length,
      rekeyed,
      ciphertextChanged,
      lockedAfterReload,
      oldRejected,
      unlockedWithNew: body.includes("Add record") && body.includes("Passport"),
      stillEncryptedAtRest,
      changedRows: afterRekey.filter((r) => before.get(r.id) !== r.ciphertext).length,
    },
    null,
    2,
  ),
);
await saveScreenshot("/tmp/rekey-shot.png");
close();
