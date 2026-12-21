#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const REPO = process.env.BEAM_REPO || "x21labs/beam";
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const MAX_PAGES_FILE_BYTES = 25 * 1024 * 1024; // Cloudflare Pages 25 MiB per-file limit
const SUFFIXES = ["macos-arm64.dmg", "macos-x64.dmg", "windows-x64.exe"];

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(scriptDir, "../out");
const downloadsDir = path.join(outDir, "downloads");

function githubHeaders(accept) {
  const headers = {
    "User-Agent": "beam-website-cdn-stager",
    Accept: accept,
  };
  if (process.env.GH_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  }
  return headers;
}

async function fetchLatestRelease() {
  const response = await fetch(API_URL, {
    headers: githubHeaders("application/vnd.github+json"),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch latest release from ${API_URL}: HTTP ${response.status}`);
  }
  const data = await response.json();
  if (typeof data.tag_name !== "string" || !/^v\d+\.\d+\.\d+$/.test(data.tag_name)) {
    throw new Error(`Unexpected release tag_name: ${String(data.tag_name)}`);
  }
  if (!Array.isArray(data.assets)) {
    throw new Error("Release response is missing assets array.");
  }
  return data;
}

async function downloadAsset(url, destination, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: githubHeaders("application/octet-stream"),
        redirect: "follow",
      });
      if (!response.ok || !response.body) {
        throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        console.warn(`Attempt ${attempt}/${attempts} failed for ${path.basename(destination)}, retrying...`);
        await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
      }
    }
  }
  throw lastError;
}

async function main() {
  const release = await fetchLatestRelease();
  const tag = release.tag_name;
  const version = tag.slice(1);
  const tagDir = path.join(downloadsDir, tag);
  await mkdir(tagDir, { recursive: true });

  const stagedAssets = [];
  const redirectLines = ["/plugins/ai-chat /docs/ai-chat 301"];

  for (const suffix of SUFFIXES) {
    const expectedName = `Beam-${version}-${suffix}`;
    const asset = release.assets.find((item) => item?.name === expectedName);
    if (!asset?.browser_download_url) {
      console.warn(`Skipping ${expectedName}: not found in ${tag} release assets.`);
      continue;
    }

    const destination = path.join(tagDir, expectedName);
    console.log(`Downloading ${expectedName} (${(asset.size / 1048576).toFixed(2)} MB)...`);
    const revision = `?rev=${asset.id}`;
    await downloadAsset(asset.browser_download_url + revision, destination);

    const fileStat = await stat(destination);
    if (fileStat.size === 0) {
      throw new Error(`Downloaded asset ${expectedName} is empty.`);
    }
    if (fileStat.size > MAX_PAGES_FILE_BYTES) {
      throw new Error(
        `Asset ${expectedName} (${fileStat.size} bytes) exceeds Cloudflare Pages' 25 MiB per-file limit.`,
      );
    }

    if (asset.digest) {
      const digest = createHash("sha256").update(await readFile(destination)).digest("hex");
      if (asset.digest !== "sha256:" + digest) {
        throw new Error(`Downloaded installer does not match the published digest for ${expectedName}.`);
      }
    }
    stagedAssets.push({ id: asset.id, name: expectedName, size: fileStat.size });
    redirectLines.push(`/downloads/latest/${suffix} /downloads/${tag}/${expectedName}${revision} 302`);
  }

  if (stagedAssets.length === 0) {
    throw new Error(`No matching installers were staged for release ${tag}.`);
  }

  const manifest = {
    tag_name: tag,
    assets: stagedAssets,
  };
  await writeFile(
    path.join(downloadsDir, "latest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  await writeFile(
    path.join(outDir, "_redirects"),
    `${redirectLines.join("\n")}\n`,
    "utf8",
  );

  console.log(`Staged ${stagedAssets.length} installers for ${tag} into ${tagDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
