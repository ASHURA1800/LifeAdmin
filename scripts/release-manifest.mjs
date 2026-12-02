#!/usr/bin/env node
/**
 * Generate the static updater manifest (`latest.json`) from a signed build.
 *
 * Shared by the release workflow and scripts/release-dry-run.mjs so both use
 * exactly the same artifact discovery and manifest shape.
 *
 * Usage:
 *   GITHUB_REF_NAME=v1.2.3 GITHUB_REPOSITORY=owner/repo node scripts/release-manifest.mjs
 *   node scripts/release-manifest.mjs --tag v1.2.3 --repo owner/repo --out latest.json
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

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

const tag = arg("tag") || process.env.GITHUB_REF_NAME;
const repo = arg("repo") || process.env.GITHUB_REPOSITORY;
const out = resolve(root, arg("out") || "latest.json");

if (!tag) fail("No tag given. Pass --tag or set GITHUB_REF_NAME.");
if (!repo) fail("No repository given. Pass --repo or set GITHUB_REPOSITORY.");
if (!existsSync(bundleDir)) fail(`No bundle directory at ${bundleDir}. Build the app first.`);

const appImage = walk(bundleDir).find((file) => file.endsWith(".AppImage"));
if (!appImage) fail("No AppImage found. Check the appimage bundle target.");

const signatureFile = `${appImage}.sig`;
if (!existsSync(signatureFile)) {
  fail(`Missing updater signature for ${basename(appImage)}. Set TAURI_SIGNING_PRIVATE_KEY before building.`);
}

const version = tag.replace(/^v/, "");
const manifest = {
  version,
  notes: `See the release notes for ${tag} on GitHub.`,
  pub_date: new Date().toISOString(),
  platforms: {
    "linux-x86_64": {
      signature: readFileSync(signatureFile, "utf8").trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${basename(appImage)}`,
    },
  },
};

writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${out}`);
console.log(JSON.stringify(manifest, null, 2));
