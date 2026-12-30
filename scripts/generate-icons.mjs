// Generates the Tralo PWA icons as real PNG files with zero native dependencies.
// Design: flat #0F1115 canvas, muted gold custom "T" whose left arm fades out.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BG = [15, 17, 21];
const GOLD = [229, 185, 76];
const LINE = [255, 255, 255];

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
function smooth(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function inRoundRect(x, y, rx, ry, rw, rh, r) {
  const cx = clamp(x, rx + r, rx + rw - r);
  const cy = clamp(y, ry + r, ry + rh - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function renderIcon(size, { maskable = false } = {}) {
  const SS = 4; // supersampling
  const out = Buffer.alloc(size * size * 4);
  // Geometry in normalized 512-space, scaled down for maskable safe zone.
  const scale = maskable ? 0.8 : 1;
  const off = (512 - 512 * scale) / 2;
  const S = (v) => off + v * scale;
  const bar = { x0: S(158), x1: S(356), y0: S(150), y1: S(194), r: 10 * scale };
  const stem = { x0: S(230), x1: S(284), y0: S(150), y1: S(368), r: 10 * scale };
  const border = { inset: S(10), radius: 112 * scale, width: 3 * scale };
  const ring = { cx: 256, cy: 256, r: S(196) };
  const ringW = 3 * scale;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 512;
          const y = ((py + (sy + 0.5) / SS) / size) * 512;
          // background
          let cr = BG[0], cg = BG[1], cb = BG[2], ca = 1;

          // subtle hairline frame (flat, no glow)
          if (!maskable) {
            const inOuter = inRoundRect(x, y, border.inset, border.inset, 512 - border.inset * 2, 512 - border.inset * 2, border.radius);
            const inInner = inRoundRect(x, y, border.inset + border.width, border.inset + border.width, 512 - (border.inset + border.width) * 2, 512 - (border.inset + border.width) * 2, border.radius - border.width);
            if (inOuter && !inInner) {
              cr = LINE[0]; cg = LINE[1]; cb = LINE[2]; ca = 0.075;
              // blend over bg
              cr = BG[0] * (1 - ca) + cr * ca; cg = BG[1] * (1 - ca) + cg * ca; cb = BG[2] * (1 - ca) + cb * ca; ca = 1;
            }
          }

          // T mark
          const inBar = inRoundRect(x, y, bar.x0, bar.y0, bar.x1 - bar.x0, bar.y1 - bar.y0, bar.r);
          const inStem = inRoundRect(x, y, stem.x0, stem.y0, stem.x1 - stem.x0, stem.y1 - stem.y0, stem.r);
          let markAlpha = 0;
          if (inBar) {
            // Smooth fade from fully transparent at the far left of the bar to opaque near the stem.
            markAlpha = Math.max(markAlpha, smooth(bar.x0, S(240), x));
          }
          if (inStem) {
            markAlpha = Math.max(markAlpha, 1);
          }
          if (markAlpha > 0) {
            cr = cr * (1 - markAlpha) + GOLD[0] * markAlpha;
            cg = cg * (1 - markAlpha) + GOLD[1] * markAlpha;
            cb = cb * (1 - markAlpha) + GOLD[2] * markAlpha;
          }
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = SS * SS;
      const i = (py * size + px) * 4;
      out[i] = Math.round(r / n);
      out[i + 1] = Math.round(g / n);
      out[i + 2] = Math.round(b / n);
      out[i + 3] = Math.round((a / n) * 255);
    }
  }
  return encodePng(size, size, out);
}

function write(name, buf) {
  writeFileSync(join(outDir, name), buf);
  console.log(`icons/${name}  ${buf.length} bytes`);
}

write('icon-512.png', renderIcon(512));
write('icon-192.png', renderIcon(192));
write('icon-maskable-512.png', renderIcon(512, { maskable: true }));
write('apple-touch-icon.png', renderIcon(180));

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0F1115"/>
  <rect x="1" y="1" width="62" height="62" rx="13" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
  <defs>
    <linearGradient id="tralo-favicon-fade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#E5B94C" stop-opacity="0"/>
      <stop offset="0.55" stop-color="#E5B94C" stop-opacity="1"/>
      <stop offset="1" stop-color="#E5B94C" stop-opacity="1"/>
    </linearGradient>
  </defs>
  <rect x="16" y="17" width="32" height="7" rx="2" fill="url(#tralo-favicon-fade)"/>
  <rect x="25.5" y="17" width="8" height="31" rx="2" fill="#E5B94C"/>
</svg>
`;
writeFileSync(join(root, 'public', 'favicon.svg'), favicon);
console.log('favicon.svg written');
