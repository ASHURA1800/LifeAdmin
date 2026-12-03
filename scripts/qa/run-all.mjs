/* Run the whole QA suite with one command:
   starts headless Chromium on a throwaway profile, waits for the DevTools endpoint, runs every
   harness in order (each clears the origin it tests), prints a PASS/FAIL summary, and exits
   non-zero if anything fails. Chromium and its profile are removed afterwards.

   CHROME_BIN overrides the browser binary, CDP_PORT the debugging port (default 9223, or the
   first free port if that one is taken), APP the app origin, CDP an existing endpoint to reuse
   instead of starting a browser. */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL("./", import.meta.url));
const APP_ORIGIN = new URL(process.env.APP ?? "http://127.0.0.1:5273/").origin;
const DEFAULT_CDP_PORT = 9223;
const CHROME = process.env.CHROME_BIN ?? "chromium";
const CHROMIUM_LOG = "/tmp/la-qa-chromium.log";
const SCRIPT_TIMEOUT_MS = 300_000;

/* Each entry mirrors what that script already reports; the runner only decides pass or fail. */
const SUITE = [
  {
    script: "rekey-check.mjs",
    check: (r) =>
      r.allEncryptedAfterEnable && r.rekeyed && r.ciphertextChanged && r.rowsAfterRekey > 0 &&
      r.lockedAfterReload && r.oldRejected && r.unlockedWithNew && r.stillEncryptedAtRest,
  },
  {
    script: "rekey-attachment.mjs",
    check: (r) =>
      r.upload?.documentSaved && r.upload?.blobStored && r.afterEnable?.encrypted &&
      r.afterRekey?.stillEncrypted && r.afterRekey?.bytesChanged && r.lockedAfterReload &&
      r.oldPassphraseRejected && r.preview?.imgLoaded && r.finalBlobEncrypted,
  },
  { script: "interrupted-migration.mjs", check: (r) => r.passed === true },
  { script: "vault-kdf.mjs", check: (r) => r.passed === true },
  {
    script: "backup-roundtrip.mjs",
    check: (r) =>
      r.exported?.encrypted && r.exported?.hasSalt && r.exported?.payloadIsCiphertext &&
      r.exported?.noPlaintextInFile && r.exported?.plaintextCollectionsAbsent &&
      r.wiped?.documents === 0 && r.wiped?.encryptionOff && r.wrongPassphrase?.rejected &&
      r.restored?.countsMatch && r.restored?.docTitlePresent && r.preview?.imgLoaded,
  },
  { script: "pdf-preview.mjs", check: (r) => r.passed === true },
  { script: "backup-hostile.mjs", check: (r) => r.passed === true },
  { script: "locked-import.mjs", check: (r) => r.passed === true },
  { script: "upload-allowlist.mjs", check: (r) => r.passed === true },
  { script: "upload-size-limit.mjs", check: (r) => r.passed === true },
  { script: "export-oversize.mjs", check: (r) => r.passed === true },
  { script: "amount-review.mjs", check: (r) => r.passed === true },
  { script: "offline-pwa.mjs", check: (r) => r.passed === true },
  { script: "ocr-production.mjs", check: (r) => r.passed === true },
];

const waitForUrl = async (url, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
};

/* Chromium takes its debugging port exclusively. When another app already holds 9223 on IPv4,
   Chromium quietly listens on IPv6 only, so every 127.0.0.1 request reaches the other app and the
   wait below can succeed against the wrong process. Bind the port first: a free port is ours to
   give Chromium, and port 0 asks the OS for one. */
const boundPort = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const { port: chosen } = server.address();
      server.close(() => resolve(chosen));
    });
  });

/* An explicit CDP_PORT is honoured or refused; the default quietly moves out of the way. */
async function pickCdpPort() {
  const requested = Number(process.env.CDP_PORT ?? 0);
  if (!requested) {
    const port = (await boundPort(DEFAULT_CDP_PORT)) ?? (await boundPort(0));
    if (port !== DEFAULT_CDP_PORT) {
      console.log(`Port ${DEFAULT_CDP_PORT} is in use by another process, so Chromium will use ${port}.`);
    }
    return port;
  }
  if (!(await boundPort(requested))) {
    console.error(`CDP_PORT=${requested} is already in use by another process.`);
    console.error(`Free that port or choose another, for example: CDP_PORT=${await boundPort(0)} bun scripts/qa/run-all.mjs`);
    process.exit(1);
  }
  return requested;
}

/* Another app may answer /json/version too, so require a real DevTools endpoint. */
const devToolsReady = async (endpoint, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(1000) });
      const info = res.ok ? await res.json().catch(() => null) : null;
      if (info && typeof info.webSocketDebuggerUrl === "string") return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
};

let activeChild = null;
const runScript = (file) =>
  new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(HERE, file)], {
      env: { ...process.env, CDP },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: SCRIPT_TIMEOUT_MS,
    });
    activeChild = child;
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => {
      activeChild = null;
      resolve({ code, out, err, ms: Date.now() - started });
    });
  });

async function startBrowser(port) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "la-qa-"));
  const log = await fs.open(CHROMIUM_LOG, "w");
  const args = [
    "--headless=new",
    // CI containers ship a small /dev/shm; without this Chromium crashes on the larger downloads.
    "--disable-dev-shm-usage",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--disable-gpu",
    "about:blank",
  ];
  if (process.getuid?.() === 0) args.unshift("--no-sandbox");
  const chrome = spawn(CHROME, args, { stdio: ["ignore", log.fd, log.fd] });
  return { chrome, profile, log };
}

async function stopBrowser({ chrome, profile, log }) {
  if (chrome.exitCode === null) {
    chrome.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      chrome.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  await log.close();
  await fs.rm(profile, { recursive: true, force: true });
}

/* Our own browser needs its own port; a reused CDP endpoint is taken as given and verified below. */
const CDP = process.env.CDP ?? `http://127.0.0.1:${await pickCdpPort()}`;
console.log(`Chromium DevTools: ${CDP} (${process.env.CDP ? "reused via CDP" : "CDP_PORT sets a different port"})`);

if (!(await waitForUrl(APP_ORIGIN, 3000))) {
  console.error(`The app is not reachable at ${APP_ORIGIN}.`);
  console.error("Start it first:  bun run dev -- --host 127.0.0.1 --port 5273");
  process.exit(1);
}

let browser = process.env.CDP ? null : await startBrowser(new URL(CDP).port);
browser?.chrome.on("error", (error) => {
  console.error(`Could not start ${CHROME}: ${error.message}`);
  console.error("Set CHROME_BIN to the browser binary if it is installed elsewhere.");
});

/* Ctrl-C or a termination signal must not leave Chromium or its temp profile behind. */
let stopping = false;
const shutdown = async (code) => {
  if (stopping) return;
  stopping = true;
  if (activeChild) activeChild.kill("SIGTERM");
  if (browser) {
    await stopBrowser(browser);
    browser = null;
  }
  process.exit(code);
};
process.on("SIGINT", () => void shutdown(130));
process.on("SIGTERM", () => void shutdown(143));

let fatal = "";
// A cold browser start on a CI runner can take over 30s before it prints its DevTools URL.
if (!(await devToolsReady(CDP, browser ? 60_000 : 5_000))) {
  fatal = browser
    ? `Chromium did not expose DevTools on ${CDP}. See ${CHROMIUM_LOG}.\nSet CDP_PORT to a free port (for example CDP_PORT=9333), or set CDP to reuse a running browser.`
    : `No Chromium DevTools endpoint answered at ${CDP}. Check the CDP value, or unset it to let this runner start its own browser.`;
}

const summary = [];
try {
  if (!fatal) {
    for (const { script, check } of SUITE) {
      process.stdout.write(`\n=== ${script}\n`);
      const result = await runScript(script);
      process.stdout.write(result.out);
      if (result.err.trim()) process.stderr.write(result.err);
      let parsed = null;
      try {
        parsed = JSON.parse(result.out.trim());
      } catch {}
      const ok = result.code === 0 && parsed && check(parsed);
      const reason = ok
        ? ""
        : result.code === null
          ? "timed out or crashed"
          : result.code !== 0
            ? `exited with ${result.code}`
            : !parsed
              ? "printed no JSON result"
              : "reported failing checks";
      summary.push({ script, ok, reason, ms: result.ms });
    }
  }
} finally {
  if (browser) {
    await stopBrowser(browser);
    browser = null;
  }
}

if (fatal) {
  console.error(fatal);
  process.exitCode = 1;
} else {
  console.log("\nSummary");
  for (const { script, ok, reason, ms } of summary) {
    const seconds = `${(ms / 1000).toFixed(1)}s`;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${script.padEnd(24)} ${seconds.padStart(6)}${reason ? `  (${reason})` : ""}`);
  }
  const passed = summary.filter((entry) => entry.ok).length;
  console.log(`\n${passed}/${summary.length} passed`);
  if (passed !== summary.length) process.exitCode = 1;
}
