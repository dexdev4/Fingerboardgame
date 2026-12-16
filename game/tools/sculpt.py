"""Sculpting kit for the game's characters: a rig with per-character proportions, signed
distance field primitives, pieces polygonized with marching cubes, smooth skin weights,
baked ambient occlusion and a GLB writer.

Conventions (same as PocketMocap's rig): metres, Y up, the character faces +Z, its left is +X.
The rig's rest pose is a T-pose with identity local rotations. The mesh is sculpted in an
A-pose (Rig(arm_out=...): the arms' angle out from hanging, 48 degrees by default) because
clothes deform far better from there;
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

    def __init__(self, offsets, extras=(), tips=None, arm_out=90 - ARM_DROP):
        """offsets: {bone: [x, y, z] from its parent in the T-pose} for the bones that differ
        from the default human; extras: [(name, parent, offset, tip_offset)]; arm_out: the bind
        A-pose, the arms' angle out from hanging in degrees (the bible's per-character value)."""
        self.arm_drop = 90.0 - float(arm_out)
        if len(extras) > MAX_EXTRAS:
            raise ValueError(f"at most {MAX_EXTRAS} extra bones")
        self.names = list(NAMES) + [e[0] for e in extras]
        self.i = {n: k for k, n in enumerate(self.names)}
        self.parent = list(PARENT) + [self.i[e[1]] for e in extras]
        self.offs = np.array([np.asarray(offsets.get(n, OFFSETS[k]), float) for k, n in enumerate(NAMES)]
                             + [np.asarray(e[2], float) for e in extras])
        self.n = len(self.names)
        R = [np.eye(3) for _ in range(self.n)]
        R[self.i["LeftArm"]] = rot([0, 0, 1], -self.arm_drop)
        R[self.i["RightArm"]] = rot([0, 0, 1], self.arm_drop)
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


# ---- patterns: a region table per character, drawn by the game's shader ---------------------
#
# Every vertex names a REGION (one byte). A character has at most 16 regions; each holds a base
# pattern, an optional overlay and their parameters, and the shader (game/web/js/render/
# materials.js) draws them from the rest-pose position, so they stay crisp without textures and
# move with the cloth. The vertex colour is the base tone; its alpha carries the overlay's
# weight: the wear W for threadbare, the mask for patchwork. Colours named by a region go into
# a palette of at most 32 colours per character.

BASE = {"none": 0, "plaid": 1, "burlap": 2, "pinstripe": 3, "fur": 4, "wool": 5, "straw": 6, "rope": 7,
        "velvet": 8, "hair": 9, "ticking": 10}
OVERLAY = {"none": 0, "patchwork": 1, "threadbare": 2}
PATTERN = BASE
MAX_REGIONS, MAX_PALETTE, MAX_SLOTS, MAX_GLOW, MAX_EXTRAS = 16, 32, 8, 8, 12
FLAG_CLAMP = 1           # _PATTERN byte 2: keep this vertex above the ground (uGroundY + 5 mm)
NO_UV = -1000.0


def wrapped_u(pos, a, b, mirror=True, radius=None, seam=180, snap=None):
    """Surface coordinates round a body or limb whose axis runs from a to b, for puv: (N, 2) =
    (distance round the axis, distance along it), in metres.
    mirror=True measures round from the front (+Z) both ways, so the coordinate mirrors at the
    front and back and has no seam. mirror=False measures one way round with the seam at `seam`
    degrees from the front toward the character's left (put it where the cloth is open or
    hidden); the bake splits the vertices along it. radius sets the metres per radian (default:
    the median distance from the axis); snap=0.16 adjusts it so the circumference holds a whole
    number of 0.16 m pattern repeats (ticking wrapped round a hat crown)."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    ax = normalize(b - a)
    q = pos - a
    v = q @ ax
    r = q - v[:, None] * ax
    fwd = np.array([0, 0, 1.0]) - ax * ax[2]
    fwd = fwd / max(np.linalg.norm(fwd), 1e-9)
    side = np.cross(ax, fwd)
    ang = np.arctan2(r @ side, r @ fwd)
    rad = radius if radius is not None else float(np.median(np.linalg.norm(r, axis=1)))
    if snap:
        rad = max(1, round(2 * np.pi * rad / snap)) * snap / (2 * np.pi)
    if not mirror:
        ang = np.mod(ang - np.radians(seam), 2 * np.pi) - np.pi
    return np.stack([(np.abs(ang) if mirror else ang) * rad, v], 1)


def planar_u(pos, origin, direction):
    """Planar surface coordinates for puv: u = distance along `direction` from `origin` (ticking
    stripes lie across it), v = distance along a perpendicular (where the edges wander)."""
    d = normalize(np.asarray(direction, float))
    ref = np.array([0, 0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0, 0])
    perp = normalize(np.cross(d, ref))
    q = pos - np.asarray(origin, float)
    return np.stack([q @ d, q @ perp], 1)


def _arity(f):
    import inspect
    try:
        return len(inspect.signature(f).parameters)
    except (TypeError, ValueError):
        return 1


def _call(f, pos, nrm, side):
    """Call a per-vertex function with (pos), (pos, nrm) or (pos, nrm, side), as it accepts."""
    n = _arity(f)
    return f(pos) if n <= 1 else f(pos, nrm) if n == 2 else f(pos, nrm, side)


def puv_values(puv, pos, nrm, side):
    if puv is None:
        return np.full((len(pos), 2), NO_UV)
    out = np.asarray(_call(puv, pos, nrm, side), float)
    assert out.shape == (len(pos), 2), "puv must return (N, 2)"
    return out


def _per_vertex(v, n, dtype=float):
    """A constant or an array -> (n,) array."""
    a = np.asarray(v, dtype)
    return np.full(n, a, dtype) if a.ndim == 0 else a


def sheet_mesh(G, t, keep=None, disp=None, tris=None):
    """A cloth sheet (cape, collar, brim, ear, flap) as a direct mesh rather than a field: the
    mid-surface through the grid G[u, v] -> point (shape (nu, nv, 3)), decimated to about `tris`
    triangles if given, then offset by +-t/2 along its normals into a front face, a back face and
    a rim round the open edges. Both faces share one topology, so thin sheets never break up or
    flip colour the way a decimated field can. The front is the side the grid's normal
    (dG/du x dG/dv) points to.
      keep(u, v) -> bool per grid cell (u, v from 0 to 1 at the cell centres) cuts holes and
                    ragged edges.
      disp(pos, nrm, side) -> metres pushes vertices along their normal (tufting on one side).
    Returns (pos, tris, nrm, side) for add_mesh, with side +1 front, -1 back, 0 rim; colour,
    pattern and alpha functions given to add_mesh may take (pos, nrm, side)."""
    G = np.asarray(G, float)
    nu, nv = G.shape[:2]
    idx = np.arange(nu * nv).reshape(nu, nv)
    quads = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
    if keep is not None:
        U, Vv = np.meshgrid((np.arange(nu - 1) + 0.5) / (nu - 1), (np.arange(nv - 1) + 0.5) / (nv - 1), indexing="ij")
        quads = quads[np.asarray(keep(U.reshape(-1), Vv.reshape(-1)), bool).reshape(-1)]
    tri = np.vstack([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    used = np.unique(tri)
    remap = np.full(nu * nv, -1)
    remap[used] = np.arange(len(used))
    P, tri = G.reshape(-1, 3)[used], remap[tri]
    if tris and len(tri) > tris / 2.2:
        import fast_simplification
        P, tri = fast_simplification.simplify(P.astype(np.float32), tri.astype(np.int32), target_count=int(tris / 2.2), agg=5)
        P, tri = P.astype(float), tri.astype(np.int64)
    fn = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, tri[:, k], fn)
    N = normalize(N)
    n = len(P)
    pos = np.vstack([P + N * t / 2, P - N * t / 2])
    nrm = np.vstack([N, -N])
    side = np.concatenate([np.ones(n), -np.ones(n)])
    faces = [tri, tri[:, [0, 2, 1]] + n]
    # Rim: every directed edge whose reverse is missing is on the boundary.
    e = np.vstack([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    key = e[:, 0] * (n + 1) + e[:, 1]
    rkey = e[:, 1] * (n + 1) + e[:, 0]
    b = e[~np.isin(key, rkey)]
    if len(b):
        m = len(pos)
        i, j = b[:, 0], b[:, 1]
        out = normalize(np.cross(P[j] - P[i], N[i] + N[j]))
        rimp = np.vstack([P[i] + N[i] * t / 2, P[j] + N[j] * t / 2, P[j] - N[j] * t / 2, P[i] - N[i] * t / 2])
        k = len(b)
        q = np.arange(k)
        pos = np.vstack([pos, rimp])
        nrm = np.vstack([nrm, out, out, out, out])
        side = np.concatenate([side, np.zeros(4 * k)])
        faces += [np.stack([m + q, m + 3 * k + q, m + 2 * k + q], 1), np.stack([m + q, m + 2 * k + q, m + k + q], 1)]
    tris_out = np.vstack(faces)
    if disp is not None:
        pos = pos + nrm * np.asarray(disp(pos, nrm, side), float)[:, None]
    return pos, tris_out.astype(np.int64), nrm, side


def sheet_side(G):
    """For a sheet sculpted as a field (surface_sheet): (pos, nrm) -> +1 on the front face, -1 on
    the back, by the grid normal of the nearest grid point; for colouring the two sides."""
    from scipy.spatial import cKDTree
    G = np.asarray(G, float)
    N = normalize(np.cross(np.gradient(G, axis=0), np.gradient(G, axis=1))).reshape(-1, 3)
    tree = cKDTree(G.reshape(-1, 3))
    return lambda pos, nrm: np.sign(np.sum(N[tree.query(pos)[1]] * nrm, 1) + 1e-9)


# ---- the character being built ----------------------------------------------------------------


class Piece:
    def __init__(self, **kw):
        self.__dict__.update(kw)


PER_VERTEX = ("pos", "nrm", "col", "alpha", "pattern", "j", "w", "occ")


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
    for key in PER_VERTEX:
        a = getattr(pc, key)
        setattr(pc, key, np.concatenate([a, a[src]]))
    return pc


class Character:
    def __init__(self, name, rig):
        self.name, self.rig = name, rig
        self.pieces = []
        self.regions = [dict(name="plain", base="none", overlay="none", scale=1.0, clamp=False, alpha=1.0)]
        self.slots = []        # earned patches: dict(region, tint, at, R, size, round)
        self.palette = []
        self.glow_channels = {}
        self.props = {}        # name -> dict(socket, origin, R)
        self.sockets = {}      # name -> dict(bone, origin, R)
        self.anchors = {}      # name -> dict(bone, at)
        self.info = {}

    # -- regions -------------------------------------------------------------------------------

    def colour_index(self, c):
        """A palette slot for an sRGB colour (hex string or 0..1 triple); -1 for None."""
        if c is None:
            return -1
        lin = [round(float(x), 5) for x in srgb(hexcol(c) if isinstance(c, str) else c)]
        if lin not in self.palette:
            if len(self.palette) >= MAX_PALETTE:
                raise ValueError(f"more than {MAX_PALETTE} region colours")
            self.palette.append(lin)
        return self.palette.index(lin)

    def region(self, name, base="none", overlay="none", scale=1.0, clamp=False, alpha=None, **p):
        """Declare a pattern region and return its name (give it to add(pattern=...)).
          base      none plaid burlap pinstripe fur wool straw rope velvet hair ticking
          overlay   none patchwork threadbare (drawn over the base; weighted by the vertex alpha)
          scale     the base pattern's size (ticking: 1 = the 160 mm repeat)
          clamp     keep every vertex of the region above the ground (hems, trains, tails)
          alpha     the default vertex alpha for pieces in this region (add(alpha=...) paints it)
        ticking:    stripe (hex, default #4E5A74; the ground is the vertex colour, default
                    #BFAF8A), fade 0..1 (stripes fade into the ground in blotches).
                    Stripes lie across puv's u (planar_u / wrapped_u); without puv they run
                    vertically.
        patchwork:  cell (m, default 0.16: 3D cells 12-20 cm), density (share of cells that are
                    patches, default 0.6, times the vertex alpha as a mask), tints (up to 5 hex),
                    stitch (hex, default #D6CDB2), border (m, default 0.02: the cross-stitch
                    border of its earned patches; place those with ch.slot).
        threadbare: the vertex alpha is the wear W (hems, cuffs, elbows, a stretched belly);
                    worn (hex, default: the base lightened and greyed), under (hex, what shows
                    through the painted moth holes, default #1A1414), grime (hex, default
                    #2A241C, over the lowest 0.25 m and in occluded creases), amount (W scale,
                    default 1), holes (m, default 0.07: the hole cells)."""
        if any(r["name"] == name for r in self.regions):
            raise ValueError(f"region {name} declared twice")
        if base not in BASE or overlay not in OVERLAY:
            raise ValueError(f"region {name}: unknown base {base!r} or overlay {overlay!r}")
        if len(self.regions) >= MAX_REGIONS:
            raise ValueError(f"more than {MAX_REGIONS} regions")
        known = {"stripe", "fade", "cell", "density", "tints", "stitch", "border", "worn", "under", "grime", "amount", "holes"}
        if set(p) - known:
            raise ValueError(f"region {name}: unknown parameters {sorted(set(p) - known)}")
        if alpha is None:
            alpha = 0.35 if overlay == "threadbare" else 1.0
        self.regions.append(dict(name=name, base=base, overlay=overlay, scale=scale, clamp=clamp, alpha=alpha, **p))
        return name

    def _region_id(self, name):
        for k, r in enumerate(self.regions):
            if r["name"] == name:
                return k
        if name in BASE:                       # a plain pattern name: a region of its own
            self.region(name, base=name)
            return len(self.regions) - 1
        raise ValueError(f"unknown region {name!r} (declare it with ch.region first)")

    def region_table(self):
        """The regions packed for the shader: 16 floats each (see materials.js REGION LAYOUT)."""
        rows = []
        for r in self.regions:
            row = [BASE[r["base"]], OVERLAY[r["overlay"]], r.get("scale", 1.0), 0.0]
            row += [self.colour_index(r.get("stripe")), r.get("fade", 0.0), 0.0, 0.0]
            if r["overlay"] == "patchwork":
                tints = [self.colour_index(c) for c in (r.get("tints") or [])][:5]
                mine = [k for k, sl in enumerate(self.slots) if sl["region"] == r["name"]]
                if mine and mine != list(range(mine[0], mine[0] + len(mine))):
                    raise ValueError(f"region {r['name']}: declare its earned patches one after another")
                row += [r.get("cell", 0.16), r.get("density", 0.6), tints[0] if tints else -1, len(tints)]
                row += [mine[0] if mine else 0, len(mine), self.colour_index(r.get("stitch")), r.get("border", 0.02)]
                for k in range(1, len(tints)):
                    assert tints[k] == tints[0] + k, "patch tints must be distinct new colours"
            elif r["overlay"] == "threadbare":
                row += [self.colour_index(r.get("worn")), self.colour_index(r.get("under")), self.colour_index(r.get("grime")), r.get("amount", 1.0)]
                row += [r.get("holes", 0.07), 0.0, 0.0, 0.0]
            else:
                row += [0.0] * 8
            rows.append([round(float(x), 5) for x in row])
        return rows

    def slot_table(self):
        """The earned patches for the shader: 12 floats each, (centre, tint) (half width, half
        height, depth, corner radius) (quaternion turning rest space into the patch's frame)."""
        rows = []
        for sl in self.slots:
            q = quat_from_matrix(sl["R"].T)
            rows.append([round(float(x), 5) for x in [*sl["at"], self.colour_index(sl["tint"]), *sl["size"], sl["round"], *q]])
        return rows

    # -- glow, props, sockets, anchors ------------------------------------------------------------

    def glow_channel(self, name):
        if name not in self.glow_channels:
            if len(self.glow_channels) >= MAX_GLOW - 1:
                raise ValueError(f"more than {MAX_GLOW - 1} glow channels")
            self.glow_channels[name] = len(self.glow_channels) + 1
        return self.glow_channels[name]

    def slot(self, region, tint, at, size, normal=(0, 0, 1), turn=0.0, depth=0.05, round=0.012):
        """An earned patch: a rounded rectangle of `size` (width, height in metres) centred at
        `at`, laid on the cloth of a patchwork region along `normal` (the way the patch faces;
        `turn` degrees about it, `round` the corner radius). It reaches `depth` metres either side
        of `at` along the normal, so keep that short of the cloth behind. The game reveals it with
        bit (number - 1) of uPatches (dress.setPatches); until then that area shows plain cloth.
        The shader draws it exactly from the rest position, however coarse the mesh, with its
        border along the rectangle's edges and the slab's faces.
        A band round a sleeve or limb: `normal` along the limb's axis, `size` big enough to cover
        its girth, `depth` half the band's width. Returns its number, 1 to 8."""
        r = next((x for x in self.regions if x["name"] == region), None)
        if r is None or r["overlay"] != "patchwork":
            raise ValueError(f"slot: {region!r} is not a patchwork region")
        if len(self.slots) >= MAX_SLOTS:
            raise ValueError(f"more than {MAX_SLOTS} earned patches")
        z = normalize(np.asarray(normal, float))
        up = np.array([0, 1.0, 0]) if abs(z[1]) < 0.9 else np.array([0, 0, 1.0])
        x = normalize(np.cross(up, z))
        y = np.cross(z, x)
        t = np.radians(turn)
        x, y = x * np.cos(t) + y * np.sin(t), y * np.cos(t) - x * np.sin(t)
        self.slots.append(dict(region=region, tint=tint, at=np.asarray(at, float), R=np.stack([x, y, z], 1),
                               size=[size[0] / 2, size[1] / 2, depth], round=round))
        return len(self.slots)

    def socket(self, name, bone, origin, R=None):
        """A named frame on a bone where a prop can sit (stowed on the back, held in a hand):
        origin and axes R (3x3, columns = the prop's x, y, z) in sculpting space."""
        self.sockets[name] = dict(bone=bone, origin=np.asarray(origin, float), R=np.eye(3) if R is None else np.asarray(R, float))
        return name

    def prop(self, name, bone, origin, R=None):
        """A separate rigid prop (a pole, a ladle): sculpt its pieces in place with prop=name.
        Its frame (origin, axes R) is where it sits by default, as the socket of the same name on
        `bone`; the game moves it between sockets (see socket())."""
        self.socket(name, bone, origin, R)
        self.props[name] = dict(socket=name)
        return name

    def anchor(self, name, bone, at):
        """A named point on a bone for the game (an effect's origin, a carry point)."""
        self.anchors[name] = dict(bone=bone, at=np.asarray(at, float))
        return name

    def bounce(self, at, radius=0.3, colour="#F2DFB0"):
        """A light inside the character (a candle in the ribs): the shader tints every vertex
        within `radius` of `at` (rest-pose distance, squared falloff) toward `colour`, scaled at
        run time by the figure's bounce strength."""
        self.anchors["bounce"] = dict(bone=None, at=np.asarray(at, float))
        self._bounce = dict(radius=radius, colour=[round(float(x), 5) for x in srgb(hexcol(colour))])

    # -- pieces ------------------------------------------------------------------------------------

    def _finish(self, name, P, T, N, bn, sx, colour, pattern, alpha, clamp, glow, puv, side, mat, ao, sigma, bias, prop, extra):
        """Per-vertex attributes for one side of a piece, then store it."""
        left, Nl = P * [sx, 1, 1], N * [sx, 1, 1]
        c = _call(colour, left, Nl, side) if callable(colour) else np.tile(np.asarray(colour, float), (len(P), 1))
        if callable(pattern):
            names = np.asarray(_call(pattern, left, Nl, side))
            reg = np.zeros(len(P), np.int64)
            for nm in np.unique(names):
                reg[names == nm] = self._region_id(str(nm)) if not np.issubdtype(type(nm), np.integer) else int(nm)
        else:
            reg = np.full(len(P), self._region_id(pattern))
        if alpha is None:
            a = np.array([self.regions[r]["alpha"] for r in range(len(self.regions))])[reg]
        else:
            a = _per_vertex(_call(alpha, left, Nl, side) if callable(alpha) else alpha, len(P))
        cl = np.array([bool(self.regions[r].get("clamp")) for r in range(len(self.regions))])[reg]
        if clamp is not None and clamp is not False:
            cl = cl | _per_vertex(_call(clamp, left, Nl, side) if callable(clamp) else clamp, len(P), bool)
        g = self.glow_channel(glow) if glow else 0
        uv = puv_values(puv, left, Nl, side)
        pattern4 = np.stack([reg, np.zeros(len(P), np.int64), cl.astype(np.int64) * FLAG_CLAMP, np.full(len(P), g)], 1).astype(np.uint8)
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
        pc = Piece(name=name, pos=P, tris=T, nrm=N, col=np.asarray(c, float)[:, :3].copy(), alpha=np.clip(a, 0, 1).astype(float),
                   pattern=pattern4, puv=uv, j=j, w=w, mat=mat, ao=ao, occ=np.ones(len(P)), prop=prop, **extra)
        self.pieces.append(split_seam(pc))

    def add(self, name, f, lo, hi, step, colour, bones, mat="body", pattern="plain", tris=1500, sigma=0.03,
            bias=None, mirror=False, ao=1.0, inside=None, puv=None, alpha=None, clamp=None, glow=None, prop=None):
        """Polygonize field f over the box lo..hi with voxels of `step` metres, then decimate to
        about `tris` triangles (per side).
          colour   a fixed sRGB colour, or colour(pos, nrm) -> (N, 3) sRGB.
          bones    one bone name (rigid), a list of names (smooth weights by distance, `sigma`
                   and `bias` as in skin()), or a function (pos) -> (joints (N,4), weights (N,4)).
          pattern  a region name (ch.region), a plain base pattern name ("wool": a region of its
                   own), or a function (pos) / (pos, nrm) -> region names per vertex.
          alpha    the overlay weight per vertex (threadbare wear W, patchwork mask): a number or
                   (pos[, nrm]) -> (N,); default the region's alpha.
          clamp    True or (pos[, nrm]) -> bools: vertices kept above the ground (hems).
          glow     for mat="glow": a channel name ("pipL", "flame") the game tints at run time.
          puv      (pos[, nrm[, side]]) -> (N, 2) surface coordinates in metres (planar_u,
                   wrapped_u) for ticking stripes.
          mat      "body" | "gloss" | "metal" | "glow" | "shadow" (casts the shadow, never drawn).
          prop     the name of a prop (ch.prop) this piece belongs to: a separate rigid mesh.
          mirror   also add the mirror image (x -> -x) on the opposite bones. colour, pattern,
                   alpha, clamp and bones functions always see left-side positions.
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
            mb = bones if callable(bones) else ([self.rig.mirror_bone(b) for b in bones] if isinstance(bones, list) else self.rig.mirror_bone(bones))
            sides.append((pos * m, tr[:, [0, 2, 1]], nrm * m, mb, -1.0))
        for k, (P, T, N, bn, sx) in enumerate(sides):
            blo, bhi = np.minimum(lo * [sx, 1, 1], hi * [sx, 1, 1]), np.maximum(lo * [sx, 1, 1], hi * [sx, 1, 1])
            extra = dict(f=f if sx > 0 else (lambda p, f=f: f(p * [-1, 1, 1])), lo=blo, hi=bhi,
                         inside=inside if sx > 0 or inside is None else (lambda p, g=inside: g(p * [-1, 1, 1])))
            self._finish(name + ("" if k == 0 else ".R"), P, T, N, bn, sx, colour, pattern, alpha, clamp, glow, puv,
                         np.zeros(len(P)), mat, ao, sigma, bias, prop, extra)
        print(f"    {name:20s} {len(tr) * len(sides):6d} triangles  {time.time() - t0:5.1f}s")

    def add_mesh(self, name, mesh, colour, bones, mat="body", pattern="plain", sigma=0.03, bias=None, mirror=False, ao=1.0,
                 puv=None, alpha=None, clamp=None, glow=None, prop=None):
        """Add a ready-made mesh (pos, tris, nrm) or (pos, tris, nrm, side) from sheet_mesh, e.g.
        join_meshes of tube_mesh straws, claws or stitches. Arguments as for add(); with a
        sheet_mesh, colour/pattern/alpha functions may take (pos, nrm, side). These pieces receive
        ambient occlusion from the sculpted ones but cast none."""
        if ONLY and not any(name.startswith(o) for o in ONLY):
            return
        pos, tr, nrm = (np.asarray(a) for a in mesh[:3])
        side = np.asarray(mesh[3], float) if len(mesh) > 3 else np.zeros(len(pos))
        sides = [(pos.astype(float), tr.astype(np.int64), nrm.astype(float), bones, 1.0)]
        if mirror:
            m = np.array([-1.0, 1, 1])
            mb = bones if callable(bones) else ([self.rig.mirror_bone(b) for b in bones] if isinstance(bones, list) else self.rig.mirror_bone(bones))
            sides.append((pos * m, tr[:, [0, 2, 1]], nrm * m, mb, -1.0))
        for k, (P, T, N, bn, sx) in enumerate(sides):
            self._finish(name + ("" if k == 0 else ".R"), P, T, N, bn, sx, colour, pattern, alpha, clamp, glow, puv,
                         side, mat, ao, sigma, bias, prop, dict(f=None, lo=P.min(0), hi=P.max(0), inside=None))
        print(f"    {name:20s} {len(tr) * len(sides):6d} triangles  (mesh)")

    def _group(self, pc):
        """Pieces shade (AO) and stand (floor) only with their own group: the body, or one prop."""
        return pc.prop or ("shadow" if pc.mat == "shadow" else "body")

    # Ambient occlusion from every piece together: how much of the space just off the surface
    # (along the normal and around it, with a bias upward for hat brims and collars) is solid.
    def field(self, p, group="body"):
        d = np.full(len(p), 1.0)
        for pc in self.pieces:
            if pc.f is None or self._group(pc) != group:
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
            if pc.ao <= 0 or pc.mat == "shadow":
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
                    d = self.field(P + D * h, self._group(pc))
                    occ += np.clip((h - d) / h, 0, 1) * (0.8 if h < 0.03 else 0.5)
                    wsum += 0.8 if h < 0.03 else 0.5
            occ = np.clip(occ / wsum * 1.6, 0, 1)
            pc.occ = pc.occ * (1 - pc.ao * 0.75 * occ ** 1.2)
        for pc in self.pieces:
            if pc.inside is not None:
                cav = np.clip(-pc.inside(pc.pos) / 0.03, 0, 1)
                pc.occ = pc.occ * (1 - 0.85 * cav)

    def shift_y(self, dy):
        """Move everything up by dy (the bake stands the character on the floor)."""
        for pc in self.pieces:
            pc.pos[:, 1] += dy
            if pc.f is not None:
                f = pc.f
                pc.f = lambda p, f=f: f(p - [0, dy, 0])
                pc.lo, pc.hi = pc.lo + [0, dy, 0], pc.hi + [0, dy, 0]
            if pc.inside is not None:
                g = pc.inside
                pc.inside = lambda p, g=g: g(p - [0, dy, 0])
        r = self.rig
        r.offs[0][1] += dy
        for arr in (r.J, r.E, r.T):
            arr[:, 1] += dy
        for s in self.sockets.values():
            s["origin"] = s["origin"] + [0, dy, 0]
        for a in self.anchors.values():
            a["at"] = a["at"] + [0, dy, 0]
        for sl in self.slots:
            sl["at"] = sl["at"] + [0, dy, 0]

    def triangles(self):
        return int(sum(len(p.tris) for p in self.pieces))

    def bounds(self):
        """The body's extent (not props or the shadow proxy)."""
        P = np.vstack([p.pos for p in self.pieces if self._group(p) == "body"] or [np.zeros((1, 3))])
        return P.min(0), P.max(0)

    def _frame(self, bone, origin, R):
        """A frame in sculpting space -> its offset in the bone's own frame (what the inverse
        bind matrix maps the mesh into), as position and quaternion [x, y, z, w]."""
        b = self.rig.i[bone]
        W, J = self.rig.W[b], self.rig.J[b]
        return (W.T @ (origin - J)).round(6).tolist(), [round(float(x), 6) for x in quat_from_matrix(W.T @ R)]

    def write(self, path, info):
        body, props = {}, {}
        for pc in self.pieces:
            (props.setdefault(pc.prop, {}) if pc.prop else body).setdefault(pc.mat, []).append(pc)
        lo, hi = self.bounds()
        sockets = {}
        for k, s in self.sockets.items():
            pos, q = self._frame(s["bone"], s["origin"], s["R"])
            sockets[k] = dict(bone=s["bone"], position=pos, quaternion=q)
        anchors = {}
        for k, a in self.anchors.items():
            ent = dict(rest=a["at"].round(5).tolist())
            if a["bone"]:
                ent.update(bone=a["bone"], position=self._frame(a["bone"], a["at"], np.eye(3))[0])
            anchors[k] = ent
        mats = sorted({p.mat for p in self.pieces})
        info = {**info, "height": round(float(hi[1] - lo[1]), 4), "floor": round(float(lo[1]), 4),
                "hips": round(float(self.rig.offs[0][1]), 4), "armOut": round(90 - self.rig.arm_drop, 3),
                "pieces": [p.name for p in self.pieces],
                "shading": {"regions": [r["name"] for r in self.regions], "table": self.region_table(), "slots": self.slot_table(),
                            "palette": self.palette},
                "glow": self.glow_channels, "sockets": sockets, "anchors": anchors,
                "props": {k: dict(socket=v["socket"]) for k, v in self.props.items()},
                **({"shadow": "proxy"} if "shadow" in mats else {}),
                **({"bounce": {**self._bounce, "rest": anchors["bounce"]["rest"]}} if getattr(self, "_bounce", None) else {})}
        frames = {k: (self.sockets[k]["origin"], self.sockets[k]["R"]) for k in props}
        return Writer().write(path, self.rig, body, info, props, frames)


MATERIALS = {
    "body": dict(roughness=0.86, metalness=0.0),
    "gloss": dict(roughness=0.32, metalness=0.0),
    "metal": dict(roughness=0.35, metalness=0.85),
    "glow": dict(roughness=1.0, metalness=0.0, emissive=True),
    "shadow": dict(roughness=1.0, metalness=0.0),
}


def quat_from_matrix(M):
    """Rotation matrix -> quaternion [x, y, z, w]."""
    m = np.asarray(M, float)
    t = np.trace(m)
    if t > 0:
        s = math.sqrt(t + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m)))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = math.sqrt(1 + m[i, i] - m[j, j] - m[k, k]) * 2
        q = [0.0, 0.0, 0.0, (m[k, j] - m[j, k]) / s]
        q[i] = s / 4
        q[j] = (m[j, i] + m[i, j]) / s
        q[k] = (m[k, i] + m[i, k]) / s
    q = np.asarray(q)
    return q / np.linalg.norm(q)


class Writer(BA.GlbWriter):
    def primitives(self, groups, skinned, frame=None):
        """One primitive per material slot. Props (skinned=False) are written in their own frame."""
        prims, total = [], 0
        for mat, pcs in groups.items():
            n = np.cumsum([0] + [len(p.pos) for p in pcs])
            pos = np.vstack([p.pos for p in pcs])
            nrm = normalize(np.vstack([p.nrm for p in pcs]))
            if frame is not None:
                o, R = frame
                pos, nrm = (pos - o) @ R, nrm @ R
            col = srgb(np.vstack([p.col for p in pcs]))
            alpha = np.concatenate([p.alpha for p in pcs])[:, None]
            pat4 = np.vstack([p.pattern for p in pcs]).astype(np.uint8)
            puv = np.vstack([p.puv for p in pcs]).astype(np.float32)
            occ = np.concatenate([p.occ for p in pcs])
            tris = np.vstack([p.tris + n[k] for k, p in enumerate(pcs)])
            total += len(tris)
            at = {"POSITION": self.accessor(pos.astype(np.float32), 5126, "VEC3", 34962, minmax=True),
                  "NORMAL": self.accessor(nrm.astype(np.float32), 5126, "VEC3", 34962),
                  "COLOR_0": self.accessor((np.clip(np.hstack([col, alpha]), 0, 1) * 255).round().astype(np.uint8), 5121, "VEC4", 34962, normalized=True),
                  "_PATTERN": self.accessor(pat4, 5121, "VEC4", 34962),
                  "_PUV": self.accessor(puv, 5126, "VEC2", 34962),
                  "_AO": self.accessor((np.clip(occ, 0, 1) * 255).round().astype(np.uint8), 5121, "SCALAR", 34962, normalized=True)}
            if skinned:
                at["JOINTS_0"] = self.accessor(np.vstack([p.j for p in pcs]).astype(np.uint8), 5121, "VEC4", 34962)
                at["WEIGHTS_0"] = self.accessor(quantize_weights(np.vstack([p.w for p in pcs])), 5121, "VEC4", 34962, normalized=True)
            idx = tris.reshape(-1)
            big = idx.max() >= 65535
            ind = self.accessor(idx.astype(np.uint32 if big else np.uint16), 5125 if big else 5123, "SCALAR", 34963)
            spec = MATERIALS[mat]
            m = {"name": mat, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": spec["metalness"],
                                                        "roughnessFactor": spec["roughness"]}}
            if spec.get("emissive"):
                m["emissiveFactor"] = [1, 1, 1]
            names = [x["name"] for x in self.j["materials"]]
            if mat not in names:
                self.j["materials"].append(m)
                names.append(mat)
            prims.append({"attributes": at, "indices": ind, "material": names.index(mat)})
        return prims, total

    def write(self, path, rig, groups, info, props=None, frames=None):
        """The skinned body as mesh 0 on node 0, the bones as nodes 1..n (node b+1 = bone b), and
        each prop as an unskinned mesh on its own root node (extras.prop = its name)."""
        self.j["asset"]["generator"] = "The Unlit Fallows sculpt.py"
        self.j["nodes"].append({"name": info["name"], "mesh": 0, "skin": 0})
        for b in range(rig.n):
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
        prims, total = self.primitives(groups, True)
        self.j["meshes"].append({"name": info["name"], "primitives": prims})
        roots = [0, 1]
        prop_tris = {}
        for name, pg in (props or {}).items():
            pp, pt = self.primitives(pg, False, frames[name])
            self.j["meshes"].append({"name": name, "primitives": pp})
            self.j["nodes"].append({"name": "prop:" + name, "mesh": len(self.j["meshes"]) - 1, "extras": {"prop": name}})
            roots.append(len(self.j["nodes"]) - 1)
            prop_tris[name] = pt
        self.j["scenes"] = [{"nodes": roots}]
        for name, pt in prop_tris.items():
            info["props"][name]["triangles"] = int(pt)
        total += sum(prop_tris.values())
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
