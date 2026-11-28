'use strict';

const zlib = require('zlib');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encode raw RGBA pixel buffer into a valid PNG Buffer.
 */
function encodePng(width, height, rgbaBuffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgbaBuffer.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (a <= 0) return;
  const idx = (y * width + x) * 4;
  const alpha = Math.min(1, Math.max(0, a));
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = Math.round(Math.min(255, alpha * 255 + buf[idx + 3] * inv));
}

/**
 * Generate crisp anti-aliased PNG icons for tray ('idle', 'recording', 'paused') and 'app'.
 */
function createStateIconPng(state, size = 24) {
  const s = Math.max(16, Math.round(size));
  const buf = Buffer.alloc(s * s * 4, 0);
  const cx = (s - 1) / 2;
  const cy = (s - 1) / 2;
  const outerR = s * 0.44;

  for (let y = 0; y < s; y += 1) {
    for (let x = 0; x < s; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Anti-aliased outer disc
      const discAlpha = Math.max(0, Math.min(1, outerR + 0.7 - dist));
      if (discAlpha <= 0) continue;

      if (state === 'app') {
        const t = (x + y) / (2 * s);
        const r = Math.round(99 + (124 - 99) * t);
        const g = Math.round(102 + (58 - 102) * t);
        const b = Math.round(241 + (237 - 241) * t);
        blendPixel(buf, s, x, y, r, g, b, discAlpha);

        // White outer lens ring
        const ringOuter = s * 0.27;
        const ringInner = s * 0.18;
        const ringAlpha = Math.min(
          Math.max(0, Math.min(1, ringOuter + 0.7 - dist)),
          Math.max(0, Math.min(1, dist - (ringInner - 0.7)))
        );
        if (ringAlpha > 0) {
          blendPixel(buf, s, x, y, 255, 255, 255, ringAlpha);
        }

        // Inner recording dot
        const dotR = s * 0.10;
        const dotAlpha = Math.max(0, Math.min(1, dotR + 0.7 - dist));
        if (dotAlpha > 0) {
          blendPixel(buf, s, x, y, 248, 113, 113, dotAlpha);
        }
      } else if (state === 'recording') {
        blendPixel(buf, s, x, y, 239, 68, 68, discAlpha);
        const dotR = s * 0.17;
        const dotAlpha = Math.max(0, Math.min(1, dotR + 0.7 - dist));
        if (dotAlpha > 0) {
          blendPixel(buf, s, x, y, 255, 255, 255, dotAlpha);
        }
      } else if (state === 'paused') {
        blendPixel(buf, s, x, y, 245, 158, 11, discAlpha);
        const barW = s * 0.09;
        const barH = s * 0.34;
        const gap = s * 0.10;
        const inY = Math.abs(dy) <= barH / 2;
        const inLeft = Math.abs(dx + gap) <= barW / 2;
        const inRight = Math.abs(dx - gap) <= barW / 2;
        if (inY && (inLeft || inRight)) {
          blendPixel(buf, s, x, y, 255, 255, 255, 1);
        }
      } else {
        // 'idle'
        blendPixel(buf, s, x, y, 99, 102, 241, discAlpha);
        const ringOuter = s * 0.25;
        const ringInner = s * 0.14;
        const ringAlpha = Math.min(
          Math.max(0, Math.min(1, ringOuter + 0.7 - dist)),
          Math.max(0, Math.min(1, dist - (ringInner - 0.7)))
        );
        if (ringAlpha > 0) {
          blendPixel(buf, s, x, y, 255, 255, 255, ringAlpha);
        }
      }
    }
  }

  return encodePng(s, s, buf);
}

module.exports = {
  encodePng,
  createStateIconPng,
};
