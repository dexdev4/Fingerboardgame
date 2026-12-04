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
    col = col * np.array([1.0, 0.985, 0.95]) ** (noise3(pos, 25, 5)[:, None] * 1.3)
    for m, c in (special if isinstance(special, list) else [special] if special is not None else []):
        if m.dtype == bool:
            col[m] = c
        else:
            col = col * (1 - m[:, None]) + np.asarray(c) * m[:, None]
    col *= (1 - 0.62 * occ ** 1.3)[:, None]
    return np.concatenate([np.clip(col, 0, 1), np.ones((len(pos), 1))], 1)


class Bones:
    """Collects rigid pieces: each one polygonized from its own field and fixed to one rig bone."""

    def __init__(self):
        self.pieces = []

    def add(self, bone, f, lo, hi, step, mirror=False, special=None, keep=0.14, centred=False):
        """Polygonize one piece. mirror: also add its mirror image on the Right bone. centred: the
        piece straddles x = 0, so only its left half is sculpted and the right half is that half
        mirrored, which makes it exactly symmetric (quadric decimation alone isn't)."""
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        if centred:
            lo[0] = 0.0
        pos, tris, nrm = polygonize(f, lo, hi, step)
        pos, tris, nrm = simplify(pos, tris, f, keep, step)
        sp = special(pos) if special else None
        col = bone_colours(pos, nrm, f, sp)
        if centred:
            pos, tris, nrm, col = mirror_halves(pos, tris, nrm, col, step)
        self.pieces.append((bone, pos, tris, nrm, col))
        if VERBOSE:
            print(f"    {bone:14s} {len(tris) * (2 if mirror else 1):7d} triangles")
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


def mirror_halves(pos, tris, nrm, col, step):
    """Join a left half (cut open at x = 0) with its mirror image, welding the seam."""
    e = np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), 1)
    edges, count = np.unique(e, axis=0, return_counts=True)
    seam = np.unique(edges[count == 1])
    seam = seam[pos[seam, 0] < step]
    pos, nrm = pos.copy(), nrm.copy()
    pos[seam, 0] = 0.0
    nrm[seam, 0] = 0.0
    nrm[seam] = normalize(nrm[seam])
    n = len(pos)
    m = np.array([-1.0, 1, 1])
    remap = np.arange(n) + n
    remap[seam] = seam
    t2 = remap[tris[:, [0, 2, 1]]]
    P, N, C = np.vstack([pos, pos * m]), np.vstack([nrm, nrm * m]), np.vstack([col, col])
    T = np.vstack([tris, t2])
    used = np.zeros(2 * n, bool)
    used[T.ravel()] = True
    new = np.cumsum(used) - 1
    return P[used], new[T], N[used], C[used]


def spline(ctrl, step=0.0007, values=()):
    """A Catmull-Rom curve through control points, resampled every `step` m. Per-point values
    (radii...) are interpolated along it. Returns (points, [values...])."""
    C = np.asarray(ctrl, float)
    n = len(C)
    P = np.vstack([2 * C[0] - C[1], C, 2 * C[-1] - C[-2]])
    pts, par = [], []
    for i in range(n - 1):
        p0, p1, p2, p3 = P[i:i + 4]
        t = np.linspace(0, 1, 200)[: None if i == n - 2 else -1]
        seg = 0.5 * (2 * p1[None] + np.outer(t, p2 - p0) + np.outer(t * t, 2 * p0 - 5 * p1 + 4 * p2 - p3)
                     + np.outer(t ** 3, -p0 + 3 * p1 - 3 * p2 + p3))
        pts.append(seg)
        par.append(i + t)
    pts, par = np.vstack(pts), np.concatenate(par)
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    s = np.linspace(0, L[-1], max(int(L[-1] / step), 2) + 1)
    out = np.stack([np.interp(s, L, pts[:, k]) for k in range(3)], 1)
    u = np.interp(s, L, par)
    return out, [np.interp(u, np.arange(n), np.asarray(v, float)) for v in values]


FAR = 0.04
VERBOSE = False


def sweep(P, U, ra, rb):
    """A tube along dense samples P with an elliptical section: semi-axis ra along U (per sample,
    made perpendicular to the curve), rb across. Ends are rounded."""
    from scipy.spatial import cKDTree
    P = np.asarray(P, float)
    T = normalize(np.gradient(P, axis=0))
    U = np.broadcast_to(np.asarray(U, float), P.shape)
    U = normalize(U - T * np.sum(U * T, 1)[:, None])
    N = np.cross(T, U)
    ra, rb = np.broadcast_to(ra, len(P)).astype(float), np.broadcast_to(rb, len(P)).astype(float)
    rm = np.minimum(ra, rb)
    h = np.median(np.linalg.norm(np.diff(P, axis=0), axis=1)) * 0.6
    tree = cKDTree(P)
    def f(p):
        d, i = tree.query(p, distance_upper_bound=FAR)
        far = ~np.isfinite(d)
        i = np.minimum(i, len(P) - 1)
        o = p - P[i]
        a, b = np.sum(o * U[i], 1) / ra[i], np.sum(o * N[i], 1) / rb[i]
        t = np.maximum(np.abs(np.sum(o * T[i], 1)) - h, 0) / rm[i]
        out = (np.sqrt(a * a + b * b + t * t) - 1) * rm[i]
        out[far] = FAR
        return out
    return f


def tube(ctrl, radii, step=0.0006):
    P, (r,) = spline(ctrl, step, [radii])
    return sweep(P, [0, 1, 0], r, r)


def sheet(P, t, N=None):
    """A thin plate through dense surface samples P (normals N), half-thickness t per sample,
    rounded edges. With normals, the distance inside the plate is measured along the normal, so
    the surface is smooth rather than dimpled by the samples."""
    from scipy.spatial import cKDTree
    P = np.asarray(P, float)
    tree = cKDTree(P)
    t = np.broadcast_to(t, len(P)).astype(float)
    h = np.median(tree.query(P[:: max(len(P) // 2000, 1)], k=2)[0][:, 1]) * 0.75
    def f(p):
        d, i = tree.query(p, distance_upper_bound=FAR)
        far = ~np.isfinite(d)
        i = np.minimum(i, len(P) - 1)
        if N is None:
            out = d - t[i]
        else:
            o = p - P[i]
            dn = np.sum(o * N[i], 1)
            dt = np.linalg.norm(o - dn[:, None] * N[i], axis=1)
            out = np.hypot(dn, np.maximum(dt - h, 0)) - t[i]
        out[far] = FAR
        return out
    return f


def grid_normals(G):
    """Unit normals of a surface sampled on a (u, v) grid G[u, v, 3]."""
    du, dv = np.gradient(G, axis=0), np.gradient(G, axis=1)
    return normalize(np.cross(du, dv).reshape(-1, 3))


def rounded_cyl(p, c, wx, wz, h, r):
    """A vertical elliptical cylinder (half-widths wx, wz, half-height h) with edges rounded by r."""
    q = p - c
    e = (np.sqrt((q[:, 0] / wx) ** 2 + (q[:, 2] / wz) ** 2) - 1) * min(wx, wz) + r
    dy = np.abs(q[:, 1]) - h + r
    return np.hypot(np.maximum(e, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(e, dy), 0) - r


def stretch_y(f, cy, k):
    """f stretched k times taller about height cy."""
    def g(p):
        q = p.copy()
        q[:, 1] = cy + (p[:, 1] - cy) / k
        return f(q)
    return g


def simplify(pos, tris, f, keep, step):
    """Quadric decimation (fine marching cubes, then far fewer, better-shaped triangles); normals
    are taken again from the field's gradient so the surface stays smooth."""
    import fast_simplification
    if len(tris) > 2000 and keep < 1:
        pos, tris = fast_simplification.simplify(pos.astype(np.float32), tris.astype(np.int32), 1 - keep)
        pos, tris = pos.astype(np.float64), tris.astype(np.int64)
    e = step * 1.0
    nrm = normalize(np.stack([f(pos + d) - f(pos - d) for d in np.eye(3) * e], 1))
    return pos, tris, nrm


def box_around(points, pad):
    P = np.array(points, float)
    return P.min(0) - pad, P.max(0) + pad


def sd_ellipsoid_r(p, c, R, r):
    """An ellipsoid with semi-axes r along the columns of R."""
    return sd_ellipsoid((p - c) @ R, np.zeros(3), np.asarray(r, float))


def dental_arch(H, y, z0, depth, half):
    """A parabolic dental arch at height y, front at z0, through both sides (dense samples)."""
    x = np.linspace(-half * 1.15, half * 1.15, 1200)
    return np.stack([x, np.full_like(x, y), z0 - depth * (x / half) ** 2], 1) + H


TEETH = [(0.0085, 1.0, 0.0034), (0.0066, 0.92, 0.0032), (0.0076, 1.08, 0.0042), (0.007, 0.8, 0.0048),
         (0.0068, 0.78, 0.0048), (0.0102, 0.7, 0.0055), (0.0096, 0.68, 0.0054), (0.0088, 0.62, 0.005)]


def teeth_field(H, y_bite, up, z0, depth, half, crown):
    """Sixteen teeth along an arch: incisors, canines, premolars and molars, crowns meeting at y_bite."""
    A = dental_arch(H, y_bite, z0, depth, half)
    mid = len(A) // 2
    side = A[mid:]
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(side, axis=0), axis=1))])
    scale = 1.0
    total = sum(w for w, _, _ in TEETH)
    scale = min(1.0, L[-1] / total)
    parts = []
    s0 = 0.0
    for w, hk, dz in TEETH:
        w *= scale
        sc = s0 + w / 2
        s0 += w
        i = min(np.searchsorted(L, sc), len(side) - 2)
        c = side[i].copy()
        tng = normalize(side[i + 1] - side[i])
        h = crown * hk
        c[1] = H[1] + y_bite + up * h * 0.72
        for sx in (1, -1):
            cc = c * [sx, 1, 1] + H * [1 - sx, 0, 0]
            t = tng * [sx, 1, 1]
            out = normalize(np.cross(t, [0, 1, 0])) * sx
            R = np.stack([t, [0, 1, 0], out], 1)
            parts.append((cc, R, (w * 0.45, h * 0.72, dz)))
    def f(p):
        d = np.full(len(p), 1e9)
        for c, R, (a, b, e) in parts:
            q = (p - c) @ R
            rr = min(a, e) * 0.7
            k = np.clip(1 - q[:, 1] * np.sign(b) / abs(b), 0, 1) if False else 1
            box = np.abs(q) - np.array([a, b, e]) + rr
            d = np.minimum(d, np.linalg.norm(np.maximum(box, 0), axis=1) + np.minimum(box.max(1), 0) - rr)
        return d
    return f


def skull_piece(B, J):
    H = J[BI["Head"]]
    V = lambda x, y, z: H + np.array([x, y, z], float)
    up_teeth = teeth_field(H, 0.0305, 1, 0.081, 0.046, 0.029, 0.0098)
    lo_teeth = teeth_field(H, 0.0293, -1, 0.0775, 0.043, 0.0272, 0.0092)
    up_alv = sweep(dental_arch(H, 0.046, 0.0795, 0.046, 0.0295), [0, 1, 0], 0.0095, 0.0068)
    lo_alv = sweep(dental_arch(H, 0.0145, 0.0762, 0.043, 0.0277), [0, 1, 0], 0.0085, 0.0062)

    # Mandible body: a curved plate from the tooth sockets down to the jaw line, both sides.
    top = [[-0.046, 0.014, 0.004], [-0.04, 0.0135, 0.026], [-0.028, 0.0135, 0.05], [-0.014, 0.013, 0.066], [0, 0.013, 0.072]]
    bot = [[-0.0485, -0.001, -0.006], [-0.044, -0.004, 0.02], [-0.033, -0.007, 0.048], [-0.017, -0.0095, 0.067], [0, -0.0105, 0.074]]
    mirror = lambda c: c + [[-x, y, z] for x, y, z in c[-2::-1]]
    Tp, _ = spline(mirror(top), 0.0008)
    Bp, _ = spline(mirror(bot), 0.0008)
    n = 240
    Tp = Tp[np.linspace(0, len(Tp) - 1, n).astype(int)] + H
    Bp = Bp[np.linspace(0, len(Bp) - 1, n).astype(int)] + H
    v = np.linspace(0, 1, 40)[None, :, None]
    G = (1 - v) * Tp[:, None] + v * Bp[:, None]
    u = np.linspace(-1, 1, n)[:, None]
    G[..., 2] += 0.0045 * np.exp(-(u / 0.22) ** 2) * v[..., 0] ** 1.5          # chin
    G[..., 0] *= 1 + 0.03 * v[..., 0] * np.abs(u)                               # flare at the angle
    t = (0.0037 + 0.0016 * v[..., 0] ** 2) * np.ones_like(G[..., 0])
    body = sheet(G.reshape(-1, 3), t.ravel(), grid_normals(G))

    # Ramus (left; the field is mirrored): from the angle up to the condyle and coronoid process.
    front, back = spline([[0.044, 0.014, 0.024], [0.046, 0.04, 0.022], [0.047, 0.064, 0.016]], 0.0008)[0], \
                  spline([[0.0485, -0.001, -0.004], [0.05, 0.03, -0.011], [0.05, 0.058, -0.01]], 0.0008)[0]
    m = 120
    front = front[np.linspace(0, len(front) - 1, m).astype(int)] + H
    back = back[np.linspace(0, len(back) - 1, m).astype(int)] + H
    w = np.linspace(0, 1, 50)[None, :, None]
    R = (1 - w) * front[:, None] + w * back[:, None]
    keep = R[..., 1] - H[1] < 0.065 - 0.017 * np.sin(math.pi * np.clip((w[..., 0] - 0.1) / 0.75, 0, 1))  # sigmoid notch
    Rn = grid_normals(R)
    tr = (0.0031 + 0.0012 * np.exp(-np.minimum(w[..., 0], 1 - w[..., 0]) / 0.05)) * np.ones_like(R[..., 0])
    ramus = sheet(R.reshape(-1, 3)[keep.ravel()], tr.ravel()[keep.ravel()], Rn[keep.ravel()])

    brow = tube([V(-0.052, 0.11, 0.064), V(-0.032, 0.116, 0.081), V(0, 0.112, 0.086), V(0.032, 0.116, 0.081), V(0.052, 0.11, 0.064)],
                [0.0045, 0.0058, 0.0048, 0.0058, 0.0045])
    arch_z = sweep(spline([V(0.05, 0.074, 0.052), V(0.062, 0.074, 0.026), V(0.068, 0.077, 0.0), V(0.067, 0.079, -0.01)], 0.0006)[0],
                   [0, 1, 0], 0.0066, 0.0032)
    lat_rim = tube([V(0.05, 0.078, 0.064), V(0.055, 0.096, 0.068), V(0.052, 0.112, 0.07)], [0.0055, 0.0045, 0.005])
    O = V(0.033, 0.093, 0.088)                      # left orbit opening

    def orbit_rim(p):
        dx, dy = p[:, 0] - O[0], p[:, 1] - O[1]
        e = (np.sqrt((dx / 0.0205) ** 2 + (dy / 0.018) ** 2) - 1) * 0.018
        zr = O[2] - 0.004 - 0.32 * np.maximum(dx, 0) - 0.12 * np.maximum(-dy, 0)
        return np.hypot(e, p[:, 2] - zr) - (0.0042 + 0.0016 * (dy > 0))

    def socket(p):
        q = p.copy()
        q[:, 0] = O[0] + (p[:, 0] - O[0]) / 1.12
        q[:, 1] = O[1] + (p[:, 1] - O[1]) / 0.96
        return sd_round_cone(q, O + [0, 0, 0.012], V(0.017, 0.089, 0.032), 0.0185, 0.006)

    def nose(p):
        return smin(sd_ellipsoid(p, V(0, 0.058, 0.09), np.array([0.0112, 0.0115, 0.026])),
                    sd_round_cone(p, V(0, 0.061, 0.093), V(0, 0.079, 0.093), 0.0086, 0.0032), 0.004)

    def left(p):
        q = p - V(0, 0.121, -0.012)
        k = (1 - 0.07 * np.clip(q[:, 2] / 0.095, 0, 1)) * (1 - 0.04 * np.clip((-q[:, 2] - 0.06) / 0.04, 0, 1))
        qq = q.copy()
        qq[:, 0] /= k
        d = sd_ellipsoid(qq, np.zeros(3), np.array([0.0735, 0.089, 0.097])) * k                    # cranium
        d = smax(d, (H[1] + 0.046 + 0.012 * np.clip((p[:, 2] - H[2] + 0.02) / 0.05, 0, 1)) - p[:, 1], 0.02)   # cranial base
        d = smax(d, -sd_ellipsoid(p, V(0.086, 0.098, 0.022), np.array([0.018, 0.03, 0.03])), 0.016)  # temple
        d = smin(d, sd_ellipsoid(p, V(0, 0.084, 0.047), np.array([0.056, 0.05, 0.042])), 0.016)      # face
        d = smin(d, brow(p), 0.01)
        d = smin(d, sd_ellipsoid(p, V(0, 0.064, 0.054), np.array([0.034, 0.03, 0.031])), 0.016)      # maxilla
        d = smin(d, sd_ellipsoid(p, V(0.045, 0.077, 0.058), np.array([0.016, 0.015, 0.014])), 0.01)  # cheekbone
        d = smin(d, arch_z(p), 0.008)
        d = smin(d, lat_rim(p), 0.006)
        d = smin(d, up_alv(p), 0.01)
        d = smin(d, tube([V(0, 0.101, 0.086), V(0, 0.08, 0.096)], [0.0048, 0.004])(p), 0.004)         # nasal bones
        d = smin(d, sd_ellipsoid(p, V(0.058, 0.062, -0.026), np.array([0.008, 0.011, 0.009])), 0.012)  # mastoid
        d = smin(d, sd_ellipsoid(p, V(0.014, 0.041, -0.026), np.array([0.006, 0.005, 0.011])), 0.004)  # condyles
        d = smax(d, -socket(p), 0.003)
        d = smax(d, -nose(p), 0.002)
        d = smax(d, -sd_ellipsoid(p, V(0, 0.044, -0.036), np.array([0.0135, 0.02, 0.018])), 0.004)  # foramen magnum
        d = smax(d, -sd_round_cone(p, V(0.08, 0.075, -0.012), V(0.06, 0.075, -0.012), 0.0045, 0.004), 0.002)  # ear hole
        jaw = smin(body(p), lo_alv(p), 0.006)
        jaw = smin(jaw, ramus(p), 0.006)
        jaw = smin(jaw, sd_ellipsoid(p, V(0.05, 0.066, -0.008), np.array([0.0095, 0.0052, 0.0058])), 0.004)  # condyle
        d = np.minimum(d, jaw)
        d = np.minimum(d, up_teeth(p))
        return np.minimum(d, lo_teeth(p))

    skull = sym(left)

    def colours(pos):
        q = pos.copy()
        q[:, 0] = np.abs(q[:, 0])
        teeth = np.minimum(up_teeth(q), lo_teeth(q)) < 0.0007
        cav = np.clip(1.15 - np.minimum(socket(q), nose(q)) / 0.006, 0, 1) * ~teeth
        return [(cav, IVORY * 0.045), (teeth, TOOTH)]
    B.add("Head", skull, H + [-0.09, -0.022, -0.118], H + [0.09, 0.218, 0.105], 0.0011, special=colours, keep=0.09, centred=True)


# Vertebral column: (name, y, z of the body centre). C1-C2 ride on the head, the rest on the
# spine bones by height. The curves: cervical lordosis, thoracic kyphosis, lumbar lordosis.
def column():
    out = [("C1", 1.556, -0.03), ("C2", 1.537, -0.026)]
    for i, z in enumerate([-0.019, -0.015, -0.013, -0.014, -0.018]):
        out.append((f"C{i + 3}", 1.516 - i * 0.0212, z))
    for i in range(12):
        out.append((f"T{i + 1}", 1.41 - i * 0.0225, -0.022 - 0.022 * math.sin(math.pi * (i + 1) / 13)))
    for i, z in enumerate([-0.03, -0.022, -0.016, -0.015, -0.02]):
        out.append((f"L{i + 1}", 1.134 - i * 0.0285, z))
    return out


def vertebra_field(name, y, z):
    """One vertebra: body (a rounded elliptical drum), the arch round the spinal canal, articular
    pillars, transverse processes and the spinous process, shaped by region."""
    kind, n = name[0], int(name[1:])
    c = np.array([0.0, y, z])
    if kind == "C":
        bw, bd, bh, cr, s = 0.0085 + 0.0005 * n, 0.0075, 0.0055, 0.0075, 0.85
    elif kind == "T":
        bw, bd, bh, cr, s = 0.0115 + 0.0005 * n, 0.0105 + 0.0004 * n, 0.0075 + 0.00025 * n, 0.0062, 1.0
    else:
        bw, bd, bh, cr, s = 0.019 + 0.0012 * n, 0.0145 + 0.0005 * n, 0.0105, 0.0075, 1.2
    zc = z - bd - cr + 0.0015                       # spinal canal centre
    def f(p):
        k = 1 - 0.07 * np.clip(1 - ((p[:, 1] - y) / bh) ** 2, 0, 1)          # waisted body
        q = c + (p - c) / np.stack([k, np.ones_like(k), k], 1)
        d = rounded_cyl(q, c, bw, bd, bh, min(0.0035 * s, bh * 0.45)) * k
        arch = np.full(len(p), 1e9)
        for sx in (1, -1):
            pts = [[sx * bw * 0.55, y, z - bd * 0.75], [sx * (cr + 0.0028), y, zc + 0.001],
                   [sx * cr * 0.75, y - 0.001, zc - cr * 0.9], [0, y - 0.0015, zc - cr - 0.0022]]
            arch = np.minimum(arch, chain(p, pts, [0.0032 * s, 0.003 * s, 0.0028 * s, 0.0032 * s], 0.002))
            # articular pillars up and down at the pedicle-lamina corner
            ax = sx * (cr + 0.002)
            arch = smin(arch, sd_round_cone(p, np.array([ax, y + bh + 0.004, zc - 0.0005]),
                                           np.array([ax, y - bh - 0.003, zc - 0.004]), 0.0028 * s, 0.0026 * s), 0.002)
            # transverse processes
            if kind == "C":
                tip = [sx * (bw + 0.0135), y - 0.001, z - 0.004]
                arch = smin(arch, chain(p, [[sx * bw * 0.7, y, z - 0.002], tip, [sx * (cr + 0.003), y, zc + 0.002]],
                                        [0.0026, 0.0032, 0.0026]), 0.002)
            elif kind == "T":
                reach = 0.031 - 0.0006 * n
                arch = smin(arch, sd_round_cone(p, np.array([sx * (cr + 0.003), y + 0.001, zc]),
                                               np.array([sx * reach, y + 0.002, z - bd - 0.014]), 0.0036, 0.0042), 0.002)
            else:
                arch = smin(arch, stretch_y(lambda q, sx=sx: sd_round_cone(q, np.array([sx * (cr + 0.003), y, zc + 0.002]),
                                                                          np.array([sx * (0.036 + 0.002 * min(n, 3)), y - 0.001, zc + 0.006]),
                                                                          0.0034, 0.0024), y, 1.6)(p), 0.002)
        # spinous process
        root = np.array([0, y - 0.0015, zc - cr - 0.002])
        if kind == "C":
            L = 0.03 if n == 7 else 0.014 + 0.002 * n
            tip = root + [0, -0.006 - 0.001 * n, -L]
            sp = sd_round_cone(p, root, tip, 0.0032, 0.0026)
            if n < 7:
                for sx in (1, -1):
                    sp = smin(sp, sd_ellipsoid(p, tip + [sx * 0.0035, 0, 0.001], np.array([0.0028, 0.0026, 0.0028])), 0.002)
        elif kind == "T":
            steep = 0.012 + 0.016 * math.sin(math.pi * min(n, 11) / 12)
            tip = root + [0, -steep, -0.026]
            sp = stretch_y(lambda q: sd_round_cone(q, root, tip, 0.003, 0.0034), root[1], 1.35)(p)
        else:
            tip = root + [0, -0.004, -0.024]
            sp = stretch_y(lambda q: sd_round_cone(q, root, tip, 0.0034, 0.0036), root[1] - 0.002, 2.6)(p)
        arch = smin(arch, sp, 0.003)
        d = smin(d, arch, 0.003)
        # the canal stays open
        canal = (np.hypot((p[:, 0]) / 1.0, (p[:, 2] - zc)) - cr * 0.95)
        return smax(d, -canal, 0.0015)
    return f, c, s


def atlas_field(y, z):
    def f(p):
        ring = np.full(len(p), 1e9)
        for sx in (1, -1):
            ring = np.minimum(ring, chain(p, [[0, y, z + 0.011], [sx * 0.012, y, z + 0.008], [sx * 0.017, y, z - 0.004],
                                              [sx * 0.013, y + 0.001, z - 0.018], [0, y + 0.001, z - 0.024]],
                                          [0.003, 0.004, 0.0045, 0.0035, 0.0032], 0.002))
            ring = smin(ring, sd_ellipsoid(p, np.array([sx * 0.0145, y, z - 0.003]), np.array([0.0065, 0.0055, 0.0085])), 0.003)
            ring = smin(ring, sd_round_cone(p, np.array([sx * 0.018, y, z - 0.003]), np.array([sx * 0.036, y - 0.001, z - 0.004]), 0.0042, 0.0045), 0.003)
        ring = smin(ring, sd_ellipsoid(p, np.array([0, y, z - 0.025]), np.array([0.004, 0.004, 0.0035])), 0.002)
        return ring
    return f


def axis_field(y, z):
    fv, c, s = vertebra_field("C3", y, z)
    def f(p):
        d = fv(p)
        d = smin(d, sd_round_cone(p, np.array([0, y + 0.004, z + 0.002]), np.array([0, y + 0.02, z + 0.004]), 0.0055, 0.0042), 0.003)  # dens
        d = smin(d, stretch_y(lambda q: sd_round_cone(q, np.array([0, y - 0.002, z - 0.016]), np.array([0, y - 0.006, z - 0.03]), 0.004, 0.0045), y - 0.004, 1.5)(p), 0.003)
        return d
    return f


def spine_owner(J, y):
    for bone in ("Head", "Neck", "Spine2", "Spine1", "Spine"):
        if y >= J[BI[bone]][1]:
            return bone
    return "Hips"


def spine_pieces(B, J):
    col = column()
    for name, y, z in col:
        if name == "C1":
            f = atlas_field(y, z)
        elif name == "C2":
            f = axis_field(y, z)
        else:
            f = vertebra_field(name, y, z)[0]
        c = np.array([0.0, y, z])
        B.add(spine_owner(J, y), f, c + [-0.05, -0.04, -0.06], c + [0.05, 0.03, 0.03], 0.0011, centred=True, keep=0.08)
    return col


# ---- rib cage ---------------------------------------------------------------------------------

CARTILAGE = np.array([0.8, 0.79, 0.72])


def sternum_z(y):
    return float(np.clip(0.068 + (1.39 - y) / 0.18 * 0.044, 0.064, 0.116))


STERNAL_Y = [1.378, 1.344, 1.317, 1.291, 1.266, 1.241, 1.218]


def rib_paths(col):
    """Each rib's bony curve and costal cartilage: (points, ra, rb, cartilage flags)."""
    thor = [(y, z) for n, y, z in col if n[0] == "T"]
    W = [0.058, 0.084, 0.101, 0.113, 0.122, 0.129, 0.134, 0.137, 0.137, 0.133, 0.124, 0.11]
    x_end = [0.034, 0.056, 0.07, 0.08, 0.087, 0.091, 0.094, 0.097, 0.1, 0.104]
    drop = [0.034, 0.058, 0.077, 0.092, 0.103, 0.112, 0.118, 0.12, 0.118, 0.11]
    ribs = []
    cart_pts = []
    for i, (yv, zv) in enumerate(thor):
        w = W[i]
        Db = 0.04 + 0.03 * min(i, 5) / 5 - 0.005 * max(0, i - 8) / 3
        phi0 = math.asin(min(0.044 / w, 0.85))
        zc = zv - 0.036 + math.cos(phi0) * Db
        if i < 10:
            phi_end = math.pi - math.asin(x_end[i] / w)
            y_end = yv - drop[i]
            z_end = sternum_z(min(y_end, 1.39)) - 0.012 - 0.22 * x_end[i]
            Df = (z_end - zc) / -math.cos(phi_end)
            dr = drop[i]
        else:
            phi_end = (0.66 if i == 10 else 0.5) * math.pi
            Df = Db
            dr = 0.075 if i == 10 else 0.055
        ctrl, ra, rb = [], [], []
        ctrl.append([0.017, yv - 0.005, zv - 0.004])          # head, on the vertebral body
        ra.append(0.0042); rb.append(0.0036)
        ctrl.append([0.031, yv - 0.002, zv - 0.024])          # tubercle, at the transverse process
        ra.append(0.0045); rb.append(0.0038)
        K = 10
        for k in range(K + 1):
            phi = phi0 + (phi_end - phi0) * k / K
            s = k / K
            D = Db if phi < math.pi / 2 else Df
            ctrl.append([w * math.sin(phi), yv - 0.004 - dr * s ** 1.45 + 0.004 * math.sin(math.pi * s), zc - D * math.cos(phi)])
            big = 0.0058 if i > 0 else 0.0075
            ra.append(big * (0.85 + 0.15 * s) if i < 10 else big * (1 - 0.6 * s ** 3))
            rb.append(0.0029 if i > 0 else 0.0032)
        bone = len(ctrl)
        if i < 10:
            E = np.array(ctrl[-1])
            Tn = normalize(E - np.array(ctrl[-2]))
            if i < 7:
                S = np.array([0.0155, STERNAL_Y[i], sternum_z(STERNAL_Y[i]) - 0.002])
                mid = E + Tn * (0.006 + 0.002 * i)
                via = 0.45 * mid + 0.55 * S + np.array([0.004, -0.0025 * i, -0.002])
                ctrl += [list(mid), list(via), list(S)]
                ra += [0.0058, 0.005, 0.0045]; rb += [0.0036, 0.0036, 0.0034]
            else:
                prev = cart_pts[i - 1]
                S = prev[int(len(prev) * (0.45 if i == 7 else 0.6))]
                mid = E + Tn * 0.006
                via = 0.5 * (mid + S) + np.array([0.002, -0.004, 0.0])
                ctrl += [list(mid), list(via), list(S)]
                ra += [0.0055, 0.0048, 0.0042]; rb += [0.0034, 0.0034, 0.0032]
        P, (A, Bv, u) = spline(ctrl, 0.0007, [ra, rb, np.arange(len(ctrl))])
        cart = u > bone - 1 + 1e-6
        cart_pts.append(P[cart] if cart.any() else P[-1:])
        ribs.append((P, A, Bv, cart, zc))
    return ribs


def ribs(B, J, col):
    for i, (P, A, Bv, cart, zc) in enumerate(rib_paths(col)):
        radial = P.copy()
        radial[:, 1] = 0
        radial[:, 2] -= zc
        T = normalize(np.gradient(P, axis=0))
        U = normalize(np.cross(T, normalize(radial)))
        f = sweep(P, U, A, Bv)
        from scipy.spatial import cKDTree
        tree = cKDTree(P)
        special = (lambda tree, cart: lambda pos: [(cart[tree.query(pos)[1]], CARTILAGE)])(tree, cart)
        lo, hi = box_around(P, 0.012)
        B.add("Spine2" if i < 10 else "Spine1", f, lo, hi, 0.0011, mirror=True, special=special, keep=0.05)


def sternum(B, J):
    def wid(s):
        man = 0.027 - 0.012 * np.clip(s / 0.26, 0, 1) ** 1.2
        body = 0.0135 + 0.004 * np.sin(np.clip((s - 0.26) / 0.62, 0, 1) * math.pi * 0.85)
        xi = 0.0115 * np.clip(1 - (s - 0.88) / 0.12, 0, 1) ** 0.7 + 0.0035
        return np.where(s < 0.26, man, np.where(s < 0.88, body, np.minimum(body, xi)))
    S = np.linspace(0, 1, 260)
    Wv = np.linspace(-1, 1, 70)
    s, w = np.meshgrid(S, Wv, indexing="ij")
    y = 1.395 - s * 0.215
    z = np.vectorize(sternum_z)(y) + 0.002 - 0.0045 * w ** 2
    x = wid(s) * w
    G = np.stack([x, y, z], -1)
    P, Nn = G.reshape(-1, 3), grid_normals(G)
    t = np.interp(s, [0, 0.2, 0.32, 0.85, 0.95, 1], [0.0055, 0.0055, 0.0042, 0.0042, 0.0026, 0.0024]).ravel() * (1 - 0.25 * w.ravel() ** 2)
    keep = ~((s < 0.05) & (np.abs(x) < 0.008 * (1 - s / 0.05))).ravel()       # jugular notch
    f0 = sheet(P[keep], t[keep], Nn[keep])
    f = lambda p: smax(f0(p), -sd_ellipsoid(p, np.array([0, 1.399, sternum_z(1.395)]), np.array([0.009, 0.006, 0.02])), 0.003)
    B.add("Spine2", f, [-0.04, 1.165, 0.04], [0.04, 1.41, 0.135], 0.0011, centred=True, keep=0.15)


# ---- shoulder girdle --------------------------------------------------------------------------

def inside(xy, poly):
    """Point-in-polygon (even-odd rule) for 2D points."""
    x, y = xy[:, 0:1], xy[:, 1:2]
    a, b = poly, np.roll(poly, -1, 0)
    cross = ((a[:, 1] > y) != (b[:, 1] > y)) & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / (b[:, 1] - a[:, 1] + 1e-12) + a[:, 0])
    return cross.sum(1) % 2 == 1


def cage_back(col):
    """z of the rib cage's back surface as a function of (x, y), from the ribs' back halves."""
    from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator
    pts, zs = [], []
    for P, A, Bv, cart, zc in rib_paths(col):
        back = (P[:, 2] < zc) & (P[:, 0] > 0.04)
        pts.append(P[back][:, :2]); zs.append(P[back][:, 2] - Bv[back])
    pts, zs = np.vstack(pts), np.concatenate(zs)
    lin, near = LinearNDInterpolator(pts, zs), NearestNDInterpolator(pts, zs)
    def z(x, y):
        v = lin(x, y)
        return np.where(np.isfinite(v), v, near(x, y))
    return z


def shoulder_pieces(B, J, col):
    clav = [[0.02, 1.386, 0.066], [0.05, 1.394, 0.072], [0.09, 1.405, 0.06], [0.125, 1.414, 0.032], [0.15, 1.42, 0.006], [0.162, 1.423, -0.006]]
    P, (A, Bv) = spline(clav, 0.0006, [[0.0075, 0.0062, 0.0056, 0.0056, 0.0062, 0.0068], [0.0068, 0.0055, 0.0052, 0.005, 0.0045, 0.0042]])
    f = sweep(P, [0, 1, 0], Bv, A)
    lo, hi = box_around(P, 0.012)
    B.add("LeftShoulder", f, lo, hi, 0.001, mirror=True, keep=0.1)

    outline = np.array([[0.064, 1.392], [0.09, 1.398], [0.118, 1.401], [0.126, 1.393], [0.136, 1.392],
                        [0.139, 1.372], [0.132, 1.34], [0.117, 1.29], [0.1, 1.245], [0.088, 1.226],
                        [0.079, 1.235], [0.07, 1.275], [0.062, 1.33], [0.06, 1.37]])
    back = cage_back(col)
    gx, gy = np.meshgrid(np.arange(0.055, 0.145, 0.0009), np.arange(1.22, 1.405, 0.0009), indexing="ij")
    def surf(x, y):
        z = back(x, np.clip(y, 1.24, 1.39)) - 0.011
        return z + 0.35 * np.maximum(x - 0.112, 0)
    G = np.stack([gx, gy, surf(gx.ravel(), gy.ravel()).reshape(gx.shape)], -1)
    # smooth the interpolated cage surface so the blade is a clean curve
    from scipy.ndimage import gaussian_filter
    G[..., 2] = gaussian_filter(G[..., 2], 6, mode="nearest")
    Nn = grid_normals(G)
    xy = G[..., :2].reshape(-1, 2)
    ins = inside(xy, outline)
    P, Nn = G.reshape(-1, 3)[ins], Nn[ins]
    xy = xy[ins]
    edge = np.min(np.linalg.norm(xy[:, None] - outline[None], axis=2), 1)
    t = 0.0017 + 0.0024 * np.exp(-edge / 0.004)
    body = sheet(P, t, Nn)
    zsurf = lambda x, y: float(G[np.abs(gx[:, 0] - x).argmin(), np.abs(gy[0] - y).argmin(), 2])
    on = lambda x, y, dz=0.0: [x, y, zsurf(x, y) + dz]
    spine_ctrl = [on(0.064, 1.362, -0.002), on(0.09, 1.37, -0.007), on(0.118, 1.38, -0.011), [0.142, 1.396, -0.055],
                  [0.158, 1.414, -0.042], [0.166, 1.424, -0.022], [0.164, 1.426, -0.008]]
    SP, (sa, sb) = spline(spine_ctrl, 0.0006, [[0.0018, 0.0045, 0.0062, 0.0062, 0.0085, 0.0095, 0.008], [0.0016, 0.0022, 0.0028, 0.0035, 0.0034, 0.0034, 0.003]])
    spine = sweep(SP, [0, 0, 1], sa, sb)
    lat = tube([on(0.088, 1.228), on(0.1, 1.25), on(0.118, 1.295), on(0.132, 1.34), [0.139, 1.368, -0.032]], [0.004, 0.0042, 0.0045, 0.005, 0.0055])
    cor = tube([[0.134, 1.395, -0.03], [0.14, 1.404, -0.008], [0.138, 1.4, 0.014], [0.132, 1.393, 0.024]], [0.0055, 0.0052, 0.0045, 0.0036])
    head = J[BI["LeftArm"]] + [0.004, 0.003, -0.006]
    def scapula(p):
        d = smin(body(p), spine(p), 0.003)
        d = smin(d, lat(p), 0.004)
        d = smin(d, cor(p), 0.004)
        d = smin(d, sd_ellipsoid(p, np.array([0.145, 1.382, -0.022]), np.array([0.0075, 0.019, 0.013])), 0.006)   # glenoid
        d = smin(d, sd_round_cone(p, np.array([0.128, 1.38, -0.04]), np.array([0.142, 1.382, -0.024]), 0.007, 0.008), 0.006)  # neck
        return smax(d, -(np.linalg.norm(p - head, axis=-1) - 0.0225), 0.002)
    B.add("LeftShoulder", scapula, [0.05, 1.21, -0.115], [0.18, 1.44, 0.035], 0.0011, mirror=True, keep=0.08)


# ---- pelvis -----------------------------------------------------------------------------------

def pelvis_piece(B, J):
    hc = J[BI["LeftUpLeg"]] + [0.006, 0, 0]            # the femoral head's centre
    crest = [[0.118, 0.996, 0.056], [0.136, 1.022, 0.03], [0.141, 1.038, -0.004], [0.128, 1.046, -0.036],
             [0.098, 1.04, -0.062], [0.066, 1.024, -0.076], [0.047, 1.002, -0.077]]
    bottom = [[0.1, 0.952, 0.046], [0.1, 0.932, 0.022], [0.092, 0.926, -0.01], [0.078, 0.93, -0.04],
              [0.062, 0.945, -0.062], [0.05, 0.965, -0.072], [0.046, 0.975, -0.074]]
    C, _ = spline(crest, 0.001)
    Bt, _ = spline(bottom, 0.001)
    n = 200
    C = C[np.linspace(0, len(C) - 1, n).astype(int)]
    Bt = Bt[np.linspace(0, len(Bt) - 1, n).astype(int)]
    u = np.linspace(0, 1, n)[:, None, None]
    v = np.linspace(0, 1, 90)[None, :, None]
    Pw = (1 - v) * C[:, None] + v * Bt[:, None]
    Pw = Pw + np.array([1.0, 0, 0.3]) * (0.009 * np.sin(math.pi * u) * np.sin(math.pi * v ** 0.8))
    vv, uu = np.broadcast_to(v[..., 0], Pw.shape[:2]), np.broadcast_to(u[..., 0], Pw.shape[:2])
    t = 0.0024 + 0.0048 * np.exp(-vv / 0.05) + 0.011 * vv ** 4 + 0.0035 * (np.exp(-uu / 0.04) + np.exp(-(1 - uu) / 0.05))
    wing = sheet(Pw.reshape(-1, 3), t.ravel(), grid_normals(Pw))
    sup = tube([[0.088, 0.906, 0.026], [0.058, 0.893, 0.046], [0.03, 0.88, 0.056], [0.012, 0.873, 0.058]], [0.0105, 0.0092, 0.0088, 0.009])
    inf = tube([[0.008, 0.852, 0.054], [0.03, 0.84, 0.038], [0.052, 0.834, 0.01], [0.066, 0.838, -0.02]], [0.0075, 0.0068, 0.0072, 0.0095])
    isc = tube([[0.082, 0.89, -0.016], [0.074, 0.866, -0.028], [0.068, 0.845, -0.03]], [0.0125, 0.012, 0.012])
    col = tube([[0.064, 0.95, -0.06], [0.07, 0.915, -0.045], [0.075, 0.895, -0.03]], [0.009, 0.0105, 0.012])
    # Sacrum: a curved wedge, wide and thick at the top, with four pairs of foramina.
    Cs, _ = spline([[0, 0.99, -0.046], [0, 0.955, -0.062], [0, 0.92, -0.076], [0, 0.89, -0.081], [0, 0.873, -0.079]], 0.001)
    m = len(Cs)
    sgrid = np.linspace(0, 1, m)[:, None]
    w = np.linspace(-1, 1, 80)[None, :]
    wid = 0.012 + 0.045 * (1 - sgrid) ** 1.1
    Ps = np.stack([np.broadcast_to(wid * w, (m, 80)), np.broadcast_to(Cs[:, None, 1], (m, 80)),
                   Cs[:, None, 2] - 0.013 * w * w * (1 - sgrid)], -1)
    ts = ((0.004 + 0.015 * (1 - sgrid) ** 2) * (1 - 0.5 * w * w) + 0.002)
    sac = sheet(Ps.reshape(-1, 3), np.broadcast_to(ts, (m, 80)).ravel(), grid_normals(Ps))
    coc = tube([[0, 0.872, -0.081], [0, 0.862, -0.077], [0, 0.853, -0.07], [0, 0.847, -0.062]], [0.0065, 0.0055, 0.0045, 0.0032])

    def half(p):
        d = wing(p)
        d = smin(d, sd_ellipsoid(p, np.array([0.088, 0.902, -0.002]), np.array([0.025, 0.03, 0.031])), 0.012)   # acetabulum
        d = smin(d, col(p), 0.01)
        d = smin(d, isc(p), 0.008)
        d = smin(d, sup(p), 0.008)
        d = smin(d, sd_ellipsoid(p, np.array([0.068, 0.846, -0.03]), np.array([0.011, 0.017, 0.012])), 0.006)   # ischial tuberosity
        d = smin(d, inf(p), 0.006)
        d = smin(d, sd_ellipsoid(p, np.array([0.012, 0.864, 0.058]), np.array([0.0135, 0.019, 0.0085])), 0.006)  # pubic body
        d = smin(d, sd_round_cone(p, np.array([0.064, 0.89, -0.046]), np.array([0.052, 0.886, -0.057]), 0.005, 0.0022), 0.004)  # ischial spine
        nrm = normalize(np.array([0.8, -0.35, 0.45]))
        d = smax(d, -(np.linalg.norm(p - hc, axis=-1) - 0.0236), 0.002)                       # the socket
        d = smax(d, -(np.linalg.norm(p - (hc + nrm * 0.023), axis=-1) - 0.0262), 0.003)        # its opening
        s = sac(p)
        s = smin(s, rounded_cyl(p, np.array([0, 0.992, -0.03]), 0.024, 0.016, 0.0065, 0.003), 0.004)   # S1 body
        for k in range(4):
            q = Cs[int((0.16 + 0.19 * k) * (m - 1))]
            c = q + [0.0155 - 0.001 * k, 0, 0]
            s = smax(s, -sd_round_cone(p, c + [0, 0.004, 0.04], c - [0, 0.004, 0.04], 0.0042 - 0.0004 * k, 0.0042 - 0.0004 * k), 0.0015)
        s = smin(s, coc(p), 0.003)
        d = smin(d, sd_ellipsoid(p, np.array([0.05, 0.977, -0.066]), np.array([0.01, 0.022, 0.011])), 0.008)   # sacroiliac joint
        return smin(d, s, 0.006)
    B.add("Hips", half, [-0.16, 0.82, -0.105], [0.16, 1.065, 0.085], 0.0013, centred=True, keep=0.075)


def long_bone(p, a, b, r_shaft, ends, k=0.008):
    d = sd_round_cone(p, a, b, r_shaft[0], r_shaft[1])
    for c, r in ends:
        d = smin(d, sd_ellipsoid(p, np.asarray(c, float), np.asarray(r, float)), k)
    return d


def arm_pieces(B, J):
    S, E, W = J[BI["LeftArm"]], J[BI["LeftForeArm"]], J[BI["LeftHand"]]
    y = S[1]
    def humerus(p):
        d = long_bone(p, S + [0.022, 0, 0], E + [-0.016, 0, 0], (0.0115, 0.0098),
                      [(S + [0.004, 0.003, -0.006], (0.021, 0.021, 0.021)), (S + [0.014, 0.008, 0.012], (0.012, 0.012, 0.012)),
                       (E + [-0.008, 0, 0], (0.011, 0.01, 0.026))], k=0.02)
        d = smax(d, -sd_ellipsoid(p, E + [-0.012, 0.0, -0.012], np.array([0.008, 0.007, 0.006])), 0.003)   # olecranon fossa
        return d
    B.add("LeftArm", humerus, [S[0] - 0.03, y - 0.035, -0.04], [E[0] + 0.01, y + 0.035, 0.04], 0.0018, mirror=True)
    def forearm(p):
        ulna = long_bone(p, E + [0.01, -0.002, -0.011], W + [-0.008, -0.004, -0.012], (0.0075, 0.0048),
                         [(E + [-0.002, 0.0, -0.015], (0.012, 0.01, 0.009)), (W + [-0.006, -0.004, -0.013], (0.006, 0.006, 0.006))], k=0.014)
        radius = long_bone(p, E + [0.01, 0.002, 0.012], W + [-0.01, 0.0, 0.009], (0.0058, 0.0098),
                           [(E + [0.006, 0.002, 0.012], (0.005, 0.01, 0.01)), (W + [-0.008, 0.0, 0.008], (0.008, 0.011, 0.014))], k=0.014)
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
    B.add("LeftHand", hand, [W[0] - 0.01, W[1] - 0.025, -0.035], [W[0] + 0.2, W[1] + 0.02, 0.1], 0.0011, mirror=True, keep=0.1)


def leg_pieces(B, J):
    Hp, K, A, T = J[BI["LeftUpLeg"]], J[BI["LeftLeg"]], J[BI["LeftFoot"]], J[BI["LeftToeBase"]]
    def femur(p):
        d = sd_ellipsoid(p, Hp + [0.006, 0.0, 0.0], np.array([0.022, 0.022, 0.022]))                       # head
        d = smin(d, sd_round_cone(p, Hp + [0.01, -0.004, 0], Hp + [0.045, -0.03, 0.0], 0.013, 0.016), 0.006)  # neck
        d = smin(d, sd_ellipsoid(p, Hp + [0.055, -0.018, -0.006], np.array([0.016, 0.022, 0.018])), 0.008)   # greater trochanter
        d = smin(d, sd_ellipsoid(p, Hp + [0.022, -0.055, -0.012], np.array([0.008, 0.01, 0.008])), 0.006)    # lesser trochanter
        d = smin(d, sd_round_cone(p, Hp + [0.045, -0.04, 0.0], K + [0.002, 0.04, 0.004], 0.0145, 0.0125), 0.012)  # shaft
        for dx in (-0.019, 0.018):
            d = smin(d, sd_ellipsoid(p, K + [dx, 0.016, -0.006], np.array([0.0165, 0.021, 0.025])), 0.024)   # condyles
        d = smax(d, -sd_ellipsoid(p, K + [0, 0.012, -0.024], np.array([0.007, 0.016, 0.012])), 0.004)         # notch
        return d
    B.add("LeftUpLeg", femur, [Hp[0] - 0.05, K[1] - 0.02, -0.05], [Hp[0] + 0.09, Hp[1] + 0.035, 0.05], 0.0019, mirror=True)
    def shin(p):
        d = sd_ellipsoid(p, K + [0, -0.014, -0.002], np.array([0.036, 0.012, 0.028]))                      # plateau
        d = smin(d, sd_round_cone(p, K + [0, -0.02, 0.004], A + [0, 0.045, 0.002], 0.0155, 0.011), 0.026)    # tibia
        d = smin(d, sd_ellipsoid(p, K + [0, -0.045, 0.026], np.array([0.008, 0.012, 0.006])), 0.005)          # tuberosity
        d = smin(d, sd_ellipsoid(p, A + [0.0, 0.026, 0.0], np.array([0.019, 0.0135, 0.018])), 0.02)
        d = smin(d, sd_ellipsoid(p, A + [-0.016, 0.012, 0.002], np.array([0.0072, 0.0135, 0.0092])), 0.005)    # medial malleolus
        fib = chain(p, [K + [0.026, -0.03, -0.012], K + [0.028, -0.06, -0.012], A + [0.026, 0.06, -0.008], A + [0.026, 0.012, -0.006]],
                    [0.009, 0.0062, 0.0058, 0.0085], 0.004)
        d = np.minimum(d, fib)
        pat = sd_ellipsoid(p, K + [0, 0.02, 0.034], np.array([0.02, 0.022, 0.009]))                         # kneecap
        return np.minimum(d, pat)
    B.add("LeftLeg", shin, [K[0] - 0.05, A[1] - 0.012, -0.045], [K[0] + 0.05, K[1] + 0.05, 0.05], 0.0018, mirror=True)
    def foot(p):
        d = sd_ellipsoid(p, A + [0, 0.0, 0.004], np.array([0.0145, 0.0115, 0.019]))                        # talus dome
        d = smin(d, sd_ellipsoid(p, A + [-0.002, -0.009, 0.026], np.array([0.0105, 0.0095, 0.011])), 0.006)   # talar head
        heel = sweep(spline([A + [-0.002, -0.022, 0.03], A + [0.002, -0.026, 0.005], A + [0.004, -0.028, -0.022]], 0.0006)[0],
                     [0, 1, 0], 0.0125, 0.0115)
        d = smin(d, heel(p), 0.006)
        d = smin(d, sd_ellipsoid(p, A + [0.004, -0.029, -0.03], np.array([0.0125, 0.0165, 0.0125])), 0.008)  # heel tuber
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
    import os
    only = os.environ.get("SKEL_ONLY")
    if only:   # dev: bake a single part quickly
        globals()[only](B, J)
        return B.prims(Material("Bone", roughness=0.72, metalness=0.0, extras={"specular": 0.35})), J
    skull_piece(B, J)
    col = spine_pieces(B, J)
    ribs(B, J, col)
    sternum(B, J)
    shoulder_pieces(B, J, col)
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
