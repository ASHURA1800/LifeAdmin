#!/usr/bin/env node
/**
 * Rerunnable release dry run.
 *
 * Builds every bundle target with the updater signing key, then runs the same
 * manifest and checksum generators the release workflow uses, verifies the
 * updater signature against the embedded public key, checks the checksums the
 * way the verify job does, and confirms the upload list in release.yml has no
 * missing or duplicate assets.
 *
 * Usage:
 *   TAURI_SIGNING_PRIVATE_KEY=/path/to/updater.key bun run release:dry-run
 *   bun run release:dry-run --skip-build          # reuse existing artifacts
 *   bun run release:dry-run --tag v1.2.3 --repo owner/repo
 *
 * Everything is written under .qa/release-dry-run (gitignored).
 */
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");
const outDir = join(root, ".qa", "release-dry-run");
const workflowPath = join(root, ".github", "workflows", "release.yml");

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
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status}`);
  }
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && (entry.name === "node_modules" || entry.name === ".git")) return [];
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function configVersion() {
  return JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8")).version;
}

function repository() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const remote = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" });
  const match = remote.stdout?.trim().match(/github\.com[:/]([^/]+\/[^/.]+)/);
  return match?.[1];
}

function globToRegExp(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      out += ".*";
      i += 1;
      if (pattern[i + 1] === "/") i += 1;
    } else if (char === "*") {
      out += "[^/]*";
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${out}$`);
}

/** Read the `files:` list of the "Create release" step and expand it. */
function uploadList(artifacts) {
  if (!existsSync(workflowPath)) return [];
  const lines = readFileSync(workflowPath, "utf8").split("\n");
  const start = lines.findIndex((line) => line.trim() === "files: |");
  if (start === -1) return [];
  const entries = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() !== "" && !line.startsWith("            ")) break;
    const value = line.trim();
    if (!value) continue;
    if (value.includes("${{ steps.artifacts.outputs.artifacts }}")) {
      for (const artifact of artifacts) entries.push(value.replace("${{ steps.artifacts.outputs.artifacts }}", artifact));
    } else {
      entries.push(value);
    }
  }

  const files = walk(root).map((file) => relative(root, file));
  const resolved = [];
  for (const entry of entries) {
    if (entry.includes("*")) {
      const matcher = globToRegExp(entry);
      resolved.push(...files.filter((file) => matcher.test(file)));
    } else {
      resolved.push(entry);
    }
  }
  return resolved;
}

function verifyUpdaterSignature(appImage, signaturePath) {
  const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  const pub = Buffer.from(conf.plugins.updater.pubkey, "base64").toString().split("\n")[1].trim();
  const pubBytes = Buffer.from(pub, "base64");
  let signatureText = readFileSync(signaturePath, "utf8").trim();
  if (!signatureText.includes("signature")) signatureText = Buffer.from(signatureText, "base64").toString();
  const signatureLine = signatureText
    .split("\n")
    .find((line) => line && !line.startsWith("untrusted") && !line.startsWith("trusted"));
  if (!signatureLine) throw new Error("signature file has no signature line");
  const signature = Buffer.from(signatureLine, "base64");
  if (!pubBytes.subarray(2, 10).equals(signature.subarray(2, 10))) {
    throw new Error("signature key id does not match the embedded public key");
  }
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pubBytes.subarray(10, 42)]),
    format: "der",
    type: "spki",
  });
  const digest = createHash("blake2b512").update(readFileSync(appImage)).digest();
  if (!verifySignature(null, digest, key, signature.subarray(10, 74))) {
    throw new Error("signature does not verify against the AppImage");
  }
  return pubBytes.subarray(2, 10).toString("hex");
}

function checkChecksums(dir, artifacts) {
  const sums = readFileSync(join(dir, "SHA256SUMS.txt"), "utf8").trim().split("\n");
  for (const artifact of artifacts) {
    const name = basename(artifact);
    const line = sums.find((entry) => entry.endsWith(`  ${name}`));
    if (!line) {
      fail(`SHA256SUMS.txt has no entry for ${name}`);
      continue;
    }
    const expected = createHash("sha256").update(readFileSync(join(root, artifact))).digest("hex");
    if (line.split("  ")[0] !== expected) fail(`SHA256SUMS.txt digest mismatch for ${name}`);
  }
  const flat = mkdtempSync(join(tmpdir(), "lifeadmin-flat-"));
  try {
    for (const artifact of artifacts) copyFileSync(join(root, artifact), join(flat, basename(artifact)));
    copyFileSync(join(dir, "SHA256SUMS.txt"), join(flat, "SHA256SUMS.txt"));
    run("sha256sum", ["-c", "SHA256SUMS.txt"], { cwd: flat });
  } finally {
    rmSync(flat, { recursive: true, force: true });
  }
}

const tag = arg("tag") || `v${configVersion()}`;
const repo = arg("repo") || repository();
const skipBuild = hasFlag("skip-build");

if (!repo) {
  console.error("Could not determine the repository. Pass --repo owner/repo.");
  process.exit(1);
}
if (!skipBuild && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error("TAURI_SIGNING_PRIVATE_KEY must be set to build signed updater artifacts.");
  process.exit(1);
}

console.log(`Release dry run: ${tag} (${repo})`);
mkdirSync(outDir, { recursive: true });

try {
  if (skipBuild) {
    console.log("\nSkipping build (--skip-build); using existing artifacts.");
  } else {
    rmSync(join(root, "latest.json"), { force: true });
    run("bun", ["run", "tauri:build"]);
  }

  const artifacts = walk(bundleDir)
    .filter((file) => file.endsWith(".AppImage") || file.endsWith(".deb") || file.endsWith(".rpm"))
    .map((file) => relative(root, file));
  if (artifacts.length === 0) throw new Error(`No bundles found under ${bundleDir}`);

  const artifactsFile = join(outDir, "artifacts.txt");
  writeFileSync(artifactsFile, `${artifacts.join("\n")}\n`);
  console.log(`\nArtifacts:\n${artifacts.map((file) => `  ${file}`).join("\n")}`);

  run(process.execPath, ["scripts/release-manifest.mjs", "--tag", tag, "--repo", repo, "--out", join(outDir, "latest.json")]);
  run(process.execPath, ["scripts/release-checksums.mjs", "--from", relative(root, artifactsFile), "--out", join(outDir, "SHA256SUMS.txt")]);

  const manifest = JSON.parse(readFileSync(join(outDir, "latest.json"), "utf8"));
  const appImage = artifacts.find((file) => file.endsWith(".AppImage"));
  const appImageSig = `${appImage}.sig`;
  if (!existsSync(join(root, appImageSig))) fail("AppImage signature is missing.");

  if (manifest.version !== tag.replace(/^v/, "")) fail(`latest.json version ${manifest.version} does not match tag ${tag}`);
  if (basename(manifest.platforms["linux-x86_64"].url) !== basename(appImage)) {
    fail("latest.json URL does not point at the built AppImage");
  }
  const manifestSignature = manifest.platforms["linux-x86_64"].signature.trim();
  if (manifestSignature !== readFileSync(join(root, appImageSig), "utf8").trim()) {
    fail("latest.json signature differs from the .sig file");
  }

  const keyId = verifyUpdaterSignature(join(root, appImage), join(root, appImageSig));
  console.log(`\nUpdater signature verifies against the embedded key (${keyId}).`);

  checkChecksums(outDir, artifacts);

  const uploads = uploadList(artifacts);
  const seen = new Map();
  for (const file of uploads) {
    const name = basename(file);
    seen.set(name, (seen.get(name) ?? 0) + 1);
    const generated = existsSync(join(outDir, name));
    if (!existsSync(join(root, file)) && !generated) {
      if (name.endsWith(".asc") || name.endsWith(".minisig")) {
        console.log(`SKIP  ${name} (needs the GPG/minisign secret)`);
      } else {
        fail(`Release upload lists missing file ${file}`);
      }
    }
  }
  const duplicates = [...seen].filter(([, count]) => count > 1);
  for (const [name, count] of duplicates) {
    fail(`Release uploads ${name} ${count} times`);
  }
  console.log(
    `\nUpload list: ${seen.size} distinct assets, ${duplicates.length} duplicate${duplicates.length === 1 ? "" : "s"}.`,
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

rmSync(join(root, "latest.json"), { force: true });

if (failures.length > 0) {
  console.error(`\nRelease dry run FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"}).`);
  process.exit(1);
}
console.log(`\nRelease dry run passed. Outputs in ${relative(root, outDir)}/`);
