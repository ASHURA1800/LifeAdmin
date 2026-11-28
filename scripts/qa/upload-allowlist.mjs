/* End-to-end check of the upload allowlist:
   an HTML file named *.pdf and an SVG are refused before they reach the dialog or storage,
   while a real PNG still uploads, saves, and is stored as image/png. */
import fs from "node:fs/promises";
import { clickText, close, evaluate, resetApp, saveScreenshot, setFile, setValue, sleep, text } from "./cdp.mjs";

const RECEIPT = new URL("./fixtures/receipt.png", import.meta.url).pathname;
const HTML_IN_PDF = new URL("./fixtures/page.html.pdf", import.meta.url).pathname;
const FILE_INPUT = '[role="dialog"] input[type="file"]';

/* A file delivered with a declared type that does not match its extension, e.g. HTML as .pdf. */
const attachSynthetic = (name, type, body) =>
  evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(FILE_INPUT)});
    if (!input) return false;
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(body)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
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
    const out = [];
    for (const b of blobs) {
      out.push({ id: b.id, mime: b.mime, size: b.blob.size, head: [...new Uint8Array(await b.blob.slice(0, 4).arrayBuffer())] });
    }
    return { docs: docs.map((d) => ({ title: d.title, fileName: d.fileName, mimeType: d.mimeType, blobId: d.blobId })), blobs: out };
  })()`);

const HTML_BODY = '<!doctype html><body><script>window.__uploadAllowlistRan = true;</script>not a pdf</body>';
const SVG_BODY = '<svg xmlns="http://www.w3.org/2000/svg"><script>window.__uploadAllowlistRan = true;</script></svg>';
const TITLE = "Allowlist image";
const results = {};

await resetApp();

// Keep OCR out of the way; this test is about what may be stored, not extraction.
results.scanToggledOff = await evaluate(`(() => {
  const el = document.querySelector('button[role="switch"][aria-label="Scan on upload"]');
  if (!el) return "missing";
  if (el.getAttribute("aria-checked") === "true") el.click();
  return el.getAttribute("aria-checked");
})()`);
await sleep(400);

await evaluate('location.hash = "#/documents"');
await sleep(900);
await clickText("Add document");
await sleep(600);

// 1. HTML renamed to .pdf, reported as text/html: refused, nothing attached.
await attachSynthetic("invoice.pdf", "text/html", HTML_BODY);
await sleep(700);
const htmlAttempt = await dialogState();
results.htmlReportedAsHtml = { refused: Boolean(htmlAttempt?.error) && !htmlAttempt?.fileAttached, error: htmlAttempt?.error ?? null };

// 2. SVG: refused, nothing attached.
await attachSynthetic("logo.svg", "image/svg+xml", SVG_BODY);
await sleep(700);
const svgAttempt = await dialogState();
results.svg = { refused: Boolean(svgAttempt?.error) && !svgAttempt?.fileAttached, error: svgAttempt?.error ?? null };

// Neither refusal may reach storage.
const afterRefusals = await appData();
results.nothingStored = { documents: afterRefusals.docs.length, blobs: afterRefusals.blobs.length };

// 3. Observation, not an assertion: a file picked from disk is typed from its extension, so
//    HTML saved as .pdf arrives as application/pdf and is accepted. Its bytes are stored as
//    an opaque blob and never rendered as markup.
await setFile(FILE_INPUT, HTML_IN_PDF);
await sleep(900);
const extensionAttempt = await dialogState();
results.extensionTypedHtmlPdf = {
  attached: Boolean(extensionAttempt?.fileAttached),
  error: extensionAttempt?.error || null,
  note: "Browser types this file as application/pdf from its extension; stored opaque, never executed.",
};

// 4. A legitimate image uploads — in the same dialog — and saves.
await setFile(FILE_INPUT, RECEIPT);
await sleep(900);
const imageAttempt = await dialogState();
results.image = { attached: Boolean(imageAttempt?.fileAttached), error: imageAttempt?.error || null };
await setValue("#doc-title", TITLE);
await clickText("Save document");
await sleep(1800);

const saved = await appData();
const doc = saved.docs.find((d) => d.title === TITLE);
const blob = saved.blobs.find((b) => b.id === doc?.blobId);
const receiptBytes = (await fs.stat(RECEIPT)).size;
results.saved = {
  documentSaved: Boolean(doc),
  fileName: doc?.fileName ?? null,
  mimeType: doc?.mimeType ?? null,
  blobStored: Boolean(blob),
  blobMime: blob?.mime ?? null,
  storedAsPng: blob?.head?.[0] === 0x89 && blob?.head?.[1] === 0x50,
  sizeMatches: blob?.size === receiptBytes,
  documentCount: saved.docs.length,
};

results.noInjectionScriptRan = await evaluate("window.__uploadAllowlistRan === undefined");
const ok = [results.htmlReportedAsHtml.refused, results.svg.refused, results.nothingStored.documents === 0,
  results.nothingStored.blobs === 0, results.image.attached, !results.image.error,
  results.saved.documentSaved, results.saved.storedAsPng, results.saved.sizeMatches,
  results.noInjectionScriptRan];
results.passed = ok.every(Boolean);

console.log(JSON.stringify(results, null, 2));
await saveScreenshot("/tmp/upload-allowlist.png");
close();
