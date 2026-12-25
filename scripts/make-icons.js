const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const assetsDir = path.join(__dirname, '..', 'assets');
const outPath = path.join(assetsDir, 'tray.png');

if (fs.existsSync(outPath)) {
  console.log('assets/tray.png already exists, skipping.');
  process.exit(0);
}

fs.mkdirSync(assetsDir, { recursive: true });

const WIDTH = 32;
const HEIGHT = 32;

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const crcInput = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, r) {
  if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
  const cx = Math.max(rx + r, Math.min(x, rx + rw - r));
  const cy = Math.max(ry + r, Math.min(y, ry + rh - r));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function insideCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Build raw RGBA pixels
const raw = Buffer.alloc((WIDTH * 4 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y++) {
  const rowOffset = y * (WIDTH * 4 + 1);
  raw[rowOffset] = 0; // filter type None
  for (let x = 0; x < WIDTH; x++) {
    const px = rowOffset + 1 + x * 4;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;

    // Dark rounded pill
    if (insideRoundedRect(x + 0.5, y + 0.5, 3, 9, 26, 14, 7)) {
      r = 30;
      g = 30;
      b = 34;
      a = 255;
      // subtle border highlight
      if (!insideRoundedRect(x + 0.5, y + 0.5, 4, 10, 24, 12, 6)) {
        r = 70;
        g = 70;
        b = 78;
        a = 255;
      }
    }

    // Green status dot on the left
    if (insideCircle(x + 0.5, y + 0.5, 10.5, 16, 3.2)) {
      r = 52;
      g = 211;
      b = 101;
      a = 255;
    }
    // Dot highlight
    if (insideCircle(x + 0.5, y + 0.5, 9.8, 15.2, 1.2)) {
      r = 140;
      g = 255;
      b = 170;
      a = 255;
    }

    raw[px] = r;
    raw[px + 1] = g;
    raw[px + 2] = b;
    raw[px + 3] = a;
  }
}

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(WIDTH, 0);
ihdr.writeUInt32BE(HEIGHT, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
ihdr[10] = 0; // compression
ihdr[11] = 0; // filter
ihdr[12] = 0; // interlace

const idatData = zlib.deflateSync(raw, { level: 9 });

const png = Buffer.concat([
  signature,
  chunk('IHDR', ihdr),
  chunk('IDAT', idatData),
  chunk('IEND', Buffer.alloc(0))
]);

fs.writeFileSync(outPath, png);
console.log('Generated assets/tray.png');
