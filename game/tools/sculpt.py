"""Sculpting kit for the game's characters: a rig with per-character proportions, signed
distance field primitives, pieces polygonized with marching cubes, smooth skin weights,
baked ambient occlusion and a GLB writer.

Conventions (same as PocketMocap's rig): metres, Y up, the character faces +Z, its left is +X.
The rig's rest pose is a T-pose with identity local rotations. The mesh is sculpted in an
A-pose (arms ARM_DROP degrees below horizontal) because clothes deform far better from there;
the inverse bind matrices hold that pose, so posing every local rotation to identity still
gives the T-pose and animations written for the rig play unchanged.
"""

import math
import os
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import bake_avatars as BA  # noqa: E402  (shares the rig, marching cubes and GLB writer)
from bake_avatars import NAMES, OFFSETS, PARENT, normalize, quantize_weights  # noqa: E402,F401

ARM_DROP = 42.0
DRAFT = os.environ.get("DRAFT", "") not in ("", "0")          # coarser voxels, no AO: fast previews
ONLY = [n for n in os.environ.get("ONLY", "").split(",") if n]  # bake only these pieces (prefix match)

# ---- small linear algebra ---------------------------------------------------------------------


def rot(axis, deg):
    a = normalize(np.asarray(axis, float))
    t = math.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K


def srgb(c):
    """sRGB colour(s) 0..1 to linear (vertex colours in glTF are linear)."""
    c = np.clip(np.asarray(c, float), 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# ---- the rig ----------------------------------------------------------------------------------


class Rig:
    """The 22 PocketMocap bones with this character's offsets, plus extra bones (jaw, cape...)."""

    def __init__(self, offsets, extras=(), tips=None):
        self.names = list(NAMES) + [e[0] for e in extras]
        self.i = {n: k for k, n in enumerate(self.names)}
        self.parent = list(PARENT) + [self.i[e[1]] for e in extras]
        self.offs = np.array([np.asarray(offsets.get(n, OFFSETS[k]), float) for k, n in enumerate(NAMES)]
                             + [np.asarray(e[2], float) for e in extras])
        self.n = len(self.names)
        R = [np.eye(3) for _ in range(self.n)]
        R[self.i["LeftArm"]] = rot([0, 0, 1], -ARM_DROP)
        R[self.i["RightArm"]] = rot([0, 0, 1], ARM_DROP)
        self.bind_local = R
        self.J = np.zeros((self.n, 3))      # bind (A-pose) joint positions
        self.W = np.zeros((self.n, 3, 3))   # bind world rotations
        self.T = np.zeros((self.n, 3))      # T-pose joint positions
        for b in range(self.n):
            p = self.parent[b]
            if p < 0:
                self.J[b], self.W[b], self.T[b] = self.offs[b], R[b], self.offs[b]
            else:
                self.J[b] = self.J[p] + self.W[p] @ self.offs[b]
                self.W[b] = self.W[p] @ R[b]
                self.T[b] = self.T[p] + self.offs[b]
        # Segment ends for skin weights: the next joint down the chain, else a tip (local offset).
        nxt = {"Hips": "Spine", "Spine": "Spine1", "Spine1": "Spine2", "Spine2": "Neck", "Neck": "Head"}
        for s in ("Left", "Right"):
            nxt.update({s + "Shoulder": s + "Arm", s + "Arm": s + "ForeArm", s + "ForeArm": s + "Hand",
                        s + "UpLeg": s + "Leg", s + "Leg": s + "Foot", s + "Foot": s + "ToeBase"})
        tips = dict(tips or {})
        tips.setdefault("Head", [0, 0.18, 0])
        for s, sx in (("Left", 1), ("Right", -1)):
            tips.setdefault(s + "Hand", [0.14 * sx, 0, 0])
            tips.setdefault(s + "ToeBase", [0, 0, 0.08])
        for e in extras:
            if len(e) > 3:
                tips[e[0]] = e[3]
        self.E = np.zeros((self.n, 3))
        for n, b in self.i.items():
            self.E[b] = self.J[self.i[nxt[n]]] if n in nxt else self.at(n, tips.get(n, [0, 0.05, 0]))

    def at(self, bone, local):
        """A point given in a bone's local (T-pose) frame, in bind space."""
        b = self.i[bone]
        return self.J[b] + self.W[b] @ np.asarray(local, float)

    def local(self, bone, f):
        """A field written in a bone's local frame (T-pose axes, origin at the joint)."""
        b = self.i[bone]
        J, W = self.J[b], self.W[b]
        return lambda p: f((p - J) @ W)

    def mirror_bone(self, name):
        return name.replace("Left", "\0").replace("Right", "Left").replace("\0", "Right")


def seg_dist(p, a, b):
    ab = b - a
    t = np.clip((p - a) @ ab / max(ab @ ab, 1e-12), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1)


def skin(rig, pos, bones, sigma=0.03, bias=None):
    """Smooth weights from the distance to each listed bone's segment (top 4, summing to 1).
    bias {bone: metres} makes a bone count as that much nearer."""
    idx = [rig.i[b] for b in bones]
    D = np.stack([seg_dist(pos, rig.J[b], rig.E[b]) for b in idx], 1)
    if bias:
        D = D - np.array([bias.get(b, 0.0) for b in bones])[None]
    W = np.exp(-(((D - D.min(1, keepdims=True)) / sigma) ** 2))
    order = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, order, 1)
    j = np.array(idx)[order]
    if w.shape[1] < 4:
        pad = 4 - w.shape[1]
        w = np.hstack([w, np.zeros((len(w), pad))])
        j = np.hstack([j, np.zeros((len(j), pad), int)])
    w[w < 0.02] = 0
    w /= w.sum(1, keepdims=True)
    j[w == 0] = 0
    return j, w


def blend_skin(rig, pos, bones_a, bones_b, t, sigma=0.03):
    """Weights that go from the bone set a (t = 0) to the set b (t = 1) per vertex, e.g. a coat
    body (spine bones) running into its sleeve (arm bones)."""
    ja, wa = skin(rig, pos, bones_a, sigma)
    jb, wb = skin(rig, pos, bones_b, sigma)
    t = np.clip(np.asarray(t, float), 0, 1)[:, None]
    full = np.zeros((len(pos), rig.n))
    np.add.at(full, (np.arange(len(pos))[:, None], ja), wa * (1 - t))
    np.add.at(full, (np.arange(len(pos))[:, None], jb), wb * t)
    return top4(full)


def top4(full):
    """Dense weights (N, bones) -> the 4 biggest per vertex, normalised."""
    order = np.argsort(-full, 1)[:, :4]
    w = np.take_along_axis(full, order, 1)
    w[w < 0.02] = 0
    w /= w.sum(1, keepdims=True)
    order[w == 0] = 0
    return order, w


# ---- distance field primitives ----------------------------------------------------------------

sd_ellipsoid, sd_round_cone, smin, smax, chain, noise3 = BA.sd_ellipsoid, BA.sd_round_cone, BA.smin, BA.smax, BA.chain, BA.noise3
spline, grid_normals = BA.spline, BA.grid_normals


def sweep(P, U, ra, rb, far=None):
    """A tube along dense samples P (N, 3) with an elliptical section: semi-axis ra along the
    direction U (one vector or one per sample; made perpendicular to the curve), rb across it.
    ra and rb may vary along the curve. Rounded ends. Beyond `far` metres from the curve the
    field is flat (= far), so far must exceed the biggest radius (the default does)."""
    from scipy.spatial import cKDTree
    P = np.asarray(P, float)
    T = normalize(np.gradient(P, axis=0))
    U = np.broadcast_to(np.asarray(U, float), P.shape)
    U = normalize(U - T * np.sum(U * T, 1)[:, None])
    N = np.cross(T, U)
    ra, rb = np.broadcast_to(ra, len(P)).astype(float), np.broadcast_to(rb, len(P)).astype(float)
    rm = np.minimum(ra, rb)
    far = far or float(max(ra.max(), rb.max()) * 1.6 + 0.05)
    h = np.median(np.linalg.norm(np.diff(P, axis=0), axis=1)) * 0.6
    tree = cKDTree(P)

    def f(p):
        d, i = tree.query(p, distance_upper_bound=far)
        out_of_reach = ~np.isfinite(d)
        i = np.minimum(i, len(P) - 1)
        o = p - P[i]
        a, b = np.sum(o * U[i], 1) / ra[i], np.sum(o * N[i], 1) / rb[i]
        t = np.maximum(np.abs(np.sum(o * T[i], 1)) - h, 0) / rm[i]
        out = (np.sqrt(a * a + b * b + t * t) - 1) * rm[i]
        out[out_of_reach] = far
        return out
    return f


def tube(ctrl, radii, step=0.002, up=(0, 1, 0), flat=1.0):
    """A round (or, with flat < 1, flattened along `up`) tube through control points, radius
    per control point, as a smooth Catmull-Rom curve."""
    P, (r,) = spline(ctrl, step, [radii])
    return sweep(P, up, r * flat, r)


def sheet(P, t, N=None, far=0.08):
    """A thin plate through dense surface samples P (N, 3) (normals N), half-thickness t (one
    value or per sample), rounded edges. Samples should be no further apart than about t."""
    from scipy.spatial import cKDTree
    P = np.asarray(P, float)
    tree = cKDTree(P)
    t = np.broadcast_to(t, len(P)).astype(float)
    h = np.median(tree.query(P[:: max(len(P) // 2000, 1)], k=2)[0][:, 1]) * 0.75

    def f(p):
        d, i = tree.query(p, distance_upper_bound=far)
        out_of_reach = ~np.isfinite(d)
        i = np.minimum(i, len(P) - 1)
        if N is None:
            out = d - t[i]
        else:
            o = p - P[i]
            dn = np.sum(o * N[i], 1)
            dt = np.linalg.norm(o - dn[:, None] * N[i], axis=1)
            out = np.hypot(dn, np.maximum(dt - h, 0)) - t[i]
        out[out_of_reach] = far
        return out
    return f


def surface_sheet(G, t):
    """A thin plate through a surface sampled on a grid G[u, v] -> point (shape (nu, nv, 3)):
    capes, hat brims, ears, wings. Sample densely (spacing about t)."""
    G = np.asarray(G, float)
    return sheet(G.reshape(-1, 3), t, grid_normals(G))


def V(*a):
    return np.array(a, float)


def hexcol(h):
    """'#8a5a2b' -> sRGB array 0..1."""
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def mix(a, b, t):
    """Blend colours (or anything) a -> b by t (per vertex or scalar)."""
    t = np.clip(np.asarray(t, float), 0, 1)
    if t.ndim == 1:
        t = t[:, None]
    return np.asarray(a, float) * (1 - t) + np.asarray(b, float) * t


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def affine(f, A, t):
    """The field f moved by world = A @ x + t (A may scale and rotate; distances are scaled by
    the smallest stretch so the result never overestimates)."""
    A = np.asarray(A, float)
    Ai = np.linalg.inv(A)
    k = np.linalg.svd(A, compute_uv=False).min()
    t = np.asarray(t, float)
    return lambda p: f((p - t) @ Ai.T) * k


def polygonize(sdf, lo, hi, step):
    """Marching cubes over a box, evaluating the field finely only near the surface (a coarse
    pass finds where that is). Returns vertices, triangles (outward winding), smooth normals."""
    from scipy.ndimage import zoom
    from skimage.measure import marching_cubes
    K = 4
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    nc = np.maximum(np.ceil((hi - lo) / (step * K)).astype(int), 1)        # coarse cells
    n = nc * K + 1                                                        # fine nodes
    ax = [lo[i] + np.arange(nc[i] + 1) * step * K for i in range(3)]
    gc = np.stack(np.meshgrid(*ax, indexing="ij"), -1).reshape(-1, 3)
    coarse = sdf(gc).reshape(nc + 1)
    a = np.abs(coarse)
    near = a[:-1, :-1, :-1]
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                near = np.minimum(near, a[dx:dx + nc[0], dy:dy + nc[1], dz:dz + nc[2]])
    active = near < step * K * 2.3
    vol = zoom(coarse, K, order=1, grid_mode=False, mode="nearest")
    if vol.shape != tuple(n):                                              # zoom's rounding: resample exactly
        idx = [np.linspace(0, nc[i], n[i]) for i in range(3)]
        from scipy.ndimage import map_coordinates
        vol = map_coordinates(coarse, np.meshgrid(*idx, indexing="ij"), order=1)
    mask = np.zeros(n, bool)
    cells = np.repeat(np.repeat(np.repeat(active, K, 0), K, 1), K, 2)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                mask[dx:dx + n[0] - 1, dy:dy + n[1] - 1, dz:dz + n[2] - 1] |= cells
    ii = np.argwhere(mask)
    vals = np.empty(len(ii))
    for s0 in range(0, len(ii), 400000):
        vals[s0:s0 + 400000] = sdf(lo + ii[s0:s0 + 400000] * step)
    vol[mask] = vals
    if vol.min() >= 0 or vol.max() <= 0:
        return np.zeros((0, 3)), np.zeros((0, 3), np.int64), np.zeros((0, 3))
    v, f, _, _ = marching_cubes(vol, 0.0, spacing=(step, step, step))
    # Weld vertices that coincide (the surface passing exactly through a grid node) and drop the
    # zero-area triangles they leave; the decimator stalls on those.
    _, first, inv = np.unique(np.round(v / (step * 1e-3)).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    v, f = v[first], inv.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    v = v + lo
    e = step * 0.5
    grad = np.stack([sdf(v + d) - sdf(v - d) for d in np.eye(3) * e], 1)
    nrm = normalize(grad)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    if np.einsum("ij,ij->", fn, nrm[f[:, 0]]) < 0:
        f = f[:, [0, 2, 1]]
    return v, f.astype(np.int64), nrm


def decimate(pos, tris, f, target, step):
    """Quadric decimation to about `target` triangles; normals again from the field."""
    import fast_simplification
    if len(tris) > target * 1.1:
        pos, tris = fast_simplification.simplify(pos.astype(np.float32), tris.astype(np.int32), target_count=int(target), agg=5)
        pos, tris = pos.astype(np.float64), tris.astype(np.int64)
    e = step
    nrm = normalize(np.stack([f(pos + d) - f(pos - d) for d in np.eye(3) * e], 1))
    return pos, tris, nrm


def sphere(p, c, r):
    return np.linalg.norm(p - c, axis=1) - r


def capsule(p, a, b, r):
    return seg_dist(p, np.asarray(a, float), np.asarray(b, float)) - r


def box(p, c, h, R=None, r=0.0):
    """A box (half-sizes h) with edges rounded by r, axes the columns of R."""
    q = p - c
    if R is not None:
        q = q @ R
    d = np.abs(q) - (np.asarray(h, float) - r)
    return np.linalg.norm(np.maximum(d, 0), axis=1) + np.minimum(d.max(1), 0) - r


def ell(p, c, r, R=None):
    """An ellipsoid, optionally turned (semi-axes along the columns of R)."""
    if R is None:
        return sd_ellipsoid(p, np.asarray(c, float), np.asarray(r, float))
    return sd_ellipsoid((p - c) @ R, np.zeros(3), np.asarray(r, float))


def torus(p, c, R, r, axis=(0, 1, 0)):
    a = normalize(np.asarray(axis, float))
    q = p - c
    h = q @ a
    rho = np.linalg.norm(q - h[:, None] * a, axis=1)
    return np.hypot(rho - R, h) - r


def shell(d, t):
    """A thin skin of thickness t just inside the surface of d (cloth over a shape)."""
    return np.abs(d + t / 2) - t / 2


def ring_angle(p, c):
    """Angle round a vertical axis through c, 0 at the front (+Z), increasing toward +X."""
    return np.arctan2(p[:, 0] - c[0], p[:, 2] - c[2])


def warp_noise(p, amp, scale, seed):
    """Smooth 3D displacement (lumpy, hand-made look)."""
    return p + amp * np.stack([noise3(p, scale, seed + k) for k in range(3)], 1)


def tri_wave(x):
    """0..1..0 triangle wave of period 1 (zigzag hems)."""
    return 1 - np.abs(2 * (x % 1.0) - 1)


def ragged(p, centre, scale, seed):
    """A ragged edge offset (metres) for a hem: zigzag plus noise, roughly -1..1 × scale."""
    a = ring_angle(p, centre)
    z = tri_wave(a * 7 / (2 * math.pi) + 0.3 * noise3(p, 9, seed)) * 2 - 1
    return scale * (0.65 * z + 0.45 * noise3(p, 25, seed + 1))


def revolve(p, c, profile, axis=None):
    """A surface of revolution around a vertical axis through c: radius = profile(y, angle) at
    height y (relative to c). Only a good distance where the profile changes slowly."""
    q = p - c
    if axis is not None:
        q = q @ axis
    rho = np.hypot(q[:, 0], q[:, 2])
    ang = np.arctan2(q[:, 0], q[:, 2])
    return (rho - profile(q[:, 1], ang)) * 0.85


# ---- the realistic skeleton's bones (tools/bake_avatars.py), restyled onto a character's rig ----


class _Capture:
    def __init__(self):
        self.items = []

    def add(self, bone, f, lo, hi, step, mirror=False, special=None, keep=0.14, centred=False):
        self.items.append(dict(bone=bone, f=f, lo=np.asarray(lo, float), hi=np.asarray(hi, float), step=step,
                               mirror=mirror, special=special, centred=centred))


_ANATOMY = {}


def anatomy(group):
    """Pieces of the anatomical skeleton sculpt, in the default human rig's T-pose space.
    group: "skull" | "spine" | "ribs" | "sternum" | "shoulders" | "arms" | "pelvis" | "legs".
    Returns a list of dicts (bone, f, lo, hi, step, mirror, special). Left-side pieces have
    mirror=True. Use place_bone() to put one on a character's rig."""
    if not _ANATOMY:
        J = BA.rest_joints()
        col = None
        for name, fn in (("skull", BA.skull_piece), ("spine", BA.spine_pieces), ("ribs", BA.ribs), ("sternum", BA.sternum),
                         ("shoulders", BA.shoulder_pieces), ("arms", BA.arm_pieces), ("pelvis", BA.pelvis_piece), ("legs", BA.leg_pieces)):
            cap = _Capture()
            if name == "spine":
                col = fn(cap, J)
            elif name in ("ribs", "shoulders"):
                fn(cap, J, col)
            else:
                fn(cap, J)
            _ANATOMY[name] = cap.items
    return _ANATOMY[group]


def place_bone(rig, item, stretch=(1, 1, 1), shift=(0, 0, 0), bone=None):
    """Put an anatomy() piece on this character's rig: it keeps its place relative to its bone's
    joint, scaled by `stretch` along the bone's T-pose axes (x across the body, y up, z forward;
    so an arm bone's length is x and a leg bone's is y), then moved by `shift` (bone-local).
    Returns (field, lo, hi, to_source) where to_source maps positions back to the sculpt's own
    space (for item["special"], which marks teeth and cavities)."""
    b = rig.i[bone or item["bone"]]
    Jd = BA.rest_joints()[BA.BI[item["bone"]]]
    S = np.asarray(stretch, float)
    A = rig.W[b] * S[None, :]                         # world = J + W @ (S * x_local) + W @ shift
    t = rig.J[b] + rig.W[b] @ np.asarray(shift, float)
    Ai = np.linalg.inv(A)
    k = S.min()
    f0 = item["f"]

    def to_source(p):
        return (p - t) @ Ai.T + Jd

    def g(p):
        return f0(to_source(p)) * k

    corners = np.array([[x, y, z] for x in (item["lo"][0], item["hi"][0]) for y in (item["lo"][1], item["hi"][1])
                        for z in (item["lo"][2], item["hi"][2])])
    C = (corners - Jd) @ A.T + t
    return g, C.min(0) - 0.004, C.max(0) + 0.004, to_source


# ---- direct low-poly meshes: straws, claws, fangs, stitches, tufts ------------------------------


def tube_mesh(points, radii, seg=5):
    """A tapered tube through a polyline, rings of `seg` vertices, closed at both ends
    (a radius of 0 makes a point). Returns (pos, tris, nrm). About 2 * seg triangles per span."""
    P = np.asarray(points, float)
    R = np.broadcast_to(np.asarray(radii, float), (len(P),)).astype(float)
    T = normalize(np.gradient(P, axis=0))
    ref = np.array([0.0, 1, 0]) if abs(T[0][1]) < 0.9 else np.array([1.0, 0, 0])
    U = normalize(np.cross(T[0], ref))
    pos, nrm, tris = [], [], []
    ang = np.arange(seg) * 2 * math.pi / seg
    for i in range(len(P)):
        U = normalize(U - T[i] * (U @ T[i]))               # carry the frame along the curve
        Vv = np.cross(T[i], U)
        ring = np.outer(np.cos(ang), U) + np.outer(np.sin(ang), Vv)
        pos.append(P[i] + ring * max(R[i], 1e-5))
        nrm.append(ring)
    for i in range(len(P) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            tris += [[a, b, a + seg], [b, b + seg, a + seg]]
    pos, nrm = np.vstack(pos), np.vstack(nrm)
    n = len(pos)
    pos = np.vstack([pos, P[0], P[-1]])
    nrm = np.vstack([nrm, -T[0], T[-1]])
    for k in range(seg):
        tris.append([n, (k + 1) % seg, k])
        tris.append([n + 1, (len(P) - 1) * seg + k, (len(P) - 1) * seg + (k + 1) % seg])
    return pos, np.array(tris, np.int64), nrm


def join_meshes(meshes):
    """[(pos, tris, nrm), ...] -> one (pos, tris, nrm)."""
    n = np.cumsum([0] + [len(m[0]) for m in meshes])
    return (np.vstack([m[0] for m in meshes]), np.vstack([m[1] + n[k] for k, m in enumerate(meshes)]),
            np.vstack([m[2] for m in meshes]))


# ---- patterns (drawn by the game's shader from the bind-pose position) -----------------------

PATTERN = {"none": 0, "plaid": 1, "burlap": 2, "pinstripe": 3, "fur": 4, "wool": 5, "straw": 6, "rope": 7,
           "velvet": 8, "hair": 9, "ticking": 10, "patchwork": 11, "threadbare": 12}

# Each vertex carries 4 pattern bytes [id, a, b, c] (_PATTERN) and two surface coordinates in
# metres (_PUV). What a, b, c mean per pattern (0..255 each):
#   ticking     a = wear (stripes fade in blotches), b = scale (0 = the standard 64 mm repeat,
#               else repeat = b mm), c = 0 stripes run along v (across u), 1 = the shader's own
#               planar coordinates (vertical stripes)
#   patchwork   a = density (share of cells that are patches), b = tint set (PATCH_TINTS in
#               render/materials.js), c = base pattern drawn between the patches (an id)
#   threadbare  a = wear weight W (worn colour, cross-hatch, painted moth holes), b = what shows
#               through the holes (0 dark lining, 1 grey fur, 2 pale skin/bone, 3 straw),
#               c = base pattern underneath (an id, e.g. wool)
#   others      a, b, c unused
# _PUV: give puv=(pos, nrm) or (pos, nrm, side) -> (N, 2) to add() for patterns that need a
# surface coordinate that follows the cloth (stripes wrapping round a leg, patches round a coat:
# wrapped_u(...)). Without it the shader projects the bind-pose position along the dominant
# normal axis, which cuts patches and stripes where that axis changes (fine for small flat
# pieces). Mirrored pieces get the left side's positions; side is +1 there and -1 for the
# mirrored copy (e.g. shift u by side to give the right sleeve different patches).
NO_UV = -1000.0


def pat(name, a=0, b=0, c=0):
    """A pattern with its parameter bytes, for add(pattern=...): every vertex the same."""
    ident = PATTERN[name]
    c = PATTERN[c] if isinstance(c, str) else c
    return lambda pos: np.tile(np.array([ident, a, b, c], np.uint8), (len(pos), 1))


def wrapped_u(pos, a, b, mirror=True, radius=None, seam=180):
    """Surface coordinates round a limb or body whose axis runs from a to b, for puv: (N, 2) =
    (distance round the axis, distance along it), in metres.
    mirror=True measures round from the front (+Z) both ways, so the coordinate mirrors at the
    front and back and has no seam: stripes run down the limb and show in profile, the same on
    both sides. mirror=False measures one way round with the seam at the back: for patchwork
    on a coat or robe, where the patches should not mirror at the front; `seam` (degrees round
    from the front toward the character's left) moves the seam where the cloth is open or
    hidden (a coat open at the front: seam=0); the bake splits the vertices along it. radius sets the metres per radian (default: the
    median distance from the axis)."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    ax = normalize(b - a)
    q = pos - a
    v = q @ ax
    r = q - v[:, None] * ax
    fwd = np.array([0, 0, 1.0]) - ax * ax[2]
    fwd = fwd / max(np.linalg.norm(fwd), 1e-9)
    side = np.cross(ax, fwd)
    ang = np.arctan2(r @ side, r @ fwd)
    rad = radius if radius is not None else np.median(np.linalg.norm(r, axis=1))
    if not mirror:
        ang = np.mod(ang - np.radians(seam), 2 * np.pi) - np.pi
    return np.stack([(np.abs(ang) if mirror else ang) * rad, v], 1)


def _arity(f):
    import inspect
    try:
        return len(inspect.signature(f).parameters)
    except (TypeError, ValueError):
        return 1


def puv_values(puv, pos, nrm, side):
    if puv is None:
        return np.full((len(pos), 2), NO_UV)
    out = np.asarray(puv(pos, nrm, side) if _arity(puv) >= 3 else puv(pos, nrm), float)
    assert out.shape == (len(pos), 2), "puv must return (N, 2)"
    return out


def pattern_bytes(pattern, pos, nrm):
    """add(pattern=...) -> (N, 4) uint8. A pattern function takes (pos) or (pos, nrm)."""
    if callable(pattern):
        out = np.asarray(pattern(pos, nrm) if _arity(pattern) >= 2 else pattern(pos))
    else:
        out = np.full(len(pos), PATTERN[pattern])
    if out.ndim == 1:
        out = np.stack([out, np.zeros_like(out), np.zeros_like(out), np.zeros_like(out)], 1)
    return np.clip(out, 0, 255).astype(np.uint8)


# ---- the character being built ----------------------------------------------------------------


class Piece:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def split_seam(pc):
    """Wrapped surface coordinates (wrapped_u with mirror=False) jump by a full turn at the
    seam. Triangles across it would smear the whole pattern into one row, so their low-side
    vertices are duplicated with the coordinate carried one turn on."""
    uv = pc.puv
    if len(uv) == 0 or uv[:, 0].min() <= NO_UV + 1:
        return pc
    u = uv[:, 0]
    period = u.max() - u.min()
    tu = u[pc.tris]
    span = tu.max(1) - tu.min(1)
    edge = np.max(np.linalg.norm(pc.pos[pc.tris] - pc.pos[pc.tris[:, [1, 2, 0]]], axis=2), 1)
    seam = np.nonzero((span > 0.5 * period) & (span > 4 * edge))[0]
    if not len(seam):
        return pc
    tris = pc.tris.copy()
    low = tu[seam] < tu[seam].mean(1, keepdims=True)
    src = np.unique(tris[seam][low])
    new = {int(v): len(u) + k for k, v in enumerate(src)}
    for t, lw in zip(seam, low):
        for k in range(3):
            if lw[k]:
                tris[t, k] = new[int(tris[t, k])]
    pc.tris = tris
    pc.puv = np.vstack([uv, uv[src] + [period, 0]])
    for key in ("pos", "nrm", "col", "pattern", "j", "w", "occ"):
        a = getattr(pc, key)
        setattr(pc, key, np.concatenate([a, a[src]]))
    return pc


class Character:
    def __init__(self, name, rig):
        self.name, self.rig = name, rig
        self.pieces = []

    def add(self, name, f, lo, hi, step, colour, bones, mat="body", pattern="none", tris=1500, sigma=0.03,
            bias=None, mirror=False, ao=1.0, inside=None, puv=None):
        """Polygonize field f over the box lo..hi with voxels of `step` metres, then decimate to
        about `tris` triangles (per side).
          colour   a fixed sRGB colour, or colour(pos, nrm) -> (N, 3) sRGB.
          bones    one bone name (rigid), a list of names (smooth weights by distance, `sigma`
                   and `bias` as in skin()), or a function (pos) -> (joints (N,4), weights (N,4)).
          pattern  a PATTERN key, pat("ticking", a, b, c) for one with parameters, or a function
                   (pos) or (pos, nrm) -> (N,) pattern ids or (N, 4) bytes [id, a, b, c] (see
                   PATTERN above; e.g. threadbare with wear painted by height or normal).
          puv      optional (pos, nrm) -> (N, 2) surface coordinates in metres for the pattern.
          mat      "body" | "gloss" | "metal" | "glow".
          mirror   also add the mirror image (x -> -x) on the opposite bones. colour, pattern
                   and bones functions always see left-side positions.
          ao       strength of the baked ambient occlusion (0 for glowing parts).
          inside   a field that is negative inside a cavity whose walls should go dark (sockets)."""
        if ONLY and not any(name.startswith(o) for o in ONLY):
            return
        t0 = time.time()
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        if DRAFT:
            step = step * 1.7
            tris = int(tris * 0.6)
        pos, tr, nrm = polygonize(f, lo, hi, step)
        if len(tr) == 0:
            raise ValueError(f"{name}: nothing inside the box (check the field and lo/hi)")
        edge = (np.abs(pos - lo) < step * 0.6) | (np.abs(pos - hi) < step * 0.6)
        if edge.any(1).mean() > 0.002:
            ax = "xyz"[int(np.argmax(edge.sum(0)))]
            print(f"    ! {name}: the surface touches the box along {ax} (cut open there; widen lo/hi)")
        pos, tr, nrm = decimate(pos, tr, f, tris, step)
        sides = [(pos, tr, nrm, bones, 1.0)]
        if mirror:
            m = np.array([-1.0, 1, 1])
            if callable(bones):
                mb = bones
            else:
                mb = [self.rig.mirror_bone(b) for b in bones] if isinstance(bones, list) else self.rig.mirror_bone(bones)
            sides.append((pos * m, tr[:, [0, 2, 1]], nrm * m, mb, -1.0))
        for k, (P, T, N, bn, sx) in enumerate(sides):
            left = P * [sx, 1, 1]
            c = colour(left, N * [sx, 1, 1]) if callable(colour) else np.tile(np.asarray(colour, float), (len(P), 1))
            pat = pattern_bytes(pattern, left, N * [sx, 1, 1])
            uv = puv_values(puv, left, N * [sx, 1, 1], sx)
            if callable(bn):
                j, w = bn(left)
                if sx < 0:
                    swap = np.array([self.rig.i[self.rig.mirror_bone(n)] for n in self.rig.names])
                    j = np.where(w > 0, swap[j], 0)
            elif isinstance(bn, list):
                j, w = skin(self.rig, P, bn, sigma, bias)
            else:
                j = np.zeros((len(P), 4), int)
                j[:, 0] = self.rig.i[bn]
                w = np.zeros((len(P), 4))
                w[:, 0] = 1
            blo, bhi = np.minimum(lo * [sx, 1, 1], hi * [sx, 1, 1]), np.maximum(lo * [sx, 1, 1], hi * [sx, 1, 1])
            self.pieces.append(split_seam(Piece(name=name + ("" if k == 0 else ".R"), pos=P, tris=T, nrm=N,
                                     col=np.asarray(c, float)[:, :3].copy(),
                                     pattern=pat, puv=uv, j=j, w=w, mat=mat, ao=ao, occ=np.ones(len(P)),
                                     f=f if sx > 0 else (lambda p, f=f: f(p * [-1, 1, 1])), lo=blo, hi=bhi,
                                     inside=inside if sx > 0 or inside is None else (lambda p, g=inside: g(p * [-1, 1, 1])))))
        print(f"    {name:20s} {len(tr) * len(sides):6d} triangles  {time.time() - t0:5.1f}s")

    def add_mesh(self, name, mesh, colour, bones, mat="body", pattern="none", sigma=0.03, bias=None, mirror=False, ao=1.0, puv=None):
        """Add a ready-made mesh (pos, tris, nrm), e.g. join_meshes of tube_mesh straws, claws or
        stitches. Arguments as for add(). These pieces receive ambient occlusion from the sculpted
        ones but cast none."""
        if ONLY and not any(name.startswith(o) for o in ONLY):
            return
        pos, tr, nrm = (np.asarray(a) for a in mesh)
        sides = [(pos.astype(float), tr.astype(np.int64), nrm.astype(float), bones, 1.0)]
        if mirror:
            m = np.array([-1.0, 1, 1])
            mb = bones if callable(bones) else ([self.rig.mirror_bone(b) for b in bones] if isinstance(bones, list) else self.rig.mirror_bone(bones))
            sides.append((pos * m, tr[:, [0, 2, 1]], nrm * m, mb, -1.0))
        for k, (P, T, N, bn, sx) in enumerate(sides):
            left = P * [sx, 1, 1]
            c = colour(left, N * [sx, 1, 1]) if callable(colour) else np.tile(np.asarray(colour, float), (len(P), 1))
            pat = pattern_bytes(pattern, left, N * [sx, 1, 1])
            uv = puv_values(puv, left, N * [sx, 1, 1], sx)
            if callable(bn):
                j, w = bn(left)
                if sx < 0:
                    swap = np.array([self.rig.i[self.rig.mirror_bone(n)] for n in self.rig.names])
                    j = np.where(w > 0, swap[j], 0)
            elif isinstance(bn, list):
                j, w = skin(self.rig, P, bn, sigma, bias)
            else:
                j = np.zeros((len(P), 4), int)
                j[:, 0] = self.rig.i[bn]
                w = np.zeros((len(P), 4))
                w[:, 0] = 1
            self.pieces.append(split_seam(Piece(name=name + ("" if k == 0 else ".R"), pos=P, tris=T, nrm=N,
                                     col=np.asarray(c, float)[:, :3].copy(),
                                     pattern=pat, puv=uv, j=j, w=w, mat=mat, ao=ao, occ=np.ones(len(P)), f=None,
                                     lo=P.min(0), hi=P.max(0), inside=None)))
        print(f"    {name:20s} {len(tr) * len(sides):6d} triangles  (mesh)")

    # Ambient occlusion from every piece together: how much of the space just off the surface
    # (along the normal and around it, with a bias upward for hat brims and collars) is solid.
    def field(self, p):
        d = np.full(len(p), 1.0)
        for pc in self.pieces:
            if pc.f is None:
                continue
            m = np.all((p > pc.lo - 0.05) & (p < pc.hi + 0.05), axis=1)
            if m.any():
                d[m] = np.minimum(d[m], pc.f(p[m]))
        return d

    def bake_ao(self):
        """Ambient occlusion into each piece's `occ` (1 = open, lower = occluded), written as
        the _AO attribute; the shader multiplies the patterned colour by it."""
        if DRAFT:
            for pc in self.pieces:
                if pc.inside is not None:
                    pc.occ = pc.occ * (1 - 0.85 * np.clip(-pc.inside(pc.pos) / 0.03, 0, 1))
            return
        rng = np.random.default_rng(7)
        dirs = [None] + [normalize(rng.normal(size=3)) for _ in range(5)]
        for pc in self.pieces:
            if pc.ao <= 0:
                continue
            P, N = pc.pos, normalize(pc.nrm)
            occ = np.zeros(len(P))
            wsum = 0
            for di in dirs:
                if di is None:
                    D = N
                else:
                    D = normalize(N + 0.9 * di + [0, 0.5, 0])
                    D = np.where((np.sum(D * N, 1) < 0.1)[:, None], N, D)
                for h in (0.008, 0.02, 0.045, 0.09):
                    d = self.field(P + D * h)
                    occ += np.clip((h - d) / h, 0, 1) * (0.8 if h < 0.03 else 0.5)
                    wsum += 0.8 if h < 0.03 else 0.5
            occ = np.clip(occ / wsum * 1.6, 0, 1)
            pc.occ = pc.occ * (1 - pc.ao * 0.75 * occ ** 1.2)
        for pc in self.pieces:
            if pc.inside is not None:
                cav = np.clip(-pc.inside(pc.pos) / 0.03, 0, 1)
                pc.occ = pc.occ * (1 - 0.85 * cav)

    def triangles(self):
        return int(sum(len(p.tris) for p in self.pieces))

    def bounds(self):
        P = np.vstack([p.pos for p in self.pieces])
        return P.min(0), P.max(0)

    def write(self, path, info):
        mats = {}
        for pc in self.pieces:
            mats.setdefault(pc.mat, []).append(pc)
        lo, hi = self.bounds()
        info = {**info, "height": round(float(hi[1] - lo[1]), 4), "floor": round(float(lo[1]), 4),
                "hips": round(float(self.rig.offs[0][1]), 4),
                "pieces": [p.name for p in self.pieces]}
        return Writer().write(path, self.rig, mats, info)


MATERIALS = {
    "body": dict(roughness=0.86, metalness=0.0),
    "gloss": dict(roughness=0.32, metalness=0.0),
    "metal": dict(roughness=0.35, metalness=0.85),
    "glow": dict(roughness=1.0, metalness=0.0, emissive=True),
}


class Writer(BA.GlbWriter):
    def write(self, path, rig, groups, info):
        self.j["asset"]["generator"] = "Hollow Harvest sculpt.py"
        self.j["scenes"] = [{"nodes": [0, 1]}]
        self.j["nodes"].append({"name": info["name"], "mesh": 0, "skin": 0})
        for b in range(rig.n):
            p = rig.parent[b]
            nd = {"name": rig.names[b], "translation": rig.offs[b].round(6).tolist()}
            kids = [c + 1 for c in range(rig.n) if rig.parent[c] == b]
            if kids:
                nd["children"] = kids
            self.j["nodes"].append(nd)
        ibm = np.zeros((rig.n, 4, 4), np.float32)
        for b in range(rig.n):
            M = np.eye(4)
            M[:3, :3], M[:3, 3] = rig.W[b], rig.J[b]
            ibm[b] = np.linalg.inv(M)
        self.j["skins"].append({"joints": list(range(1, rig.n + 1)), "skeleton": 1,
                                "inverseBindMatrices": self.accessor(ibm.transpose(0, 2, 1).reshape(rig.n, 16).astype(np.float32), 5126, "MAT4")})
        prims = []
        total = 0
        for mat, pcs in groups.items():
            n = np.cumsum([0] + [len(p.pos) for p in pcs])
            pos = np.vstack([p.pos for p in pcs])
            nrm = normalize(np.vstack([p.nrm for p in pcs]))
            col = srgb(np.vstack([p.col for p in pcs]))
            pat4 = np.vstack([p.pattern for p in pcs]).astype(np.uint8)
            puv = np.vstack([p.puv for p in pcs]).astype(np.float32)
            occ = np.concatenate([p.occ for p in pcs])
            jj = np.vstack([p.j for p in pcs])
            ww = np.vstack([p.w for p in pcs])
            tris = np.vstack([p.tris + n[k] for k, p in enumerate(pcs)])
            total += len(tris)
            at = {"POSITION": self.accessor(pos.astype(np.float32), 5126, "VEC3", 34962, minmax=True),
                  "NORMAL": self.accessor(nrm.astype(np.float32), 5126, "VEC3", 34962),
                  "COLOR_0": self.accessor((np.clip(np.hstack([col, np.ones((len(col), 1))]), 0, 1) * 255).round().astype(np.uint8), 5121, "VEC4", 34962, normalized=True),
                  "_PATTERN": self.accessor(pat4, 5121, "VEC4", 34962),
                  "_PUV": self.accessor(puv, 5126, "VEC2", 34962),
                  "_AO": self.accessor((np.clip(occ, 0, 1) * 255).round().astype(np.uint8), 5121, "SCALAR", 34962, normalized=True),
                  "JOINTS_0": self.accessor(jj.astype(np.uint8), 5121, "VEC4", 34962),
                  "WEIGHTS_0": self.accessor(quantize_weights(ww), 5121, "VEC4", 34962, normalized=True)}
            idx = tris.reshape(-1)
            big = idx.max() >= 65535
            ind = self.accessor(idx.astype(np.uint32 if big else np.uint16), 5125 if big else 5123, "SCALAR", 34963)
            spec = MATERIALS[mat]
            m = {"name": mat, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": spec["metalness"],
                                                        "roughnessFactor": spec["roughness"]}}
            if spec.get("emissive"):
                m["emissiveFactor"] = [1, 1, 1]
            self.j["materials"].append(m)
            prims.append({"attributes": at, "indices": ind, "material": len(self.j["materials"]) - 1})
        self.j["meshes"].append({"name": info["name"], "primitives": prims})
        info = {**info, "triangles": int(total), "bones": rig.names}
        self.j["extras"] = {"hollowHarvest": info}
        for k in ("images", "textures", "extensionsUsed", "extensionsRequired"):
            self.j.pop(k, None)
        self.j["samplers"] = []
        del self.j["samplers"]
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j["buffers"] = [{"byteLength": len(self.bin)}]
        import json
        import struct
        js = json.dumps(self.j, separators=(",", ":")).encode()
        js += b" " * (-len(js) % 4)
        out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin))
        out += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(self.bin), 0x004E4942) + bytes(self.bin)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(out)
        print(f"  {path.name}: {len(out) / 1e6:.2f} MB, {total} triangles")
        return total
