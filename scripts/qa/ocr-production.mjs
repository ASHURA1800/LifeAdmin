/* End-to-end check of local OCR under the production build's Content-Security-Policy:
   build the bundle, serve it with vite preview, upload the receipt image, let the on-device
   Tesseract worker run, and save the document. The wasm compile and worker must survive the CSP
   (`script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`), produce text, and raise no
   securitypolicyviolation events. Builds each run; QA_SKIP_BUILD=1 reuses dist/.
   OCR_PREVIEW_PORT changes 4174. */
import { clickText, close, evaluate, resetApp, saveScreenshot, setFile, sleep } from "./cdp.mjs";
import { buildApp, handleShutdown, startPreview } from "./preview.mjs";

const RECEIPT = new URL("./fixtures/receipt.png", import.meta.url).pathname;
const PORT = Number(process.env.OCR_PREVIEW_PORT ?? 4174);
const ORIGIN = `http://127.0.0.1:${PORT}`;

const dialogState = () =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const title = dialog?.querySelector("#doc-title");
    return {
      open: Boolean(dialog),
      title: title?.value ?? "",
      analyzed: (dialog?.innerText || "").includes("confidence"),
      error: (dialog?.querySelector('[role="alert"]')?.textContent || "").trim(),
      body: (dialog?.innerText || "").slice(0, 400),
    };
  })()`);
const storedDocument = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("lifeadmin");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const docs = await new Promise((res) => {
      const q = db.transaction("documents", "readonly").objectStore("documents").getAll();
      q.onsuccess = () => res(q.result);
    });
    const doc = docs[0];
    return doc
      ? { saved: true, title: doc.title, mimeType: doc.mimeType, textLength: doc.extractedText.length, hasBlob: Boolean(doc.blobId) }
      : { saved: false };
  })()`);

let preview = null;
const stopPreview = async () => {
  await preview?.stop();
  preview = null;
};
handleShutdown(stopPreview);

const results = { previewOrigin: ORIGIN };
try {
  results.build = await buildApp();
  preview = await startPreview(PORT);

  await resetApp(ORIGIN);
  results.csp = await evaluate(`(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    return { present: Boolean(meta), content: meta?.content ?? "" };
  })()`);
  // Record any policy violation for the rest of the run instead of guessing from failure text.
  await evaluate(`(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.__cspViolations.push({ directive: event.violatedDirective, blocked: event.blockedURI }),
    );
    return true;
  })()`);

  await evaluate('location.hash = "#/documents"');
  await sleep(1200);
  await clickText("Add document");
  await sleep(600);
  await setFile('[role="dialog"] input[type="file"]', RECEIPT);

  // First OCR run loads the Tesseract worker, wasm and language data from the local bundle.
  let scan = null;
  for (let i = 0; i < 120; i++) {
    scan = await dialogState();
    if (scan.analyzed || scan.error) break;
    await sleep(1000);
  }
  results.scan = scan;

  results.saveClicked = scan?.analyzed ? await clickText("Save document") : false;
  let closed = false;
  for (let i = 0; i < 20; i++) {
    closed = await evaluate(`document.querySelector('[role="dialog"]') === null`);
    if (closed) break;
    await sleep(500);
  }
  results.documentSaved = closed;
  if (!closed) results.afterSave = await dialogState();
  results.stored = await storedDocument();
  results.cspViolations = await evaluate("window.__cspViolations");

  results.passed =
    (results.build?.ok ?? true) &&
    results.csp.present === true &&
    results.scan?.analyzed === true &&
    results.scan.error === "" &&
    results.scan.title.trim().length > 0 &&
    results.stored.saved === true &&
    results.stored.mimeType === "image/png" &&
    results.stored.hasBlob === true &&
    results.stored.textLength > 20 &&
    results.cspViolations.length === 0 &&
    results.documentSaved === true;

  console.log(JSON.stringify(results, null, 2));
  await saveScreenshot("/tmp/ocr-production.png");
} finally {
  await stopPreview();
  close();
}
