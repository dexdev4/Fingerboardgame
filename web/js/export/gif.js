// Animated GIF encoder (GIF89a, looping) for sharing clips. Input: RGBA frames from a canvas.
// Palette: the 256 most common colours across the frames (4 bits per channel histogram),
// pixels mapped to the nearest palette colour; LZW-compressed as the format requires.

/**
 * @param {Array<Uint8ClampedArray|Uint8Array>} frames  RGBA pixels, width×height×4 each
 * @param {number} width
 * @param {number} height
 * @param {number} fps
 * @returns {Uint8Array}
 */
export function encodeGIF(frames, width, height, fps) {
  const palette = buildPalette(frames);
  const out = new ByteOut();
  out.str("GIF89a");
  out.u16(width);
  out.u16(height);
  out.u8(0xf7); // global colour table, 8 bits per colour, 256 entries
  out.u8(0); // background colour index
  out.u8(0); // pixel aspect ratio
  for (let i = 0; i < 256; i++) {
    const c = palette.colors[i] || [0, 0, 0];
    out.u8(c[0]);
    out.u8(c[1]);
    out.u8(c[2]);
  }
  // Loop forever (NETSCAPE2.0 application extension).
  out.bytes([0x21, 0xff, 0x0b]);
  out.str("NETSCAPE2.0");
  out.bytes([0x03, 0x01, 0x00, 0x00, 0x00]);
  const delay = Math.max(2, Math.round(100 / fps)); // hundredths of a second
  for (const rgba of frames) {
    out.bytes([0x21, 0xf9, 0x04, 0x00]); // graphic control extension
    out.u16(delay);
    out.bytes([0x00, 0x00]);
    out.u8(0x2c); // image descriptor
    out.u16(0);
    out.u16(0);
    out.u16(width);
    out.u16(height);
    out.u8(0);
    const indices = new Uint8Array(width * height);
    for (let p = 0, i = 0; p < indices.length; p++, i += 4) indices[p] = palette.lookup(rgba[i], rgba[i + 1], rgba[i + 2]);
    lzwEncode(indices, 8, out);
  }
  out.u8(0x3b); // trailer
  return out.result();
}

/** Most frequent colours (quantised to 4 bits per channel) and a cached nearest-colour lookup. */
function buildPalette(frames) {
  const hist = new Uint32Array(4096);
  for (const rgba of frames) {
    for (let i = 0; i < rgba.length; i += 4 * 3) hist[((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4)]++;
  }
  const bins = [...hist.keys()].filter((k) => hist[k] > 0).sort((a, b) => hist[b] - hist[a]).slice(0, 256);
  const colors = bins.map((k) => [((k >> 8) & 15) * 17, ((k >> 4) & 15) * 17, (k & 15) * 17]);
  if (colors.length === 0) colors.push([0, 0, 0]);
  const cache = new Int16Array(4096).fill(-1);
  const lookup = (r, g, b) => {
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    if (cache[key] >= 0) return cache[key];
    const rr = (key >> 8) * 17;
    const gg = ((key >> 4) & 15) * 17;
    const bb = (key & 15) * 17;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < colors.length; i++) {
      const c = colors[i];
      const d = (c[0] - rr) ** 2 + (c[1] - gg) ** 2 + (c[2] - bb) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cache[key] = best;
    return best;
  };
  return { colors, lookup };
}

/** GIF-flavoured LZW: variable code size up to 12 bits, clear code on table overflow. */
function lzwEncode(indices, minCodeSize, out) {
  out.u8(minCodeSize);
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  let dict = new Map();
  const sub = new SubBlocks(out);
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      sub.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      // Widen codes one code after the table reaches 2^codeSize entries: the decoder builds its
      // table one step behind the encoder (same rule as the classic GIF encoders).
      if (next > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      codeSize = minCodeSize + 1;
      next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bitCount > 0) sub.push(bitBuf & 0xff);
  sub.flush();
  out.u8(0); // block terminator
}

/** Image data goes out in sub-blocks of at most 255 bytes. */
class SubBlocks {
  constructor(out) {
    this.out = out;
    this.buf = new Uint8Array(255);
    this.n = 0;
  }

  push(b) {
    this.buf[this.n++] = b;
    if (this.n === 255) this.flush();
  }

  flush() {
    if (!this.n) return;
    this.out.u8(this.n);
    this.out.bytes(this.buf.subarray(0, this.n));
    this.n = 0;
  }
}

class ByteOut {
  constructor() {
    this.parts = [];
    this.cur = new Uint8Array(65536);
    this.n = 0;
  }

  u8(v) {
    if (this.n === this.cur.length) {
      this.parts.push(this.cur);
      this.cur = new Uint8Array(65536);
      this.n = 0;
    }
    this.cur[this.n++] = v;
  }

  u16(v) {
    this.u8(v & 0xff);
    this.u8((v >> 8) & 0xff);
  }

  bytes(arr) {
    for (const b of arr) this.u8(b);
  }

  str(s) {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
  }

  result() {
    const total = this.parts.reduce((s, p) => s + p.length, 0) + this.n;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    out.set(this.cur.subarray(0, this.n), o);
    return out;
  }
}
