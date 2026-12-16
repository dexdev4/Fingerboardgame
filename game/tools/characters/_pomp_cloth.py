"""Pomp's opera cape (cut for a 2.05 m man: yoke, back and side panels to the floor, a 0.40 train
rolled into a red-lined curl, red facings down the front edges, a ragged dust-faded hem) and his
scallop collar (leaning back 25 degrees, flaring like a shell, red inside and on the rolled rim,
the right top corner wilted into a scroll); the cape chain. Bible 3.2 rows 12-14."""

import numpy as np

from sculpt import ell, join_meshes, mix, noise3, normalize, rot, sheet_mesh, smoothstep, sphere, tube_mesh, top4
from characters._pomp_common import BRASS, CAPE, DUST, OXB, OXB_BRIGHT, OXB_CREASE

T_CLOTH = 0.012          # both cape and collar are 12 mm sheets
FLOOR = 0.0068           # the mid-surface of cloth lying on the floor (its underside just above y = 0)


def _interp(y, table):
    ys = [r[0] for r in table][::-1]
    return np.array([np.interp(y, ys, [r[k] for r in table][::-1]) for k in range(1, len(table[0]))])


def edge_arc(G):
    """Per grid point: the distance along its row to the nearer front edge (metres)."""
    seg = np.linalg.norm(np.diff(G, axis=0), axis=2)               # (nu-1, nv)
    a = np.vstack([np.zeros((1, G.shape[1])), np.cumsum(seg, 0)])
    return np.minimum(a, a[-1:] - a)


# The cape's sections, top to floor: y, back z, edge x, edge z (the front edge's path: behind the
# shoulder, behind the arm down to hip height, then forward round the sides to the floor).
SECTIONS = [
    (0.765, -0.135, 0.245, -0.100),
    (0.72, -0.158, 0.275, -0.105),
    (0.66, -0.222, 0.300, -0.110),
    (0.60, -0.270, 0.318, -0.112),
    (0.53, -0.305, 0.332, -0.115),
    (0.45, -0.322, 0.342, -0.112),
    (0.36, -0.330, 0.352, -0.075),
    (0.25, -0.342, 0.366, -0.025),
    (0.12, -0.356, 0.384, 0.015),
    (0.0, -0.372, 0.402, 0.045),
]
TRAIN_HALF = 52.0        # degrees either side of the back centre that run on into the train
TRAIN_LEN = 0.30         # along the floor before the curl
CURL_R = 0.058           # the curl: about 0.12 across


def cape_grid(nu=46, nv=86):
    """The cape's mid-surface G[u, v] and per-grid-point data: phi (deg, 0 at the back, + toward
    his left), s (metres down the cloth), the column's end s, and the part (0 cape, 1 floor, 2 curl)."""
    phi = np.linspace(-90, 90, nu)
    # arc length of the hanging part (yoke to floor) per column, sampled along y
    ys = np.linspace(SECTIONS[0][0], 0.0, 200)
    sec = np.array([_interp(y, SECTIONS) for y in ys])            # (200, 3): back z, edge x, edge z

    def hang(ph):
        a = np.radians(ph)
        x = sec[:, 1] * np.sin(a)
        z = sec[:, 2] - (sec[:, 2] - sec[:, 0]) * np.cos(a)
        y = ys.copy()
        # the hanging part ends at the floor with its mid-surface at FLOOR
        y = np.maximum(y, FLOOR)
        P = np.stack([x, y, z], 1)
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        return P, s

    curl_turn = 1.25 * 2 * np.pi
    curl_len = CURL_R * curl_turn * 0.72
    S_hang = max(hang(p)[1][-1] for p in phi)
    S_max = S_hang + TRAIN_LEN + curl_len
    sv = np.linspace(0, S_max, nv)
    G = np.zeros((nu, nv, 3))
    part = np.zeros((nu, nv), int)
    s_end = np.zeros(nu)
    for i, ph in enumerate(phi):
        P, s = hang(ph)
        in_train = abs(ph) < TRAIN_HALF
        ends = s[-1] + (TRAIN_LEN + curl_len if in_train else 0.0)
        s_end[i] = ends
        for j, sj in enumerate(sv):
            if sj <= s[-1]:
                G[i, j] = [np.interp(sj, s, P[:, k]) for k in range(3)]
                continue
            d = sj - s[-1]
            base = P[-1]
            # the train: converges as it runs back along the floor
            narrow = 1 - 0.38 * min(d, TRAIN_LEN) / TRAIN_LEN
            if d <= TRAIN_LEN:
                G[i, j] = [base[0] * narrow, FLOOR, base[2] - d]
                part[i, j] = 1
            else:
                a = (d - TRAIN_LEN) / (CURL_R * 0.72)                 # angle round the curl
                r = CURL_R * (1 - 0.28 * a / curl_turn)
                c = np.array([0, FLOOR + CURL_R, base[2] - TRAIN_LEN])
                G[i, j] = [base[0] * narrow * (1 - 0.04 * a / curl_turn), c[1] - r * np.cos(a), c[2] - r * np.sin(a)]
                part[i, j] = 2
    # back centre: the sections give a slightly pointed back; keep it, plus small hand-made folds
    U, Vv = np.meshgrid(np.linspace(0, 1, nu), sv / S_max, indexing="ij")
    fold = 0.012 * np.sin(np.radians(phi)[:, None] * 7 + 0.6) * smoothstep(0.25, 0.7, Vv) * (part == 0)
    radial = np.stack([np.sin(np.radians(phi))[:, None] * np.ones((1, nv)), np.zeros((nu, nv)), -np.cos(np.radians(phi))[:, None] * np.ones((1, nv))], -1)
    G = G + radial * fold[..., None]
    # the front facings: the last 7 cm of each edge turned back (kicked out a little)
    return G, phi, sv, s_end, part, S_max


def add_cape(ch, rig):
    G, phi, sv, s_end, part, S_max = cape_grid()
    nu, nv = G.shape[:2]
    S_hang_col = np.array([s_end[i] - ((TRAIN_LEN + CURL_R * 1.25 * 2 * np.pi * 0.72) if abs(phi[i]) < TRAIN_HALF else 0) for i in range(nu)])

    # Ragged zigzag hem on the sides: cells kept down to the column's end, minus zigzag teeth.
    def keep(u, v):
        i = np.clip(np.round(u * (nu - 1) - 0.5).astype(int), 0, nu - 2)
        s = v * S_max
        end = np.minimum(s_end[i], s_end[i + 1])
        tooth = 0.045 * (1 - np.abs(2 * ((u * 23.0 + 0.3 * np.sin(u * 61)) % 1.0) - 1)) + 0.012 * np.sin(u * 140)
        side = np.minimum(S_hang_col[i], S_hang_col[i + 1]) >= end - 1e-6       # columns that stop at the floor
        return np.where(side, s < end - 0.012 - tooth, s < end - 0.004)

    mesh = sheet_mesh(G, T_CLOTH, keep=keep, tris=3400)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))
    pos, tris, nrm, side = mesh

    # Per-vertex helpers in the rest pose (functions get left-side positions only for mirrored
    # pieces; the cape is one piece, so these are true positions).
    def arc_info(p):
        """(phi, s) of each vertex: nearest grid point."""
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return phi[i], sv[j], part[i, j], i

    EA = edge_arc(G)

    def facing(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return (EA[i, j] < 0.07) & (part[i, j] == 0)

    def cape_col(p, n, sd):
        ph, s, pt, i = arc_info(p)
        outer = sd >= 0
        dust = smoothstep(0.30, 0.02, p[:, 1])
        out_c = mix(CAPE, DUST, 0.85 * dust) * (0.94 + 0.08 * noise3(p, 9, 3))[:, None]
        lin = mix(OXB, OXB_CREASE, 0.25 + 0.25 * noise3(p, 6, 2))
        # tufting on the lining's top 0.35 m: dots on an 8 cm diamond lattice
        a, b = (p[:, 0] + p[:, 1]) / 0.08, (p[:, 0] - p[:, 1]) / 0.08
        dot = np.exp(-(((a - np.round(a)) ** 2 + (b - np.round(b)) ** 2) / 0.035))
        lin = mix(lin, OXB_CREASE, 0.7 * dot * smoothstep(0.44, 0.46, p[:, 1]))
        lin = mix(lin, OXB_CREASE, 0.4 * dot * smoothstep(0.46, 0.44, p[:, 1]) * (pt == 0))
        fac = facing(p)
        c = np.where(outer[:, None], np.where(fac[:, None], OXB_BRIGHT, out_c), lin)
        return np.where((pt == 2)[:, None], np.where(outer[:, None], OXB_BRIGHT * 0.93, OXB_BRIGHT), c)

    def cape_pat(p, n, sd):
        ph, s, pt, i = arc_info(p)
        fac = facing(p)
        return np.where((sd < 0) | fac | (pt == 2), "lining", "cape")

    def cape_alpha(p, n, sd):
        return smoothstep(0.45, 0.0, p[:, 1]) * 0.9 + 0.1

    def cape_skin(p):
        ph, s, pt, i = arc_info(p)
        yoke = smoothstep(0.70, 0.76, p[:, 1]) * (pt == 0)
        tr = np.where(pt > 0, 1.0, smoothstep(0.10, 0.012, p[:, 1]) * (np.abs(ph) < TRAIN_HALF + 6)) * (1 - yoke)
        curl = (pt == 2) * smoothstep(0.0, 0.6, (s - (S_hang_col[i] + TRAIN_LEN)) / 0.05)
        tr_only = tr * (1 - curl)
        side_w = np.clip(1 - yoke - tr, 0, 1)
        left = smoothstep(-0.10, 0.10, p[:, 0]) * side_w
        right = (1 - smoothstep(-0.10, 0.10, p[:, 0])) * side_w
        full = np.zeros((len(p), rig.n))
        for b, w in (("Spine2", yoke), ("CapeL", left), ("CapeR", right), ("Train", tr_only), ("TrainCurl", curl)):
            full[:, rig.i[b]] += w
        full /= np.maximum(full.sum(1, keepdims=True), 1e-9)
        return top4(full)

    def cape_clamp(p, n, sd):
        return p[:, 1] < 0.07

    ch.add_mesh("cape", mesh, cape_col, cape_skin, pattern=cape_pat, alpha=cape_alpha, clamp=cape_clamp)


# ---- the scallop collar ---------------------------------------------------------------------------
COLLAR_PIVOT = np.array([0.0, 0.76, -0.12])
LEAN = rot([1, 0, 0], -25)        # leaning back


def collar_grid(nu=40, nv=26):
    """Mid-surface of the collar (before and after the wilted scroll), plus (u, v) per point."""
    u = np.linspace(0, 1, nu)
    v = np.linspace(0, 1, nv)
    U, Vv = np.meshgrid(u, v, indexing="ij")
    ph = np.radians((U * 2 - 1) * 70)                      # -70 (his right) .. +70 degrees round the back
    scallop = 0.028 * np.abs(np.sin((U - 0.5) * 3 * np.pi + np.pi / 2)) ** 0.7
    H = 0.315 + scallop                                   # unleaned height (three shallow scallops along the top)
    h = Vv * H
    flare = h / 0.32
    rx = 0.232 + 0.118 * flare ** 1.15
    rz = 0.145 + 0.065 * flare ** 1.15                    # the back clears the head when it claps forward
    # the rolled rim: the top 5 cm turn outward
    roll = 0.012 * smoothstep(H - 0.05, H, h) ** 2
    P = np.stack([(rx + roll) * np.sin(ph), 0.76 + h, -(rz + roll) * np.cos(ph)], -1)
    P = (P - COLLAR_PIVOT) @ LEAN.T + COLLAR_PIVOT
    # hand-made: a little wobble
    P = P + 0.004 * np.sin(U * 17 + Vv * 3)[..., None] * np.array([0, 0, 1.0])
    return P, U, Vv, H


def wilt(P, U, Vv):
    """His right top corner (u near 0) wilts forward and rolls into a scroll."""
    w = smoothstep(0.2, 0.0, U)                           # how much of the corner
    v0 = 0.62 + 0.22 * (1 - w)                            # the fold line (diagonal)
    t = np.clip(Vv - v0, 0, None) / (1 - v0 + 1e-6)       # 0..1 beyond the fold
    P2 = P.copy()
    nu, nv = P.shape[:2]
    for i in range(nu):
        if w[i, 0] < 0.02:
            continue
        j0 = int(np.searchsorted(Vv[i], v0[i, 0]))
        if j0 >= nv - 1:
            continue
        base = P[i, j0]
        tang = normalize(P[i, j0] - P[i, max(j0 - 1, 0)])
        fwd = normalize(np.array([0.25, -0.1, 1.0]))      # flops forward (toward his face), a little inward
        fwd = normalize(fwd - tang * (fwd @ tang))
        L = np.linalg.norm(np.diff(P[i, j0:], axis=0), axis=1)
        s = np.concatenate([[0], np.cumsum(L)])
        R0 = 0.045
        for j in range(j0, nv):
            a = s[j - j0] / R0 * w[i, 0]                   # rolling angle
            r = R0 * (1 - 0.35 * min(a / (2 * np.pi), 1))
            q = base + tang * r * np.sin(a) + fwd * r * (1 - np.cos(a))
            P2[i, j] = P[i, j] * (1 - w[i, 0]) + q * w[i, 0] if a > 0 else P[i, j]
    return P2


def add_collar(ch, rig):
    P, U, Vv, H = collar_grid()
    P = wilt(P, U, Vv)
    keep = lambda u, v: np.ones_like(u, bool)
    mesh = sheet_mesh(P, T_CLOTH, keep=keep, tris=1300)
    pos = mesh[0]
    from scipy.spatial import cKDTree
    tree = cKDTree(P.reshape(-1, 3))
    nu, nv = P.shape[:2]

    def uv(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return U[i, j], Vv[i, j], H[i, j]

    def col(p, n, sd):
        u, v, h = uv(p)
        rim = v * h > h - 0.05                             # the 5 cm facing rolled over the outer rim
        out = CAPE * (0.95 + 0.07 * noise3(p, 10, 5))[:, None]
        red = OXB_BRIGHT * (0.92 + 0.08 * smoothstep(0.0, 1.0, v))[:, None]
        return np.where(((sd > 0) | rim | (sd == 0))[:, None], red, out)

    def skin(p):
        u, v, h = uv(p)
        w = smoothstep(0.2, 0.0, u)
        v0 = 0.62 + 0.22 * (1 - w)
        t = smoothstep(v0, v0 + 0.12, v) * smoothstep(0.02, 0.2, w)
        base = smoothstep(0.06, 0.0, v * h)                # the bottom 6 cm stays sewn to the cape's yoke
        full = np.zeros((len(p), rig.n))
        full[:, rig.i["Spine2"]] = base
        full[:, rig.i["Collar"]] = (1 - t) * (1 - base)
        full[:, rig.i["CollarScroll"]] = t * (1 - base)
        return top4(full)
    ch.add_mesh("collar", mesh, col, skin, pattern="velvet")
    return P, U, Vv


def scroll_pivot():
    """Where the wilted corner's fold starts (for the CollarScroll bone)."""
    P, U, Vv, H = collar_grid()
    i = 2
    j = int(np.searchsorted(Vv[i], 0.62 + 0.22 * (1 - smoothstep(0.2, 0.0, U[i, 0]))))
    return P[i, j]


def add_chain(ch):
    """Two 3.5 cm brass rosettes at the collarbones and five chunky links between, vanishing under the jowls."""
    ros = [np.array([0.112 * s, 0.738, 0.142]) for s in (1, -1)]

    def rosette(p):
        d = np.full(len(p), 1.0)
        for c in ros:
            R = rot([1, 0, 0], -35)
            d = np.minimum(d, ell(p, c, [0.0175, 0.0175, 0.007], R=R) + 0.0015 * np.sin(np.arctan2(p[:, 1] - c[1], p[:, 0] - c[0]) * 8))
            d = np.minimum(d, sphere(p, c + R @ np.array([0, 0, 0.006]), 0.006))
        return d
    ch.add("rosettes", rosette, [-0.14, 0.71, 0.11], [0.14, 0.77, 0.17], 0.0016, BRASS, "Spine2", mat="metal", tris=200)
    links = []
    for k in range(5):
        t = (k + 0.5) / 5
        x = 0.112 * (1 - 2 * t)
        c = np.array([x, 0.738 - 0.02 * np.sin(np.pi * t), 0.142 + 0.03 * np.sin(np.pi * t)])
        ang = np.linspace(0, 2 * np.pi, 7)
        ax = np.array([1.0, 0, 0])
        up = np.array([0, 1.0, 0]) if k % 2 == 0 else normalize(np.array([0, 0.3, 1.0]))
        ring = [c + ax * 0.011 * np.cos(a) + up * 0.007 * np.sin(a) for a in ang]
        links.append(tube_mesh(np.array(ring), 0.0028, seg=5))
    ch.add_mesh("chain", join_meshes(links), BRASS, "Spine2", mat="metal")
