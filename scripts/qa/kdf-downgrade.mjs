/* Downgrade check: open a vault the current build already re-sealed at 600k with the pre-KDF build,
   and prove it refuses the correct passphrase without writing anything, then that the current build
   still opens it. The old code path is the same frontend bundle the old desktop binary embeds, so
   no Rust rebuild is needed: only that commit's `vite build` is produced, once, and cached.

   Usage:
     bun scripts/qa/kdf-downgrade.mjs
     KDF_LEGACY_REF=<commit> bun scripts/qa/kdf-downgrade.mjs   # check another pre-KDF revision
     CHROME_BIN=/path/to/chromium bun scripts/qa/kdf-downgrade.mjs

   Standalone on purpose: it runs its own static server and its own headless browser, because it has
   to serve two different bundles on one origin. It is not part of run-all.mjs.

   Cached bundle: .qa/legacy-kdf-<ref>/ (gitignored). Delete that directory to rebuild it. */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const LEGACY_REF = process.env.KDF_LEGACY_REF ?? "034669c";
const CACHE = path.join(ROOT, ".qa", `legacy-kdf-${LEGACY_REF}`);
const CHROME = process.env.CHROME_BIN ?? "chromium";
const PASS = "correct horse battery staple";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".gz": "application/gzip",
  ".txt": "text/plain; charset=utf-8",
};

const run = (command, args, cwd) => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed in ${cwd}\n${result.stdout ?? ""}${result.stderr ?? ""}`,
    );
  }
  return result.stdout ?? "";
};

const exists = async (file) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

/* The check only means something against a build that predates the KDF metadata. */
function assertPreKdfRef() {
  const cryptoSource = run("git", ["show", `${LEGACY_REF}:src/lib/crypto.ts`], ROOT);
  if (cryptoSource.includes("KDF_ITERATIONS")) {
    throw new Error(
      `${LEGACY_REF} already supports versioned KDF parameters, so it cannot stand in for an old build. ` +
        "Set KDF_LEGACY_REF to a commit before the versioned key derivation.",
    );
  }
}

async function ensureLegacyBundle() {
  if (await exists(path.join(CACHE, "index.html"))) return { dir: CACHE, built: false };

  assertPreKdfRef();
  const worktree = path.join(ROOT, ".qa", `legacy-worktree-${process.pid}`);
  await fs.rm(worktree, { recursive: true, force: true });
  run("git", ["worktree", "add", "--detach", worktree, LEGACY_REF], ROOT);
  try {
    // Reuse the installed dependencies instead of downloading them again.
    await fs.symlink(path.join(ROOT, "node_modules"), path.join(worktree, "node_modules"), "dir");
    run("bun", ["run", "build"], worktree);
    await fs.mkdir(CACHE, { recursive: true });
    await fs.cp(path.join(worktree, "dist"), CACHE, { recursive: true });
  } finally {
    run("git", ["worktree", "remove", "--force", worktree], ROOT);
    run("git", ["worktree", "prune"], ROOT);
  }
  return { dir: CACHE, built: true };
}

async function ensureCurrentBundle() {
  if (await exists(path.join(ROOT, "dist", "index.html"))) return;
  console.log("dist/ is missing, building the current bundle first…");
  run("bun", ["run", "build"], ROOT);
}

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const waitForDevTools = async (endpoint, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await (await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(1000) })).json();
      if (typeof info.webSocketDebuggerUrl === "string") return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
};

const legacy = await ensureLegacyBundle();
console.log(`Legacy bundle ${legacy.built ? "built" : "reused from cache"}: ${legacy.dir} (${LEGACY_REF})`);
await ensureCurrentBundle();

/* One origin, two bundles: the served directory is swapped after the vault exists, so the old code
   reads exactly the same IndexedDB the new code wrote. */
const currentDir = path.join(ROOT, "dist");
let servedDir = currentDir;
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    const filePath = path.join(servedDir, pathname);
    if (!filePath.startsWith(servedDir)) return new Response("forbidden", { status: 403 });
    const file = Bun.file(filePath);
    if (!(await file.exists())) return new Response("not found", { status: 404 });
    return new Response(file, {
      headers: {
        "content-type": MIME[path.extname(filePath)] ?? "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  },
});

const cdpPort = await freePort();
const profile = await fs.mkdtemp(path.join(os.tmpdir(), "la-downgrade-"));
const chromeArgs = [
  "--headless=new",
  "--disable-dev-shm-usage",
  "--remote-debugging-address=127.0.0.1",
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--disable-gpu",
  "about:blank",
];
if (process.getuid?.() === 0) chromeArgs.unshift("--no-sandbox");
const chrome = spawn(CHROME, chromeArgs, { stdio: "ignore" });
const cdp = `http://127.0.0.1:${cdpPort}`;

let exitCode = 1;
try {
  if (!(await waitForDevTools(cdp))) throw new Error(`Chromium did not expose DevTools on ${cdp}`);

  process.env.CDP = cdp;
  process.env.APP = `${origin}/`;
  const { clickInDialog, clickText, close, evaluate, resetApp, send, setFile, setValue, sleep, text } =
    await import("./cdp.mjs");

  const readState = () =>
    evaluate(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open("lifeadmin"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const all = (store) => new Promise((res) => { const q = db.transaction(store, "readonly").objectStore(store).getAll(); q.onsuccess = () => res(q.result); });
      const one = (store, key) => new Promise((res) => { const q = db.transaction(store, "readonly").objectStore(store).get(key); q.onsuccess = () => res(q.result); });
      const security = await one("kv", "security");
      const rows = await all("vault");
      return { security: security ? security.value : null, rows: rows.map((r) => ({ id: r.id, ciphertext: r.ciphertext, item: r.item })) };
    })()`);

  /* 1. Create a real vault with the current build, so it is sealed at the current KDF cost. */
  await resetApp(origin);
  await clickText("Add example data");
  await sleep(600);
  await clickText("Add examples");
  await sleep(2000);
  await evaluate('location.hash = "#/vault"');
  await sleep(1500);
  await clickText("Set passphrase");
  await sleep(600);
  await setValue("#enc-pass", PASS);
  await setValue("#enc-pass2", PASS);
  await clickText("Turn on encryption");
  await sleep(5000);

  // A service worker from this build must not answer for the legacy bundle.
  await evaluate(`(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    return true;
  })()`);

  const seeded = await readState();
  const seededIterations = seeded.security?.kdf?.iterations ?? null;

  /* 2. Switch the origin to the pre-KDF bundle and reload. */
  servedDir = legacy.dir;
  await send("Page.navigate", { url: `${origin}/?downgrade=1` });
  await sleep(3000);
  const legacyScripts = await evaluate(
    `[...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src"))`,
  );
  // Prove the page really is running the other bundle, not a cached copy of the current one.
  const assetOf = async (dir) => {
    const html = await fs.readFile(path.join(dir, "index.html"), "utf8");
    return (html.match(/assets\/[^"]+\.js/) || [""])[0];
  };
  const legacyAsset = await assetOf(legacy.dir);
  const currentAsset = await assetOf(currentDir);
  const legacyBundleLoaded =
    Boolean(legacyAsset) &&
    legacyAsset !== currentAsset &&
    legacyScripts.some((src) => src.includes(legacyAsset)) &&
    !legacyScripts.some((src) => src.includes(currentAsset));

  await send("Page.navigate", { url: `${origin}/?downgrade=1#/vault` });
  await sleep(2500);
  const lockedNotice = (await text()).includes("Your vault is locked");
  const before = await readState();

  await setValue("#unlock-pass", PASS);
  await clickText("Unlock vault");
  await sleep(6000);
  const body = await text();
  const rejectedCorrectPassphrase = body.includes("does not match");
  const showsNoRecords = !(body.includes("Passport") || body.includes("Add record"));
  const after = await readState();
  const rowsUntouched =
    JSON.stringify(before.rows.map((r) => [r.id, r.ciphertext])) ===
    JSON.stringify(after.rows.map((r) => [r.id, r.ciphertext]));
  const securityUntouched = JSON.stringify(before.security) === JSON.stringify(after.security);

  /* 3. A backup carrying `kdf` must also be refused by the old build. */
  const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");
  const fromBase64 = (value) => new Uint8Array(Buffer.from(value, "base64"));
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(PASS),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const backupSalt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const backupKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(backupSalt), iterations: seededIterations ?? 600_000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      backupKey,
      new TextEncoder().encode(
        JSON.stringify({
          documents: [],
          reminders: [],
          subscriptions: [],
          bills: [],
          warranties: [],
          vault: [],
          settings: { currency: "USD" },
          blobs: [],
        }),
      ),
    ),
  );
  const packed = new Uint8Array(iv.length + sealed.length);
  packed.set(iv);
  packed.set(sealed, iv.length);
  const backupFile = path.join(os.tmpdir(), `la-new-format-${process.pid}.json`);
  await fs.writeFile(
    backupFile,
    JSON.stringify({
      format: "lifeadmin-backup",
      version: 1,
      encrypted: true,
      exportedAt: new Date().toISOString(),
      salt: backupSalt,
      kdf: { name: "PBKDF2", hash: "SHA-256", iterations: seededIterations ?? 600_000 },
      payload: toBase64(packed),
    }),
    "utf8",
  );

  await send("Page.navigate", { url: `${origin}/?downgrade=1#/settings` });
  await sleep(2000);
  await clickText("Restore backup");
  await sleep(800);
  await setFile('input[type="file"]', backupFile);
  await sleep(1500);
  await setValue("#imp-pass", PASS);
  await sleep(300);
  await clickInDialog("Restore");
  await sleep(4000);
  const backupBody = await text();
  const backupRefused = backupBody.includes("could not be decrypted");
  await clickInDialog("Cancel").catch(() => {});
  await fs.rm(backupFile, { force: true });

  /* 4. The current build must still be able to open the vault afterwards. */
  servedDir = currentDir;
  await send("Page.navigate", { url: `${origin}/?recovered=1#/vault` });
  await sleep(3000);
  await setValue("#unlock-pass", PASS);
  await clickText("Unlock vault");
  await sleep(6000);
  const recoveredBody = await text();
  const recovered = recoveredBody.includes("Passport") || recoveredBody.includes("Add record");
  const finalState = await readState();

  const passed =
    seededIterations === 600_000 &&
    legacyBundleLoaded &&
    lockedNotice &&
    rejectedCorrectPassphrase &&
    showsNoRecords &&
    rowsUntouched &&
    securityUntouched &&
    backupRefused &&
    recovered &&
    finalState.rows.length === seeded.rows.length;

  console.log(
    JSON.stringify(
      {
        passed,
        legacyRef: LEGACY_REF,
        legacyBundle: legacy.dir,
        legacyBundleBuiltThisRun: legacy.built,
        legacyScripts,
        legacyBundleLoaded,
        lockedNotice,
        rejectedCorrectPassphrase,
        message: (body.match(/[^\n]*does not match[^\n]*/) || [""])[0].trim(),
        showsNoRecords,
        rowsUntouched,
        securityUntouched,
        backupRefused,
        recovered,
        seededIterations,
        vaultRows: seeded.rows.length,
      },
      null,
      2,
    ),
  );
  exitCode = passed ? 0 : 1;
  close();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  chrome.kill("SIGTERM");
  await fs.rm(profile, { recursive: true, force: true });
  server.stop(true);
}
process.exit(exitCode);
