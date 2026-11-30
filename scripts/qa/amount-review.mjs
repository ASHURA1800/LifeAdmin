/* Amount review for pre-fix records: seed amounts that a broken decimal parse would have stored
   100x too large, plus a legitimate whole-dollar amount that looks identical, then prove each row
   is only changed when accepted, the legitimate one can be kept, and exact amounts are not listed. */
import { clickInDialog, clickText, close, evaluate, resetApp, saveScreenshot, send, sleep, text, waitFor } from "./cdp.mjs";

const iso = new Date().toISOString();

const rowsOf = (store) =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return await new Promise((res) => { const q = db.transaction(${JSON.stringify(store)},"readonly").objectStore(${JSON.stringify(store)}).getAll(); q.onsuccess = () => res(q.result); });
  })()`);

await resetApp();

/* Seed straight into IndexedDB: a document, a bill and a warranty stored as 100x a decimal entry,
   one bill payment stored the same way, one legitimate whole-dollar bill, and an exact amount that
   the review must ignore. */
await evaluate(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const put = (name, row) => new Promise((res, rej) => {
    const t = db.transaction(name, "readwrite");
    t.objectStore(name).put(row);
    t.oncomplete = () => res(true);
    t.onerror = () => rej(t.error);
  });
  const at = ${JSON.stringify(iso)};
  await put("documents", {
    id: "doc-prefix", title: "CITY BOOKS receipt", category: "receipt", fileName: "receipt.png",
    mimeType: "image/png", sizeBytes: 4096, blobId: null,
    extractedText: "CITY BOOKS\\n12 Mar 2026\\nTOTAL 42.50", issuer: "CITY BOOKS",
    issuedOn: null, expiresOn: null, amountCents: 425000, currency: "USD", notes: "", tags: [],
    reviewState: "unreviewed", encrypted: false, createdAt: at, updatedAt: at,
  });
  await put("bills", {
    id: "bill-legit", title: "Rent", provider: "Landlord", category: "rent", amountCents: 5000,
    currency: "USD", dueDate: at, paid: false, paidAt: null, recurrence: "monthly",
    intervalDays: null, notes: "", payments: [], createdAt: at, updatedAt: at,
  });
  await put("bills", {
    id: "bill-broken", title: "Internet", provider: "Fibre Co", category: "internet", amountCents: 650000,
    currency: "USD", dueDate: at, paid: false, paidAt: null, recurrence: "monthly",
    intervalDays: null, notes: "",
    payments: [{ id: "pay-prefix", paidAt: at, amountCents: 450000, note: "" }],
    createdAt: at, updatedAt: at,
  });
  await put("subscriptions", {
    id: "sub-exact", service: "Music", priceCents: 1299, currency: "USD", cycle: "monthly",
    nextRenewal: at, status: "active", notes: "", createdAt: at, updatedAt: at,
  });
  await put("warranties", {
    id: "war-prefix", product: "Kettle", store: "Home Store", purchaseDate: at, priceCents: 159900,
    currency: "USD", warrantyMonths: 12, warrantyEnd: at, serialNumber: "", supportInfo: "",
    notes: "", documentId: null, createdAt: at, updatedAt: at,
  });
  return true;
})()`);

await send("Page.reload");
await sleep(2000);
if (!(await text()).includes("Amounts")) throw new Error("Settings has no Amounts section");

/* Document, bill, bill payment, second bill and warranty look inflated; the 12.99 subscription does not. */
const flagged = await waitFor('document.body.innerText.includes("5 to review")', 6000);
const settingsText = await text();
const exactIgnored = !settingsText.includes("Music");

await clickText("Review amounts");
await sleep(600);
let body = await text();
const showsBothValues = body.includes("$4,250.00") && body.includes("$42.50");
const showsDocumentHint = body.includes("TOTAL 42.50");
const before = await rowsOf("documents");
const docBefore = before.find((r) => r.id === "doc-prefix")?.amountCents;

/* Dismissals are not decisions: × and Done only close the dialog. Nothing may be written, and the
   row plus the Settings flag must still be there after a reload. */
const dialogOpen = () => evaluate("!!document.querySelector('[role=\"dialog\"]')");
const toastMessage = () =>
  evaluate("[...document.querySelectorAll('[role=\"status\"]')].map((n) => n.innerText.trim()).join(' | ')");
const dismissalsOnDisk = async () => {
  const row = (await rowsOf("kv")).find((r) => r.id === "amountReviewKept");
  return row ? row.value : null;
};
const openReview = async () => {
  await clickText("Review amounts");
  await sleep(700);
};
const storesSnapshot = async () =>
  JSON.stringify({
    documents: await rowsOf("documents"),
    bills: await rowsOf("bills"),
    warranties: await rowsOf("warranties"),
    subscriptions: await rowsOf("subscriptions"),
    dismissals: await dismissalsOnDisk(),
  });

const storesBeforeDismiss = await storesSnapshot();

/* × in the dialog header. */
const xClicked = await evaluate(`(() => {
  const dialog = document.querySelector('[role="dialog"]');
  const close = dialog?.querySelector('[aria-label="Close dialog"]');
  if (!close) return false;
  close.click();
  return true;
})()`);
await sleep(500);
const closedByX = !(await dialogOpen());
const toastAfterX = await toastMessage();
const storesUntouchedByX = (await storesSnapshot()) === storesBeforeDismiss;

await send("Page.reload");
await sleep(2000);
const xFlagSurvivesReload = (await text()).includes("5 to review");
await openReview();
const xBody = await text();
const xRowSurvivesReload = xBody.includes("$4,250.00") && xBody.includes("$42.50");

/* Done in the dialog footer. */
const doneClicked = await clickInDialog("Done");
await sleep(500);
const closedByDone = !(await dialogOpen());
const toastAfterDone = await toastMessage();
const storesUntouchedByDone = (await storesSnapshot()) === storesBeforeDismiss;

await send("Page.reload");
await sleep(2000);
const doneFlagSurvivesReload = (await text()).includes("5 to review");
await openReview();
const doneBody = await text();
const doneRowSurvivesReload = doneBody.includes("$4,250.00") && doneBody.includes("$42.50");

/* Accept the document correction. */
await clickInDialog("Use $42.50");
await sleep(900);
const docsAfter = await rowsOf("documents");
const docAfter = docsAfter.find((r) => r.id === "doc-prefix")?.amountCents;
const rowRemoved = !(await text()).includes("$4,250.00");

/* Keep the legitimate whole-dollar rent bill: nothing may be written. */
await clickInDialog("Keep $50.00");
await sleep(400);
const billsAfterKeep = await rowsOf("bills");
const rentKept = billsAfterKeep.find((r) => r.id === "bill-legit")?.amountCents === 5000;

/* The bill itself and its recorded payment are corrected individually. */
await clickInDialog("Use $65.00");
await sleep(900);
await clickInDialog("Use $45.00");
await sleep(900);
const billsAfter = await rowsOf("bills");
const brokenBill = billsAfter.find((r) => r.id === "bill-broken");
const billCorrected = brokenBill?.amountCents === 6500;
const paymentCorrected = brokenBill?.payments?.[0]?.amountCents === 4500;

await clickInDialog("Use $15.99");
await sleep(900);
const warranties = await rowsOf("warranties");
const warrantyCorrected = warranties.find((r) => r.id === "war-prefix")?.priceCents === 1599;

/* Everything reviewed: the list empties and Settings reports nothing flagged. */
body = await text();
const listCleared = body.includes("Everything on this list has been reviewed.");
await clickInDialog("Done");
await sleep(500);
const nothingFlagged = (await text()).includes("Nothing flagged");

/* Corrections survive a reload; the kept row stays dismissed and the exact amount was never touched. */
await send("Page.reload");
await sleep(2000);
const stillNothingFlagged = (await text()).includes("Nothing flagged");
const afterReload = {
  document: (await rowsOf("documents")).find((r) => r.id === "doc-prefix")?.amountCents,
  bill: (await rowsOf("bills")).find((r) => r.id === "bill-broken")?.amountCents,
  payment: (await rowsOf("bills")).find((r) => r.id === "bill-broken")?.payments?.[0]?.amountCents,
  warranty: (await rowsOf("warranties")).find((r) => r.id === "war-prefix")?.priceCents,
  subscription: (await rowsOf("subscriptions")).find((r) => r.id === "sub-exact")?.priceCents,
};

const result = {
  flagged,
  exactIgnored,
  showsBothValues,
  showsDocumentHint,
  docBefore,
  docAfter,
  xClicked,
  closedByX,
  toastAfterX,
  storesUntouchedByX,
  xFlagSurvivesReload,
  xRowSurvivesReload,
  doneClicked,
  closedByDone,
  toastAfterDone,
  storesUntouchedByDone,
  doneFlagSurvivesReload,
  doneRowSurvivesReload,
  rowRemoved,
  rentKept,
  billCorrected,
  paymentCorrected,
  warrantyCorrected,
  listCleared,
  nothingFlagged,
  stillNothingFlagged,
  afterReload,
  passed:
    flagged &&
    exactIgnored &&
    showsBothValues &&
    showsDocumentHint &&
    docBefore === 425000 &&
    docAfter === 4250 &&
    xClicked &&
    closedByX &&
    toastAfterX === "" &&
    storesUntouchedByX &&
    xFlagSurvivesReload &&
    xRowSurvivesReload &&
    doneClicked &&
    closedByDone &&
    toastAfterDone === "" &&
    storesUntouchedByDone &&
    doneFlagSurvivesReload &&
    doneRowSurvivesReload &&
    rowRemoved &&
    rentKept &&
    billCorrected &&
    paymentCorrected &&
    warrantyCorrected &&
    listCleared &&
    nothingFlagged &&
    stillNothingFlagged &&
    afterReload.document === 4250 &&
    afterReload.bill === 6500 &&
    afterReload.payment === 4500 &&
    afterReload.warranty === 1599 &&
    afterReload.subscription === 1299,
};

console.log(JSON.stringify(result, null, 2));
await saveScreenshot("/tmp/amount-review-shot.png");
close();
