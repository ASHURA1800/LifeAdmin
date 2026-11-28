/* Production-build plumbing shared by the harnesses that must test served output (CSP, OCR,
   service worker) instead of the dev server. Each harness owns a port; stop() is idempotent. */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { close, sleep } from "./cdp.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const VITE = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");

const run = (args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => resolve({ code, out, err }));
  });

/** Build the app unless QA_SKIP_BUILD=1 reuses dist/; throws with the build log on failure. */
export async function buildApp() {
  if (process.env.QA_SKIP_BUILD === "1") return undefined;
  const build = await run([VITE, "build"]);
  if (build.code !== 0) {
    console.error(build.err || build.out);
    throw new Error("production build failed");
  }
  return { ok: true, code: 0 };
}

/** Serve dist/ with vite preview and wait until it answers. */
export async function startPreview(port) {
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [VITE, "preview", "--port", String(port), "--host", "127.0.0.1", "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));

  const reachable = () =>
    fetch(`${origin}/`, { signal: AbortSignal.timeout(1000) })
      .then((res) => res.ok)
      .catch(() => false);
  for (let i = 0; i < 60 && !(await reachable()); i++) await sleep(250);
  if (!(await reachable())) {
    console.error(log);
    child.kill("SIGTERM");
    throw new Error(`vite preview did not serve ${origin}`);
  }

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    child.kill("SIGTERM");
    await exited;
  };
  return { origin, stop };
}

/** Ctrl-C must stop the preview server and the browser socket, not leave them running. */
export function handleShutdown(stop) {
  let stopping = false;
  const shutdown = async (code) => {
    if (stopping) return;
    stopping = true;
    await stop();
    close();
    process.exit(code);
  };
  process.on("SIGINT", () => void shutdown(130));
  process.on("SIGTERM", () => void shutdown(143));
}
