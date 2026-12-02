#!/usr/bin/env node
/**
 * Generate the static updater manifest (`latest.json`) from signed builds.
 *
 * Shared by the release workflow and scripts/release-dry-run.mjs so both use
 * exactly the same artifact discovery, platform keys and manifest shape.
 *
 * Updater media per platform (Tauri v2):
 *   linux   -> *.AppImage             (linux-x86_64)
 *   windows -> *-setup.exe (NSIS), *.msi fallback (windows-x86_64)
 *   macOS   -> *.app.tar.gz tagged _x64 or _aarch64 (darwin-x86_64 / darwin-aarch64)
 *
 * Usage:
 *   GITHUB_REF_NAME=v1.2.3 GITHUB_REPOSITORY=owner/repo node scripts/release-manifest.mjs
 *   node scripts/release-manifest.mjs --tag v1.2.3 --repo owner/repo --dir release-assets \
 *     --require linux-x86_64,windows-x86_64,darwin-x86_64,darwin-aarch64
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const PLATFORMS = [
  { key: "linux-x86_64", match: (file) => file.endsWith(".AppImage") },
  {
    key: "windows-x86_64",
    match: (file) => /-setup\.exe$/i.test(file) || /\.msi$/i.test(file),
    // NSIS is preferred over MSI when a build produced both.
    prefer: (file) => /-setup\.exe$/i.test(file),
  },
  { key: "darwin-x86_64", match: (file) => /_x64\.app\.tar\.gz$/i.test(file) },
  { key: "darwin-aarch64", match: (file) => /_aarch64\.app\.tar\.gz$/i.test(file) },
];

/** The platform key this machine builds, used by the dry run. */
export function hostPlatform() {
  if (process.platform === "linux" && process.arch === "x64") return "linux-x86_64";
  if (process.platform === "win32" && process.arch === "x64") return "windows-x86_64";
  if (process.platform === "darwin" && process.arch === "x64") return "darwin-x86_64";
  if (process.platform === "darwin" && process.arch === "arm64") return "darwin-aarch64";
  return null;
}

export function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(full) : [full];
  });
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

export function buildManifest({ tag, repo, dir }) {
  const files = walkFiles(dir);
  const platforms = {};
  for (const platform of PLATFORMS) {
    const candidates = files.filter(platform.match);
    if (candidates.length === 0) continue;
    const chosen = (platform.prefer && candidates.find(platform.prefer)) || candidates[0];
    const signatureFile = `${chosen}.sig`;
    if (!existsSync(signatureFile)) {
      throw new Error(
        `Missing updater signature for ${basename(chosen)} (expected ${basename(signatureFile)}).`,
      );
    }
    platforms[platform.key] = {
      signature: readFileSync(signatureFile, "utf8").trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${basename(chosen)}`,
    };
  }
  return {
    version: tag.replace(/^v/, ""),
    notes: `See the release notes for ${tag} on GitHub.`,
    pub_date: new Date().toISOString(),
    platforms,
  };
}

function main() {
  const tag = arg("tag") || process.env.GITHUB_REF_NAME;
  const repo = arg("repo") || process.env.GITHUB_REPOSITORY;
  const dir = resolve(root, arg("dir") || join("src-tauri", "target", "release", "bundle"));
  const out = resolve(root, arg("out") || "latest.json");
  const required = (arg("require") || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  if (!tag) fail("No tag given. Pass --tag or set GITHUB_REF_NAME.");
  if (!repo) fail("No repository given. Pass --repo or set GITHUB_REPOSITORY.");
  if (!existsSync(dir)) fail(`No artifact directory at ${dir}. Build the app first.`);

  let manifest;
  try {
    manifest = buildManifest({ tag, repo, dir });
  } catch (error) {
    fail(error.message);
  }

  const missing = required.filter((key) => !(key in manifest.platforms));
  if (missing.length > 0) fail(`latest.json is missing required platforms: ${missing.join(", ")}`);
  if (Object.keys(manifest.platforms).length === 0) {
    fail(`No updater artifacts found under ${dir}.`);
  }

  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${relative(root, out)} (${Object.keys(manifest.platforms).join(", ")})`);
  console.log(JSON.stringify(manifest, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
