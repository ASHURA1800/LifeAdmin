#!/usr/bin/env node
/**
 * Write SHA256SUMS.txt for the release artifacts.
 *
 * Checksums are recorded by basename because the verification job downloads
 * every asset flat into one directory and runs `sha256sum -c` there.
 *
 * Usage:
 *   node scripts/release-checksums.mjs [--from artifacts.txt] [--out SHA256SUMS.txt]
 *
 * Without --from, the installer bundles under src-tauri/target/release/bundle
 * are discovered directly.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function discover() {
  if (!existsSync(bundleDir)) return [];
  return walk(bundleDir).filter(
    (file) => file.endsWith(".AppImage") || file.endsWith(".deb") || file.endsWith(".rpm"),
  );
}

const from = arg("from");
const out = resolve(root, arg("out") || "SHA256SUMS.txt");
const artifacts = from
  ? readFileSync(resolve(root, from), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
  : discover();

if (artifacts.length === 0) {
  console.error("::error::No artifacts found to checksum.");
  process.exit(1);
}

const lines = artifacts.map((artifact) => {
  const file = resolve(root, artifact);
  if (!existsSync(file)) {
    console.error(`::error::Missing artifact ${artifact}`);
    process.exit(1);
  }
  const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
  return `${digest}  ${basename(file)}`;
});

writeFileSync(out, `${lines.join("\n")}\n`);
console.log(`Wrote ${out}`);
console.log(lines.join("\n"));
