"""Pomp's head (bible 3.2, Head and face): a risen dumpling with cheek bulges sagging into jowls,
two proud glass domes in raw beet-pink rims under fleshy lid-brows, a snub nose, a drooping
mouth line with one long fang, a hidden hinge (the Jaw) that opens on a ring of twelve teeth
round a dark void, bat-leaf ears (the left one notched) and a boot-polish cap of hair."""

import numpy as np

from sculpt import (ell, sweep, join_meshes, mix, noise3, normalize, rot, sheet_mesh, smax, smin, smoothstep, sphere,
                    tube_mesh)
from characters._pomp_common import (BOOT, CREASE, DOUGH, FANG, FLUSH, IVORY, VOID, eye, pupil)

HC = np.array([0.0, 0.925, 0.025])          # the cranium's centre
CR = np.array([0.162, 0.155, 0.17])         # its radii: temples 0.32 wide, crown at 1.08


def mouth_y(p):
    """The mouth line: y 0.84, hand-wobbled, drooping at both corners into dimples; inside the
    head it rises toward the hinge (y 0.87, z -0.04)."""
    x, z = p[:, 0], p[:, 2]
    ax = np.abs(x)
    y = 0.842 + 0.0025 * np.sin(x * 47 + 1.3) + 0.0015 * np.sin(x * 113)
    y = y - 0.017 * smoothstep(0.035, 0.1, ax) ** 1.5
    return y + 0.026 * smoothstep(0.10, -0.05, z)


def marionette(y):
    """Half-width of the Jaw's drawer: from the mouth corners straight down the creases beside the
    jowls to the chin fold."""
    return 0.103 - 0.018 * smoothstep(0.835, 0.76, y)


def jaw_region(p):
    """Negative inside the Jaw's part of the head: the lower lip and the chin roll between the
    jowls, below the mouth line and in front of the hinge. The jowls stay on Head."""
    zb = -0.055 - np.maximum(0.87 - p[:, 1], 0) * 0.25
    return np.maximum(np.maximum(p[:, 1] - mouth_y(p), np.abs(p[:, 0]) - marionette(p[:, 1])), zb - p[:, 2])


MOUTH_C, MOUTH_R = np.array([0.0, 0.843, 0.058]), np.array([0.083, 0.04, 0.094])


def mouth_cavity(p):
    return ell(p, MOUTH_C, MOUTH_R)


def seam_groove(p):
    """A crease pressed in along the hinge's seam on the face (the mouth line and the marionette creases)."""
    on_line = smoothstep(0.106, 0.09, np.abs(p[:, 0]))                  # only the mouth line, not the drawer's sides
    return np.exp(-((p[:, 1] - mouth_y(p)) / 0.0036) ** 2) * smoothstep(0.08, 0.14, p[:, 2]) * on_line


def skull(p):
    """The whole head's outer surface (before the split into Head and Jaw)."""
    d = ell(p, HC, CR)
    for s in (1, -1):
        d = smin(d, ell(p, [0.098 * s, 0.868, 0.118], [0.074, 0.05, 0.07]), 0.035)                        # cheek bulges (lower than the eyes)
        d = smin(d, ell(p, [0.122 * s, 0.808, 0.072], [0.083, 0.056, 0.092], R=rot([0, 0, 1], 12 * s)), 0.04)   # jowls
    d = smin(d, ell(p, [0, 0.812, 0.06], [0.13, 0.058, 0.128]), 0.04)                                     # the chinless lower face
    d = smin(d, ell(p, [0, 0.826, 0.17], [0.07, 0.013, 0.025]), 0.012)                                  # the lower lip's pout
    d = smin(d, ell(p, [0, 0.79, 0.148], [0.078, 0.02, 0.035]), 0.02)                                     # the chin roll
    d = d + 0.005 * seam_groove(p)
    for s in (1, -1):                                                                                    # dimples
        d = smax(d, -sphere(p, [0.101 * s, 0.833, 0.168], 0.009), 0.006)
    # Eye seats: a shallow dish round each dome so the rims sit in the face.
    for s in (1, -1):
        apex, a, C, r, base = eye(s)
        Rd = ((base + 0.008) ** 2 + 0.004 ** 2) / 0.008
        d = smax(d, -sphere(p, apex - a * 0.014 + a * (Rd - 0.004), Rd), 0.01)
    return d + 0.0007 * noise3(p, 30, 21)


def head_col(pos, nrm):
    """Dough skin, lilac-grey in the creases, the void inside the mouth."""
    s = skull(pos)
    inner = smoothstep(-0.0035, -0.007, s)
    groove = seam_groove(pos)
    n = normalize(nrm)
    concave = smoothstep(0.0, -0.006, skull(pos + n * 0.014) - 0.014)      # creases: something solid close above
    c = mix(DOUGH, CREASE, np.clip(groove * 0.95 + 0.75 * concave + 0.3 * smoothstep(0.785, 0.758, pos[:, 1]), 0, 1))
    c = c * (0.97 + 0.03 * noise3(pos, 25, 3))[:, None]
    return mix(c, VOID, inner)


def add_head(ch, rig):
    J = rig.J
    lo, hi = HC - [0.24, 0.19, 0.2], HC + [0.24, 0.17, 0.22]

    # ---- 1. Head (upper) and Jaw (lower): one surface split along the hinge, hollowed by the void --
    def upper(p):
        return smax(smax(skull(p), -jaw_region(p), 0.0015), -mouth_cavity(p), 0.004)

    def lower(p):
        return smax(smax(skull(p), jaw_region(p), 0.0015), -mouth_cavity(p), 0.004)

    def jaw_col(pos, nrm):
        c = head_col(pos, nrm)
        f0 = np.array([-0.047, 0.84, 0.19])                     # the fang's lip shadow on the lower lip
        sh = np.exp(-(np.linalg.norm((pos - f0) * [1, 0.7, 1.5], axis=1) / 0.014) ** 2)
        return mix(c, VOID, 0.8 * sh)
    ch.add("head", upper, lo, hi, 0.0024, head_col, "Head", tris=1800, inside=mouth_cavity)
    ch.add("jaw", lower, lo, [hi[0], 0.9, hi[2]], 0.0026, jaw_col, "Jaw", tris=560, inside=mouth_cavity)

    # ---- 2. eyes: proud gloss domes in beet-pink lid rims; glowing pinprick pupils ---------------
    for s, tag in ((1, "L"), (-1, "R")):
        apex, a, C, r, base = eye(s)
        B = apex - a * 0.014
        ch.add(f"eye{tag}", lambda p, C=C, r=r, B=B, a=a: smax(sphere(p, C, r), -((p - B) @ a) - 0.007, 0.002),
               B - 0.06, B + 0.06, 0.0028, IVORY, "Head", mat="gloss", tris=300, ao=0.25)
        ch.add(f"rim{tag}", rim_field(B, a, base), B - 0.07, B + 0.07, 0.0016, FLUSH, "Head", tris=170)
        up = normalize(np.array([0, 1.0, 0]) - a * a[1])
        P0, n = pupil(s)
        ch.add_mesh(f"pupil{tag}", tube_mesh(np.array([P0 - n * 0.0004, P0 + n * 0.0009]), 0.0035, seg=10), BOOT,
                    f"Pupil_{tag}", mat="glow", glow="pupils", ao=0)
        add_lid(ch, s, tag, apex, a, C, r, up)

    # ---- nose: a small upturned bat-snub pad, two round nostril pits, flushed ------------------
    nc = np.array([0.0, 0.886, 0.208])
    Rn = rot([1, 0, 0], -28)

    def nose(p):
        d = ell(p, nc, [0.018, 0.012, 0.014], R=Rn)
        d = smin(d, ell(p, nc + [0, 0.012, -0.012], [0.012, 0.014, 0.01], R=Rn), 0.008)
        for s in (1, -1):
            d = smax(d, -sphere(p, nc + Rn @ np.array([0.0075 * s, -0.002, 0.012]), 0.0042), 0.002)
        return d
    nostrils = lambda p: np.minimum(sphere(p, nc + Rn @ np.array([0.0075, -0.002, 0.012]), 0.0048),
                                    sphere(p, nc + Rn @ np.array([-0.0075, -0.002, 0.012]), 0.0048))
    ch.add("nose", nose, nc - 0.04, nc + 0.04, 0.0014, lambda pos, nrm: mix(FLUSH, DOUGH, smoothstep(0.0, 0.025, nc[2] - pos[:, 2]) * 0.6),
           "Head", tris=200, inside=nostrils)

    # ---- the fang (upper right canine, 5 cm, 2 cm base) and the filed stub on the left ----------
    f_root = np.array([-0.047, 0.85, 0.187])
    fang = [f_root, f_root + [-0.001, -0.017, 0.010], f_root + [0.001, -0.034, 0.016], f_root + [0.004, -0.049, 0.014]]
    stub = [np.array([0.047, 0.85, 0.181]), np.array([0.047, 0.840, 0.186]), np.array([0.047, 0.836, 0.187])]
    m = join_meshes([tube_mesh(np.array(fang), [0.0095, 0.0075, 0.0045, 0.0005], seg=8),
                     tube_mesh(np.array(stub), [0.007, 0.0065, 0.0058], seg=8)])
    ch.add_mesh("fang", m, FANG, "Head", mat="gloss")

    # ---- the ring of twelve long teeth on the jaw rim (hidden until the jaw passes 40 degrees) ---
    teeth = []
    for k in range(12):
        t = 2 * np.pi * (k + 0.5) / 12
        q = np.array([0.072 * np.sin(t), 0.0, MOUTH_C[2] + 0.083 * np.cos(t)])
        q[1] = mouth_y(q[None])[0] - 0.006
        inward = normalize(np.array([-q[0], 0, MOUTH_C[2] - q[2]]))
        ln = 0.026 + 0.003 * ((k * 5) % 3) / 2
        tip = q + np.array([0, ln, 0]) + inward * 0.006
        teeth.append(tube_mesh(np.array([q - [0, 0.004, 0], (q + tip) / 2, tip]), [0.0062, 0.0045, 0.0004], seg=6))
    ch.add_mesh("teeth", join_meshes(teeth), FANG, "Jaw", mat="gloss")

    # ---- bat-leaf ears, cupped forward, flushed tips; the left one notched -----------------------
    for s in (1, -1):
        add_ear(ch, s)

    # ---- boot-polish hair -------------------------------------------------------------------------
    add_hair(ch)


def rim_field(B, a, base):
    """A raw lid rim 1 cm wide round a dome's base: a flattened ring lying on the face."""
    up = normalize(np.array([0, 1.0, 0]) - a * a[1])
    sd = np.cross(up, a)
    t = np.linspace(0, 2 * np.pi, 120)
    P = B[None] - a * 0.002 + (np.cos(t)[:, None] * sd + np.sin(t)[:, None] * up) * (base + 0.0035)
    P = np.vstack([P, P[1:4]])
    radial = normalize(P - B[None] + a * 0.002)
    return sweep(P, radial, 0.0062, 0.0042)


def add_lid(ch, s, tag, apex, a, C, r, up):
    """The fleshy hood over a dome: a band of a sphere 5 mm off the dome, pivoting on the dome's
    centre (LidBrow_*), with the boot-black brow along its top; inner end raised 14 degrees."""
    side = normalize(np.cross(up, a)) * s            # points away from the nose
    roll = rot(a, -14 * s)                           # inner end up
    U, S = roll @ up, roll @ side
    cap = np.arcsin(min((0.036 if s > 0 else 0.043) / r, 0.99))
    e0 = cap * 0.76                                  # the lid's lower edge: lifted, clear of the pupil
    e1 = np.radians(64)
    lift = 0.006 / r if s > 0 else 0.0               # the left brow sits 6 mm higher
    R0 = r + 0.005

    def angles(p):
        q = p - C
        rho = np.linalg.norm(q, axis=1)
        el = np.arctan2(q @ U, q @ a)
        az = np.arctan2(q @ S, q @ a)
        return rho, el, az

    def hood(p):
        rho, el, az = angles(p)
        th = 0.0065 * (1 - 0.35 * smoothstep(0, 0.9, np.abs(az)))
        d = np.abs(rho - R0 - th / 2) - th / 2
        d = smax(d, (e0 + 0.08 * np.abs(az) ** 2 - el) * R0, 0.003)
        d = smax(d, (el - e1) * R0, 0.003)
        d = smax(d, (np.abs(az) - (cap + 0.32)) * R0, 0.004)
        return d

    def brow(p):
        rho, el, az = angles(p)
        mid = e0 + 0.30 + lift + 0.05 * az * s
        d = np.abs(rho - R0 - 0.0075) - 0.003
        d = smax(d, np.abs(el - mid) * R0 - 0.0062 * (1 - 0.55 * smoothstep(0.1, 0.95, np.abs(az))), 0.002)
        d = smax(d, (np.abs(az) - (cap + 0.26)) * R0, 0.003)
        return d

    def hood_col(pos, nrm):
        rho, el, az = angles(pos)
        return mix(DOUGH, FLUSH, 0.45 * smoothstep(e0 + 0.12, e0, el))
    box_lo, box_hi = C - r - 0.03, C + r + 0.03
    ch.add(f"lid{tag}", hood, box_lo, box_hi, 0.0018, hood_col, f"LidBrow_{tag}", tris=170)
    ch.add(f"brow{tag}", brow, box_lo, box_hi, 0.0016, BOOT, f"LidBrow_{tag}", mat="gloss", tris=110)


def add_ear(ch, s):
    """A bat-leaf ear, 8.5 cm, cupped forward in front of the collar (left: s = +1, notched)."""
    root = np.array([0.172 * s, 0.94, 0.015])
    along = normalize(np.array([0.62 * s, 0.76, -0.12]))
    face = np.array([0.85 * s, 0.0, 0.75])                     # the cup faces forward and out, so the leaf reads in profile too
    fwd = normalize(face - along * (face @ along))
    across = normalize(np.cross(along, fwd)) * s
    nu, nv = 13, 22
    uu, vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
    L = 0.085
    w = 0.026 * (1 - vv) ** 0.8 * (1 + 1.3 * vv) * (0.6 + 0.4 * smoothstep(0, 0.25, vv))
    cup = 0.012 * (1 - vv) ** 0.5 * uu ** 2
    bend = 0.012 * vv ** 2
    G = (root[None, None] + along[None, None] * (vv * L)[..., None] + across[None, None] * (uu * w)[..., None]
         + fwd[None, None] * (cup - 0.006 + bend * 0.4)[..., None] - fwd[None, None] * (0.004 * np.sin(vv * 9) * uu)[..., None])
    G = G - np.array([s, 0, 0])[None, None] * (0.024 * (1 - smoothstep(0.0, 0.3, vv)))[..., None]   # the root sinks into the head
    if s < 0:
        G = G[::-1]

    def keep(u, v):
        ok = np.ones_like(u, bool)
        if s > 0:   # a 1.5 cm notch in the outer edge, two thirds up
            ok &= ~((u > 0.62) & (np.abs(v - 0.58) < 0.09 * (u - 0.55) / 0.45))
        return ok

    def col(pos, nrm, side):
        v = np.clip(((pos - root) @ along) / L, 0, 1)
        c = mix(DOUGH, FLUSH, smoothstep(0.62, 0.92, v))
        return mix(c, mix(CREASE, FLUSH, 0.3), 0.35 * (side > 0) * smoothstep(0.1, 0.4, v))
    ch.add_mesh(f"ear{'L' if s > 0 else 'R'}", sheet_mesh(G, 0.011, keep=keep, tris=280), col, "Head")


def head_surface(dirs):
    """Points on the skull's surface along rays from the cranium's centre (bisection)."""
    lo = np.zeros(len(dirs))
    hi = np.full(len(dirs), 0.3)
    for _ in range(30):
        mid = (lo + hi) / 2
        inside = skull(HC + dirs * mid[:, None]) < 0
        lo = np.where(inside, mid, lo)
        hi = np.where(inside, hi, mid)
    return HC + dirs * lo[:, None]


def hairline(P):
    """True where a skull surface point is under the polish: a razor widow's peak 1.2 cm toward
    his left, deep bays at the temples, sideburn points at the ear lobes; a thumbprint smear."""
    x, y, z = P[:, 0] - 0.012, P[:, 1], P[:, 2]
    az = np.degrees(np.abs(np.arctan2(x, z - 0.02)))
    knots = [(0, 1.014), (3, 1.024), (9, 1.046), (20, 1.058), (34, 1.066), (50, 1.04), (64, 0.99), (76, 0.955), (84, 0.915),
             (88, 0.89), (92, 0.93), (100, 0.93), (115, 0.88), (135, 0.85), (180, 0.84)]
    yh = np.interp(az, [k[0] for k in knots], [k[1] for k in knots])
    hair = y > yh
    smear = (((x + 0.062) / 0.016) ** 2 + ((y - 1.035) / 0.011) ** 2 < 1) & (z > 0)
    return hair | smear


def add_hair(ch):
    """A glossy black cap 4 mm thick, as a sheet laid on the skull (azimuthal map round the crown)."""
    f = normalize(np.array([0.0, 0.62, -0.78]))
    e1 = normalize(np.cross([1.0, 0, 0], f))
    e1 = normalize(np.cross(f, [1.0, 0, 0]))
    e2 = np.array([1.0, 0, 0])
    n = 64
    A, Bv = np.meshgrid(np.linspace(-2.55, 2.55, n), np.linspace(-2.55, 2.55, n), indexing="ij")
    rho = np.hypot(A, Bv)
    phi = np.arctan2(Bv, A)
    D = (np.cos(rho)[..., None] * f + np.sin(rho)[..., None] * (np.cos(phi)[..., None] * e1 + np.sin(phi)[..., None] * e2))
    P = head_surface(D.reshape(-1, 3))
    # normals by the field gradient, then 2 mm out (the sheet spans 0 to 4 mm off the skin)
    e = 0.001
    g = np.stack([skull(P + d) - skull(P - d) for d in np.eye(3) * e], 1)
    N = normalize(g)
    G = (P + N * 0.0022).reshape(n, n, 3)
    inside = hairline(P).reshape(n, n) & (rho < 2.5)

    def keep(u, v):
        i = np.clip(np.round(u * (n - 1) - 0.5).astype(int), 0, n - 2)
        j = np.clip(np.round(v * (n - 1) - 0.5).astype(int), 0, n - 2)
        return inside[i, j] & inside[i + 1, j] & inside[i, j + 1] & inside[i + 1, j + 1]
    ch.add_mesh("hair", sheet_mesh(G, 0.004, keep=keep, tris=700), BOOT, "Head", mat="gloss")
