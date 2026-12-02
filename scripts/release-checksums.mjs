#!/usr/bin/env node
/**
 * Write SHA256SUMS.txt for the release artifacts.
 *
 * Checksums are recorded by basename because the verification job downloads
 * every asset flat into one directory and runs `sha256sum -c` there.
 *
 * Usage:
 *   node scripts/release-checksums.mjs [--from artifacts.txt] [--dir release-assets]
 *                                      [--out SHA256SUMS.txt]
 *
 * Without --from or --dir, the installer bundles under
 * src-tauri/target/release/bundle are discovered directly.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");
const INSTALLER = /\.(AppImage|deb|rpm|exe|msi|dmg)$|_x64\.app\.tar\.gz$|_aarch64\.app\.tar\.gz$/i;

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function discover(dir) {
  return walk(dir).filter((file) => INSTALLER.test(file));
}

const from = arg("from");
const dir = resolve(root, arg("dir") || bundleDir);
const out = resolve(root, arg("out") || "SHA256SUMS.txt");

let artifactPaths;
if (from) {
  artifactPaths = readFileSync(resolve(root, from), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => resolve(root, line));
} else {
  artifactPaths = discover(dir);
}

if (artifactPaths.length === 0) {
  console.error("::error::No artifacts found to checksum.");
  process.exit(1);
}

const seen = new Set();
const lines = artifactPaths.map((file) => {
  if (!existsSync(file)) {
    console.error(`::error::Missing artifact ${file}`);
    process.exit(1);
  }
  const name = basename(file);
  if (seen.has(name)) {
    console.error(`::error::Duplicate artifact name ${name}`);
    process.exit(1);
  }
  seen.add(name);
  const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
  return `${digest}  ${name}`;
});

writeFileSync(out, `${lines.join("\n")}\n`);
console.log(`Wrote ${out}`);
console.log(lines.join("\n"));
