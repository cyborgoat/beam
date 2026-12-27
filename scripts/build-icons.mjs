// Run manually after editing the shared silhouette. App builds use the checked-in exports.
import { run } from "@tauri-apps/cli";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const site = path.join(root, "apps/website");
const desktop = path.join(root, "src-tauri/icons");
const sharp = createRequire(path.join(site, "package.json"))("sharp");
const mark = await readFile(path.join(root, "src/ui/beam-mark.svg"), "utf8");
const paths = mark.match(/<svg\b[^>]*viewBox="0 0 22 22"[^>]*>([\s\S]*?)<\/svg>/)?.[1];
if (!paths) throw new Error("Expected a Beam mark on a 22 × 22 canvas");

// Use flat fills and rasterize at each target size to keep the edges clean.
function renderIcon(size) {
  const art = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <path fill="#16141c" d="M512 100H390C280 100 226 107 169 162C112 217 100 280 100 390V634C100 744 112 807 169 862C226 917 280 924 390 924H634C744 924 798 917 855 862C912 807 924 744 924 634V390C924 280 912 217 855 162C798 107 744 100 634 100Z"/>
    <g fill="#ff800a" transform="translate(512 512) scale(35) translate(-11 -11)">${paths}</g>
  </svg>`;
  return sharp(Buffer.from(art)).png();
}

// Both ICO files use PNG frames. Keep the desktop 128px frame and the site's
// smaller set of sizes, which differ from the Tauri CLI defaults.
function ico(frames, sizes) {
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const images = sizes.map((size, index) => {
    const data = frames.get(size);
    const pos = 6 + index * 16;
    header[pos] = header[pos + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(data.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += data.length;
    return data;
  });
  return Buffer.concat([header, ...images]);
}

const temp = await mkdtemp(path.join(tmpdir(), "beam-icons-"));
try {
  const master = path.join(temp, "tangerine.png");
  await renderIcon(1024).toFile(master);
  await run(["icon", master, "--output", temp]);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = new Map();
  for (const size of [...sizes, 512]) {
    frames.set(size, await renderIcon(size).toBuffer());
  }
  const tray = await sharp(Buffer.from(mark), { density: 1152 }).resize(44).png().toBuffer();
  const outputs = new Map([
    [path.join(desktop, "icon.icns"), await readFile(path.join(temp, "icon.icns"))],
    [path.join(desktop, "icon.ico"), ico(frames, sizes)],
    [path.join(desktop, "32x32.png"), frames.get(32)],
    [path.join(desktop, "128x128.png"), frames.get(128)],
    [path.join(desktop, "128x128@2x.png"), frames.get(256)],
    [path.join(desktop, "icon.png"), frames.get(512)],
    [path.join(desktop, "trayTemplate@2x.png"), tray],
    [path.join(site, "public/beam-icon.png"), frames.get(128)],
    [path.join(site, "app/icon.png"), frames.get(512)],
    [path.join(site, "app/favicon.ico"), ico(frames, [16, 32, 48])],
  ]);
  for (const [file, data] of outputs) await writeFile(file, data);
} finally {
  await rm(temp, { recursive: true, force: true });
}
