/* End-to-end check of the offline promise:
   build the production bundle, serve it with vite preview, seed records, go offline through
   CDP network emulation and reload — the service worker must boot the app and its records.
   Builds each run; QA_SKIP_BUILD=1 reuses the existing dist/, PREVIEW_PORT changes 4173. */
import { clickText, close, evaluate, resetApp, saveScreenshot, send, sleep, text, waitFor } from "./cdp.mjs";
import { buildApp, handleShutdown, startPreview } from "./preview.mjs";

const PORT = Number(process.env.PREVIEW_PORT ?? 4173);
const ORIGIN = `http://127.0.0.1:${PORT}`;

const appData = () =>
  evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (name) => new Promise((res) => { const q = db.transaction(name, "readonly").objectStore(name).getAll(); q.onsuccess = () => res(q.result); });
    const docs = await all("documents");
    return { documentCount: docs.length, titles: docs.map((d) => d.title), vaultCount: (await all("vault")).length };
  })()`);
const serviceWorkerState = () =>
  evaluate(`(async () => ({
    controller: Boolean(navigator.serviceWorker.controller),
    caches: await caches.keys(),
    shellCached: Boolean(await caches.match("./index.html")),
  }))()`);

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

  // A clean origin, seeded so there are records to read back while offline.
  await resetApp(ORIGIN);
  await clickText("Add example data");
  await sleep(400);
  await clickText("Add examples");
  await sleep(1200);
  const before = await appData();
  results.seeded = { documents: before.documentCount, vault: before.vaultCount };

  // Let the service worker take control and cache the hashed assets, then confirm it is caching.
  results.controlled = await waitFor("navigator.serviceWorker.controller !== null", 10_000);
  await send("Page.reload");
  await sleep(2500);
  await waitFor('document.body.innerText.includes("Documents")');
  results.online = await serviceWorkerState();
  results.csp = await evaluate(`(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const content = meta?.content || "";
    return {
      present: Boolean(meta),
      scriptSrcSelf: content.includes("script-src 'self'"),
      frameSrcNone: content.includes("frame-src 'none'"),
    };
  })()`);

  // Go offline through CDP, then stop the preview server too, so no HTTP path is left: the
  // reload below can only be served by the service worker's cache.
  await send("Network.enable");
  await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await sleep(500);
  await stopPreview();
  results.offlineEmulated = {
    online: await evaluate("navigator.onLine"),
    previewStopped: true,
    httpCacheBypassed: true,
    networkReallyDown: await evaluate(`fetch("http://127.0.0.1:9/probe").then(() => false, () => true)`),
  };

  await send("Page.reload");
  await sleep(2500);
  results.reload = {
    booted: await waitFor('document.querySelector("#root")?.children.length > 0 && document.body.innerText.includes("Documents")', 15_000),
    title: await evaluate("document.title"),
    stillOffline: await evaluate("navigator.onLine === false"),
    serviceWorker: await serviceWorkerState(),
  };

  // Records must still be readable from IndexedDB and rendered from the cached shell.
  await evaluate('location.hash = "#/documents"');
  await sleep(1200);
  const after = await appData();
  const body = await text();
  results.records = {
    documents: after.documentCount,
    vault: after.vaultCount,
    countsMatch: after.documentCount === before.documentCount && after.vaultCount === before.vaultCount,
    titlesMatch: after.titles.every((title) => body.includes(title)),
    rendered: body.includes("Home insurance policy") && body.includes("Electricity bill"),
  };

  await send("Network.setCacheDisabled", { cacheDisabled: false });
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await send("Network.disable");

  const { reload, offlineEmulated, records } = results;
  results.passed =
    (results.build?.ok ?? true) &&
    results.controlled === true &&
    results.online.controller === true &&
    results.online.shellCached === true &&
    results.csp.present === true &&
    results.csp.scriptSrcSelf === true &&
    results.csp.frameSrcNone === true &&
    offlineEmulated.online === false &&
    offlineEmulated.previewStopped === true &&
    offlineEmulated.httpCacheBypassed === true &&
    offlineEmulated.networkReallyDown === true &&
    reload.booted === true &&
    reload.stillOffline === true &&
    reload.serviceWorker.controller === true &&
    records.countsMatch === true &&
    records.rendered === true &&
    records.titlesMatch === true;

  console.log(JSON.stringify(results, null, 2));
  await saveScreenshot("/tmp/offline-pwa.png");
} finally {
  await stopPreview();
  close();
}
