#!/usr/bin/env python3
"""Bake the preview characters into web/assets/avatars/*.glb.

The human, cat and dog are made from Quaternius' CC0 models (UBC and OUTFITS below; credits
in web/assets/avatars/CREDITS.md); the skeleton is sculpted entirely by this script. Each
model is re-rigged onto the app's 22-bone rig (web/js/motion/skeleton.js) so a take plays on
it by copying local rotations:

  1. Read the source glTF, put every skinned mesh in its bind pose (world space, metres,
     facing +Z).
  2. Map each source joint onto a rig bone (fingers -> hand, twist/leaf/hair -> the
     nearest mapped parent) and record the rig's joint positions from the source joints.
  3. Rotate the arms and legs so they lie exactly along the rig's T-pose directions
     (that pose is "every local rotation = identity" for the rig).
  4. Drop body triangles hidden under the clothes (they poke through when posed).
  5. For the cat and dog: remove the human head and add a sculpted animal head, ears and
     tail (signed distance fields + marching cubes) and tint the skin to fur.
     The skeleton is built the same way, bone by bone, each piece rigid on its rig bone.
  6. Re-encode textures as WebP (1024 px max) and write a GLB whose skin is the rig, with
     the joint positions in extras.pocketmocap.joints.

Needs numpy, Pillow, scipy, scikit-image and fast-simplification. Sources are downloaded once into
.cache/avatar-src/ (pinned commits). Run: python3 tools/bake_avatars.py [human cat dog skeleton]
"""

import hashlib
import io
import json
import math
import re
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache" / "avatar-src"
OUT = ROOT / "web" / "assets" / "avatars"

# ---- sources (pinned commits) ---------------------------------------------------------------

UBC = ("slopwarefactory/terra", "602906d2e4e3e93d0bb0ade63b23b68b37c57bd5",
       "art/characters/quaternius/universal-base-characters", True)
OUTFITS = ("Mesh2Motion/mesh2motion-assets", "5f5b23426cca0de00093cd6ac81797cf95644278",
           "CC0-packs/Quaternius/Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Outfits", False)


def fetch(src, name):
    """Download one file of a source into the cache (and the files a .gltf refers to)."""
    repo, sha, folder, lfs = src
    dst = CACHE / repo.replace("/", "_") / name
    if not dst.exists() or dst.stat().st_size < 200:
        dst.parent.mkdir(parents=True, exist_ok=True)
        host = "https://media.githubusercontent.com/media" if lfs else "https://raw.githubusercontent.com"
        from urllib.parse import quote
        url = f"{host}/{repo}/{sha}/{quote(folder)}/{quote(name)}"
        print("  downloading", name)
        subprocess.run(["curl", "-sSfL", "-o", str(dst), url], check=True)
    if name.endswith(".gltf"):
        j = json.loads(dst.read_text())
        for item in j.get("buffers", []) + j.get("images", []):
            if "uri" in item and not item["uri"].startswith("data:"):
                fetch(src, item["uri"])
    return dst


# ---- the rig (parsed from skeleton.js so there is one definition) ---------------------------

def load_rig():
    text = (ROOT / "web/js/motion/skeleton.js").read_text()
    bones = []
    for m in re.finditer(r'\["(\w+)", (null|"\w+"), \[([-\d., ]+)\]\]', text):
        bones.append((m.group(1), None if m.group(2) == "null" else m.group(2).strip('"'),
                      [float(v) for v in m.group(3).split(",")]))
    names = [b[0] for b in bones]
    parent = [names.index(b[1]) if b[1] else -1 for b in bones]
    offs = np.array([b[2] for b in bones])
    return names, parent, offs


NAMES, PARENT, OFFSETS = load_rig()
NB = len(NAMES)
BI = {n: i for i, n in enumerate(NAMES)}

# ---- glTF reading ---------------------------------------------------------------------------

COMP = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Gltf:
    def __init__(self, path):
        self.path = Path(path)
        data = self.path.read_bytes()
        if data[:4] == b"glTF":
            n = struct.unpack("<I", data[12:16])[0]
            self.j = json.loads(data[20:20 + n])
            o = 20 + n
            self.buffers = [data[o + 8:o + 8 + struct.unpack("<I", data[o:o + 4])[0]]] if o < len(data) else []
        else:
            self.j = json.loads(data)
            self.buffers = [(self.path.parent / b["uri"]).read_bytes() for b in self.j["buffers"]]
        self.nodes = self.j["nodes"]
        self.parent = [-1] * len(self.nodes)
        for i, nd in enumerate(self.nodes):
            for c in nd.get("children", []):
                self.parent[c] = i
        self.world = [None] * len(self.nodes)
        for i in range(len(self.nodes)):
            self._world(i)
        self._images = {}

    def _world(self, i):
        if self.world[i] is None:
            local = node_matrix(self.nodes[i])
            p = self.parent[i]
            self.world[i] = local if p < 0 else self._world(p) @ local
        return self.world[i]

    def acc(self, i):
        a = self.j["accessors"][i]
        assert "sparse" not in a, "sparse accessors are not supported"
        bv = self.j["bufferViews"][a["bufferView"]]
        buf = self.buffers[bv.get("buffer", 0)]
        dt = np.dtype(COMP[a["componentType"]])
        n = NCOMP[a["type"]]
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = bv.get("byteStride") or dt.itemsize * n
        arr = np.ndarray((a["count"], n), dtype=dt, buffer=buf, offset=off, strides=(stride, dt.itemsize)).copy()
        if a.get("normalized"):
            arr = arr.astype(np.float64) / np.iinfo(dt).max
        return arr

    def image(self, tex_index):
        """PIL image of a texture (cached by source image)."""
        src = self.j["textures"][tex_index]["source"]
        if src not in self._images:
            im = self.j["images"][src]
            if "bufferView" in im:
                bv = self.j["bufferViews"][im["bufferView"]]
                raw = self.buffers[bv.get("buffer", 0)][bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
                img = Image.open(io.BytesIO(raw))
            else:
                img = Image.open(self.path.parent / im["uri"])
            img.load()
            self._images[src] = img
        return self._images[src]


def quat_matrix(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def node_matrix(nd):
    if "matrix" in nd:
        return np.array(nd["matrix"], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    m[:3, :3] = quat_matrix(nd.get("rotation", [0, 0, 0, 1])) * np.array(nd.get("scale", [1, 1, 1]))
    m[:3, 3] = nd.get("translation", [0, 0, 0])
    return m


def rotation_between(a, b):
    """3x3 rotation taking unit vector a onto unit vector b."""
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if np.linalg.norm(v) < 1e-9:
        return np.eye(3) if c > 0 else -np.eye(3)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k * (1 / (1 + c))


def normalize(v):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


# ---- collecting the source meshes -----------------------------------------------------------

class Material:
    def __init__(self, name, **kw):
        self.name = name
        self.base = None          # PIL image
        self.color = [1, 1, 1, 1]
        self.normal = None
        self.rough_tex = None     # PIL image, roughness in G
        self.roughness = 0.8
        self.metalness = 0.0
        self.alpha = "OPAQUE"
        self.cutoff = 0.5
        self.double = False
        self.vertex_colors = False
        self.extras = {}
        self.order = 0
        self.__dict__.update(kw)


class Prim:
    """One mesh piece in world space: positions, normals, uvs, colors, source joints/weights, triangles."""

    def __init__(self, name, pos, nrm, uv, col, joints, weights, tris, mat):
        self.name, self.pos, self.nrm, self.uv, self.col = name, pos, nrm, uv, col
        self.joints, self.weights, self.tris, self.mat = joints, weights, tris, mat

    def compact(self):
        used = np.unique(self.tris)
        remap = np.full(len(self.pos), -1, np.int64)
        remap[used] = np.arange(len(used))
        for k in ("pos", "nrm", "uv", "col", "joints", "weights"):
            v = getattr(self, k)
            if v is not None:
                setattr(self, k, v[used])
        self.tris = remap[self.tris]
        return self


def read_material(g, mi):
    if mi is None:
        return Material("default")
    m = g.j["materials"][mi]
    pbr = m.get("pbrMetallicRoughness", {})
    mat = Material(m.get("name", f"m{mi}"))
    mat.color = pbr.get("baseColorFactor", [1, 1, 1, 1])
    if "baseColorTexture" in pbr:
        mat.base = g.image(pbr["baseColorTexture"]["index"])
    if "normalTexture" in m:
        mat.normal = g.image(m["normalTexture"]["index"])
    if "metallicRoughnessTexture" in pbr:
        mat.rough_tex = g.image(pbr["metallicRoughnessTexture"]["index"])
    mat.roughness = pbr.get("roughnessFactor", 1.0)
    mat.metalness = pbr.get("metallicFactor", 1.0)
    mat.alpha = m.get("alphaMode", "OPAQUE")
    mat.cutoff = m.get("alphaCutoff", 0.5)
    mat.double = m.get("doubleSided", False)
    return mat


def read_meshes(g, skip=()):
    """Every mesh primitive of g, skinned into its bind pose in world space."""
    prims = []
    mats = {}
    for ni, nd in enumerate(g.nodes):
        if "mesh" not in nd or nd.get("name", "") in skip:
            continue
        mesh = g.j["meshes"][nd["mesh"]]
        if "skin" in nd:
            skin = g.j["skins"][nd["skin"]]
            ibm = g.acc(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1) if "inverseBindMatrices" in skin \
                else np.tile(np.eye(4), (len(skin["joints"]), 1, 1))
            jm = np.array([g.world[j] for j in skin["joints"]]) @ ibm
            jnodes = np.array(skin["joints"])
        cache = {}
        for pi, p in enumerate(mesh["primitives"]):
            assert p.get("mode", 4) == 4, "only triangle lists"
            at = p["attributes"]
            key = tuple(sorted(at.items()))
            if key not in cache:
                pos = g.acc(at["POSITION"]).astype(np.float64)
                nrm = g.acc(at["NORMAL"]).astype(np.float64) if "NORMAL" in at else np.zeros_like(pos)
                uv = g.acc(at["TEXCOORD_0"]).astype(np.float64) if "TEXCOORD_0" in at else None
                if "skin" in nd:
                    js = g.acc(at["JOINTS_0"]).astype(np.int64)
                    ws = g.acc(at["WEIGHTS_0"]).astype(np.float64)
                    ws /= np.maximum(ws.sum(1, keepdims=True), 1e-9)
                    m = np.einsum("vk,vkij->vij", ws, jm[js])
                    wp = np.einsum("vij,vj->vi", m[:, :3, :3], pos) + m[:, :3, 3]
                    wn = np.einsum("vij,vj->vi", m[:, :3, :3], nrm)
                    joints = jnodes[js]
                else:
                    m = g.world[ni]
                    wp = pos @ m[:3, :3].T + m[:3, 3]
                    wn = nrm @ m[:3, :3].T
                    joints = np.zeros((len(pos), 4), np.int64) + ni
                    ws = np.zeros((len(pos), 4))
                    ws[:, 0] = 1
                cache[key] = (wp, normalize(wn), uv, joints, ws)
            wp, wn, uv, joints, ws = cache[key]
            tris = g.acc(p["indices"]).reshape(-1, 3).astype(np.int64) if "indices" in p else np.arange(len(wp)).reshape(-1, 3)
            mi = p.get("material")
            if mi not in mats:
                mats[mi] = read_material(g, mi)
            mat = mats[mi]
            prims.append(Prim(nd.get("name", mesh.get("name", "mesh")), wp, wn, uv, None, joints, ws, tris, mat).compact())
    return prims


# ---- re-rigging -----------------------------------------------------------------------------

def bone_of_nodes(g, name_to_bone):
    """For every source node, the rig bone it follows (itself if mapped, else the nearest mapped ancestor)."""
    out = [-1] * len(g.nodes)
    for i in range(len(g.nodes)):
        k = i
        while k >= 0:
            b = name_to_bone.get(k)
            if b is not None:
                out[i] = BI[b]
                break
            k = g.parent[k]
        if out[i] < 0:
            out[i] = BI["Hips"]
    return np.array(out)


def rig_weights(prims, node_bone):
    """Source joints/weights -> up to 4 rig bones per vertex (summing joints that land on the same bone)."""
    for p in prims:
        dense = np.zeros((len(p.pos), NB))
        bones = node_bone[p.joints]
        for k in range(4):
            np.add.at(dense, (np.arange(len(p.pos)), bones[:, k]), p.weights[:, k])
        p.set_rig(dense)


def _set_rig(self, dense):
    order = np.argsort(-dense, axis=1)[:, :4]
    w = np.take_along_axis(dense, order, 1)
    w[w < 0.01] = 0
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    order[w == 0] = 0
    self.rj, self.rw = order, w


Prim.set_rig = _set_rig


def align_limbs(prims, joints, tips):
    """Rotate arms and legs (with everything below them) onto the rig's T-pose directions."""
    target = {}
    for side, sx in (("Left", 1), ("Right", -1)):
        for b in ("Arm", "ForeArm", "Hand"):
            target[side + b] = np.array([sx, 0, 0.0])
        for b in ("UpLeg", "Leg"):
            target[side + b] = np.array([0, -1, 0.0])
    child = {}
    for b in range(NB):
        if PARENT[b] >= 0:
            child.setdefault(PARENT[b], b)
    M = [np.eye(4) for _ in range(NB)]
    for b in range(NB):
        M[b] = M[PARENT[b]].copy() if PARENT[b] >= 0 else np.eye(4)
        name = NAMES[b]
        if name in target:
            p = M[b][:3, :3] @ joints[b] + M[b][:3, 3]
            tip = tips[name] if name in tips else joints[child[b]]
            c = M[b][:3, :3] @ tip + M[b][:3, 3]
            r = np.eye(4)
            r[:3, :3] = rotation_between(normalize(c - p), target[name])
            t1, t2 = np.eye(4), np.eye(4)
            t1[:3, 3], t2[:3, 3] = p, -p
            M[b] = t1 @ r @ t2 @ M[b]
    new_joints = np.array([M[b][:3, :3] @ joints[b] + M[b][:3, 3] for b in range(NB)])
    for p in prims:
        mats = np.array(M)[p.rj]                                    # (v, 4, 4, 4)
        m = np.einsum("vk,vkij->vij", p.rw, mats)
        p.pos = np.einsum("vij,vj->vi", m[:, :3, :3], p.pos) + m[:, :3, 3]
        p.nrm = normalize(np.einsum("vij,vj->vi", m[:, :3, :3], p.nrm))
    return new_joints


def cull_hidden(body, cover, gap=0.004, reach=0.07):
    """Remove body triangles that lie entirely under the clothes."""
    from scipy.spatial import cKDTree
    cpos = np.concatenate([c.pos for c in cover])
    cnrm = np.concatenate([c.nrm for c in cover])
    tree = cKDTree(cpos)
    for p in body:
        d, i = tree.query(p.pos, k=4)
        inside = np.zeros(len(p.pos), bool)
        for k in range(4):
            off = np.einsum("ij,ij->i", p.pos - cpos[i[:, k]], cnrm[i[:, k]])
            inside |= (d[:, k] < reach) & (off < gap)
        inside &= ~np.isin(p.rj[:, 0], [BI["Head"], BI["Neck"]])  # the face stays (hoods sit close to it)
        hide = inside[p.tris].all(1)
        p.tris = p.tris[~hide]
        p.compact_rig()


def _compact_rig(self):
    used = np.unique(self.tris)
    remap = np.full(len(self.pos), -1, np.int64)
    remap[used] = np.arange(len(used))
    for k in ("pos", "nrm", "uv", "col", "rj", "rw"):
        v = getattr(self, k, None)
        if v is not None:
            setattr(self, k, v[used])
    self.tris = remap[self.tris]


Prim.compact_rig = _compact_rig


def place_on_floor(prims, joints):
    """Soles on y = 0, hips over the origin."""
    low = min(p.pos[:, 1].min() for p in prims)
    shift = np.array([-joints[0][0], -low, -joints[0][2]])
    for p in prims:
        p.pos = p.pos + shift
    return joints + shift


# ---- textures -------------------------------------------------------------------------------

def webp(img, size, quality=85, alpha=False):
    img = img.convert("RGBA" if alpha else "RGB")
    if max(img.size) > size:
        img = img.resize((size, size * img.size[1] // img.size[0]), Image.LANCZOS)
    b = io.BytesIO()
    img.save(b, "WEBP", quality=quality, method=6)
    return b.getvalue()


def tint(img, color, mask=None):
    """Recolour an image to `color` keeping its shading (for fur over skin)."""
    a = np.asarray(img.convert("RGB")).astype(np.float64) / 255
    lum = a @ np.array([0.3, 0.59, 0.11])
    lum = lum / max(np.percentile(lum, 70), 1e-3)
    out = np.clip(lum[..., None] * np.array(color)[None, None, :], 0, 1)
    if mask is not None:
        out = out * mask[..., None] + a * (1 - mask[..., None])
    return Image.fromarray((out * 255).astype(np.uint8))


# ---- GLB writing ----------------------------------------------------------------------------

class GlbWriter:
    def __init__(self):
        self.bin = bytearray()
        self.j = {"asset": {"version": "2.0", "generator": "PocketMocap bake_avatars.py"},
                  "accessors": [], "bufferViews": [], "images": [], "textures": [], "samplers": [{"magFilter": 9729, "minFilter": 9987}],
                  "materials": [], "meshes": [], "nodes": [], "skins": [], "scenes": [{"nodes": [0, 1]}], "scene": 0,
                  "extensionsUsed": ["EXT_texture_webp"], "extensionsRequired": ["EXT_texture_webp"]}
        self._tex = {}

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            v["target"] = target
        self.bin += data
        self.j["bufferViews"].append(v)
        return len(self.j["bufferViews"]) - 1

    def accessor(self, arr, ctype, typ, target=None, normalized=False, minmax=False):
        arr = np.ascontiguousarray(arr)
        a = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype, "count": len(arr), "type": typ}
        if normalized:
            a["normalized"] = True
        if minmax:
            a["min"] = arr.min(0).tolist()
            a["max"] = arr.max(0).tolist()
        self.j["accessors"].append(a)
        return len(self.j["accessors"]) - 1

    def texture(self, key, data):
        key = hashlib.sha1(data).hexdigest()  # identical images (shared by two files) are stored once
        if key not in self._tex:
            self.j["images"].append({"bufferView": self.view(data), "mimeType": "image/webp"})
            self.j["textures"].append({"sampler": 0, "extensions": {"EXT_texture_webp": {"source": len(self.j["images"]) - 1}}})
            self._tex[key] = len(self.j["textures"]) - 1
        return self._tex[key]

    def material(self, m):
        out = {"name": m.name, "pbrMetallicRoughness": {"baseColorFactor": list(m.color), "metallicFactor": m.metalness, "roughnessFactor": m.roughness}}
        alpha = m.alpha != "OPAQUE"
        if m.base is not None:
            size = m.extras.get("size", 1024)
            out["pbrMetallicRoughness"]["baseColorTexture"] = {"index": self.texture(("b", id(m.base), size, alpha), webp(m.base, size, 88, alpha))}
        if m.normal is not None:
            out["normalTexture"] = {"index": self.texture(("n", id(m.normal)), webp(m.normal, m.extras.get("normalSize", 1024), 90))}
        if m.rough_tex is not None:
            out["pbrMetallicRoughness"]["metallicRoughnessTexture"] = {"index": self.texture(("r", id(m.rough_tex)), webp(m.rough_tex, 512, 80))}
        if alpha:
            out["alphaMode"] = m.alpha
            if m.alpha == "MASK":
                out["alphaCutoff"] = m.cutoff
        if m.double:
            out["doubleSided"] = True
        extras = {k: v for k, v in m.extras.items() if k not in ("size", "normalSize")}
        if m.order:
            extras["order"] = m.order
        if extras:
            out["extras"] = extras
        self.j["materials"].append(out)
        return len(self.j["materials"]) - 1

    def write(self, path, prims, joints, extras):
        # node 0 = the mesh, node b + 1 = rig bone b.
        self.j["nodes"].append({"name": extras["name"], "mesh": 0, "skin": 0})
        for b in range(NB):
            pj = joints[PARENT[b]] if PARENT[b] >= 0 else np.zeros(3)
            nd = {"name": NAMES[b], "translation": (joints[b] - pj).round(6).tolist()}
            kids = [c + 1 for c in range(NB) if PARENT[c] == b]
            if kids:
                nd["children"] = kids
            self.j["nodes"].append(nd)
        ibm = np.tile(np.eye(4, dtype=np.float32), (NB, 1, 1))
        ibm[:, :3, 3] = -joints
        self.j["skins"].append({"joints": list(range(1, NB + 1)), "skeleton": 1,
                                "inverseBindMatrices": self.accessor(ibm.transpose(0, 2, 1).reshape(NB, 16).astype(np.float32), 5126, "MAT4")})
        primitives = []
        for p in prims:
            at = {"POSITION": self.accessor(p.pos.astype(np.float32), 5126, "VEC3", 34962, minmax=True),
                  "NORMAL": self.accessor(normalize(p.nrm).astype(np.float32), 5126, "VEC3", 34962),
                  "JOINTS_0": self.accessor(p.rj.astype(np.uint8), 5121, "VEC4", 34962),
                  "WEIGHTS_0": self.accessor(quantize_weights(p.rw), 5121, "VEC4", 34962, normalized=True)}
            if p.uv is not None:
                at["TEXCOORD_0"] = self.accessor(p.uv.astype(np.float32), 5126, "VEC2", 34962)
            if p.col is not None:
                at["COLOR_0"] = self.accessor((np.clip(p.col, 0, 1) * 255).round().astype(np.uint8), 5121, "VEC4", 34962, normalized=True)
            idx = p.tris.reshape(-1)
            ind = self.accessor(idx.astype(np.uint16 if idx.max() < 65535 else np.uint32), 5123 if idx.max() < 65535 else 5125, "SCALAR", 34963)
            primitives.append({"attributes": at, "indices": ind, "material": self.material(p.mat)})
        self.j["meshes"].append({"name": extras["name"], "primitives": primitives})
        self.j["extras"] = {"pocketmocap": {**extras, "joints": joints.round(5).tolist()}}
        for k in ("images", "textures"):
            if not self.j[k]:
                del self.j[k]
        if "textures" not in self.j:
            del self.j["extensionsUsed"], self.j["extensionsRequired"]
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(self.j, separators=(",", ":")).encode()
        js += b" " * (-len(js) % 4)
        while len(self.bin) % 4:
            self.bin.append(0)
        out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin))
        out += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(self.bin), 0x004E4942) + bytes(self.bin)
        path.write_bytes(out)
        return len(out)


def quantize_weights(w):
    """Weights as bytes that still sum to exactly 255 (the remainder goes to the biggest)."""
    q = np.floor(w * 255 + 0.5).astype(np.int64)
    q[:, 0] += 255 - q.sum(1)
    return np.clip(q, 0, 255).astype(np.uint8)


def merge(prims):
    """Join pieces that share a material (fewer draw calls)."""
    groups = {}
    for p in prims:
        groups.setdefault(id(p.mat), []).append(p)
    out = []
    for ps in groups.values():
        if len(ps) == 1:
            out.append(ps[0])
            continue
        n = np.cumsum([0] + [len(p.pos) for p in ps])
        cat = lambda k: None if getattr(ps[0], k) is None else np.concatenate([getattr(p, k) for p in ps])
        q = Prim(ps[0].name, cat("pos"), cat("nrm"), cat("uv"), cat("col"), None, None,
                 np.concatenate([p.tris + n[i] for i, p in enumerate(ps)]), ps[0].mat)
        q.rj, q.rw = cat("rj"), cat("rw")
        out.append(q)
    return out


# ---- characters -----------------------------------------------------------------------------

UBC_MAP = {"pelvis": "Hips", "spine_01": "Spine", "spine_02": "Spine1", "spine_03": "Spine2", "neck_01": "Neck", "Head": "Head"}
for s, side in (("l", "Left"), ("r", "Right")):
    UBC_MAP.update({f"clavicle_{s}": f"{side}Shoulder", f"upperarm_{s}": f"{side}Arm", f"lowerarm_{s}": f"{side}ForeArm",
                    f"hand_{s}": f"{side}Hand", f"thigh_{s}": f"{side}UpLeg", f"calf_{s}": f"{side}Leg",
                    f"foot_{s}": f"{side}Foot", f"ball_{s}": f"{side}ToeBase"})


def quaternius(body_file, outfit_file, skip_outfit=()):
    """A Quaternius base body dressed in one of the fantasy outfits (both share the skeleton)."""
    body = Gltf(fetch(UBC, body_file))
    outfit = Gltf(fetch(OUTFITS, outfit_file))
    parts = []
    for g, skip in ((body, ()), (outfit, skip_outfit)):
        prims = read_meshes(g, skip=skip)
        names = {i: UBC_MAP[nd["name"]] for i, nd in enumerate(g.nodes) if nd.get("name") in UBC_MAP}
        rig_weights(prims, bone_of_nodes(g, names))
        for p in prims:
            p.source = "body" if g is body else "outfit"
        parts += prims
    byname = {nd["name"]: i for i, nd in enumerate(body.nodes)}
    joints = np.array([body.world[byname[[k for k, v in UBC_MAP.items() if v == n][0]]][:3, 3] for n in NAMES])
    assert joints[BI["LeftArm"]][0] > 0, "the character's left should be +X"
    tips = {"LeftHand": body.world[byname["middle_01_l"]][:3, 3], "RightHand": body.world[byname["middle_01_r"]][:3, 3]}
    return parts, joints, tips


def ubc_materials(parts, eyebrow=(0.16, 0.1, 0.07)):
    for p in parts:
        m = p.mat
        if m.name.startswith("MI_Hair"):  # eyebrows: grey strands meant to be tinted
            m.base = tint(m.base, [c * 2.2 for c in eyebrow])
            m.alpha, m.cutoff = "OPAQUE", 0.5
        if m.name == "MI_Eyes":
            m.extras["size"] = 256
            m.extras["normalSize"] = 256
            m.roughness = 0.15


def bake_human():
    parts, joints, tips = quaternius("Regular_Male_FullBody.gltf", "Male_Ranger.gltf")
    joints = align_limbs(parts, joints, tips)
    cull_hidden([p for p in parts if p.source == "body"], [p for p in parts if p.source == "outfit"])
    ubc_materials(parts)
    return parts, joints


# ---- sculpted animal parts (signed distance fields + marching cubes) ------------------------

def sd_ellipsoid(p, c, r):
    q = (p - c) / r
    k0 = np.linalg.norm(q, axis=-1)
    k1 = np.linalg.norm(q / r, axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def sd_round_cone(p, a, b, r1, r2):
    """A capsule from a (radius r1) to b (radius r2)."""
    ba = b - a
    L = np.linalg.norm(ba)
    u = ba / L
    pa = p - a
    y = pa @ u
    x = np.linalg.norm(pa - y[:, None] * u, axis=-1)
    s = (r1 - r2) / L
    c = math.sqrt(max(1 - s * s, 1e-9))
    k = -s * x + c * y            # position along the cone's side
    d = np.where(k < 0, np.hypot(x, y) - r1,
                 np.where(k > c * L, np.hypot(x, y - L) - r2, x * c + y * s - r1))
    return d


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def frame(up, fwd):
    """Rotation whose columns are right, up, forward (orthonormal, from approximate up/forward)."""
    up = normalize(np.asarray(up, float))
    f = np.asarray(fwd, float)
    f = normalize(f - up * (f @ up))
    return np.stack([np.cross(up, f), up, f], 1)


def sd_flat(p, base, tip, r1, r2, fwd, flat):
    """A round cone squashed along `fwd` (ears): thickness = flat × width."""
    R = frame(tip - base, fwd)
    q = (p - base) @ R
    q[:, 2] /= flat
    L = np.linalg.norm(tip - base)
    return sd_round_cone(q, np.zeros(3), np.array([0, L, 0.0]), r1, r2) * flat


def polygonize(sdf, lo, hi, step):
    """Marching cubes over a box: vertices, triangles (outward winding), smooth normals."""
    from skimage.measure import marching_cubes
    n = np.ceil((hi - lo) / step).astype(int) + 1
    axes = [lo[i] + np.arange(n[i]) * step for i in range(3)]
    g = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3)
    vol = sdf(g).reshape(n)
    v, f, _, _ = marching_cubes(vol, 0.0, spacing=(step, step, step))
    v = v + lo
    # Normals from the field's gradient at each vertex (central differences).
    e = step * 0.5
    grad = np.stack([sdf(v + d) - sdf(v - d) for d in np.eye(3) * e], 1)
    nrm = normalize(grad)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    if np.einsum("ij,ij->", fn, nrm[f[:, 0]]) < 0:
        f = f[:, [0, 2, 1]]
    return v, f.astype(np.int64), nrm


def noise3(p, scale, seed=0):
    """Cheap smooth value noise (sum of sines) for fur colour variation, about -1..1."""
    rng = np.random.default_rng(seed)
    out = np.zeros(len(p))
    for _ in range(6):
        k = normalize(rng.normal(size=3)) * scale * rng.uniform(0.6, 1.6)
        out += np.sin(p @ k + rng.uniform(0, 6.3))
    return out / 2.5


def sphere_mesh(c, r, R, ws=48, hs=32):
    """A UV sphere (eyes, nose) at c with radius r, its +Z pole turned to R[:, 2]."""
    th, ph = np.meshgrid(np.linspace(0, math.pi, hs + 1), np.linspace(0, 2 * math.pi, ws + 1), indexing="ij")
    local = np.stack([np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)], -1).reshape(-1, 3)
    tris = []
    for i in range(hs):
        for j in range(ws):
            a = i * (ws + 1) + j
            b2 = a + ws + 1
            tris += [[a, b2, a + 1], [a + 1, b2, b2 + 1]]
    pos = c + (local * r) @ R.T
    return pos, np.array(tris), (local @ R.T), local


def eye_colors(local, iris, pupil_w, iris_r=0.62, pupil_r=0.3):
    """Sclera / iris (with a darker rim) / pupil (pupil_w < 1 makes a slit) by the angle from the front."""
    x, y, z = local[:, 0], local[:, 1], local[:, 2]
    ang = np.arctan2(np.hypot(x, y), z)
    pr = np.arctan2(np.hypot(x / pupil_w, y), z)
    col = np.tile([0.96, 0.95, 0.92, 1.0], (len(local), 1))
    t = np.clip(ang / iris_r, 0, 1)
    ic = np.array(iris) * (1.25 - 0.55 * t[:, None])[:, :1]
    col[ang < iris_r, :3] = ic[ang < iris_r]
    rim = (ang < iris_r) & (ang > iris_r * 0.86)
    col[rim, :3] *= 0.45
    col[pr < pupil_r, :3] = 0.03
    glint = np.hypot(x - 0.28, y - 0.3) < 0.14
    col[glint & (z > 0), :3] = 1.0
    return col


def weights_by_height(pos, joints, top, rigid=None):
    """Head parts: Head above the head joint, blending to Neck and Spine2 down the neck."""
    hy, ny = joints[BI["Head"]][1], joints[BI["Neck"]][1]
    t = np.clip((pos[:, 1] - (hy - 0.05)) / 0.07, 0, 1)
    u = np.clip((pos[:, 1] - (ny - 0.06)) / 0.06, 0, 1)
    rj = np.zeros((len(pos), 4), np.int64)
    rw = np.zeros((len(pos), 4))
    rj[:, 0], rj[:, 1], rj[:, 2] = BI["Head"], BI["Neck"], BI["Spine2"]
    rw[:, 0] = t
    rw[:, 1] = (1 - t) * u
    rw[:, 2] = (1 - t) * (1 - u)
    if rigid is not None:
        rw[rigid] = [1, 0, 0, 0]
    order = np.argsort(-rw, 1)
    rj, rw = np.take_along_axis(rj, order, 1), np.take_along_axis(rw, order, 1)
    rj[rw == 0] = 0
    return rj, rw


def make_prim(name, pos, tris, nrm, col, rj, rw, mat):
    p = Prim(name, pos, nrm, None, col, None, None, tris, mat)
    p.rj, p.rw = rj, rw
    return p


ANIMALS = {
    "cat": dict(fur=(0.92, 0.52, 0.2), stripe=(0.62, 0.27, 0.08), cream=(0.98, 0.94, 0.88), inner=(0.96, 0.66, 0.68),
                nose=(0.93, 0.52, 0.56), iris=(0.55, 0.78, 0.18), pupil=0.32, eye_r=0.028),
    "dog": dict(fur=(0.82, 0.55, 0.26), stripe=(0.55, 0.32, 0.13), cream=(0.98, 0.92, 0.8), inner=(0.55, 0.32, 0.14),
                nose=(0.06, 0.05, 0.05), iris=(0.42, 0.24, 0.1), pupil=1.0, eye_r=0.026),
}


def animal_head(kind, joints, neck_r, head_h):
    """Head, ears and neck as one fur surface, plus eyes, nose and (cat) whiskers. World space."""
    A = ANIMALS[kind]
    O = joints[BI["Head"]] + np.array([0, 0, 0.012])
    s = head_h / 0.21
    v = lambda x, y, z: O + np.array([x, y, z]) * s
    E = lambda x, y, z: np.array([x, y, z]) * s
    eyes = [v(sx * 0.043, 0.112, 0.074) if kind == "cat" else v(sx * 0.041, 0.124, 0.07) for sx in (1, -1)]
    neck_a, neck_b = joints[BI["Neck"]] + np.array([0, -0.05, 0.004]), O + np.array([0, 0.03, -0.012])

    def ears(p):
        if kind == "cat":
            d = np.full(len(p), 1e9)
            for sx in (1, -1):
                base, tip = v(sx * 0.062, 0.168, -0.012), v(sx * 0.098, 0.262, -0.022)
                fwd = np.array([sx * -0.25, 0.1, 1])
                outer = sd_flat(p, base, tip, 0.042 * s, 0.006 * s, fwd, 0.42)
                hollow = sd_flat(p, base + E(0, 0.012, 0.016), tip + E(0, -0.012, 0.012), 0.03 * s, 0.002 * s, fwd, 0.3)
                d = np.minimum(d, smax(outer, -hollow, 0.004 * s))
            return d
        d = np.full(len(p), 1e9)
        for sx in (1, -1):  # floppy ears hanging at the sides
            base, tip = v(sx * 0.082, 0.175, -0.005), v(sx * 0.118, 0.05, 0.004)
            d = np.minimum(d, sd_flat(p, base, tip, 0.036 * s, 0.03 * s, np.array([sx, 0.15, 0.1]), 0.38))
        return d

    def inner_ear(p):
        if kind != "cat":
            return np.full(len(p), 1e9)
        d = np.full(len(p), 1e9)
        for sx in (1, -1):
            base, tip = v(sx * 0.062, 0.168, -0.012), v(sx * 0.098, 0.262, -0.022)
            fwd = np.array([sx * -0.25, 0.1, 1])
            d = np.minimum(d, sd_flat(p, base + E(0, 0.012, 0.016), tip + E(0, -0.012, 0.012), 0.03 * s, 0.002 * s, fwd, 0.3))
        return d

    def skull(p):
        if kind == "cat":
            d = sd_ellipsoid(p, v(0, 0.118, 0.0), E(0.104, 0.098, 0.1))
            for sx in (1, -1):
                d = smin(d, sd_ellipsoid(p, v(sx * 0.052, 0.06, 0.035), E(0.066, 0.052, 0.062)), 0.03 * s)   # cheek fluff
                d = smin(d, sd_ellipsoid(p, v(sx * 0.021, 0.058, 0.088), E(0.03, 0.024, 0.026)), 0.012 * s)  # whisker pads
            d = smin(d, sd_ellipsoid(p, v(0, 0.036, 0.074), E(0.026, 0.02, 0.022)), 0.012 * s)               # chin
            d = smin(d, sd_ellipsoid(p, v(0, 0.082, 0.096), E(0.022, 0.02, 0.02)), 0.014 * s)                # nose bridge
        else:
            d = sd_ellipsoid(p, v(0, 0.13, -0.006), E(0.098, 0.096, 0.1))
            d = smin(d, sd_round_cone(p, v(0, 0.088, 0.04), v(0, 0.082, 0.152), 0.056 * s, 0.036 * s), 0.035 * s)  # snout
            for sx in (1, -1):
                d = smin(d, sd_ellipsoid(p, v(sx * 0.03, 0.062, 0.11), E(0.03, 0.026, 0.04)), 0.015 * s)         # jowls
                d = smin(d, sd_ellipsoid(p, v(sx * 0.06, 0.08, 0.03), E(0.055, 0.055, 0.06)), 0.03 * s)          # cheeks
                d = smin(d, sd_ellipsoid(p, v(sx * 0.036, 0.158, 0.075), E(0.026, 0.014, 0.02)), 0.012 * s)      # brows
            d = smin(d, sd_ellipsoid(p, v(0, 0.05, 0.085), E(0.034, 0.02, 0.04)), 0.015 * s)                     # lower jaw
        er = A["eye_r"] * s
        for sx, e in zip((1, -1), eyes):   # sockets for the eyeballs, then an upper lid over each
            d = smax(d, -(np.linalg.norm(p - e, axis=-1) - er * 1.06), 0.006 * s)
            n = normalize(np.array([sx * (0.08 if kind == "cat" else -0.1), 1, 0.15]))
            lid = smax(np.linalg.norm(p - e, axis=-1) - er * 1.12, -((p - e) @ n - er * (0.62 if kind == "cat" else 0.58)), 0.003 * s)
            d = smin(d, lid, 0.004 * s)
        return d

    # The mouth: a thin groove along a curve laid on the face (found by casting rays at the skull).
    def on_face(x, y):
        zs = np.linspace(0.25, 0.0, 400)
        pts = np.array([v(x, y, z) for z in zs])
        d = skull(pts)
        return pts[np.argmax(d < 0)]

    if kind == "cat":
        curve = [(0, 0.064), (0, 0.05), (0.008, 0.042), (0.017, 0.041), (0.026, 0.047)]
    else:
        curve = [(0, 0.083), (0, 0.072), (0.014, 0.064), (0.03, 0.064), (0.046, 0.074)]
    mouth = []
    for sx in (1, -1):
        mouth.append([on_face(sx * x, y) for x, y in curve])

    def groove(p):
        d = np.full(len(p), 1e9)
        for line in mouth:
            for a, b in zip(line[:-1], line[1:]):
                d = np.minimum(d, sd_round_cone(p, a, b, 0.0024 * s, 0.002 * s))
        return d

    def field(p):
        d = smin(skull(p), ears(p), 0.012 * s)
        d = smax(d, -groove(p), 0.0015 * s)
        d = smin(d, sd_round_cone(p, neck_a, neck_b, neck_r * 1.2, neck_r * 1.12), 0.04 * s)
        return d

    lo = np.array([O[0] - 0.17 * s, neck_a[1] - neck_r, O[2] - 0.16 * s])
    hi = np.array([O[0] + 0.17 * s, O[1] + 0.3 * s, O[2] + 0.23 * s])
    pos, tris, nrm = polygonize(field, lo, hi, 0.0042 * s)
    q = (pos - O) / s
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    col = np.tile([*A["fur"], 1.0], (len(pos), 1))
    n1 = noise3(q, 140, 1)
    cream = np.zeros(len(pos))
    if kind == "cat":
        cream = np.clip(1 - np.hypot((y - 0.05) / 0.045, (np.abs(x) - 0.0) / 0.055), 0, 1) * (z > 0.02)
        cream = np.maximum(cream, np.clip((0.05 - y) / 0.03, 0, 1) * np.clip((z - 0.03) / 0.03, 0, 1) * np.clip((0.045 - np.abs(x)) / 0.02, 0, 1))
        stripe = ((np.abs(x) < 0.007) | (np.abs(np.abs(x) - 0.03) < 0.006)) & (y > 0.15) & (y < 0.21) & (z > 0.02)
        stripe |= (np.sin(y * 70 + np.abs(x) * 20) > 0.55) & (z < -0.02) & (y > 0.08)
        stripe |= (np.sin(z * 60) > 0.6) & (np.abs(x) > 0.075) & (y > 0.06) & (y < 0.15)
        col[stripe, :3] = col[stripe, :3] * 0.3 + np.array(A["stripe"]) * 0.7
    else:
        cream = np.clip(1 - np.hypot((y - 0.055) / 0.05, x / 0.06), 0, 1) * (z > 0.05)
        cream = np.maximum(cream, np.clip((0.065 - y) / 0.03, 0, 1) * np.clip((z - 0.03) / 0.03, 0, 1) * np.clip((0.045 - np.abs(x)) / 0.02, 0, 1))
        brow = np.hypot((np.abs(x) - 0.036) / 0.016, (y - 0.162) / 0.009) < 1
        cream = np.maximum(cream, brow * (z > 0.05))
        ear = ears(pos) < 0.0025 * s
        col[ear, :3] = A["stripe"]
    cream = np.clip(cream * 1.6, 0, 1)
    col[:, :3] = col[:, :3] * (1 - cream[:, None]) + np.array(A["cream"]) * cream[:, None]
    inner = inner_ear(pos) < 0.0025 * s
    col[inner, :3] = A["inner"]
    col[groove(pos) < 0.0016 * s, :3] = [0.22, 0.1, 0.08]
    col[:, :3] *= (1 + 0.07 * n1)[:, None]
    rj, rw = weights_by_height(pos, joints, None)
    fur = Material(f"{kind.title()}Fur", roughness=0.82, metalness=0.0, extras={"sheen": [round(c, 3) for c in np.clip(np.array(A["fur"]) * 1.25, 0, 1)]})
    prims = [make_prim("head", pos, tris, nrm, col, rj, rw, fur)]
    # Eyes.
    eye_mat = Material("Eyes", roughness=0.2, metalness=0.0, extras={"clearcoat": 1})
    for sx, e in zip((1, -1), eyes):
        R = frame([0, 1, 0], [sx * 0.2, -0.02, 1])
        ep, et, en, el = sphere_mesh(e, A["eye_r"] * s, R)
        ec = eye_colors(el, A["iris"], A["pupil"])
        prims.append(make_prim("eye", ep, et, en, ec, *weights_by_height(ep, joints, None, rigid=np.arange(len(ep))), eye_mat))
    # Nose.
    nose_mat = Material("Nose", roughness=0.35, metalness=0.0, extras={"clearcoat": 0.6})
    if kind == "cat":
        nc, nr = v(0, 0.071, 0.118), E(0.014, 0.009, 0.008)
    else:
        nc, nr = v(0, 0.097, 0.186), E(0.022, 0.015, 0.016)
    npos, nt, nn, nl = sphere_mesh(nc, 1.0, np.eye(3), 32, 20)
    npos = nc + nl * nr
    nn = normalize(nl / nr)
    ncol = np.tile([*A["nose"], 1.0], (len(npos), 1))
    ncol[:, :3] *= (0.85 + 0.25 * (nl[:, 1] > 0.3))[:, None]
    prims.append(make_prim("nose", npos, nt, nn, ncol, *weights_by_height(npos, joints, None, rigid=np.arange(len(npos))), nose_mat))
    if kind == "cat":
        wpos, wtri = [], []
        for sx in (1, -1):
            for k, (dy, dz) in enumerate(((0.008, 0.02), (0.0, 0.0), (-0.008, -0.02))):
                a = v(sx * 0.03, 0.056 + dy * 0.4, 0.096)
                b2 = v(sx * 0.16, 0.06 + dy * 3, 0.07 + dz)
                tp, tt = tube(a, b2, 0.0012 * s, 0.0004 * s)
                wtri.append(tt + sum(len(w) for w in wpos))
                wpos.append(tp)
        wp = np.concatenate(wpos)
        wn = normalize(wp - O - E(0, 0.06, 0.0))
        whisk = Material("Whiskers", roughness=0.4, metalness=0.0)
        prims.append(make_prim("whiskers", wp, np.concatenate(wtri), wn, np.tile([0.97, 0.97, 0.95, 1.0], (len(wp), 1)),
                               *weights_by_height(wp, joints, None, rigid=np.arange(len(wp))), whisk))
    return prims


def tube(a, b, r1, r2, seg=6):
    d = normalize(b - a)
    R = frame(d, np.cross(d, [1, 0, 0]) if abs(d[0]) < 0.9 else np.cross(d, [0, 0, 1]))
    pos, tris = [], []
    for i, (c, r) in enumerate(((a, r1), (b, r2))):
        for j in range(seg):
            t = 2 * math.pi * j / seg
            pos.append(c + (R[:, 0] * math.cos(t) + R[:, 2] * math.sin(t)) * r)
    for j in range(seg):
        k = (j + 1) % seg
        tris += [[j, seg + j, k], [k, seg + j, seg + k]]
    return np.array(pos), np.array(tris)


def animal_tail(kind, joints):
    """A tail of smoothly joined capsules along a curve, rigid to the hips."""
    A = ANIMALS[kind]
    H = joints[BI["Hips"]]
    if kind == "cat":
        pts = [(0, -0.04, -0.08), (0, -0.1, -0.2), (0, -0.2, -0.32), (0, -0.2, -0.46), (0.02, -0.08, -0.56), (0.05, 0.08, -0.6), (0.06, 0.2, -0.56)]
        r0, r1 = 0.034, 0.028
    else:
        pts = [(0, -0.03, -0.08), (0, 0.0, -0.2), (0, 0.1, -0.3), (0, 0.22, -0.32), (0, 0.29, -0.26)]
        r0, r1 = 0.03, 0.036
    pts = [H + np.array(q) for q in pts]
    radii = np.linspace(r0, r1, len(pts))

    def field(p):
        d = np.full(len(p), 1e9)
        for i in range(len(pts) - 1):
            d = smin(d, sd_round_cone(p, pts[i], pts[i + 1], radii[i], radii[i + 1]), 0.02)
        return d

    P = np.array(pts)
    lo, hi = P.min(0) - 0.06, P.max(0) + 0.06
    pos, tris, nrm = polygonize(field, lo, hi, 0.0055)
    # Colour by distance along the tail: rings (cat) or a cream tip/underside (dog).
    seg_t = np.zeros(len(pos))
    best = np.full(len(pos), 1e9)
    acc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    for i in range(len(P) - 1):
        ab = P[i + 1] - P[i]
        t = np.clip((pos - P[i]) @ ab / (ab @ ab), 0, 1)
        dist = np.linalg.norm(pos - (P[i] + t[:, None] * ab), axis=1)
        m = dist < best
        best[m] = dist[m]
        seg_t[m] = (acc[i] + t[m] * np.linalg.norm(ab)) / acc[-1]
    col = np.tile([*A["fur"], 1.0], (len(pos), 1))
    if kind == "cat":
        ring = (np.sin(seg_t * 2 * math.pi * 6) > 0.35) & (seg_t > 0.1)
        col[ring, :3] = A["stripe"]
        col[seg_t > 0.93, :3] = A["stripe"]
    else:
        tip = np.clip((seg_t - 0.75) / 0.15, 0, 1)
        col[:, :3] = col[:, :3] * (1 - tip[:, None]) + np.array(A["cream"]) * tip[:, None]
    col[:, :3] *= (1 + 0.07 * noise3(pos / 1.0, 140, 2))[:, None]
    rj = np.zeros((len(pos), 4), np.int64)
    rw = np.zeros((len(pos), 4))
    rw[:, 0] = 1
    fur = Material(f"{kind.title()}TailFur", roughness=0.82, metalness=0.0, extras={"sheen": [round(c, 3) for c in np.clip(np.array(A["fur"]) * 1.25, 0, 1)]})
    return make_prim("tail", pos, tris, nrm, col, rj, rw, fur)


def bake_animal(kind, body_file, outfit_file):
    parts, joints, tips = quaternius(body_file, outfit_file)
    parts = [p for p in parts if p.name not in ("Eyes", "Eyebrows")]
    joints = align_limbs(parts, joints, tips)
    body = [p for p in parts if p.source == "body"]
    cull_hidden(body, [p for p in parts if p.source == "outfit"])
    hy, ny = joints[BI["Head"]][1], joints[BI["Neck"]][1]
    head_top = max(p.pos[:, 1].max() for p in body)
    # Neck thickness from the body, then the human head goes.
    for p in body:
        band = p.pos[(p.pos[:, 1] > ny) & (p.pos[:, 1] < hy)]
        if len(band):
            c = joints[BI["Neck"]]
            neck_r = float(np.percentile(np.hypot(band[:, 0] - c[0], band[:, 2] - c[2]), 70))
        head = (p.rj[:, 0] == BI["Head"]) & (p.pos[:, 1] > ny + 0.02)
        p.tris = p.tris[~head[p.tris].any(1)]
        p.compact_rig()
    fur = ANIMALS[kind]["fur"]
    for p in parts:
        if "Regular" in p.mat.name and not getattr(p.mat, "tinted", False):
            p.mat.base = tint(p.mat.base, [c * 0.95 for c in fur])
            p.mat.tinted = True
            p.mat.extras["sheen"] = [round(c, 3) for c in np.clip(np.array(fur) * 1.25, 0, 1)]
    parts += animal_head(kind, joints, neck_r, head_top - hy)
    parts.append(animal_tail(kind, joints))
    return parts, joints


def bake_cat():
    return bake_animal("cat", "Regular_Female_FullBody.gltf", "Female_Peasant.gltf")


def bake_dog():
    return bake_animal("dog", "Regular_Male_FullBody.gltf", "Male_Peasant.gltf")


# ---- the skeleton character (sculpted bone by bone) -----------------------------------------

def rest_joints():
    out = np.zeros((NB, 3))
    for b in range(NB):
        out[b] = OFFSETS[b] + (out[PARENT[b]] if PARENT[b] >= 0 else 0)
    return out


def chain(p, pts, radii, k=0.0):
    """Round cones through a polyline (radii per point), optionally smoothly joined."""
    pts = [np.asarray(q, float) for q in pts]
    d = np.full(len(p), 1e9)
    for i in range(len(pts) - 1):
        e = sd_round_cone(p, pts[i], pts[i + 1], radii[i], radii[i + 1])
        d = smin(d, e, k) if k else np.minimum(d, e)
    return d


def ud_triangle(p, a, b, c):
    a, b, c = (np.asarray(v, float) for v in (a, b, c))
    ba, cb, ac = b - a, c - b, a - c
    pa, pb, pc = p - a, p - b, p - c
    nor = np.cross(ba, ac)
    sgn = (np.sign(pa @ np.cross(ba, nor)) + np.sign(pb @ np.cross(cb, nor)) + np.sign(pc @ np.cross(ac, nor)))
    def edge(e, q):
        t = np.clip(q @ e / (e @ e), 0, 1)
        return np.sum((e[None] * t[:, None] - q) ** 2, 1)
    d_edge = np.minimum(np.minimum(edge(ba, pa), edge(cb, pb)), edge(ac, pc))
    d_face = (pa @ nor) ** 2 / (nor @ nor)
    return np.sqrt(np.where(sgn >= 2, d_face, d_edge))


def sym(f):
    """Make a field mirror-symmetric about x = 0 (pieces centred on the body)."""
    def g(p):
        q = p.copy()
        q[:, 0] = np.abs(q[:, 0])
        return f(q)
    return g


IVORY = np.array([0.9, 0.86, 0.76])
TOOTH = np.array([0.96, 0.94, 0.87])


def bone_colours(pos, nrm, sdf, special=None):
    """Ivory with slight mottling, darker in crevices and holes (ambient occlusion from the field)."""
    occ = np.zeros(len(pos))
    for k in range(1, 7):
        h = 0.0035 * k
        occ += np.clip((h - sdf(pos + nrm * h)) / h, 0, 1) / 6
    col = np.tile(IVORY, (len(pos), 1)) * (1 + 0.05 * noise3(pos, 90, 3) + 0.03 * noise3(pos, 400, 4))[:, None]
    col = col * np.array([1.0, 0.985, 0.95]) ** (noise3(pos, 25, 5)[:, None] * 3)
    for m, c in (special if isinstance(special, list) else [special] if special is not None else []):
        col[m] = c
    col *= (1 - 0.62 * occ ** 1.3)[:, None]
    return np.concatenate([np.clip(col, 0, 1), np.ones((len(pos), 1))], 1)


class Bones:
    """Collects rigid pieces: each one polygonized from its own field and fixed to one rig bone."""

    def __init__(self):
        self.pieces = []

    def add(self, bone, f, lo, hi, step, mirror=False, special=None, keep=0.14):
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        pos, tris, nrm = polygonize(f, lo, hi, step)
        pos, tris, nrm = simplify(pos, tris, f, keep, step)
        sp = special(pos) if special else None
        col = bone_colours(pos, nrm, f, sp)
        self.pieces.append((bone, pos, tris, nrm, col))
        if mirror:
            m = np.array([-1.0, 1, 1])
            self.pieces.append((bone.replace("Left", "Right"), pos * m, tris[:, [0, 2, 1]], nrm * m, col))

    def prims(self, mat):
        out = []
        for bone, pos, tris, nrm, col in self.pieces:
            rj = np.zeros((len(pos), 4), np.int64)
            rj[:, 0] = BI[bone]
            rw = np.zeros((len(pos), 4))
            rw[:, 0] = 1
            out.append(make_prim(bone, pos, tris, nrm, col, rj, rw, mat))
        return out


def simplify(pos, tris, f, keep, step):
    """Quadric decimation (fine marching cubes, then far fewer, better-shaped triangles); normals
    are taken again from the field's gradient so the surface stays smooth."""
    import fast_simplification
    if len(tris) > 2000 and keep < 1:
        pos, tris = fast_simplification.simplify(pos.astype(np.float32), tris.astype(np.int32), 1 - keep)
        pos, tris = pos.astype(np.float64), tris.astype(np.int64)
    e = step * 0.5
    nrm = normalize(np.stack([f(pos + d) - f(pos - d) for d in np.eye(3) * e], 1))
    return pos, tris, nrm


def box_around(points, pad):
    P = np.array(points, float)
    return P.min(0) - pad, P.max(0) + pad


def skull_piece(B, J):
    H = J[BI["Head"]]
    v = lambda x, y, z: H + np.array([x, y, z])

    def teeth_row(p, y, front, half, depth, h):
        d = np.full(len(p), 1e9)
        for i in range(8):
            a = (i + 0.5) / 8 * 1.2
            c = v(half * math.sin(a), y, front - depth * (1 - math.cos(a)))
            w = 0.0032 if i < 2 else (0.003 if i < 3 else 0.0041)
            d = np.minimum(d, sd_ellipsoid(p, c, np.array([w, h - 0.0003 * i, 0.0034 + 0.0006 * (i > 2)])))
        return d

    teeth_upper = lambda p: teeth_row(p, 0.036, 0.0795, 0.029, 0.036, 0.0066)
    teeth_lower = lambda p: teeth_row(p, 0.0245, 0.0755, 0.027, 0.034, 0.006)

    def skull(p):
        d = sd_ellipsoid(p, v(0, 0.125, -0.014), np.array([0.07, 0.08, 0.094]))                     # cranium
        d = smin(d, sd_ellipsoid(p, v(0, 0.14, 0.035), np.array([0.062, 0.058, 0.05])), 0.02)         # forehead
        d = smin(d, sd_ellipsoid(p, v(0, 0.085, -0.082), np.array([0.05, 0.04, 0.028])), 0.02)        # occiput
        d = smin(d, chain(p, [v(-0.05, 0.114, 0.066), v(-0.02, 0.12, 0.079), v(0.02, 0.12, 0.079), v(0.05, 0.114, 0.066)],
                          [0.0045, 0.0058, 0.0058, 0.0045]), 0.01)                                     # brow ridge
        d = smin(d, sd_ellipsoid(p, v(0, 0.068, 0.052), np.array([0.038, 0.028, 0.032])), 0.014)      # maxilla
        d = smin(d, sd_ellipsoid(p, v(0, 0.045, 0.05), np.array([0.031, 0.012, 0.024])), 0.008)        # upper tooth ridge
        d = smin(d, chain(p, [v(0, 0.104, 0.084), v(0, 0.088, 0.094)], [0.005, 0.0035]), 0.004)          # nasal bones
        for sx in (1, -1):
            d = smin(d, sd_ellipsoid(p, v(sx * 0.046, 0.078, 0.054), np.array([0.015, 0.014, 0.017])), 0.01)   # cheekbones
            d = smin(d, sd_round_cone(p, v(sx * 0.054, 0.074, 0.042), v(sx * 0.061, 0.078, -0.006), 0.0062, 0.005), 0.012)  # zygomatic arch
            d = smin(d, sd_ellipsoid(p, v(sx * 0.05, 0.068, -0.026), np.array([0.009, 0.014, 0.011])), 0.016)  # mastoid
            d = smin(d, chain(p, [v(sx * 0.016, 0.084, 0.082), v(sx * 0.045, 0.081, 0.07), v(sx * 0.054, 0.1, 0.064)],
                              [0.004, 0.005, 0.005]), 0.006)                                             # lower orbit rim
        # Mandible: rami from the jaw joints in front of the ears; the body is a solid plate round to the chin.
        jaw = np.full(len(p), 1e9)
        for sx in (1, -1):
            jaw = np.minimum(jaw, chain(p, [v(sx * 0.052, 0.068, -0.014), v(sx * 0.05, 0.035, -0.008), v(sx * 0.046, 0.006, -0.002)],
                                         [0.0062, 0.0078, 0.0085], 0.004))
            jaw = smin(jaw, sd_ellipsoid(p, v(sx * 0.049, 0.024, -0.004), np.array([0.0055, 0.022, 0.013])), 0.006)   # ramus plate
            jaw = smin(jaw, sd_round_cone(p, v(sx * 0.05, 0.035, 0.0), v(sx * 0.047, 0.058, 0.016), 0.0055, 0.0028), 0.004)  # coronoid
            for y0, z0 in ((0.0, 0.0), (0.018, -0.006)):   # lower and upper edge of the body
                jaw = smin(jaw, chain(p, [v(sx * 0.046, 0.006 + y0 * 0.6, -0.002), v(sx * 0.038, y0, 0.032 + z0), v(sx * 0.02, y0 - 0.002, 0.058 + z0), v(0, y0 - 0.003, 0.066 + z0)],
                                      [0.0075, 0.0075, 0.0078, 0.0078], 0.004), 0.012)
        jaw = smin(jaw, sd_ellipsoid(p, v(0, -0.002, 0.066), np.array([0.018, 0.012, 0.01])), 0.008)    # chin
        d = np.minimum(d, jaw)
        # Holes: deep eye sockets, the nose opening, temples, the opening under the skull.
        for sx in (1, -1):
            d = smax(d, -sd_ellipsoid(p, v(sx * 0.031, 0.098, 0.082), np.array([0.0195, 0.0175, 0.034])), 0.004)
            d = smax(d, -sd_ellipsoid(p, v(sx * 0.073, 0.108, 0.008), np.array([0.011, 0.026, 0.03])), 0.02)
        d = smax(d, -smin(sd_ellipsoid(p, v(0, 0.066, 0.094), np.array([0.0105, 0.0135, 0.022])),
                          sd_round_cone(p, v(0, 0.064, 0.096), v(0, 0.086, 0.094), 0.008, 0.003), 0.004), 0.003)
        d = smax(d, -sd_ellipsoid(p, v(0, 0.045, -0.035), np.array([0.014, 0.012, 0.017])), 0.004)
        d = np.minimum(d, teeth_upper(p))
        d = np.minimum(d, teeth_lower(p))
        return d

    def teeth(pos):
        cav = np.full(len(pos), 1e9)
        for sx in (1, -1):
            cav = np.minimum(cav, sd_ellipsoid(pos, v(sx * 0.031, 0.098, 0.07), np.array([0.0225, 0.0205, 0.03])))
        cav = np.minimum(cav, sd_ellipsoid(pos, v(0, 0.068, 0.082), np.array([0.0125, 0.0165, 0.02])))
        return [((cav < 0.0) & (np.minimum(teeth_upper(pos), teeth_lower(pos)) > 0.0012), IVORY * 0.2),
                ((np.minimum(teeth_upper(pos), teeth_lower(pos)) < 0.0012), TOOTH)]
    B.add("Head", skull, H + [-0.09, -0.03, -0.12], H + [0.09, 0.215, 0.115], 0.0015, special=teeth, keep=0.2)


def vertebra(p, c, size, spin_len, spin_drop, trans):
    """One vertebra at c: body (forward), arch, spinous process (back, angled down), transverse processes."""
    s = size
    d = sd_ellipsoid(p, c + [0, 0, 0.012 * s], np.array([0.015, 0.0075, 0.013]) * s)
    d = smin(d, sd_ellipsoid(p, c + [0, 0.0, -0.004 * s], np.array([0.009, 0.005, 0.008]) * s), 0.003 * s)
    d = smin(d, sd_round_cone(p, c + [0, 0, -0.008 * s], c + [0, -spin_drop, -spin_len], 0.0042 * s, 0.003 * s), 0.003 * s)
    for sx in (1, -1):
        d = smin(d, sd_round_cone(p, c + [sx * 0.006 * s, 0.0, -0.006 * s], c + [sx * trans, 0.002, -0.012 * s], 0.0035 * s, 0.003 * s), 0.003 * s)
    d = smax(d, -sd_ellipsoid(p, c + [0, 0, -0.0035 * s], np.array([0.006, 0.02, 0.005]) * s), 0.002)   # spinal canal
    return d


def spine_pieces(B, J):
    ys = []
    # Cervical (7), thoracic (12), lumbar (5): (y, z, size, spinous length, drop, transverse reach)
    for i in range(7):
        y = J[BI["Head"]][1] - 0.012 - i * 0.0155
        ys.append((y, -0.012 - 0.002 * i, 0.82, 0.016 + 0.003 * i, 0.004 + 0.001 * i, 0.016))
    top = ys[-1][0] - 0.024
    for i in range(12):
        y = top - i * 0.0215
        ys.append((y, -0.03 - 0.012 * math.sin(i / 11 * math.pi), 0.95 + 0.03 * i, 0.03, 0.012, 0.026 - 0.0005 * i))
    top = ys[-1][0] - 0.028
    for i in range(5):
        y = top - i * 0.026
        ys.append((y, -0.03 + 0.008 * i, 1.35 + 0.04 * i, 0.024, 0.004, 0.032))
    owners = []
    for y, z, size, sl, sd, tr in ys:
        if y >= J[BI["Neck"]][1]:
            bone = "Neck"
        elif y >= J[BI["Spine1"]][1]:
            bone = "Spine2"
        elif y >= J[BI["Spine"]][1]:
            bone = "Spine1" if y >= J[BI["Spine1"]][1] - 0.0 else "Spine"
        else:
            bone = "Spine" if y >= J[BI["Hips"]][1] + 0.05 else "Hips"
        c = np.array([0, y, z])
        f = (lambda c, size, sl, sd, tr: lambda p: vertebra(p, c, size, sl, sd, tr))(c, size, sl, sd, tr)
        B.add(bone, f, c + [-0.06, -0.035, -0.07], c + [0.06, 0.025, 0.035], 0.0016)
        owners.append((y, z, bone))
    return ys


RIB_W = [0.058, 0.083, 0.099, 0.11, 0.119, 0.126, 0.131, 0.133, 0.131, 0.124, 0.108, 0.092]


def ribs(B, J, ys):
    thor = ys[7:19]
    for i, (yv, zv, *_rest) in enumerate(thor):
        W = RIB_W[i]
        Db, Df = 0.05 + 0.002 * i, 0.088 + 0.004 * min(i, 6) - 0.003 * max(0, i - 7)
        zc = zv + 0.045
        if i < 7:
            end = math.pi - math.asin(min(0.024 / W, 0.9))
        elif i < 10:
            end = 0.8 * math.pi
        else:
            end = 0.6 * math.pi
        drop = 0.03 + 0.011 * min(i, 6)
        n = 14
        pts, radii = [], []
        for k in range(n + 1):
            phi = 0.18 + (end - 0.18) * k / n
            D = Db if phi < math.pi / 2 else Df
            x = W * math.sin(phi)
            z = zc - D * math.cos(phi)
            y = yv - drop * (phi / math.pi) ** 1.5 + 0.004 * math.sin(phi)
            pts.append([x, y, z])
            radii.append(0.0048 if i > 0 else 0.0062)
        pts.insert(0, [0.012, yv, zv - 0.004])
        radii.insert(0, 0.004)
        P = np.array(pts)
        cart = P[-3:] if i < 10 else P[-1:]
        f = (lambda P, radii: lambda p: chain(p, P, radii, 0.002))(P, radii)
        special = (lambda cart: lambda pos: (np.min(np.linalg.norm(pos[:, None] - cart[None], axis=2), 1) < 0.018,
                                             np.array([0.86, 0.85, 0.78])))(cart)
        lo, hi = box_around(P, 0.012)
        B.add("Spine2" if i < 10 else "Spine1", f, lo, hi, 0.0018, mirror=True, special=special)
    # Sternum: manubrium and body, a thin plate down the front.
    top, bot = thor[0][0] - 0.03, thor[6][0] - 0.05
    def sternum(p):
        d = sd_flat(p, np.array([0, top, 0.072]), np.array([0, top - 0.04, 0.083]), 0.022, 0.015, np.array([0, 0.25, 1]), 0.32)
        d = smin(d, sd_flat(p, np.array([0, top - 0.045, 0.084]), np.array([0, bot, 0.1]), 0.016, 0.013, np.array([0, 0.2, 1]), 0.4), 0.004)
        d = smin(d, sd_round_cone(p, np.array([0, bot, 0.1]), np.array([0, bot - 0.025, 0.102]), 0.008, 0.003), 0.003)
        return d
    B.add("Spine2", sternum, [-0.04, bot - 0.04, 0.05], [0.04, top + 0.03, 0.13], 0.0016)


def shoulder_pieces(B, J):
    def clavicle(p):
        return chain(p, [[0.028, 1.372, 0.075], [0.07, 1.388, 0.066], [0.118, 1.396, 0.03], [0.158, 1.402, -0.008], [0.168, 1.404, -0.018]],
                     [0.008, 0.0062, 0.0058, 0.0068, 0.0075], 0.003)
    B.add("LeftShoulder", clavicle, [0.0, 1.35, -0.04], [0.19, 1.43, 0.1], 0.0016, mirror=True)

    def scapula(p):
        a, b2, c = np.array([0.066, 1.385, -0.084]), np.array([0.098, 1.215, -0.078]), np.array([0.152, 1.365, -0.05])
        d = ud_triangle(p, a, b2, c) - 0.0035
        d = smin(d, chain(p, [a, b2, c, a], [0.004, 0.0045, 0.006, 0.004]), 0.004)                            # thick rim
        d = smin(d, chain(p, [[0.072, 1.352, -0.09], [0.12, 1.372, -0.09], [0.158, 1.398, -0.06], [0.172, 1.404, -0.03]],
                          [0.0035, 0.0055, 0.0065, 0.007], 0.003), 0.004)                                        # spine + acromion
        d = smin(d, sd_ellipsoid(p, np.array([0.158, 1.372, -0.034]), np.array([0.008, 0.016, 0.012])), 0.006)  # glenoid
        d = smin(d, sd_round_cone(p, np.array([0.145, 1.385, -0.03]), np.array([0.15, 1.39, 0.005]), 0.005, 0.004), 0.004)  # coracoid
        return d
    B.add("LeftShoulder", scapula, [0.045, 1.19, -0.11], [0.19, 1.43, 0.02], 0.0018, mirror=True)


def long_bone(p, a, b, r_shaft, ends):
    d = sd_round_cone(p, a, b, r_shaft[0], r_shaft[1])
    for c, r in ends:
        d = smin(d, sd_ellipsoid(p, np.asarray(c, float), np.asarray(r, float)), 0.008)
    return d


def arm_pieces(B, J):
    S, E, W = J[BI["LeftArm"]], J[BI["LeftForeArm"]], J[BI["LeftHand"]]
    y = S[1]
    def humerus(p):
        d = long_bone(p, S + [0.022, 0, 0], E + [-0.016, 0, 0], (0.0115, 0.0098),
                      [(S + [0.004, 0.003, -0.006], (0.021, 0.021, 0.021)), (S + [0.014, 0.008, 0.012], (0.012, 0.012, 0.012)),
                       (E + [-0.008, 0, 0], (0.011, 0.01, 0.026))])
        d = smax(d, -sd_ellipsoid(p, E + [-0.012, 0.0, -0.012], np.array([0.008, 0.007, 0.006])), 0.003)   # olecranon fossa
        return d
    B.add("LeftArm", humerus, [S[0] - 0.03, y - 0.035, -0.04], [E[0] + 0.01, y + 0.035, 0.04], 0.0018, mirror=True)
    def forearm(p):
        ulna = long_bone(p, E + [0.01, -0.002, -0.011], W + [-0.008, -0.004, -0.012], (0.0075, 0.0048),
                         [(E + [-0.002, 0.0, -0.015], (0.012, 0.01, 0.009)), (W + [-0.006, -0.004, -0.013], (0.006, 0.006, 0.006))])
        radius = long_bone(p, E + [0.01, 0.002, 0.012], W + [-0.01, 0.0, 0.009], (0.0058, 0.0098),
                           [(E + [0.006, 0.002, 0.012], (0.005, 0.01, 0.01)), (W + [-0.008, 0.0, 0.008], (0.008, 0.011, 0.014))])
        return np.minimum(ulna, radius)
    B.add("LeftForeArm", forearm, [E[0] - 0.03, y - 0.03, -0.04], [W[0] + 0.01, y + 0.03, 0.04], 0.0016, mirror=True)
    def hand(p):
        h = W
        d = np.full(len(p), 1e9)
        for i, (dx, dz, r) in enumerate([(0.006, 0.012, 0.0055), (0.006, 0.0, 0.0058), (0.006, -0.012, 0.0055),
                                          (0.019, 0.016, 0.0058), (0.019, 0.005, 0.006), (0.019, -0.006, 0.0058), (0.018, -0.016, 0.0055),
                                          (0.006, 0.022, 0.005)]):
            d = smin(d, sd_ellipsoid(p, h + [dx, -0.002, dz], np.array([r, r * 0.85, r])), 0.002)          # carpals
        fingers = [(0.016, 1.0, 0.062), (0.005, 1.08, 0.066), (-0.006, 1.02, 0.062), (-0.016, 0.85, 0.056)]  # z, length factor, metacarpal end x
        for z0, L, mx in fingers:
            a = h + [0.03, 0.0, z0 * 0.9]
            m = h + [mx, -0.001, z0 * 1.15]
            d = np.minimum(d, long_bone(p, a, m, (0.0042, 0.0035), [(a, (0.005, 0.005, 0.005)), (m, (0.0052, 0.0055, 0.005))]))
            q = m + [0.004, 0, 0]
            for seg, (ln, r) in enumerate([(0.038, 0.0042), (0.024, 0.0036), (0.017, 0.0031)]):
                ln *= L
                drop = 0.002 * (seg + 1)
                e = q + [ln, -drop, z0 * 0.06]
                d = np.minimum(d, long_bone(p, q + [0.003, 0, 0], e - [0.002, 0, 0], (r, r * 0.85),
                                            [(q + [0.004, 0, 0], (r * 1.15, r * 1.1, r * 1.15)), (e - [0.002, 0, 0], (r * 1.05, r, r * 1.05))]))
                q = e + [0.003, -0.0005, 0]
        # Thumb: metacarpal and two phalanges pointing forward-out.
        t = h + [0.012, -0.004, 0.024]
        direc = normalize(np.array([0.62, -0.12, 0.78]))
        q = t
        for ln, r in [(0.04, 0.0048), (0.03, 0.0042), (0.022, 0.0036)]:
            e = q + direc * ln
            d = np.minimum(d, long_bone(p, q + direc * 0.003, e - direc * 0.002, (r, r * 0.85),
                                        [(q + direc * 0.004, (r * 1.15,) * 3), (e - direc * 0.002, (r * 1.05,) * 3)]))
            q = e + direc * 0.003
            direc = normalize(direc + np.array([0.18, -0.02, -0.1]))
        return d
    B.add("LeftHand", hand, [W[0] - 0.01, W[1] - 0.025, -0.035], [W[0] + 0.2, W[1] + 0.02, 0.1], 0.0011, mirror=True)


def pelvis_piece(B, J):
    H = J[BI["Hips"]]
    v = lambda x, y, z: H + np.array([x, y, z])
    def half(p):
        x = p[:, 0]
        shell = np.abs(sd_ellipsoid(p, v(0.055, 0.06, -0.005), np.array([0.085, 0.072, 0.07]))) - 0.006
        region = np.maximum.reduce([0.05 - x, v(0, 0.005, 0)[1] - p[:, 1], p[:, 2] - (H[2] + 0.045), (H[2] - 0.072) - p[:, 2]])
        ilium = smax(shell, region, 0.007)
        crest = np.abs(sd_ellipsoid(p, v(0.055, 0.06, -0.005), np.array([0.085, 0.072, 0.07])))
        crest = np.maximum(crest - 0.0075, np.abs(p[:, 1] - (H[1] + 0.118)) - 0.012)
        ilium = smin(ilium, np.maximum(crest, region), 0.003)
        d = ilium
        d = smin(d, sd_round_cone(p, v(0.075, 0.015, -0.012), v(0.085, -0.04, 0.0), 0.02, 0.022), 0.012)      # body to the socket
        d = smin(d, sd_ellipsoid(p, v(0.082, -0.045, 0.0), np.array([0.022, 0.028, 0.028])), 0.01)              # acetabulum
        d = smax(d, -(np.linalg.norm(p - v(0.098, -0.05, 0.0), axis=-1) - 0.024), 0.003)                     # the socket
        d = smin(d, chain(p, [v(0.072, -0.065, -0.012), v(0.058, -0.105, -0.03), v(0.048, -0.11, -0.012), v(0.03, -0.09, 0.03), v(0.006, -0.075, 0.048)],
                          [0.013, 0.013, 0.01, 0.008, 0.009], 0.004), 0.008)                                       # ischium, inferior ramus
        d = smin(d, chain(p, [v(0.07, -0.04, 0.02), v(0.04, -0.058, 0.04), v(0.008, -0.068, 0.05)], [0.01, 0.0085, 0.009], 0.003), 0.006)  # superior ramus
        d = smin(d, chain(p, [v(0.03, 0.04, -0.058), v(0.055, 0.05, -0.045)], [0.016, 0.014]), 0.01)            # sacroiliac joint
        # Sacrum (wedge) and coccyx, centred.
        d = np.minimum(d, sd_flat(p, v(0, 0.06, -0.052), v(0, -0.04, -0.078), 0.034, 0.012, np.array([0, -0.3, 1]), 0.42))
        d = np.minimum(d, chain(p, [v(0, -0.045, -0.078), v(0, -0.06, -0.07), v(0, -0.07, -0.058)], [0.008, 0.006, 0.004]))
        for k in range(4):   # sacral foramina
            d = smax(d, -(np.linalg.norm(p - v(0.014, 0.035 - k * 0.022, -0.04 - k * 0.008), axis=-1) - 0.0045), 0.002)
        return d
    B.add("Hips", sym(half), H + [-0.16, -0.14, -0.11], H + [0.16, 0.15, 0.1], 0.0019)


def leg_pieces(B, J):
    Hp, K, A, T = J[BI["LeftUpLeg"]], J[BI["LeftLeg"]], J[BI["LeftFoot"]], J[BI["LeftToeBase"]]
    def femur(p):
        d = sd_ellipsoid(p, Hp + [0.006, 0.0, 0.0], np.array([0.022, 0.022, 0.022]))                       # head
        d = smin(d, sd_round_cone(p, Hp + [0.01, -0.004, 0], Hp + [0.045, -0.03, 0.0], 0.013, 0.016), 0.006)  # neck
        d = smin(d, sd_ellipsoid(p, Hp + [0.055, -0.018, -0.006], np.array([0.016, 0.022, 0.018])), 0.008)   # greater trochanter
        d = smin(d, sd_ellipsoid(p, Hp + [0.022, -0.055, -0.012], np.array([0.008, 0.01, 0.008])), 0.006)    # lesser trochanter
        d = smin(d, sd_round_cone(p, Hp + [0.045, -0.04, 0.0], K + [0.002, 0.04, 0.004], 0.0145, 0.0125), 0.012)  # shaft
        for dx in (-0.019, 0.018):
            d = smin(d, sd_ellipsoid(p, K + [dx, 0.016, -0.006], np.array([0.017, 0.022, 0.026])), 0.01)     # condyles
        d = smax(d, -sd_ellipsoid(p, K + [0, 0.012, -0.024], np.array([0.007, 0.016, 0.012])), 0.004)         # notch
        return d
    B.add("LeftUpLeg", femur, [Hp[0] - 0.05, K[1] - 0.02, -0.05], [Hp[0] + 0.09, Hp[1] + 0.035, 0.05], 0.0019, mirror=True)
    def shin(p):
        d = sd_ellipsoid(p, K + [0, -0.014, -0.002], np.array([0.036, 0.012, 0.028]))                      # plateau
        d = smin(d, sd_round_cone(p, K + [0, -0.02, 0.004], A + [0, 0.045, 0.002], 0.016, 0.011), 0.012)     # tibia
        d = smin(d, sd_ellipsoid(p, K + [0, -0.045, 0.026], np.array([0.008, 0.012, 0.006])), 0.005)          # tuberosity
        d = smin(d, sd_ellipsoid(p, A + [0.0, 0.035, 0.0], np.array([0.019, 0.013, 0.018])), 0.008)
        d = smin(d, sd_ellipsoid(p, A + [-0.016, 0.024, 0.002], np.array([0.008, 0.012, 0.009])), 0.004)      # medial malleolus
        fib = chain(p, [K + [0.026, -0.03, -0.012], K + [0.028, -0.06, -0.012], A + [0.026, 0.06, -0.008], A + [0.027, 0.022, -0.006]],
                    [0.009, 0.0062, 0.0058, 0.0088], 0.004)
        d = np.minimum(d, fib)
        pat = sd_ellipsoid(p, K + [0, 0.02, 0.034], np.array([0.02, 0.022, 0.009]))                         # kneecap
        return np.minimum(d, pat)
    B.add("LeftLeg", shin, [K[0] - 0.05, A[1] + 0.005, -0.045], [K[0] + 0.05, K[1] + 0.05, 0.05], 0.0018, mirror=True)
    def foot(p):
        d = sd_ellipsoid(p, A + [0, 0.002, 0.004], np.array([0.016, 0.013, 0.022]))                         # talus
        d = smin(d, sd_ellipsoid(p, A + [0.004, -0.02, -0.032], np.array([0.016, 0.022, 0.03])), 0.008)      # heel bone
        for i, (dx, dz, r) in enumerate([(-0.012, 0.03, 0.009), (0.0, 0.034, 0.008), (0.012, 0.03, 0.008), (0.022, 0.02, 0.009), (-0.006, 0.048, 0.007), (0.006, 0.05, 0.007), (0.017, 0.045, 0.007)]):
            d = smin(d, sd_ellipsoid(p, A + [dx, -0.012, dz], np.array([r, r * 0.9, r])), 0.003)               # tarsals
        meta = [(-0.016, 0.0072), (-0.004, 0.0056), (0.007, 0.0054), (0.017, 0.0052), (0.026, 0.0055)]
        for dx, r in meta:
            a = A + [dx * 0.8, -0.016, 0.055]
            e = np.array([A[0] + dx * 1.05, 0.009, T[2] - 0.006 - abs(dx) * 0.35])
            d = np.minimum(d, long_bone(p, a, e, (r * 0.75, r * 0.7), [(a, (r, r, r)), (e, (r * 1.05, r, r))]))
        return d
    B.add("LeftFoot", foot, [A[0] - 0.04, -0.01, -0.075], [A[0] + 0.045, A[1] + 0.03, T[2] + 0.005], 0.0013, mirror=True)
    def toes(p):
        d = np.full(len(p), 1e9)
        for dx, r, L in [(-0.016, 0.0058, 1.15), (-0.004, 0.0042, 1.0), (0.007, 0.0038, 0.9), (0.017, 0.0036, 0.8), (0.026, 0.0035, 0.7)]:
            q = np.array([A[0] + dx * 1.07, 0.008, T[2] + 0.006 - abs(dx) * 0.35])
            for seg, ln in enumerate([0.022, 0.012, 0.009][: 2 if dx == -0.016 else 3]):
                e = q + [0, -0.0008, ln * L]
                d = np.minimum(d, long_bone(p, q, e, (r * 0.8, r * 0.7), [(q, (r, r * 0.9, r)), (e, (r * 0.9, r * 0.85, r * 0.9))]))
                q = e + [0, 0, 0.0025]
        return d
    B.add("LeftToeBase", toes, [A[0] - 0.035, -0.005, T[2] - 0.01], [A[0] + 0.045, 0.025, T[2] + 0.08], 0.0011, mirror=True)


def bake_skeleton():
    J = rest_joints()
    B = Bones()
    skull_piece(B, J)
    ys = spine_pieces(B, J)
    ribs(B, J, ys)
    shoulder_pieces(B, J)
    arm_pieces(B, J)
    pelvis_piece(B, J)
    leg_pieces(B, J)
    mat = Material("Bone", roughness=0.72, metalness=0.0, extras={"specular": 0.35})
    return B.prims(mat), J


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    which = sys.argv[1:] or ["human", "cat", "dog", "skeleton"]
    for key in which:
        print("baking", key)
        prims, joints = globals()["bake_" + key]()
        joints = place_on_floor(prims, joints)
        prims = merge(prims)
        info = {"name": key, "version": 1, "triangles": int(sum(len(p.tris) for p in prims))}
        size = GlbWriter().write(OUT / f"{key}.glb", prims, joints, info)
        print(f"  {key}.glb: {size / 1e6:.2f} MB, {info['triangles']} triangles, hips at {joints[0][1]:.3f} m")


if __name__ == "__main__":
    main()
