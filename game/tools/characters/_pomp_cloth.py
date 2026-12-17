"""Pomp's opera cape (cut for a 2.05 m man: yoke, back and side panels to the floor, a 0.40 train
rolled into a red-lined curl, red facings down the front edges, a ragged dust-faded hem) and his
scallop collar (leaning back 25 degrees, flaring like a shell, red inside and on the rolled rim,
the right top corner wilted into a scroll); the cape chain. Bible 3.2 rows 12-14."""

import numpy as np

from sculpt import ell, join_meshes, mix, noise3, normalize, rot, sheet_mesh, smoothstep, sphere, tube_mesh, top4
from characters._pomp_common import BRASS, CAPE, DUST, OXB, OXB_BRIGHT, OXB_CREASE, STITCH, VERDIGRIS, VOID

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


# The cape's sections, top to floor: y, back z, edge x, edge z (the front edge's path). Above the
# belly's equator (0.47) the cape hugs the ball's back 1.5 cm off the coat, so the beetroot's rear
# curve is the profile's back outline; below it the cloth falls almost straight down (clear of
# the legs in a stride) and only near the floor sweeps back into the train. The front edges stay
# behind the ball's outline seen from the front (ball 0.29 wide each side at the equator, edges
# 0.26), so from the front the ball, not a trapezoid, is the outline.
SECTIONS = [
    (0.765, -0.135, 0.245, -0.100),
    (0.72, -0.165, 0.272, -0.105),
    (0.66, -0.228, 0.288, -0.110),
    (0.60, -0.270, 0.282, -0.115),
    (0.53, -0.298, 0.266, -0.118),
    (0.47, -0.308, 0.256, -0.120),
    (0.40, -0.308, 0.240, -0.118),
    (0.30, -0.305, 0.216, -0.112),
    (0.20, -0.310, 0.208, -0.106),
    (0.12, -0.326, 0.211, -0.100),
    (0.05, -0.362, 0.216, -0.095),
    (0.0, -0.418, 0.222, -0.090),
]


def section_power(y):
    """The section's squareness: a half-ellipse round the ball (2), boxier below it (3.2), so the
    narrower skirt still keeps its back clear of the legs."""
    return 2.0 + 1.2 * smoothstep(0.45, 0.30, y)


TRAIN_HALF = 52.0        # degrees either side of the back centre that run on into the train
TRAIN_Z = -0.418         # the back hem on the floor line (the Train bone's pivot)
TRAIN_END = -0.665       # every train column runs back to here before the curl, so the curl's
                         # roll axis (the TrainCurl bone) is a straight line along X
CURL_R = 0.058           # the curl: about 0.12 across
CURL_TURN = 1.25 * 2 * np.pi
CURL_LEN = CURL_R * CURL_TURN * 0.72
FACING = 0.07            # the front edges turned back with the lining out


def _hang_sections():
    ys = np.linspace(SECTIONS[0][0], 0.0, 200)
    return ys, np.array([_interp(y, SECTIONS) for y in ys])            # (200, 3): back z, edge x, edge z


def train_floor(x0, d, L):
    """A point of the train lying on the floor, d along it from the hem (L long): converging toward
    the curl, with three shallow drag ripples running along it and its outer edges lifted a little."""
    f = np.clip(d / L, 0, 1)
    x = x0 * (1 - 0.38 * f)
    bump = np.sin(np.pi * f) ** 0.7
    rip = sum(0.011 * np.exp(-((x - xk * (1 - 0.38 * f)) / 0.028) ** 2) for xk in (-0.13, 0.015, 0.14))
    edge = 0.014 * smoothstep(0.2, 0.31, np.abs(x0)) * smoothstep(0.0, 0.25, f)
    return x, FLOOR + rip * bump + edge


def cape_grid(nu=46, nv=86):
    """The cape's mid-surface G[u, v] and per-grid-point data: phi (deg, 0 at the back, + toward
    his left), s (metres down the cloth), each column's end s and curl start s, and the part
    (0 hanging, 1 on the floor, 2 the curl)."""
    phi = np.linspace(-90, 90, nu)
    ys, sec = _hang_sections()

    pw = 2.0 / section_power(ys)

    def hang(ph):
        a = np.radians(ph)
        x = sec[:, 1] * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** pw
        z = sec[:, 2] - (sec[:, 2] - sec[:, 0]) * np.abs(np.cos(a)) ** pw
        y = np.maximum(ys, FLOOR)                       # the hanging part ends at the floor (mid-surface at FLOOR)
        P = np.stack([x, y, z], 1)
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        return P, s

    cols = [hang(p) for p in phi]
    lens = np.array([(P[-1, 2] - TRAIN_END) if abs(ph) < TRAIN_HALF else 0.0 for ph, (P, s) in zip(phi, cols)])
    s_hang = np.array([s[-1] for P, s in cols])
    s_curl = s_hang + lens
    s_end = np.where(lens > 0, s_curl + CURL_LEN, s_hang)
    S_max = s_end.max()
    sv = np.linspace(0, S_max, nv)
    G = np.zeros((nu, nv, 3))
    part = np.zeros((nu, nv), int)
    for i, (P, s) in enumerate(cols):
        base, L = P[-1], max(lens[i], 1e-6)
        for j, sj in enumerate(sv):
            if sj <= s[-1]:
                G[i, j] = [np.interp(sj, s, P[:, k]) for k in range(3)]
                continue
            d = sj - s[-1]
            if d <= L:
                x, y = train_floor(base[0], d, L)
                G[i, j] = [x, y, base[2] - (base[2] - TRAIN_END) * d / L]
                part[i, j] = 1
            else:
                a = (d - L) / (CURL_R * 0.72)            # angle round the curl (its radius shrinks)
                r = CURL_R * (1 - 0.28 * a / CURL_TURN)
                c = np.array([0, FLOOR + CURL_R, TRAIN_END])
                x0, _ = train_floor(base[0], L, L)
                G[i, j] = [x0 * (1 - 0.04 * a / CURL_TURN), c[1] - r * np.cos(a), c[2] - r * np.sin(a)]
                part[i, j] = 2
    U, Vv = np.meshgrid(np.linspace(0, 1, nu), sv / S_max, indexing="ij")
    fold = 0.012 * np.sin(np.radians(phi)[:, None] * 7 + 0.6) * smoothstep(0.25, 0.7, Vv) * (part == 0)
    radial = np.stack([np.sin(np.radians(phi))[:, None] * np.ones((1, nv)), np.zeros((nu, nv)), -np.cos(np.radians(phi))[:, None] * np.ones((1, nv))], -1)
    G = G + radial * fold[..., None]
    # Rule 4: the long front edges are not ruled lines. Each kinks partway down (his right
    # forward about 5 degrees below 0.32, his left back about 4 below 0.42) and wanders a little.
    edge_w = smoothstep(58, 86, np.abs(phi))[:, None] * (part == 0)
    y = G[..., 1]
    right = (phi < 0)[:, None]
    dz = np.where(right, 0.028 * np.clip((0.32 - y) / 0.32, 0, 1), -0.026 * np.clip((0.42 - y) / 0.42, 0, 1))
    dz = dz + 0.006 * np.sin(y * 13 + np.where(right, 0.4, 2.1))
    G[..., 2] += edge_w * dz
    return G, phi, sv, s_end, s_hang, s_curl, part, S_max


def grid_normals(G):
    return normalize(np.cross(np.gradient(G, axis=0), np.gradient(G, axis=1)))


def _row_point(G, N, sv, edge, s, a):
    """The cape's mid-surface point and normal at arc length s down the edge's column and arc a
    in along the row from that front edge (edge 0: his right, -1: his left)."""
    j = int(np.clip(np.searchsorted(sv, s), 1, len(sv) - 1))
    f = np.clip((s - sv[j - 1]) / (sv[j] - sv[j - 1]), 0, 1)
    out_p, out_n = [], []
    for jj in (j - 1, j):
        R = G[::1 if edge == 0 else -1, jj]
        Nr = N[::1 if edge == 0 else -1, jj]
        arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=1))])
        out_p.append(np.array([np.interp(a, arc, R[:, m]) for m in range(3)]))
        out_n.append(np.array([np.interp(a, arc, Nr[:, m]) for m in range(3)]))
    return out_p[0] * (1 - f) + out_p[1] * f, normalize(out_n[0] * (1 - f) + out_n[1] * f)


def facing_width(s, edge):
    """The facing is turned back by hand: 7 cm, wandering 1-2 cm along the edge."""
    ph = 0.3 if edge == 0 else 1.9
    return FACING + 0.008 * np.sin(s * 7.5 + ph) + 0.004 * np.sin(s * 19 + 2 * ph)


def facing_strip(G, part, sv, s_from, s_to, edge, K=2, lift=0.0018, t=0.0026, extra=0.0, slant_top=0.0, slant_bot=0.0, step=0.032):
    """A red facing turned back along one front edge, as a thin sheet lying on the cape's outer
    face from s_from to s_to down the edge (its ends cut on a slant across the strip if asked):
    its inner boundary is a real mesh edge, so the colour change is crisp at any distance."""
    N = grid_normals(G)
    n_rows = max(int(np.ceil((s_to - s_from) / step)), 2) + 1
    S = np.zeros((K + 1, n_rows, 3))
    for k in range(K + 1):
        f = k / K
        s0, s1 = s_from + slant_top * f, s_to + slant_bot * f
        for jj, sj in enumerate(np.linspace(s0, s1, n_rows)):
            w = facing_width(sj, edge) + extra
            p, n = _row_point(G, N, sv, edge, sj, w * f)
            S[k, jj] = p + n * (T_CLOTH / 2 + lift + t / 2)
    if edge != 0:
        S = S[::-1]
    return sheet_mesh(S, t)


def join_stitches(G, sv, edge, s_join, slant, extra, lift):
    """Fat pale stitches across the facing's crooked join (6 mm thread, 20 mm dashes)."""
    N = grid_normals(G)
    ds = []
    for k, f in enumerate((0.18, 0.5, 0.82)):
        sj = s_join + slant * f
        w = facing_width(sj, edge) + extra
        a, _ = _row_point(G, N, sv, edge, sj + 0.004, w * f - 0.010)
        b, _ = _row_point(G, N, sv, edge, sj - 0.006, w * f + 0.010)
        m, n = _row_point(G, N, sv, edge, sj - 0.001, w * f)
        off = T_CLOTH / 2 + lift + 0.004
        ds.append(tube_mesh(np.array([a + n * off, m + n * (off + 0.001), b + n * off]), [0.0026, 0.003, 0.0026], seg=4))
    return join_meshes(ds)


def add_darn(ch, G, sv, phi, skin):
    """One darn on his right side panel, behind the leg: fat pale thread woven by hand over a moth
    hole, a little crooked, the runs of uneven length and spacing."""
    from scipy.ndimage import map_coordinates
    N = grid_normals(G)
    i0 = float(np.interp(-68.0, phi, np.arange(len(phi))))
    col = G[int(round(i0))]
    m = int(np.argmax(col[:, 1] <= FLOOR + 1e-4)) or len(col)          # the hanging part only
    j0 = float(np.interp(-0.27, -col[:m, 1], np.arange(m)))

    def at(u, v, lift):
        """The cape's outer face u metres round and v metres down from the darn's centre."""
        c = np.array([[i0 + u / du], [j0 + v / dv]])
        p = np.array([map_coordinates(G[..., k], c, order=1)[0] for k in range(3)])
        n = normalize(np.array([map_coordinates(N[..., k], c, order=1)[0] for k in range(3)]))
        return p + n * (T_CLOTH / 2 + lift)
    du = dv = 1.0
    c0 = np.array([[i0], [j0]])
    p0 = np.array([map_coordinates(G[..., k], c0, order=1)[0] for k in range(3)])
    du = np.linalg.norm(np.array([map_coordinates(G[..., k], c0 + [[1], [0]], order=1)[0] for k in range(3)]) - p0)
    dv = np.linalg.norm(np.array([map_coordinates(G[..., k], c0 + [[0], [1]], order=1)[0] for k in range(3)]) - p0)
    tw = np.radians(-11)
    rot2 = lambda u, v: (u * np.cos(tw) - v * np.sin(tw), u * np.sin(tw) + v * np.cos(tw))
    # the hole under it: a ragged dark disc
    th = np.linspace(0, 2 * np.pi, 10)
    rr = np.array([0.04, 1.0])                                         # (no degenerate centre row)
    hole = np.array([[at(*rot2(r * (0.021 + 0.004 * np.sin(t * 3)) * np.cos(t), r * (0.017 + 0.003 * np.cos(t * 2)) * np.sin(t)), 0.0012)
                      for t in th] for r in rr])
    ch.add_mesh("cape_darnhole", sheet_mesh(hole, 0.0012)[:3], VOID * 0.9, skin, clamp=lambda pos: pos[:, 1] < 0.07)
    threads = []
    rng = [(-0.024, 0.9), (-0.011, 1.05), (0.003, 0.95), (0.016, 1.1), (0.028, 0.8)]
    for k, (f, ln) in enumerate(rng):
        for across in (True, False):
            pts = []
            for g in np.linspace(-1, 1, 4):
                u, v = (g * 0.033 * ln, f) if across else (f * 1.15, g * 0.028 * ln)
                u, v = rot2(u + 0.002 * np.sin(k * 5 + g * 3), v + 0.002 * np.cos(k * 3 + g * 4))
                over = (across == ((k + int(g * 1.5 + 2)) % 2 == 0))
                pts.append(at(u, v, 0.0034 + 0.0012 * over))
            threads.append(tube_mesh(np.array(pts), 0.0026, seg=3))
    ch.add_mesh("cape_darn", join_meshes(threads), lambda pos, nrm: STITCH * (0.86 + 0.1 * noise3(pos, 60, 3))[:, None], skin,
                pattern="rope", clamp=lambda pos: pos[:, 1] < 0.07)


def add_cape(ch, rig):
    G, phi, sv, s_end, s_hang, s_curl, part, S_max = cape_grid()
    nu, nv = G.shape[:2]
    in_train = s_end > s_hang + 1e-6

    # Ragged zigzag hem on the sides: cells kept down to the column's end, minus zigzag teeth. No
    # teeth next to the train (they would cut a slit you can see the lining through) nor at the
    # front edges (the facing runs down to a clean hem there).
    def keep(u, v):
        i = np.clip(np.round(u * (nu - 1) - 0.5).astype(int), 0, nu - 2)
        s = v * S_max
        end = np.minimum(s_end[i], s_end[i + 1])
        side = ~(in_train[i] & in_train[i + 1])
        ph = np.abs(phi[i] + phi[i + 1]) / 2
        taper = smoothstep(TRAIN_HALF + 2, TRAIN_HALF + 12, ph) * smoothstep(90, 78, ph)
        tooth = (0.045 * (1 - np.abs(2 * ((u * 23.0 + 0.3 * np.sin(u * 61)) % 1.0) - 1)) + 0.012 * np.sin(u * 140)) * taper
        return np.where(side, s < end - 0.004 - (0.008 + tooth) * taper, s < end - 0.004)

    mesh = sheet_mesh(G, T_CLOTH, keep=keep, tris=2780)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))
    EA = edge_arc(G)

    def arc_info(p):
        """(phi, s, part, column) of each vertex: nearest grid point."""
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return phi[i], sv[j], part[i, j], i, j

    def facing(p):
        ph, s, pt, i, j = arc_info(p)
        return (EA[i, j] < FACING - 0.016) & (pt == 0)

    def cape_col(p, n, sd):
        ph, s, pt, i, j = arc_info(p)
        outer = sd >= 0
        dust = smoothstep(0.30, 0.02, p[:, 1]) * np.where(pt == 0, 0.85, 0.3)        # the train stays cape-dark on top
        out_c = mix(CAPE, DUST, dust) * (0.94 + 0.08 * noise3(p, 9, 3))[:, None]
        lin = mix(OXB, OXB_CREASE, 0.25 + 0.25 * noise3(p, 6, 2))
        # tufting on the lining's top 0.35 m: dimple shadows on an 8 cm diamond lattice, then
        # painted occlusion dots below
        a, b = (p[:, 0] + p[:, 1]) / 0.08, (p[:, 0] - p[:, 1]) / 0.08
        dot = np.exp(-(((a - np.round(a)) ** 2 + (b - np.round(b)) ** 2) / 0.035))
        lin = mix(lin, OXB_CREASE, 0.8 * dot * smoothstep(0.40, 0.42, p[:, 1]))
        lin = mix(lin, OXB_CREASE, 0.4 * dot * smoothstep(0.42, 0.40, p[:, 1]) * (pt == 0))
        fac = facing(p)
        c = np.where(outer[:, None], np.where(fac[:, None], OXB_BRIGHT, out_c), lin)
        return np.where((pt == 2)[:, None], np.where(outer[:, None], OXB_BRIGHT * 0.93, OXB_BRIGHT), c)

    def cape_pat(p, n, sd):
        ph, s, pt, i, j = arc_info(p)
        return np.where((sd < 0) | facing(p) | (pt == 2), "lining", "cape")

    def cape_alpha(p, n, sd):
        ph, s, pt, i, j = arc_info(p)
        w = smoothstep(0.45, 0.0, p[:, 1]) * 0.9 + 0.1
        return np.where(pt == 0, w, 0.22)                         # few holes on the train's upward face

    def cape_skin(p):
        ph, s, pt, i, j = arc_info(p)
        z = p[:, 2]
        yoke = smoothstep(0.70, 0.76, p[:, 1]) * (pt == 0)
        behind = smoothstep(TRAIN_Z + 0.14, TRAIN_Z + 0.02, z)      # only behind the Train's pivot rides the Train
        tr = np.where(pt > 0, 1.0, smoothstep(0.10, 0.012, p[:, 1]) * (np.abs(ph) < TRAIN_HALF + 6)) * (1 - yoke)
        tr = np.where(pt == 2, 1.0, tr * behind)
        curl = (pt == 2) * smoothstep(0.0, 0.6, (s - s_curl[i]) / 0.05)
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

    # The facings: crisp red strips down both front edges, on the outer face, turned back by hand:
    # their width wanders, and on his right (the camera side) the facing was pieced from two lengths,
    # the lower one a little wider and sewn over the upper on a crooked slant with fat pale stitches.
    fcol = lambda pos, nrm: OXB_BRIGHT * (0.95 + 0.06 * noise3(pos, 12, 4))[:, None]
    fclamp = lambda pos: pos[:, 1] < 0.07
    e = nu - 1
    ch.add_mesh("cape_facingL", facing_strip(G, part, sv, 0.0, s_end[e] - 0.012, -1), fcol, cape_skin, pattern="lining", clamp=fclamp)
    S_JOIN, SLANT, EXTRA = 0.50, 0.045, 0.011
    up = facing_strip(G, part, sv, 0.0, S_JOIN + 0.006, 0, slant_bot=SLANT)
    low = facing_strip(G, part, sv, S_JOIN - 0.008, s_end[0] - 0.012, 0, lift=0.0030, extra=EXTRA, slant_top=SLANT)
    ch.add_mesh("cape_facingR", join_meshes([up[:3], low[:3]]), fcol, cape_skin, pattern="lining", clamp=fclamp)
    ch.add_mesh("cape_facing_stitch", join_stitches(G, sv, 0, S_JOIN - 0.008, SLANT, EXTRA, 0.0030), STITCH, cape_skin)
    add_darn(ch, G, sv, phi, cape_skin)


# ---- the scallop collar ---------------------------------------------------------------------------
COLLAR_PIVOT = np.array([0.0, 0.76, -0.12])
LEAN = rot([1, 0, 0], -25)        # leaning back


def collar_grid(nu=56, nv=50):
    """Mid-surface of the collar (before the wilted scroll), plus (u, v) per point."""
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


# The wilted corner: his right top corner has folded over along a diagonal line, from his right
# edge at FOLD_V of the height up to the top edge at WILT_U of the width, and rolled outward into a
# tightening scroll (radius ROLL_R0 shrinking by ROLL_PITCH a turn), so the red inside shows on the
# outside of the roll: a red curl about 7 cm across hanging forward along the fold.
WILT_U = 0.34
FOLD_V = 0.47
ROLL_R0, ROLL_PITCH = 0.030, 0.015
FACING_C = 0.05                                           # the red facing over the outer rim


def _chart(P):
    """Developed coordinates per grid point: arc length along the row from his right edge (a) and
    along the column from the base (h)."""
    a = np.vstack([np.zeros((1, P.shape[1])), np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2), 0)])
    h = np.hstack([np.zeros((P.shape[0], 1)), np.cumsum(np.linalg.norm(np.diff(P, axis=1), axis=2), 1)])
    return a, h


def _spiral():
    th = np.linspace(0, 14, 4000)
    r = np.maximum(ROLL_R0 - ROLL_PITCH * th / (2 * np.pi), 0.006)
    s = np.concatenate([[0], np.cumsum((r[1:] + r[:-1]) / 2 * np.diff(th))])
    return th, r, s


def wilt(P):
    """Roll the corner beyond the fold. Returns the new grid, the distance past the fold per point
    (negative on the flat part), the fold's two 3D ends and the 3D frames used."""
    from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator
    nu, nv = P.shape[:2]
    a, h = _chart(P)
    iB = int(round(WILT_U * (nu - 1)))
    A = np.array([0.0, FOLD_V * h[0, -1]])
    B = np.array([a[iB, -1], h[iB, -1]])
    e = (B - A) / np.linalg.norm(B - A)
    perp = np.array([-e[1], e[0]])                         # into the corner
    X = np.stack([a, h], -1).reshape(-1, 2)
    d = (X - A) @ perp
    Nin = normalize(np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1))).reshape(-1, 3)   # toward the head
    vals = np.hstack([P.reshape(-1, 3), Nin])
    lin, near = LinearNDInterpolator(X, vals), NearestNDInterpolator(X, vals)

    def at(Y):
        out = lin(Y)
        bad = np.isnan(out[:, 0])
        if bad.any():
            out[bad] = near(Y[bad])
        return out[:, :3], normalize(out[:, 3:])
    th, r, s = _spiral()
    P2 = P.reshape(-1, 3).copy()
    m = d > 0
    if m.any():
        tpar = np.clip((X[m] - A) @ e, 0.003, np.linalg.norm(B - A) - 0.003)
        F = A + tpar[:, None] * e
        Pf, Nf = at(F)
        Pb, _ = at(F - perp * 0.006)
        T = normalize(Pf - Pb)
        No = -Nf
        T = normalize(T - No * np.sum(T * No, 1, keepdims=True))
        ang = np.interp(d[m], s, th)
        rr = np.interp(ang, th, r)
        P2[m] = Pf + No * ROLL_R0 + (-No * np.cos(ang)[:, None] + T * np.sin(ang)[:, None]) * rr[:, None]
    ends = at(np.array([A + e * 0.003, B - e * 0.003]))[0]
    mid_p, mid_n = at(((A + B) / 2)[None])
    mid_b, _ = at(((A + B) / 2 - perp * 0.006)[None])
    mid_t = normalize(mid_p - mid_b)[0]
    return P2.reshape(P.shape), d.reshape(nu, nv), ends, (mid_p[0], -mid_n[0], mid_t)


def collar_facing(P, D, H, K=2, lift=0.0016, t=0.0026):
    """The red facing rolled over the outer rim: a thin strip FACING_C deep lying on the collar's
    outer face along the top edge, so its lower boundary is a real mesh edge (crisp at any
    distance). It stops where the corner rolls into the scroll."""
    N = normalize(np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1)))
    cols = [i for i in range(P.shape[0]) if D[i, -1] < -0.004]
    cols = cols[::2] + ([cols[-1]] if (len(cols) - 1) % 2 else [])
    S = np.zeros((len(cols), K + 1, 3))
    for ii, i in enumerate(cols):
        C, Nc = P[i, ::-1], N[i, ::-1]                     # top down
        arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
        for k, ak in enumerate(np.linspace(0.002, FACING_C, K + 1)):
            p = np.array([np.interp(ak, arc, C[:, m]) for m in range(3)])
            n = normalize(np.array([np.interp(ak, arc, Nc[:, m]) for m in range(3)]))
            S[ii, k] = p - n * (T_CLOTH / 2 + lift + t / 2)
    return sheet_mesh(S, t)


def add_collar(ch, rig):
    P0, U, Vv, H = collar_grid()
    P, D, _, _ = wilt(P0)
    a, h = _chart(P0)
    top = h[:, -1:] - h                                    # distance below the top edge (developed)
    mesh = sheet_mesh(P, T_CLOTH, tris=1080)
    from scipy.spatial import cKDTree
    tree = cKDTree(P.reshape(-1, 3))
    nu, nv = P.shape[:2]

    def at(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return U[i, j], h[i, j], top[i, j], D[i, j]

    def col(p, n, sd):
        u, v, tp, d = at(p)
        v = v / 0.34
        rim = tp < FACING_C - 0.006                        # under the facing strip (and inside the scroll)
        out = CAPE * (0.95 + 0.07 * noise3(p, 10, 5))[:, None]
        red = OXB_BRIGHT * (0.92 + 0.08 * smoothstep(0.0, 1.0, v))[:, None]
        return np.where(((sd > 0) | rim | (sd == 0))[:, None], red, out)

    def skin(p):
        u, hd, tp, d = at(p)
        t = smoothstep(0.0, 0.035, d)                      # the scroll rides CollarScroll past the fold
        base = smoothstep(0.06, 0.0, hd)                   # the bottom 6 cm stays sewn to the cape's yoke
        full = np.zeros((len(p), rig.n))
        full[:, rig.i["Spine2"]] = base
        full[:, rig.i["Collar"]] = (1 - t) * (1 - base)
        full[:, rig.i["CollarScroll"]] = t * (1 - base)
        return top4(full)
    ch.add_mesh("collar", mesh, col, skin, pattern="velvet")
    strip = collar_facing(P, D, H)
    ch.add_mesh("collar_facing", strip, lambda pos, nrm: OXB_BRIGHT * (0.95 + 0.06 * noise3(pos, 12, 4))[:, None],
                skin, pattern="velvet")
    return P, U, Vv


def scroll_axis():
    """The CollarScroll bone: its pivot at the middle of the fold, the fold's direction (the axis to
    flick the scroll up about) and a tail pointing into the roll."""
    P0, U, Vv, H = collar_grid()
    _, _, ends, (mid, n_out, t_in) = wilt(P0)
    axis = normalize(ends[1] - ends[0])
    return mid, axis, n_out * ROLL_R0 + t_in * 0.03


def scroll_pivot():
    return scroll_axis()[0]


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
    def rosette_col(pos, nrm):
        """Brass, with verdigris in the dips between the eight lobes and round the edge."""
        g = np.zeros(len(pos))
        for c in ros:
            q = pos - c
            ang = np.arctan2(q[:, 1], q[:, 0])
            near = np.linalg.norm(q, axis=1) < 0.03
            rr = np.hypot(q[:, 0], q[:, 1])
            v = smoothstep(-0.2, -0.8, np.sin(ang * 8)) * smoothstep(0.008, 0.013, rr) + smoothstep(0.0155, 0.018, rr)
            g = np.where(near, np.clip(v, 0, 1), g)
        return mix(BRASS, VERDIGRIS, 0.8 * g)
    ch.add("rosettes", rosette, [-0.14, 0.71, 0.11], [0.14, 0.77, 0.17], 0.0016, rosette_col, "Spine2", mat="metal", tris=200)
    links = []
    for k in range(5):
        t = (k + 0.5) / 5
        x = 0.112 * (1 - 2 * t)
        c = np.array([x, 0.738 - 0.02 * np.sin(np.pi * t), 0.142 + 0.03 * np.sin(np.pi * t)])
        ang = np.linspace(0, 2 * np.pi, 7)
        ax = np.array([1.0, 0, 0])
        up = np.array([0, 1.0, 0]) if k % 2 == 0 else normalize(np.array([0, 0.3, 1.0]))
        ring = [c + ax * 0.011 * np.cos(a) + up * 0.007 * np.sin(a) for a in ang]
        links.append(tube_mesh(np.array(ring), 0.0028, seg=4))
    ch.add_mesh("chain", join_meshes(links), BRASS, "Spine2", mat="metal")
