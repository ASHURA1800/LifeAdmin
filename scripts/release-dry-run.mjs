#!/usr/bin/env node
/**
 * Rerunnable release dry run.
 *
 * Default mode builds every bundle target for this machine with the updater
 * signing key, then generates and verifies `latest.json` and SHA256SUMS.
 *
 * `--assets-dir` mode validates an already-built asset set — for example the
 * artifacts downloaded from a CI run on all four matrix platforms. It writes a
 * merged `latest.json`, checksums it, and verifies every platform signature
 * against the embedded public key.
 *
 * Usage:
 *   TAURI_SIGNING_PRIVATE_KEY=/path/to/updater.key bun run release:dry-run
 *   bun run release:dry-run --skip-build
 *   bun run release:dry-run --assets-dir ./downloaded-release-assets --tag v1.2.3
 *
 * Outputs go to .qa/release-dry-run (gitignored).
 */
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PLATFORMS, buildManifest, hostPlatform, walkFiles } from "./release-manifest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");
const outDir = join(root, ".qa", "release-dry-run");
const confPath = join(root, "src-tauri", "tauri.conf.json");

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(`--${name}`);
const arg = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

const failures = [];
function fail(message) {
  failures.push(message);
  console.error(`FAIL ${message}`);
}

function run(command, commandArgs, options = {}) {
  console.log(`\n$ ${command} ${commandArgs.join(" ")}`.trim());
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

function configVersion() {
  return JSON.parse(readFileSync(confPath, "utf8")).version;
}

function repository() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const remote = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" });
  return remote.stdout?.trim().match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1];
}

/** Verify a Tauri-minisign signature against the pubkey embedded in the app. */
function verifyUpdaterSignature(artifact, signaturePath) {
  const conf = JSON.parse(readFileSync(confPath, "utf8"));
  const pub = Buffer.from(conf.plugins.updater.pubkey, "base64").toString().split("\n")[1].trim();
  const pubBytes = Buffer.from(pub, "base64");
  let signatureText = readFileSync(signaturePath, "utf8").trim();
  if (!signatureText.includes("signature")) {
    signatureText = Buffer.from(signatureText, "base64").toString();
  }
  const signatureLine = signatureText
    .split("\n")
    .find((line) => line && !line.startsWith("untrusted") && !line.startsWith("trusted"));
  if (!signatureLine) throw new Error(`no signature line in ${basename(signaturePath)}`);
  const signature = Buffer.from(signatureLine, "base64");
  if (!pubBytes.subarray(2, 10).equals(signature.subarray(2, 10))) {
    throw new Error(`signature key id in ${basename(signaturePath)} does not match the embedded key`);
  }
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pubBytes.subarray(10, 42)]),
    format: "der",
    type: "spki",
  });
  const digest = createHash("blake2b512").update(readFileSync(artifact)).digest();
  if (!verifySignature(null, digest, key, signature.subarray(10, 74))) {
    throw new Error(`signature does not verify against ${basename(artifact)}`);
  }
  return pubBytes.subarray(2, 10).toString("hex");
}

/** Match the workflow: macOS updater archives carry their architecture in the name. */
function normalizeMacArtifacts() {
  const dir = join(bundleDir, "macos");
  if (!existsSync(dir)) return;
  const arch = process.arch === "arm64" ? "aarch64" : "x64";
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".app.tar.gz")) continue;
    if (name.endsWith("_x64.app.tar.gz") || name.endsWith("_aarch64.app.tar.gz")) continue;
    const base = name.slice(0, -".app.tar.gz".length);
    const target = `${base}_${arch}.app.tar.gz`;
    renameSync(join(dir, name), join(dir, target));
    const signature = join(dir, `${name}.sig`);
    if (existsSync(signature)) renameSync(signature, join(dir, `${target}.sig`));
  }
}

/**
 * Verify SHA256SUMS.txt in pure Node so the dry run works on Windows and macOS
 * too. Mirrors `sha256sum -c` from a flat directory: every listed file must be
 * present under its basename and hash to the recorded digest.
 */
function checkChecksums(dir, artifacts) {
  const entries = new Map();
  for (const line of readFileSync(join(dir, "SHA256SUMS.txt"), "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (!match) {
      fail(`Unparseable line in SHA256SUMS.txt: ${trimmed}`);
      continue;
    }
    entries.set(match[2].trim(), match[1].toLowerCase());
  }

  for (const [name, expected] of entries) {
    const artifact = artifacts.find((file) => basename(file) === name);
    if (!artifact) {
      fail(`SHA256SUMS.txt lists ${name}, which is not in the asset set`);
      continue;
    }
    const actual = createHash("sha256").update(readFileSync(artifact)).digest("hex");
    if (actual !== expected) fail(`checksum mismatch for ${name}`);
    else console.log(`checksum OK  ${name}`);
  }

  for (const artifact of artifacts) {
    if (!entries.has(basename(artifact))) {
      fail(`SHA256SUMS.txt has no entry for ${basename(artifact)}`);
    }
  }
}

const tag = arg("tag") || `v${configVersion()}`;
const repo = arg("repo") || repository();
const skipBuild = hasFlag("skip-build");
const assetsDir = arg("assets-dir") ? resolve(root, arg("assets-dir")) : undefined;
const required = (arg("require") || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

if (!repo) {
  console.error("Could not determine the repository. Pass --repo owner/repo.");
  process.exit(1);
}
if (!assetsDir && !skipBuild && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error("TAURI_SIGNING_PRIVATE_KEY must be set to build signed updater artifacts.");
  process.exit(1);
}

const targetDir = assetsDir || bundleDir;
const requiredPlatforms =
  required.length > 0
    ? required
    : assetsDir
      ? PLATFORMS.map((platform) => platform.key)
      : [hostPlatform()].filter(Boolean);

console.log(`Release dry run: ${tag} (${repo})`);
console.log(
  assetsDir
    ? `Validating asset set in ${relative(root, assetsDir)}`
    : `Building ${requiredPlatforms.join(", ") || "this platform"}`,
);
mkdirSync(outDir, { recursive: true });

try {
  if (!assetsDir && !skipBuild) {
    rmSync(join(root, "latest.json"), { force: true });
    run("bun", ["run", "tauri:build"]);
    if (process.platform === "darwin") normalizeMacArtifacts();
  } else if (skipBuild) {
    console.log("\nSkipping build (--skip-build); using existing artifacts.");
  }

  const INSTALLER = /\.(AppImage|deb|rpm|exe|msi|dmg)$|_x64\.app\.tar\.gz$|_aarch64\.app\.tar\.gz$/i;
  const allAssets = walkFiles(targetDir).filter((file) => INSTALLER.test(file));
  const installers = allAssets.filter((file) => PLATFORMS.some((platform) => platform.match(file)));
  if (installers.length === 0) throw new Error(`No updater artifacts found under ${targetDir}`);

  const names = new Map();
  for (const file of allAssets) {
    const name = basename(file);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  for (const [name, count] of names) {
    if (count > 1) fail(`Asset name ${name} appears ${count} times`);
  }

  const artifactsFile = join(outDir, "artifacts.txt");
  writeFileSync(
    artifactsFile,
    `${allAssets.map((file) => relative(root, file)).join("\n")}\n`,
  );

  run(process.execPath, [
    "scripts/release-manifest.mjs",
    "--tag",
    tag,
    "--repo",
    repo,
    "--dir",
    relative(root, targetDir),
    "--require",
    requiredPlatforms.join(","),
    "--out",
    join(outDir, "latest.json"),
  ]);
  run(process.execPath, [
    "scripts/release-checksums.mjs",
    "--dir",
    relative(root, targetDir),
    "--out",
    join(outDir, "SHA256SUMS.txt"),
  ]);

  const manifest = JSON.parse(readFileSync(join(outDir, "latest.json"), "utf8"));
  if (manifest.version !== tag.replace(/^v/, "")) {
    fail(`latest.json version ${manifest.version} does not match tag ${tag}`);
  }

  for (const [platform, entry] of Object.entries(manifest.platforms)) {
    const asset = installers.find((file) => basename(file) === basename(entry.url));
    if (!asset) {
      fail(`${platform}: latest.json points at ${basename(entry.url)}, which is not in the asset set`);
      continue;
    }
    const signaturePath = `${asset}.sig`;
    if (!existsSync(signaturePath)) {
      fail(`${platform}: missing ${basename(signaturePath)}`);
      continue;
    }
    if (entry.signature.trim() !== readFileSync(signaturePath, "utf8").trim()) {
      fail(`${platform}: latest.json signature differs from ${basename(signaturePath)}`);
      continue;
    }
    try {
      const keyId = verifyUpdaterSignature(asset, signaturePath);
      console.log(`${platform}: signature verifies (${basename(asset)}, key ${keyId})`);
    } catch (error) {
      fail(`${platform}: ${error.message}`);
    }
  }

  checkChecksums(outDir, allAssets);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

rmSync(join(root, "latest.json"), { force: true });

if (failures.length > 0) {
  console.error(`\nRelease dry run FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"}).`);
  process.exit(1);
}
console.log(
  `\nRelease dry run passed for ${requiredPlatforms.join(", ") || "host platform"}. Outputs in ${relative(root, outDir)}/`,
);
