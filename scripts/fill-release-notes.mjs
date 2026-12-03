#!/usr/bin/env node
/**
 * Fill the release tag and version into RELEASE_NOTES.md.
 *
 * GitHub does not expand `${{ ... }}` inside a file passed to body_path, and the download table
 * uses a `<version>` placeholder. Run this in the release job so readers never see the literal
 * placeholder text.
 *
 * Usage: GITHUB_REF_NAME=v1.0.6 node scripts/fill-release-notes.mjs
 *        node scripts/fill-release-notes.mjs v1.0.6
 */
import { readFileSync, writeFileSync } from "node:fs";

const tag = process.env.GITHUB_REF_NAME || process.argv[2];
if (!tag) {
  console.error("::error::Set GITHUB_REF_NAME or pass a tag to fill in the release notes.");
  process.exit(1);
}

const version = tag.replace(/^v/, "");
const file = new URL("../RELEASE_NOTES.md", import.meta.url);
const text = readFileSync(file, "utf8")
  .replaceAll("${{ github.ref_name }}", tag)
  .replaceAll("<version>", version);

writeFileSync(file, text);
console.log(`Filled RELEASE_NOTES.md for ${tag} (version ${version}).`);
