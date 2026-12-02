#!/usr/bin/env bun
/**
 * Build the desktop app with absolute build-machine paths remapped out of the binary.
 *
 * `strip = true` removes symbols but not the source locations compiled into panic and
 * expect() messages, so a plain `tauri build` ships the builder's home directory (and thus
 * their username) plus the cargo registry layout. Remapping the prefixes to `.` keeps the
 * messages useful while making the artifact non-attributable.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const cargoHome = process.env.CARGO_HOME || resolve(homedir(), ".cargo");

const prefixes = [...new Set([homedir(), cargoHome, root])].filter(Boolean);
const remap = prefixes.map((prefix) => `--remap-path-prefix=${prefix}=.`).join(" ");
const rustflags = [process.env.RUSTFLAGS, remap].filter(Boolean).join(" ");

const isWindows = process.platform === "win32";
const binDir = resolve(root, "node_modules", ".bin");
// Bun installs a .exe shim on Windows, npm-style installs a .cmd wrapper.
const cliNames = isWindows ? ["tauri.exe", "tauri.cmd", "tauri.bat", "tauri"] : ["tauri"];
const localCli = cliNames.map((name) => resolve(binDir, name)).find((path) => existsSync(path));
const command = localCli ?? "tauri";

/** Windows only runs .cmd/.bat shims through cmd.exe; .exe can be spawned directly. */
function clientNeedsShell(path) {
  return /\.(?:cmd|bat)$/i.test(path);
}

const result = spawnSync(command, ["build", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  // A .cmd/.bat shim on Windows can only be started through the shell.
  shell: isWindows && clientNeedsShell(command),
  env: { ...process.env, RUSTFLAGS: rustflags },
});

if (result.error) {
  console.error(`Could not start the Tauri CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
