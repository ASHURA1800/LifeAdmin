/* Shared Chrome DevTools Protocol plumbing for the QA harnesses.
   Importing this module connects to the browser at CDP (default port 9223) and enables the
   Page and Runtime domains, so a script describes one flow instead of repeating the protocol. */
import fs from "node:fs/promises";

export const APP = process.env.APP ?? "http://127.0.0.1:5273/";
const endpoint = process.env.CDP ?? "http://127.0.0.1:9223";

async function discover() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`${endpoint}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no chromium");
}

const ws = new WebSocket(await discover());
const pending = new Map();
let seq = 0;
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
};
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

export const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

export const evaluate = async (expression) => {
  const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "eval failed");
  }
  return res.result?.value;
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const text = () => evaluate("document.body.innerText");

export const clickText = (needle, selector = "button, a") =>
  evaluate(`(() => {
    const wanted = ${JSON.stringify(needle)}.toLowerCase();
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) =>
      (node.textContent || "").trim().toLowerCase().includes(wanted));
    if (!el) return false;
    el.click();
    return true;
  })()`);

export const clickInDialog = (label) =>
  evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return false;
    const el = [...dialog.querySelectorAll("button")].find((node) => (node.textContent || "").trim() === ${JSON.stringify(label)});
    if (!el) return false;
    el.click();
    return true;
  })()`);

export const clickCard = (title) =>
  evaluate(`(() => {
    const el = [...document.querySelectorAll("button")].find((node) => (node.textContent || "").includes(${JSON.stringify(title)}));
    if (!el) return false;
    el.click();
    return true;
  })()`);

/* Set an input's or select's value through the native setter so React sees the change. */
export const setValue = (selector, value) =>
  evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);

/* Attach a real file from disk to a file input, letting the browser type it from its extension. */
export const setFile = async (selector, path) => {
  const { root } = await send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`file input missing: ${selector}`);
  await send("DOM.setFileInputFiles", { files: [path], nodeId });
};

export const waitFor = async (expression, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return true;
    await sleep(250);
  }
  return false;
};

/* Start from an empty app: clear this origin's storage, then load a fresh document on Settings. */
export async function resetApp(origin = new URL(APP).origin) {
  await send("Page.navigate", { url: `${origin}/` });
  await sleep(700);
  await send("Storage.clearDataForOrigin", {
    origin,
    storageTypes: "indexeddb,local_storage,cache_storage",
  });
  await send("Page.reload");
  await sleep(1500);
  await send("Page.navigate", { url: `${origin}/#/settings` });
  await sleep(1800);
  // Dismiss first-run onboarding so a harness starts on a plain, interactive app.
  const body = await text();
  if (body.includes("Skip setup")) {
    await clickText("Skip setup");
    await sleep(800);
  } else if (body.includes("Welcome")) {
    await clickText("skip");
    await sleep(800);
  }
}

/* Encryption is gated behind the Plan switch, which is a local licence toggle in this build (there
   is no account or checkout). A harness that exercises encryption turns it on first. */
export async function enableProTier() {
  await send("Page.navigate", { url: `${new URL(APP).origin}/#/settings` });
  await sleep(900);
  const state = await evaluate(`(() => {
    const sw = document.querySelector('[role="switch"][aria-label="Pro features"]');
    if (!sw) return "missing";
    if (sw.getAttribute("aria-checked") === "true") return "already";
    sw.click();
    return "clicked";
  })()`);
  if (state === "missing") throw new Error("the Pro features switch was not found on Settings");
  if (!(await waitFor('document.body.innerText.includes("Pro active")', 5000))) {
    throw new Error("the Pro features switch did not turn on");
  }
}

export const saveScreenshot = async (path) => {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  await fs.writeFile(path, Buffer.from(shot.data, "base64"));
};

export const close = () => ws.close();

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
