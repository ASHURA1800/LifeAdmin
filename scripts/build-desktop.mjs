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

const localCli = resolve(root, "node_modules", ".bin", process.platform === "win32" ? "tauri.cmd" : "tauri");
const command = existsSync(localCli) ? localCli : process.platform === "win32" ? "tauri.cmd" : "tauri";

const result = spawnSync(command, ["build", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  // A .cmd shim on Windows can only be started through the shell.
  shell: process.platform === "win32",
  env: { ...process.env, RUSTFLAGS: rustflags },
});

if (result.error) {
  console.error(`Could not start the Tauri CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
