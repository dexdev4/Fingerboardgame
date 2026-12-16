"""Pomp's head (bible 3.2, Head and face): a risen dumpling with cheek bulges sagging into jowls,
two proud glass domes in raw beet-pink rims under fleshy lid-brows, a snub nose, a drooping
mouth line with one long fang, a hidden hinge (the Jaw) that opens on a ring of twelve teeth
round a dark void, bat-leaf ears (the left one notched) and a boot-polish cap of hair."""

import numpy as np

from sculpt import (ell, sweep, join_meshes, mix, noise3, normalize, rot, sheet_mesh, smax, smin, smoothstep, sphere,
                    tube_mesh)
from characters._pomp_mesh import add_field_mesh
from characters._pomp_common import (BOOT, CREASE, DOUGH, FANG, FLUSH, IVORY, POLISH, STAIN, VOID, eye, pupil)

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


CHEEKS = [(np.array([0.098 * s, 0.868, 0.118]), np.array([0.074, 0.05, 0.07])) for s in (1, -1)]
JOWLS = [(np.array([0.122 * s, 0.808, 0.072]), np.array([0.083, 0.056, 0.092]), rot([0, 0, 1], 12 * s)) for s in (1, -1)]
DIMPLES = [np.array([0.099 * s, 0.834, 0.173]) for s in (1, -1)]     # on the skin at the mouth's corners


# The hinge's split at the sides: a cone through O_JAW (just in front of and below the hinge, inside
# the mouth's void), so it crosses the skin squarely. SEAM gives its elevation (degrees, seen from
# O_JAW) per azimuth (degrees from the front): from the mouth corners under the cheek bulges, over
# the top of the jowls, then down behind them to under the head.
O_JAW = np.array([0.0, 0.86, 0.02])
SEAM = [(0, -6.0), (30, -10.0), (34, -11.0), (42, -10.5), (52, -8.5), (62, -6.0), (72, -4.0), (84, -3.0), (93, -4.0),
        (100, -7.0), (106, -13.0), (111, -23.0), (116, -38.0), (121, -58.0), (128, -80.0), (180, -88.0)]
_SA, _SE = np.array([s[0] for s in SEAM], float), np.array([s[1] for s in SEAM], float)


def side_seam(p):
    """Signed distance (about metres) from the side seam's cone, negative below it."""
    q = p - O_JAW
    hor = np.hypot(q[:, 0], q[:, 2])
    az = np.degrees(np.arctan2(np.abs(q[:, 0]), q[:, 2]))
    el = np.degrees(np.arctan2(q[:, 1], hor))
    es = np.interp(az, _SA, _SE)
    slope = np.interp(az, (_SA[1:] + _SA[:-1]) / 2, np.diff(_SE) / np.diff(_SA))
    return np.radians(el - es) * np.linalg.norm(q, axis=1) / np.sqrt(1 + slope ** 2), az


def jaw_region(p):
    """Negative inside the Jaw's part of the head (bible costume row 1: the jowls and the lower lip
    on Jaw). In front the split is the mouth line between the dimples; from the corners it follows
    the fold under the cheek bulges (the cheeks stay on Head), over the jowls and down behind
    them, so it lies in a natural crease and on the silhouette, never across the face. Behind the
    hinge (y 0.87, z -0.04) everything stays on Head."""
    y, z = p[:, 1], p[:, 2]
    side, az = side_seam(p)
    d = mix1(y - mouth_y(p), side, smoothstep(26, 38, az))
    zb = -0.055 - np.maximum(0.87 - y, 0) * 0.25
    d = np.maximum(d, zb - z)
    return np.maximum(d, y - 0.885)


def mix1(a, b, t):
    return a + (b - a) * t


MOUTH_C, MOUTH_R = np.array([0.0, 0.843, 0.058]), np.array([0.083, 0.04, 0.094])


def mouth_cavity(p):
    return ell(p, MOUTH_C, MOUTH_R)


def seam_groove(p):
    """The closed mouth: a thin hand-wobbled groove (2-3 mm) along the mouth line between the dimples."""
    on_line = smoothstep(0.104, 0.092, np.abs(p[:, 0]))
    return np.exp(-((p[:, 1] - mouth_y(p)) / 0.0019) ** 2) * smoothstep(0.08, 0.14, p[:, 2]) * on_line


def side_fold(p):
    """The soft fold where the cheeks sag into the jowls (and behind the jowls): the side seam lies in it."""
    side, az = side_seam(p)
    return np.exp(-(side / 0.0042) ** 2) * smoothstep(30, 44, az) * smoothstep(126, 110, az)


def dimples(p):
    return sum(np.exp(-(np.linalg.norm(p - c, axis=1) / 0.011) ** 2) for c in DIMPLES)


def skull(p):
    """The whole head's outer surface (before the split into Head and Jaw)."""
    d = ell(p, HC, CR)
    for (cc, cr), (jc, jr, jR) in zip(CHEEKS, JOWLS):
        d = smin(d, ell(p, cc, cr), 0.035)                        # cheek bulges (lower than the eyes)
        d = smin(d, ell(p, jc, jr, R=jR), 0.04)                   # jowls
    d = smin(d, ell(p, [0, 0.812, 0.06], [0.13, 0.058, 0.128]), 0.04)                                     # the chinless lower face
    d = smin(d, ell(p, [0, 0.826, 0.17], [0.07, 0.013, 0.025]), 0.012)                                  # the lower lip's pout
    d = smin(d, ell(p, [0, 0.79, 0.148], [0.078, 0.02, 0.035]), 0.02)                                     # the chin roll
    d = d + 0.0032 * seam_groove(p) + 0.0035 * side_fold(p)
    d = d + 0.0028 * dimples(p)                                                                          # soft dimples, no pits
    # Eye seats: a shallow dish round each dome so the rims sit in the face.
    for s in (1, -1):
        apex, a, C, r, base = eye(s)
        Rd = ((base + 0.0125) ** 2 + 0.004 ** 2) / 0.008
        d = smax(d, -sphere(p, apex - a * 0.014 + a * (Rd - 0.004), Rd), 0.01)
    return d + 0.0007 * noise3(p, 30, 21)


def head_col(pos, nrm):
    """Dough skin; lilac-grey only in the mouth line and the dimples; the void inside the mouth and
    on the hinge's hidden faces."""
    s = skull(pos)
    inner = smoothstep(-0.0035, -0.007, s)
    crease = np.clip(0.9 * seam_groove(pos) + 0.6 * dimples(pos), 0, 1)
    c = mix(DOUGH, CREASE, crease)
    c = c * (0.97 + 0.03 * noise3(pos, 25, 3))[:, None]
    return mix(c, VOID, inner)


def add_head(ch, rig):
    J = rig.J
    lo, hi = HC - [0.24, 0.19, 0.2], HC + [0.24, 0.17, 0.22]

    # ---- 1. Head (upper) and Jaw (lower): one surface split along the hinge, hollowed by the void --
    def upper(p):
        return smax(smax(skull(p), -jaw_region(p), 0.001), -mouth_cavity(p), 0.004)

    def lower(p):
        return smax(smax(skull(p), jaw_region(p), 0.001), -mouth_cavity(p), 0.004)

    def jaw_col(pos, nrm):
        c = head_col(pos, nrm)
        f0 = np.array([-0.047, 0.84, 0.19])                     # the fang's lip shadow on the lower lip
        sh = np.exp(-(np.linalg.norm((pos - f0) * [1, 0.7, 1.5], axis=1) / 0.014) ** 2)
        return mix(c, VOID, 0.8 * sh)
    ch.add("head", upper, lo, hi, 0.002, head_col, "Head", tris=2600, inside=mouth_cavity)
    ch.add("jaw", lower, lo, [hi[0], 0.9, hi[2]], 0.002, jaw_col, "Jaw", tris=820, inside=mouth_cavity)

    # ---- 2. eyes: proud gloss domes in beet-pink lid rims; glowing pinprick pupils ---------------
    for s, tag in ((1, "L"), (-1, "R")):
        apex, a, C, r, base = eye(s)
        B = apex - a * 0.014
        add_field_mesh(ch, f"eye{tag}", lambda p, C=C, r=r, B=B, a=a: smax(sphere(p, C, r), -((p - B) @ a) - 0.007, 0.002),
                       B - 0.06, B + 0.06, 0.0022, IVORY, "Head", 400, mat="gloss", ao=0.25)
        # The raw lid rim, 1.3 cm: pink next to the dome, deepening to beet stain at its outer edge
        # (two rings, so the step between them is crisp at any size). Dome to stain is the
        # strongest value step on the face (rule 5).
        ch.add(f"rim{tag}", rim_field(B, a, base + 0.0022, 0.0046, 0.0042), B - 0.07, B + 0.07, 0.0015, FLUSH, "Head", tris=170)
        ch.add(f"rimout{tag}", rim_field(B - a * 0.0009, a, base + 0.0088, 0.0048, 0.0037), B - 0.07, B + 0.07, 0.0015,
               _rim_out_col(B, a, base), "Head", tris=170)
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
        teeth.append(tube_mesh(np.array([q - [0, 0.004, 0], (q + tip) / 2, tip]), [0.0062, 0.0045, 0.0004], seg=5))
    ch.add_mesh("teeth", join_meshes(teeth), FANG, "Jaw", mat="gloss")

    # ---- bat-leaf ears, cupped forward, flushed tips; the left one notched -----------------------
    for s in (1, -1):
        add_ear(ch, s)

    # ---- boot-polish hair -------------------------------------------------------------------------
    add_hair(ch)


def _rim_out_col(B, a, base):
    """Beet stain, a little deeper toward the ring's outer edge."""
    return lambda pos, nrm: mix(STAIN, STAIN * 0.8, smoothstep(base + 0.009, base + 0.0135, np.linalg.norm(np.cross(pos - B, a), axis=1)))


def rim_field(B, a, rad, ra, rb):
    """A flattened ring lying on the face round a dome's base (radius rad, half-width ra across
    the face, half-thickness rb)."""
    up = normalize(np.array([0, 1.0, 0]) - a * a[1])
    sd = np.cross(up, a)
    t = np.linspace(0, 2 * np.pi, 120)
    P = B[None] - a * 0.002 + (np.cos(t)[:, None] * sd + np.sin(t)[:, None] * up) * rad
    P = np.vstack([P, P[1:4]])
    radial = normalize(P - B[None] + a * 0.002)
    return sweep(P, radial, ra, rb)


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
    ch.add(f"brow{tag}", brow, box_lo, box_hi, 0.0016, POLISH, f"LidBrow_{tag}", mat="gloss", tris=110)


def add_ear(ch, s):
    """A bat-leaf ear, 8.5 cm, rooted on the dough just in front of the sideburn and cupped forward,
    its broad flat leaf turned toward the side so it reads in profile against the polish; flushed
    tip. The left one (s = +1) has a smooth U bitten out of its outer edge (the second fang)."""
    root = head_surface(normalize(np.array([[0.96 * s, -0.02, 0.3]])))[0] - np.array([0.012 * s, 0, 0])
    along = normalize(np.array([0.5 * s, 0.84, -0.2]))
    face = np.array([0.9 * s, 0.0, 0.5])                       # the leaf faces out and forward
    fwd = normalize(face - along * (face @ along))
    across = normalize(np.cross(along, fwd)) * s               # +u toward the back edge
    nu, nv = 21, 30
    uu, vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
    L = 0.085
    w = 1.3 * 0.026 * (1 - vv) ** 0.75 * (1 + 1.3 * vv) * (0.55 + 0.45 * smoothstep(0, 0.22, vv))
    if s > 0:   # the notch: a smooth 1.5 cm U in the back edge, two thirds up
        bite = 0.58 * np.sqrt(np.clip(1 - ((vv - 0.6) / 0.09) ** 2, 0, 1))
        w = w * np.where(uu > 0, 1 - bite * smoothstep(0.0, 0.5, uu), 1.0)
    cup = 0.006 * (1 - vv) ** 0.5 * uu ** 2                    # a shallow cup, flatter than before
    G = (root[None, None] + along[None, None] * (vv * L)[..., None] + across[None, None] * (uu * w)[..., None]
         + fwd[None, None] * (cup - 0.003 + 0.004 * vv ** 2)[..., None]
         - fwd[None, None] * (0.003 * np.sin(vv * 9) * uu)[..., None])
    G = G - np.array([s, 0, 0])[None, None] * (0.02 * (1 - smoothstep(0.0, 0.25, vv)))[..., None]   # the root sinks into the head
    if s < 0:
        G = G[::-1]

    def col(pos, nrm, side):
        v = np.clip(((pos - root) @ along) / L, 0, 1)
        c = mix(DOUGH, FLUSH, smoothstep(0.6, 0.92, v))
        return mix(c, mix(CREASE, FLUSH, 0.3), 0.3 * (side > 0) * smoothstep(0.15, 0.45, v) * smoothstep(0.85, 0.6, v))
    ch.add_mesh(f"ear{'L' if s > 0 else 'R'}", sheet_mesh(G, 0.009, tris=320), col, "Head")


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
    return hair


def comb_angle(P):
    """The comb's lines on the cap: the angle round the head's front-back axis (0 on top, + toward
    his left). Lines of one angle run from the brow straight back over the crown (slicked back)."""
    q = P - HC
    return np.arctan2(q[:, 0] - 0.012, q[:, 1])


def add_hair(ch):
    """Boot polish, not hair: a cap 4 mm thick laid on the skull (azimuthal map round the crown).
    The cap itself is a soft warm boot-black, with the comb's broad sheen streaks painted on;
    the gloss lives in a few thin combed ridges, so the polish shines in narrow streaks instead of
    one big highlight (the cap must not read as a helmet or the darkest-lightest pair on the head)."""
    f = normalize(np.array([0.0, 0.62, -0.78]))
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

    def col(pos, nrm, side):
        th = comb_angle(pos)
        streak = smoothstep(0.55, 1.0, np.cos(th * 9.0 + 0.6 * np.sin(pos[:, 2] * 18))) * smoothstep(0.0, 0.03, pos[:, 1] - 0.95)
        c = POLISH * (0.94 + 0.08 * noise3(pos, 30, 17))[:, None]
        return mix(c, POLISH * 1.75, 0.45 * streak)
    ch.add_mesh("hair", sheet_mesh(G, 0.004, keep=keep, tris=780), col, "Head")
    add_comb_ridges(ch, inside, P.reshape(n, n, 3), N.reshape(n, n, 3))
    add_smear(ch)


def add_comb_ridges(ch, inside, P, N):
    """Thin gloss ridges left by the comb, lying on the cap from the brow back over the crown:
    each catches a narrow streak of light. Uneven spacing (he combs by touch), more on his right."""
    angles = [-1.22, -0.86, -0.52, -0.22, 0.10, 0.46, 0.88]
    tubes = []
    for k, th in enumerate(angles):
        th = th + 0.04 * np.sin(k * 2.7)
        ph = np.linspace(0.15, 2.9, 60)
        d = np.stack([np.sin(ph) * np.sin(th), np.sin(ph) * np.cos(th), np.cos(ph)], 1)
        S = head_surface(d)
        ok = hairline(S)
        Sk = S[ok]
        if len(Sk) < 8:
            continue
        L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Sk, axis=0), axis=1))])
        sel = (L > 0.012) & (L < L[-1] - 0.015)
        Sk = Sk[sel]
        idx = np.linspace(0, len(Sk) - 1, 7).round().astype(int)
        Sk = Sk[idx]
        Nk = normalize(np.stack([skull(Sk + e) - skull(Sk - e) for e in np.eye(3) * 0.001], 1))
        Q = Sk + Nk * 0.0048 + np.cross(Nk, [0, 0, 1.0]) * 0.0015 * np.sin(np.arange(len(Sk)) * 1.3 + k)[:, None]
        r = 0.0016 * np.sin(np.linspace(0.15, np.pi - 0.15, len(Q))) ** 0.5
        tubes.append(tube_mesh(Q, r, seg=3))
    ch.add_mesh("hair_comb", join_meshes(tubes), POLISH * 1.25, "Head", mat="gloss")


def add_smear(ch):
    """One thumbprint smear of polish on his forehead, toward his right (he paints by touch): a
    small oval decal dragged out into a tail, laid 1 mm off the skin, thinning to the skin's
    colour at its edges."""
    c = np.array([-0.05, 1.035])
    nu, nv = 7, 5
    uu, vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(-1, 1, nv), indexing="ij")
    uu, vv = uu * np.sqrt(1 - vv ** 2 / 2), vv * np.sqrt(1 - uu ** 2 / 2)     # the square grid onto a disc
    drag = np.clip(uu, 0, 1) ** 2                                  # the tail, dragged toward his left and up
    xs = c[0] + uu * 0.017 + drag * 0.009
    ys = c[1] + vv * 0.0115 * (1 - 0.45 * drag) + drag * 0.005 + 0.0015 * np.sin(uu * 3 + vv)
    D = np.stack([xs, ys, np.full_like(xs, 0.2)], -1).reshape(-1, 3) - HC
    P = head_surface(normalize(D))
    e = 0.001
    N = normalize(np.stack([skull(P + d) - skull(P - d) for d in np.eye(3) * e], 1))
    G = (P + N * 0.0011).reshape(nu, nv, 3)
    keep = None

    def col(pos, nrm, side):
        q = pos - np.array([c[0] + 0.002, c[1], 0])
        r = np.hypot(q[:, 0] / 0.019, q[:, 1] / 0.012)
        return mix(POLISH, DOUGH * 0.85, 0.5 * smoothstep(0.5, 1.1, r))
    ch.add_mesh("hair_smear", sheet_mesh(G, 0.001), col, "Head")
