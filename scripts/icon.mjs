// Render the existing eye mark from demo/template.html at Windows icon sizes.
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const blocks = [header];
let offset = header.length;
for (const [i, size] of sizes.entries()) {
  const svg =
    '<svg width="256" height="256" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2=".3"><stop stop-color="#89dec8"/>' +
    '<stop offset="1" stop-color="#b6a6ff"/></linearGradient></defs>' +
    '<rect width="48" height="48" rx="13" fill="#181d27"/>' +
    '<path d="M6 24Q24 0 42 24Q24 48 6 24Z" stroke="url(#g)" fill="none" stroke-width="3.5"/>' +
    '<circle cx="24" cy="24" r="5.4" fill="url(#g)"/></svg>';
  const bytes = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();
  const n = 6 + i * 16;
  header[n] = header[n + 1] = size % 256;
  header.writeUInt16LE(1, n + 4);
  header.writeUInt16LE(32, n + 6);
  header.writeUInt32LE(bytes.length, n + 8);
  header.writeUInt32LE(offset, n + 12);
  offset += bytes.length;
  blocks.push(bytes);
}
await writeFile(new URL('../windows/Glance.ico', import.meta.url), Buffer.concat(blocks));
