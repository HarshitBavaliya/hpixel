import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const distDir = path.join(root, "dist");
const vscodeDir = path.join(root, "editors", "vscode");
const serverDir = path.join(vscodeDir, "server");
const imagesDir = path.join(vscodeDir, "images");

// 1. Copy LICENSE into editors/vscode/LICENSE for vsce
fs.copyFileSync(path.join(root, "LICENSE"), path.join(vscodeDir, "LICENSE"));

// 2. Generate crisp 128x128 RGBA PNG icon matching HPixel favicon.svg
fs.mkdirSync(imagesDir, { recursive: true });
fs.writeFileSync(path.join(imagesDir, "icon.png"), renderIconPng(128));

// 3. Copy compiled runtime & LSP server JS modules into editors/vscode/server/
fs.rmSync(serverDir, { recursive: true, force: true });
fs.mkdirSync(serverDir, { recursive: true });
for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".js")) {
    fs.copyFileSync(path.join(distDir, entry.name), path.join(serverDir, entry.name));
  }
}

// 4. Package .vsix via @vscode/vsce
console.log("Packaging editors/vscode into .vsix...");
execSync("npx --yes @vscode/vsce package", {
  cwd: vscodeDir,
  stdio: "inherit",
});

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const bg = [0x31, 0x2e, 0x81, 0xff]; // #312e81
  const fg = [0xff, 0xff, 0xff, 0xff]; // #ffffff
  const accent = [0xf5, 0x9e, 0x0b, 0xff]; // #f59e0b
  const transparent = [0, 0, 0, 0];
  const radius = size * 0.24;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (1 + size * 4);
    raw[rowOffset] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      let color = bg;

      // Rounded corners
      const cx = x < radius ? radius - x : x >= size - radius ? x - (size - radius - 1) : 0;
      const cy = y < radius ? radius - y : y >= size - radius ? y - (size - radius - 1) : 0;
      if (cx > 0 && cy > 0 && cx * cx + cy * cy > radius * radius) {
        color = transparent;
      } else {
        // Amber pixel mark (top-right)
        if (nx >= 0.68 && nx <= 0.82 && ny >= 0.17 && ny <= 0.31) {
          color = accent;
        }
        // Letter 'H'
        const inLeftBar = nx >= 0.24 && nx <= 0.37 && ny >= 0.24 && ny <= 0.76;
        const inRightBar = nx >= 0.63 && nx <= 0.76 && ny >= 0.34 && ny <= 0.76;
        const inCrossbar = nx >= 0.24 && nx <= 0.76 && ny >= 0.44 && ny <= 0.56;
        if (inLeftBar || inRightBar || inCrossbar) {
          color = fg;
        }
      }

      const px = rowOffset + 1 + x * 4;
      raw[px] = color[0];
      raw[px + 1] = color[1];
      raw[px + 2] = color[2];
      raw[px + 3] = color[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
