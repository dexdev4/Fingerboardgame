// Low-level FBX binary (version 7.4) writer: a tree of named nodes, each with typed properties
// and child nodes. Byte layout follows the format as documented by the Blender project
// (io_scene_fbx/encode_bin.py), whose exporter output imports into Unity, Unreal and others.
//
// Node record (7.4): uint32 endOffset, uint32 numProperties, uint32 propertyListLength,
// uint8 nameLength, name, properties, children, then a 13-byte zero "sentinel" when the node has
// children (and always for AnimationStack/AnimationLayer).
// Property type codes: C bool, I int32, L int64, D float64, F float32, S string, R raw bytes,
// and arrays i (int32), l (int64), d (float64), f (float32) stored uncompressed.

export const FBX_VERSION = 7400;

// The FBX SDK checks the header FileId / CreationTime against the footer. These are the fixed
// values the Blender exporter uses (a consistent set), so files open everywhere.
const HEAD_MAGIC = [..."Kaydara FBX Binary  "].map((c) => c.charCodeAt(0)).concat([0x00, 0x1a, 0x00]);
export const FILE_ID = new Uint8Array([0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1]);
export const CREATION_TIME = "1970-01-01 10:00:00:000";
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
const ALWAYS_SENTINEL = new Set(["AnimationStack", "AnimationLayer"]);
const SENTINEL_LEN = 13;

/** Typed property values. Plain JS numbers are ambiguous, so properties carry their type. */
export const P = {
  bool: (v) => ({ t: "C", v: !!v }),
  int: (v) => ({ t: "I", v }),
  long: (v) => ({ t: "L", v: BigInt(v) }),
  double: (v) => ({ t: "D", v }),
  float: (v) => ({ t: "F", v }),
  str: (v) => ({ t: "S", v }),
  raw: (v) => ({ t: "R", v }),
  ints: (v) => ({ t: "i", v: Int32Array.from(v) }),
  longs: (v) => ({ t: "l", v: BigInt64Array.from(v, (x) => BigInt(x)) }),
  doubles: (v) => ({ t: "d", v: Float64Array.from(v) }),
  floats: (v) => ({ t: "f", v: Float32Array.from(v) }),
};

/** A node: name, typed properties, children. */
export class FbxNode {
  constructor(name, props = [], children = []) {
    this.name = name;
    this.props = props;
    this.children = children;
  }

  add(name, props = [], children = []) {
    const n = new FbxNode(name, props, children);
    this.children.push(n);
    return n;
  }
}

/** A growable byte buffer. */
class Bytes {
  constructor() {
    this.buf = new Uint8Array(1 << 16);
    this.dv = new DataView(this.buf.buffer);
    this.len = 0;
  }

  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }

  u8(v) { this.ensure(1); this.dv.setUint8(this.len, v); this.len += 1; }
  u32(v) { this.ensure(4); this.dv.setUint32(this.len, v, true); this.len += 4; }
  i16(v) { this.ensure(2); this.dv.setInt16(this.len, v, true); this.len += 2; }
  i32(v) { this.ensure(4); this.dv.setInt32(this.len, v, true); this.len += 4; }
  i64(v) { this.ensure(8); this.dv.setBigInt64(this.len, v, true); this.len += 8; }
  f32(v) { this.ensure(4); this.dv.setFloat32(this.len, v, true); this.len += 4; }
  f64(v) { this.ensure(8); this.dv.setFloat64(this.len, v, true); this.len += 8; }
  raw(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  setU32(at, v) { this.dv.setUint32(at, v, true); }
  bytes() { return this.buf.slice(0, this.len); }
}

const enc = new TextEncoder();

function writeProp(out, p) {
  out.u8(p.t.charCodeAt(0));
  switch (p.t) {
    case "C": out.u8(p.v ? 1 : 0); break;
    case "Y": out.i16(p.v); break;
    case "I": out.i32(p.v); break;
    case "L": out.i64(p.v); break;
    case "F": out.f32(p.v); break;
    case "D": out.f64(p.v); break;
    case "S": case "R": {
      const b = p.t === "S" ? enc.encode(p.v) : p.v;
      out.u32(b.length);
      out.raw(b);
      break;
    }
    case "i": case "l": case "f": case "d": {
      const a = p.v;
      out.u32(a.length);
      out.u32(0); // encoding: 0 = raw (uncompressed)
      out.u32(a.byteLength);
      out.raw(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
      break;
    }
    default:
      throw new Error(`Unknown FBX property type ${p.t}`);
  }
}

function writeNode(out, node) {
  const start = out.len;
  out.u32(0); // end offset (patched below)
  out.u32(node.props.length);
  out.u32(0); // property list length (patched below)
  const name = enc.encode(node.name);
  out.u8(name.length);
  out.raw(name);
  const propsStart = out.len;
  for (const p of node.props) writeProp(out, p);
  out.setU32(start + 8, out.len - propsStart);
  for (const c of node.children) writeNode(out, c);
  if (node.children.length || ALWAYS_SENTINEL.has(node.name)) out.raw(new Uint8Array(SENTINEL_LEN));
  out.setU32(start, out.len);
}

/** Serialise top-level nodes into a complete .fbx file (Uint8Array). */
export function writeFBX(topNodes) {
  const out = new Bytes();
  out.raw(HEAD_MAGIC);
  out.u32(FBX_VERSION);
  for (const n of topNodes) writeNode(out, n);
  out.raw(new Uint8Array(SENTINEL_LEN)); // end of the top-level list
  // Footer.
  out.raw(FOOT_ID);
  out.raw(new Uint8Array(4));
  let pad = ((out.len + 15) & ~15) - out.len;
  if (pad === 0) pad = 16;
  out.raw(new Uint8Array(pad));
  out.u32(FBX_VERSION);
  out.raw(new Uint8Array(120));
  out.raw(FOOT_MAGIC);
  return out.bytes();
}

// ---- A reader, for tests: parses what writeFBX produces back into nodes ----------------------

export function readFBX(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const magic = dec.decode(bytes.subarray(0, 18));
  if (magic !== "Kaydara FBX Binary") throw new Error("not a binary FBX");
  const version = dv.getUint32(23, true);
  let pos = 27;
  const readNode = () => {
    const end = dv.getUint32(pos, true);
    const nprops = dv.getUint32(pos + 4, true);
    const nameLen = dv.getUint8(pos + 12);
    if (end === 0) {
      pos += SENTINEL_LEN;
      return null;
    }
    const name = dec.decode(bytes.subarray(pos + 13, pos + 13 + nameLen));
    pos += 13 + nameLen;
    const props = [];
    for (let i = 0; i < nprops; i++) {
      const t = String.fromCharCode(dv.getUint8(pos));
      pos += 1;
      let v;
      switch (t) {
        case "C": v = dv.getUint8(pos) !== 0; pos += 1; break;
        case "Y": v = dv.getInt16(pos, true); pos += 2; break;
        case "I": v = dv.getInt32(pos, true); pos += 4; break;
        case "L": v = dv.getBigInt64(pos, true); pos += 8; break;
        case "F": v = dv.getFloat32(pos, true); pos += 4; break;
        case "D": v = dv.getFloat64(pos, true); pos += 8; break;
        case "S": case "R": {
          const n = dv.getUint32(pos, true);
          const b = bytes.subarray(pos + 4, pos + 4 + n);
          v = t === "S" ? dec.decode(b) : b;
          pos += 4 + n;
          break;
        }
        default: {
          const n = dv.getUint32(pos, true);
          const blen = dv.getUint32(pos + 8, true);
          const data = bytes.slice(pos + 12, pos + 12 + blen).buffer;
          v = { i: Int32Array, l: BigInt64Array, f: Float32Array, d: Float64Array }[t];
          v = new v(data, 0, n);
          pos += 12 + blen;
        }
      }
      props.push({ t, v });
    }
    const children = [];
    while (pos < end) {
      const c = readNode();
      if (c === null) break;
      children.push(c);
    }
    pos = end;
    return { name, props, children };
  };
  const nodes = [];
  for (;;) {
    const n = readNode();
    if (n === null) break;
    nodes.push(n);
  }
  return { version, nodes };
}
