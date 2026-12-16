"""Old Woolgather's frieze frock (bible 3.3 rows 5-11): the bodice drum-tight over the belly with
pull wrinkles and a woven darn, the side gussets, the stiff bell of a skirt (front V,
side slits, a notch and rip at the back for the tail, eleven ragged tongues, ticking inside the
hem), the burst sleeves, the cowl capelet, the hood bunched into a hump with four tears and a
saddle dip and its spiral point, the rolled fleece collar and the sack patch on his right hip."""

import numpy as np

from sculpt import (capsule, ell, join_meshes, mix, noise3, normalize, planar_u, rot, sd_round_cone, sheet_mesh, shell, smax, smin,
                    smoothstep, sphere, spline, sweep, tri_wave, tube_mesh)

from characters._woolgather_common import (BELLY_C, BELLY_R, BELT_BACK_Y, BELT_FRONT_Y, CHEST_C, CHEST_R, COWL, FLEECE, FLEECE_DK,
                                           HOOD_CURL, HUMP_C, HUMP_R, PEAT, SACK, SLATE, SOOT, TICK, UMBER, WORN, V, J, direct)

FROCK_T = 0.013
COWL_EDGE = 1.42                         # the cowl's ragged edge at the sides (4 cm higher front and back)
COLLAR_C = V(0, 1.812, 0.135)          # the fleece roll's centre, on the neck's axis
COLLAR_AX = normalize(V(0, 1, 0.48))     # tilted: lower in front, rising into the hood behind
COLLAR_R, COLLAR_TUBE = 0.178, 0.074

# ---- the body under the frock (never drawn above the belt: the frock is its outside) -----------


def torso_body(p):
    d = ell(p, CHEST_C, CHEST_R)
    d = smin(d, ell(p, BELLY_C, BELLY_R), 0.10)
    d = smin(d, ell(p, V(0, 0.98, -0.04), V(0.32, 0.20, 0.27)), 0.08)
    return d


def belt_y(phi):
    """The belt line's height round the body: 0.92 in front rising to 1.06 behind (phi 0 = front)."""
    return BELT_FRONT_Y + (BELT_BACK_Y - BELT_FRONT_Y) * (1 - np.cos(phi)) / 2


def ring_phi(p, zc=0.08):
    return np.arctan2(p[:, 0], p[:, 2] - zc)


# ---- the bodice -----------------------------------------------------------------------------------

# Four pull-wrinkle grooves fanning from each flank across the drum-tight belly: (start, end) in
# (angle from the front in degrees, height).
GROOVES = [((84, 1.40), (34, 1.30)), ((88, 1.30), (30, 1.17)), ((86, 1.20), (36, 1.06)), ((80, 1.11), (46, 0.99))]


def _belly_point(phi_deg, y, off=0.0):
    """A point on the frock's outside at angle phi (0 front, + his left) and height y."""
    a = np.radians(phi_deg)
    dirn = V(np.sin(a), 0, np.cos(a))
    # march out from the belly's axis until the body ends
    for r in np.linspace(0.05, 0.75, 141):
        q = V(0, y, BELLY_C[2]) + dirn * r
        if torso_body(q[None])[0] > 0:
            return q + dirn * (FROCK_T + off)
    return V(0, y, BELLY_C[2]) + dirn * 0.5


def groove_paths():
    paths = []
    for side in (1, -1):
        for k, ((a0, y0), (a1, y1)) in enumerate(GROOVES):
            pts = []
            for t in np.linspace(0, 1, 9):
                a = a0 + (a1 - a0) * t
                y = y0 + (y1 - y0) * t - 0.03 * np.sin(np.pi * t)
                pts.append(_belly_point(a * side, y, -0.004))
            paths.append(np.array(pts))
    return paths


def bodice_field():
    paths = groove_paths()
    segs = [(P[i], P[i + 1], 1 - i / (len(P) - 1)) for P in paths for i in range(len(P) - 1)]

    def f(p):
        D = torso_body(p)
        g = np.zeros(len(p))
        for a, b, w in segs:
            dist = capsule(p, a, b, 0.0)
            g = np.maximum(g, (0.35 + 0.65 * w) * np.exp(-(dist / 0.013) ** 2))
        D = D + 0.007 * g + 0.002 * noise3(p, 22, 31)
        d = shell(D - FROCK_T, FROCK_T - 0.001)
        phi = ring_phi(p)
        d = smax(d, (belt_y(phi) - 0.05) - p[:, 1], 0.004)        # tucked under the skirt's top below the belt
        d = smax(d, p[:, 1] - 1.84, 0.004)                         # the neck opening, under the collar
        return d
    return f


def gusset(pos, top=1.60, w0=0.025, w1=0.06, bottom=0.36):
    """1 inside the darker wedge let into each side seam (5 cm wide at the armpit, 12 at the hem)."""
    phi = ring_phi(pos)
    r = np.hypot(pos[:, 0], pos[:, 2] - 0.08)
    arc = r * np.abs(np.abs(phi) - np.pi / 2)
    w = w0 + (w1 - w0) * smoothstep(top, bottom, pos[:, 1])
    return (arc < w) & (pos[:, 1] < top)


def frock_colour(base):
    def f(pos, nrm, *rest):
        c = base * (0.92 + 0.10 * noise3(pos, 9, 17) + 0.04 * noise3(pos, 31, 5))[:, None]
        g = gusset(pos)
        c = np.where(g[:, None], PEAT * (0.95 + 0.08 * noise3(pos, 20, 2))[:, None], c)
        return c
    return f


_DARN = []
DARN_AT = (-17, 1.12)              # (degrees from the front, + his left; height): off-centre to his right


def darn_centre():
    if not _DARN:
        _DARN.append(_belly_point(DARN_AT[0], DARN_AT[1]))
    return _DARN[0]


def frock_wear(pos, nrm, *rest):
    """Threadbare wear W: the stretched belly front, the shoulders, toward the hem. Kept low round
    the darn (the newest wool on him), so no moth hole sits beside it like a navel."""
    belly = np.exp(-(((pos[:, 0] + 0.04) / 0.22) ** 2 + ((pos[:, 1] - 1.18) / 0.20) ** 2)) * smoothstep(0.25, 0.45, pos[:, 2])
    shoulders = smoothstep(1.62, 1.78, pos[:, 1])
    w = np.clip(0.10 + 0.80 * belly + 0.35 * shoulders + 0.08 * noise3(pos, 6, 4), 0, 1)
    near = smoothstep(0.17, 0.09, np.linalg.norm(pos - darn_centre(), axis=1))
    # and none on the belly's crown either, where a hole would read as a navel
    navel = np.exp(-(((pos[:, 0] - 0.04) / 0.11) ** 2 + ((pos[:, 1] - 1.08) / 0.11) ** 2)) * smoothstep(0.35, 0.50, pos[:, 2])
    return w * (1 - 0.85 * np.maximum(near, navel))


def inside_bodice(pos, nrm):
    """The frock's inner face (plain peat): the normal points back toward the body."""
    q = pos - V(0, pos[:, 1].mean() * 0 + 0, 0)
    radial = normalize(np.stack([q[:, 0], np.zeros(len(q)), q[:, 2] - 0.06], 1))
    return np.sum(nrm * radial, 1) < -0.2


def bodice_skin(rig, pos):
    belly = np.exp(-((pos[:, 0] / 0.30) ** 2 + ((pos[:, 1] - 1.12) / 0.22) ** 2)) * smoothstep(0.18, 0.42, pos[:, 2])
    rest = 1 - belly
    return direct(rig, pos, [("Hips", rest * smoothstep(1.06, 0.92, pos[:, 1])),
                             ("Spine", rest * smoothstep(0.92, 1.12, pos[:, 1]) * smoothstep(1.42, 1.24, pos[:, 1])),
                             ("Spine1", rest * smoothstep(1.22, 1.40, pos[:, 1]) * smoothstep(1.66, 1.48, pos[:, 1])),
                             ("Spine2", rest * smoothstep(1.46, 1.62, pos[:, 1])),
                             ("Belly", belly)])


def add_bodice(ch, rig):
    f = bodice_field()

    def skin(pos):
        return bodice_skin(rig, pos)

    def colour(pos, nrm):
        c = frock_colour(UMBER)(pos, nrm)
        return np.where(inside_bodice(pos, nrm)[:, None], PEAT, c)

    def pattern(pos, nrm):
        return np.where(inside_bodice(pos, nrm) | gusset(pos), "peat", "frock")
    ch.add("bodice", f, V(-0.48, 0.80, -0.42), V(0.48, 1.88, 0.62), 0.0055, colour, skin, pattern=pattern, alpha=frock_wear, tris=1300)


def add_darn(ch, rig):
    """One woven darn on the belly front, off-centre to his right: a crooked lozenge about 0.15 m a
    side (0.20 across its long diagonal) of five warp and five weft cords of worn tan, 9 mm thick,
    over and under each other at 3 cm, their ends uneven and two of them broken short: a mend,
    never a target or a spiral."""
    c = darn_centre()
    n = normalize(c - V(0, c[1], BELLY_C[2]))
    u = normalize(np.cross(V(0, 1, 0), n))
    v = np.cross(n, u)
    A = np.cos(np.radians(40)) * v + np.sin(np.radians(40)) * u          # warp: up and to his left
    B = np.cos(np.radians(-53)) * v + np.sin(np.radians(-53)) * u        # weft: up and to his right (crooked: 93 degrees)
    ks = np.arange(-2, 3)
    gap = 0.031
    rng = np.random.default_rng(31)
    ends = rng.uniform(-0.010, 0.012, (2, 5, 2))
    ends[0, 3, 1] = -0.050                                                # a warp cord broken short
    ends[1, 1, 0] = 0.045                                                 # a weft cord started late

    def settle(q, off):
        a = np.degrees(np.arctan2(q[0], q[2] - BELLY_C[2]))
        return _belly_point(a, q[1], off)
    cords = []
    for fam, (D, Q) in enumerate(((A, B), (B, A))):
        for i, k in enumerate(ks):
            s0, s1 = -2.5 * gap - ends[fam, i, 0], 2.5 * gap + ends[fam, i, 1]
            ss = np.r_[s0, ks[(ks * gap > s0) & (ks * gap < s1)] * gap, s1]
            pts = []
            for sv in ss:
                j = int(np.rint(sv / gap))
                over = ((i + j + fam) % 2 == 0) and abs(sv - j * gap) < 1e-6
                lift = 0.0060 if over else 0.0026
                bow = 0.003 * np.sin(k * 1.7 + sv * 40)                   # hand-laid, not ruled
                pts.append(settle(c + D * sv + Q * (k * gap + bow), lift))
            r = np.full(len(pts), 0.0047)
            r[0] = r[-1] = 0.004                                          # frayed ends
            cords.append((np.array(pts), r, fam))
    for fam in (0, 1):
        mesh = join_meshes([tube_mesh(P, np.maximum(r, 0.004), seg=4) for P, r, f in cords if f == fam])
        ch.add_mesh(f"darn{'AB'[fam]}", mesh, darn_colour(WORN * (1.0 if fam == 0 else 0.86), 5 + fam),   # warp and weft catch the light differently
                    ["Belly", "Spine"], pattern="rope")


def darn_colour(tone, seed):
    def colour(pos, nrm):
        return tone * (0.92 + 0.12 * noise3(pos, 70, seed))[:, None]
    return colour


# ---- the skirt: a stiff bell of cloth, as a two-sided sheet -------------------------------------

# Eleven ragged tongues: (angle from the front in degrees, + his left; half-width degrees; length m)
TONGUES = [(48, 12, 0.10), (74, 11, 0.15), (-44, 9, 0.09), (-63, 9, 0.19), (-81, 7, 0.12),
           (106, 10, 0.12), (131, 11, 0.18), (158, 13, 0.24), (-108, 10, 0.14), (-134, 11, 0.17), (-159, 12, 0.23)]
FRONT_TONGUE, REAR_TONGUE = 3, 9          # the right front and right rear tongues carry the bell clusters
V_APEX, V_HALF = 0.67, 0.29              # the front V: apex height, half-width at the hem
SLIT = 0.30                               # the side seams split this far up from the hem
TOP_RING = (0.083, 0.36, 0.393)           # (z centre, x radius, z radius) at the belt
HEM_RING = (0.05, 0.62, 0.63)
Y_LOW = 0.10


def hem_base(phi_deg):
    a = np.abs(phi_deg)
    return np.interp(a, [0, 36, 90, 150, 180], [0.52, 0.52, 0.37, 0.355, 0.37])


def hem_y(phi_deg):
    y = hem_base(phi_deg)
    drop = np.zeros_like(y)
    for c, w, L in TONGUES:
        t = np.abs(phi_deg - c) / w
        prof = np.clip(1 - t ** 1.7, 0, None) ** 0.75
        drop = np.maximum(drop, L * prof)
    rag = 0.012 * np.sin(np.radians(phi_deg) * 37 + 1.3) + 0.008 * np.sin(np.radians(phi_deg) * 83)
    return y - drop + rag


def skirt_point(phi, y):
    """The skirt's mid-surface at angle phi (radians) and height y: a stiff bell flaring from just
    below the rope to the hem, which is his widest and deepest point (1.24 m across, 1.14 m deep;
    the bible's 0.90 x 0.96 hem lost the bell to his shoulders). Its side and rear tongues kick out."""
    yt = belt_y(phi)
    yh = hem_base(np.degrees(phi))
    tau = np.clip((yt - y) / (yt - yh), 0, 1.6)
    tm = np.minimum(tau, 1)
    # flaring at once below the rope and swinging out toward the hem (a bell's lip); the tongues
    # below the hem line carry on more steeply
    bell = np.where(tau < 1, 0.5 * tm + 0.5 * tm ** 2, 1 + 0.4 * (tau - 1))
    zc = TOP_RING[0] + (HEM_RING[0] - TOP_RING[0]) * bell
    rx = TOP_RING[1] + (HEM_RING[1] - TOP_RING[1]) * bell
    rz = TOP_RING[2] + (HEM_RING[2] - TOP_RING[2]) * bell
    # the back sits a little fuller over the rump; the front panels flare forward ahead of the knees
    rz = rz + 0.02 * smoothstep(0.3, -0.8, np.cos(phi)) * tm + 0.05 * np.clip(np.cos(phi), 0, 1) ** 2 * bell
    # the side-seam and rear tongues kick out below the hem line
    side = smoothstep(0.35, 0.05, np.abs(np.cos(phi))) + smoothstep(-0.55, -0.85, np.cos(phi))
    kick = 0.035 * np.clip((tau - 0.92) / 0.4, 0, 1) * np.clip(side, 0, 1)
    wob = 0.010 * np.sin(phi * 9 + 0.7) * tm + 0.006 * np.sin(phi * 5 - y * 7)
    return np.stack([(rx + wob + kick) * np.sin(phi), y, zc + (rz + wob + kick) * np.cos(phi)], -1)


def skirt_grid(nu=150, nv=70):
    """The skirt's grid, u running round toward his RIGHT and v down, so the sheet's front face
    (dG/du x dG/dv) is the outside: side +1 outside, -1 inside."""
    phi = np.linspace(np.pi, -np.pi, nu)
    t = np.linspace(0, 1, nv)
    PH, T = np.meshgrid(phi, t, indexing="ij")
    top = belt_y(PH) + 0.035
    Y = top + (Y_LOW - top) * T
    G = skirt_point(PH, Y)
    return G, PH, Y


def skirt_open(phi, y):
    """True where the skirt has no cloth (cells): below the hem, the front V, the side slits, the
    notch and rip at the back."""
    deg = np.degrees(phi)
    x = skirt_point(phi, y)[..., 0]
    out = y < hem_y(deg)
    # the front V (an inverted V: apex at 0.67, 0.58 wide at the hem)
    front = np.abs(deg) < 60
    out |= front & (y < V_APEX) & (np.abs(x) < V_HALF * (V_APEX - y) / (V_APEX - 0.52))
    # side slits up from the hem, opening toward it
    for s in (1, -1):
        hs = hem_base(np.full_like(deg, 90.0))
        r = np.hypot(skirt_point(phi, y)[..., 0], skirt_point(phi, y)[..., 2] - 0.06)
        arc = r * np.abs(phi - s * np.pi / 2)
        w = 0.035 * np.clip((hs + SLIT - y) / SLIT, 0, 1.2)
        out |= (arc < w) & (y < hs + SLIT)
    # the back: a notch 0.22 wide x 0.20 tall round the tail root, then a rip 0.28 wide at the hem
    back = np.abs(deg) > 120
    top = belt_y(phi) + 0.04
    notch = (y > top - 0.20 - 0.11 * 0) & (np.abs(x) < 0.11 * np.sqrt(np.clip(1 - ((top - 0.20 - y).clip(0) / 0.06) ** 2, 0, 1)))
    notch = notch | ((y > top - 0.20) & (np.abs(x) < 0.11))
    rip_w = np.interp(y, [0.14, 0.86], [0.14, 0.04]) + 0.012 * np.sin(y * 60)
    out |= back & (notch | ((y < top - 0.18) & (np.abs(x) < rip_w)))
    return out


def add_skirt(ch, rig):
    G, PH, Y = skirt_grid()
    nu, nv = G.shape[:2]
    cPH, cY = (PH[:-1, :-1] + PH[1:, 1:]) / 2, (Y[:-1, :-1] + Y[1:, 1:]) / 2
    keep_mask = ~skirt_open(cPH, cY)
    mesh = sheet_mesh(G, FROCK_T, keep=lambda u, v: keep_mask.reshape(-1), tris=1840)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))

    def at(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return PH[i, j], Y[i, j]

    def above_hem(p):
        ph, y = at(p)
        return p[:, 1] - hem_y(np.degrees(ph))

    # side +1 is the outside (see skirt_grid), -1 the inside
    def lining(p, n, sd):
        # a 10 cm band of Valley ticking inside the hem, all the way round: it flashes when the
        # skirt flares or the front panels are hitched up
        return (sd < 0) & (above_hem(p) < 0.10)

    def colour(p, n, sd):
        c = frock_colour(UMBER)(p, n)
        c = mix(c, PEAT, 0.40 * smoothstep(0.55, 0.12, p[:, 1]))          # fading to peat toward the hem
        c = np.where((sd < 0)[:, None], PEAT * (0.9 + 0.1 * noise3(p, 12, 3))[:, None], c)
        return np.where(lining(p, n, sd)[:, None], TICK * 0.9, c)

    def pattern(p, n, sd):
        return np.where(lining(p, n, sd), "lining", np.where((sd < 0) | gusset(p), "peat", "frock"))

    def wear(p, n, sd):
        # worn in patches toward the hem and on the hem's edge, never all the way round
        return np.clip(0.15 + 0.38 * smoothstep(0.75, 0.30, p[:, 1]) + 0.25 * smoothstep(0.08, 0.0, above_hem(p))
                       + 0.12 * noise3(p, 7, 9), 0, 1)

    def skin(p):
        # no cloth on the legs (bible row 7): the hips at the belt, the Skirt and SkirtFront below;
        # the V, the side slits and SkirtFront let the legs swing inside the bell
        ph, y = at(p)
        deg = np.degrees(ph)
        top = belt_y(ph)
        w = smoothstep(top - 0.02, top - 0.42, p[:, 1])                   # 0 at the belt to 1 at the hem
        bel = smoothstep(55, 25, np.abs(deg)) * (1 - w)
        front = smoothstep(100, 84, np.abs(deg))
        return direct(rig, p, [("Hips", (1 - w) - bel), ("Belly", bel), ("Skirt", w * (1 - front)), ("SkirtFront", w * front)])

    ch.add_mesh("skirt", mesh, colour, skin, pattern=pattern, alpha=wear, clamp=lambda p, n, sd: p[:, 1] < 0.55,
                puv=lambda p, n, sd: planar_u(p, V(0, 0, 0), V(1, 0, 0.0)))
    return dict(G=G, PH=PH, Y=Y, at=at, skin=skin)


# ---- burst sleeves --------------------------------------------------------------------------------


def _sleeve_paint(local, Wa, side, seed):
    def inside(pos, nrm):
        q = local(pos)
        radial = normalize(np.stack([np.zeros(len(q)), q[:, 1], q[:, 2]], 1) * V(side, 1, 1)) @ Wa.T
        return np.sum(nrm * radial, 1) < -0.2

    def colour(pos, nrm):
        c = UMBER * (0.92 + 0.1 * noise3(pos, 10, seed))[:, None]
        return np.where(inside(pos, nrm)[:, None], PEAT, c)

    def pattern(pos, nrm):
        return np.where(inside(pos, nrm), "peat", "frock")
    return colour, pattern


def add_sleeves(ch, rig):
    for s, side in (("Left", 1), ("Right", -1)):
        Ja, Wa = J(rig, s + "Arm"), rig.W[rig.i[s + "Arm"]]
        seed = 3 if side > 0 else 7

        def local(p, Ja=Ja, Wa=Wa, side=side):
            q = (p - Ja) @ Wa
            return q * V(side, 1, 1)

        def end_x(th, seed=seed):
            zig = 0.03 * (tri_wave(th * 7 / (2 * np.pi) + 0.15 * np.sin(th * 3 + seed)) * 2 - 1)
            back = np.exp(-((np.angle(np.exp(1j * (th + np.pi / 2))) / 0.32) ** 2))      # th = -pi/2: the back (-z)
            return 0.40 + zig + 0.18 * back

        def f(p, local=local, end_x=end_x):
            q = local(p)
            rho = np.hypot(q[:, 1], q[:, 2])
            th = np.arctan2(q[:, 2], q[:, 1])
            # narrow at the joint (set in under the cowl), standing clear of the thin upper arm at the tear
            r = 0.072 + 0.048 * np.clip(q[:, 0] / 0.40, 0, 1.3) ** 0.9 + 0.004 * np.sin(th * 5 + q[:, 0] * 20)
            d = shell((rho - r) * 0.95, 0.012)
            d = smax(d, -0.01 - q[:, 0], 0.004)
            d = smax(d, q[:, 0] - end_x(th), 0.004)
            return d

        colour, pattern = _sleeve_paint(local, Wa, side, seed)

        def skin(pos, local=local, s=s):
            q = local(pos)
            t = smoothstep(-0.03, 0.17, q[:, 0])
            return direct(rig, pos, [("Spine2", (1 - t) * 0.5), (s + "Shoulder", (1 - t) * 0.5), (s + "Arm", t)])

        ends = [Ja + Wa @ V(x * side, y, z) for x in (-0.08, 0.66) for y in (-0.2, 0.2) for z in (-0.2, 0.2)]
        wear = (lambda local: lambda pos: np.clip(0.15 + 0.6 * smoothstep(0.22, 0.42, local(pos)[:, 0]) + 0.1 * noise3(pos, 8, 2), 0, 1))(local)
        ch.add(f"sleeve{s}", f, np.min(ends, 0), np.max(ends, 0), 0.005, colour, skin, pattern=pattern, alpha=wear, tris=430)


# ---- the cowl capelet, the hood hump and its spiral point, the fleece collar -------------------------


SLOPE = (V(0.16, 1.927), V(0.52, 1.639))     # the cowl's outer line over each shoulder (x, y): 39 degrees, over the arm joint


def shoulder_hull(rig):
    """What the cowl lies over: the chest, a slope on each side running from the neck down past
    the arm joint (a bell's crown, so no padded shoulder line shows), and a narrow cone over the
    sleeve's top under it."""
    parts = []
    (x0, y0), (x1, y1) = SLOPE
    for s, side in (("Left", 1), ("Right", -1)):
        a, b = V(x0 * side, y0, 0.0), V(x1 * side, y1, 0.0)
        up = normalize(np.cross(V(0, 0, 1), b - a) * side)                # the slope's outward normal
        P = np.linspace(a, b, 40) - up * (0.050 + 0.022)
        yoke = sweep(P, up, np.full(40, 0.050), np.linspace(0.15, 0.13, 40))
        parts.append((yoke, rig.at(s + "Arm", [0.04 * side, 0, 0]), rig.at(s + "Arm", [0.25 * side, 0, 0])))

    def f(p):
        d = ell(p, CHEST_C + V(0, 0.0, 0.0), CHEST_R + V(0.01, 0.012, 0.012))
        for yoke, a1, a2 in parts:
            d = smin(d, yoke(p), 0.05)
            d = smin(d, sd_round_cone(p, a1, a2, 0.080, 0.108), 0.04)
        return d
    return f


def curtain(f, drop=0.36, n=19, flare=0.16, axis=V(0, 0, 0.02)):
    """The shape f with cloth falling down from it: inside wherever f is inside within `drop`
    metres above (a cape hangs from the widest line of what it covers), flaring out a little."""
    def g(p):
        d = f(p)
        rad = p - axis
        rad[:, 1] = 0
        rad = normalize(rad)
        for k in range(1, n):
            dy = drop * k / (n - 1)
            d = np.minimum(d, f(p + V(0, dy, 0) - rad * (flare * dy)))
        return d
    return g


def under_collar(p):
    """Positive above the plane through the fleece collar's middle, inside its ring (the
    capelet's neckline ends under the collar)."""
    q = p - COLLAR_C
    h = q @ COLLAR_AX
    rho = np.linalg.norm(q - h[:, None] * COLLAR_AX, axis=1)
    return smin(h + 0.035, COLLAR_R + 0.045 - rho, 0.03)


def flared_curtain(f, drop=0.36, n=19, flare=0.09, side_flare=0.15, axis=V(0, 0, 0.02)):
    """curtain(), flaring out more over the arms than over the chest and back: below the slope
    the cowl spreads like a bell's crown instead of hanging straight down from a shoulder line."""
    def g(p):
        d = f(p)
        rad = p - axis
        rad[:, 1] = 0
        rad = normalize(rad)
        fl = flare + (side_flare - flare) * rad[:, 0] ** 2
        for k in range(1, n):
            dy = drop * k / (n - 1)
            d = np.minimum(d, f(p + V(0, dy, 0) - rad * (fl * dy)[:, None]))
        return d
    return g


def capelet_field(rig):
    hull = flared_curtain(shoulder_hull(rig))

    def edge(p):
        a = np.arctan2(p[:, 0], p[:, 2] - 0.02)
        rag = 0.03 * (tri_wave(a * 11 / (2 * np.pi) + 0.25 * noise3(p, 6, 3)) * 2 - 1) + 0.012 * noise3(p, 20, 4)
        return COWL_EDGE + 0.04 * np.cos(a) ** 2 + rag

    def f(p):
        a = np.arctan2(p[:, 0], p[:, 2] - 0.02)
        folds = 0.006 * np.sin(a * 13 + 0.7 * noise3(p, 4, 2)) * smoothstep(1.72, 1.56, p[:, 1])
        D = hull(p) + folds + 0.003 * noise3(p, 14, 9)
        d = shell(D - 0.022, 0.014)
        d = smax(d, edge(p) - p[:, 1], 0.004)
        d = smax(d, under_collar(p), 0.008)
        return d
    return f


def add_capelet(ch, rig):
    f = capelet_field(rig)

    arms = [(s, J(rig, s + "Arm"), rig.W[rig.i[s + "Arm"]], side) for s, side in (("Left", 1), ("Right", -1))]

    def skin(pos):
        tab = []
        rest = np.ones(len(pos))
        for s, Ja, Wa, side in arms:
            q = ((pos - Ja) @ Wa) * V(side, 1, 1)
            # cloth over and outside the arm follows it: Spine2 at the top, the arm over the lower part
            t = smoothstep(-0.10, 0.12, q[:, 0]) * smoothstep(0.34, 0.20, np.hypot(q[:, 1], q[:, 2]))
            t = t * smoothstep(0.18, 0.34, np.abs(pos[:, 0]))
            tab += [(s + "Arm", t * 0.8), (s + "Shoulder", t * 0.2)]
            rest = rest - t
        tab.append(("Spine2", np.clip(rest, 0.05, 1)))
        return direct(rig, pos, tab)

    def colour(pos, nrm):
        c = COWL * (0.92 + 0.1 * noise3(pos, 9, 12))[:, None]
        inside = np.sum(nrm * normalize((pos - V(0, 1.62, 0.02)) * V(1, 0.3, 1)), 1) < -0.2
        return np.where(inside[:, None], PEAT, c)
    ch.add("capelet", f, V(-0.72, 1.30, -0.44), V(0.72, 2.0, 0.44), 0.005, colour, skin, pattern="cowl", tris=880)


# the four scruff spikes come through tears along the hump's top: (z, y) of each tear's middle
TEARS = [(-0.005, 1.905), (-0.085, 1.925), (-0.375, 1.89), (-0.445, 1.80)]
TEAR_X = [0.0, 0.012, -0.045, 0.06]          # off the ridge line, so the back view has no centre axis
SADDLE = V(0, 1.895, -0.23)


def hump_field():
    def f(p):
        d = ell(p, HUMP_C, HUMP_R)
        d = smin(d, ell(p, HUMP_C + V(0, -0.08, 0.10), V(0.27, 0.14, 0.20)), 0.06)     # bunched down onto the shoulders
        # bunched unevenly: a fat fold slumped to his right and back, the left side flatter
        d = smin(d, ell(p, HUMP_C + V(-0.11, -0.035, -0.07), V(0.17, 0.115, 0.15), R=rot([0, 0, 1], -18)), 0.05)
        d = smax(d, -ell(p, HUMP_C + V(0.25, 0.06, -0.06), V(0.10, 0.10, 0.20)), 0.05)
        # bunched folds: rolls round the hump, running on a slant
        a = np.arctan2(p[:, 0], p[:, 1] - 1.6)
        roll = 0.012 * np.sin((p[:, 2] - HUMP_C[2]) * 34 + 0.25 * p[:, 0] * 34 + 0.8 * noise3(p, 5, 3)) + 0.008 * np.sin(a * 7 + 0.9)
        d = d + roll + 0.005 * noise3(p, 16, 4)
        # the saddle: a shallow dip along the ridge between the second and third spikes (narrow
        # across, long along), not a scoop
        d = smax(d, -ell(p, SADDLE + V(-0.01, 0.042, 0), V(0.105, 0.036, 0.15)), 0.03)
        return d
    return f


def tear_field(p):
    d = np.full(len(p), 1.0)
    for (z, y), x in zip(TEARS, TEAR_X):
        d = np.minimum(d, ell(p, V(x, y + 0.01, z), V(0.03, 0.035, 0.05)))
    return d


def add_hood(ch, rig):
    base = hump_field()

    def f(p):
        d = base(p)
        return smax(d, -tear_field(p), 0.008)

    def pit(pos):
        # the walls of a tear (inside the unbroken hump) are the dark fur under the hood, not lining
        return base(pos) < -0.005

    def lips(pos):
        # a pale edge round each tear, widest on the front two (seen from the side), thin on the
        # two at the back so the hump seen from behind keeps its brown
        back = smoothstep(-0.25, -0.38, pos[:, 2])
        return (tear_field(pos) < 0.03 - 0.022 * back) & ~pit(pos)

    def colour(pos, nrm):
        c = COWL * (0.9 + 0.12 * noise3(pos, 8, 21))[:, None]
        c = np.where(lips(pos)[:, None], TICK, c)
        return np.where(pit(pos)[:, None], SOOT * (0.9 + 0.2 * noise3(pos, 30, 4))[:, None], c)
    lo, hi = HUMP_C - HUMP_R - V(0.12, 0.16, 0.05), HUMP_C + HUMP_R + V(0.05, 0.05, 0.16)
    # the lips' ticking runs across x, phased so each lip is pale ground with one pinline on it
    ch.add("hood", f, lo, hi, 0.0045, colour, "Spine2",
           pattern=lambda pos: np.where(pit(pos), "fur", np.where(lips(pos), "lips", "cowl")),
           puv=lambda pos: planar_u(pos, V(-0.14, 0, 0), V(1.0, 0, 0)), tris=640, inside=tear_field)

    add_hood_point(ch, rig)


def back_surface(rig, xs, ys, hump=None):
    """Where the outside of his back is (the frock, the cowl or the hump, whichever stands
    furthest out) at each (x, y): marching in along +z from behind."""
    cape = capelet_field(rig)
    hump = hump or hump_field()
    zs = np.arange(-0.80, 0.0, 0.002)
    out = []
    for x, y in zip(xs, ys):
        q = np.stack([np.full(len(zs), x), np.full(len(zs), y), zs], 1)
        d = np.minimum(np.minimum(torso_body(q) - FROCK_T, cape(q)), hump(q))
        k = int(np.argmax(d < 0)) if np.any(d < 0) else len(zs) - 1
        out.append(zs[k])
    return np.array(out)


HOOD_SWING = 20                          # degrees: the point hangs down and to his right, not dead centre
HOOD_ROOT = V(-0.050, 1.690, -0.390)     # inside the hump's lower right side: the point comes out from under it


def hood_point_curve(rig):
    """The hood point's centre line and section: a fat cone of hood cloth (15 cm wide at the
    root, 7 at the curl) lying on his back with no daylight, swung 17 degrees to his right, then
    rolling outward into a fat 1.5-turn scroll at rope-belt height, so the curl sits on the back
    edge of his profile. Returns (P, half-width, half-depth, param, the across direction B)."""
    d = normalize(V(-np.sin(np.radians(HOOD_SWING)), -np.cos(np.radians(HOOD_SWING)), 0))
    n = V(0, 0, -1.0)                                                    # out of his back
    B = normalize(np.cross(d, n))
    ys = np.linspace(HOOD_ROOT[1] - 0.05, HOOD_CURL[1], 12)
    xs = HOOD_ROOT[0] + (ys - HOOD_ROOT[1]) / d[1] * d[0]
    t = np.linspace(0, 1, len(ys))
    half_d = 0.050 + (0.026 - 0.050) * t
    # lying on the back: its inner face sunk a few millimetres into the cloth under it and
    # following every hollow (no daylight), its outer face a smooth line (the cloth fills the
    # hollow under the cowl's edge rather than dipping into it, so the profile never wiggles)
    zb = back_surface(rig, xs, ys)
    zin = zb + 0.006
    zraw = zb - 2 * half_d
    pad = np.r_[[zraw[0]] * 3, zraw, [zraw[-1]] * 3]
    zenv = np.array([pad[i:i + 7].min() for i in range(len(zraw))])
    zout = np.minimum(zraw, np.convolve(np.r_[[zenv[0]] * 2, zenv, [zenv[-1]] * 2], np.array([1, 2, 3, 2, 1]) / 9, "valid"))
    zc, hd = (zin + zout) / 2, (zin - zout) / 2
    C = np.array([HOOD_ROOT] + [V(x, y, z) for x, y, z in zip(xs, ys, zc)])
    E = C[-1]
    # the curl: tangent to the cone at E, rolling outward (down, out, up, in) 1.5 turns, a
    # flat rolled scroll of cloth (wide across, thin through) rather than a round cord
    r0 = 0.066
    cen = E + n * r0
    curl = []
    for th in np.linspace(0, np.radians(540), 28)[1:]:
        r = r0 * (1 - 0.66 * th / np.radians(540))
        curl.append(cen + r * (-n * np.cos(th) + d * np.sin(th)) + B * 0.012 * th / np.radians(540))
    pts = list(C) + curl
    nc = len(C)
    w = list(np.r_[0.080, 0.080 + (0.042 - 0.080) * t]) + list(np.linspace(0.041, 0.028, len(curl)))
    h = list(np.r_[0.050, hd]) + list(np.linspace(0.024, 0.014, len(curl)))
    par = list(np.linspace(0, 1, nc)) + list(1 + np.linspace(0, 1, len(curl) + 1)[1:])
    P, (rw, rh, s) = spline(pts, 0.003, [w, h, par])
    return P, rw, rh, s, B


def add_hood_point(ch, rig):
    P, rw, rh, s, B = hood_point_curve(rig)
    tube = sweep(P, B, rw, rh)
    from scipy.spatial import cKDTree
    tree = cKDTree(P)
    E = P[int(np.argmin(np.abs(s - 1)))]

    def par(pos):
        return s[tree.query(pos)[1]]

    def skin(pos):
        # the cone takes the weights of the cloth it lies on (it never lifts off the back); the
        # curl is on HoodPoint (on Spine, like the frock there), so the game can bob it
        u = par(pos)
        curl = smoothstep(0.96, 1.08, u)
        j0, w0 = bodice_skin(rig, np.where((u < 1)[:, None], pos, E))
        full = np.zeros((len(pos), rig.n))
        np.add.at(full, (np.arange(len(pos))[:, None], j0), w0 * (1 - curl)[:, None])
        full[:, rig.i["HoodPoint"]] += curl
        return direct(rig, pos, [(b, full[:, k]) for b, k in rig.i.items() if full[:, k].any()])

    def colour(pos, nrm):
        # the same cloth and value as the hump: a flattened band, shaded toward its folded
        # edges, with slack folds running across it and the scroll's inner turns in shadow
        k = tree.query(pos)[1]
        off = np.einsum("ij,j->i", pos - P[k], B)
        across = np.abs(off) / np.maximum(rw[k], 1e-3)
        u = s[k]
        fold = 0.07 * np.sin(u * 23 + 0.8 * np.sin(u * 7)) * (u < 1.1)
        deep = 0.14 * smoothstep(1.4, 2.0, u)
        # the hood's centre-back seam running down the point to the curl, a darker welt with ticks
        out = np.einsum("ij,j->i", pos - P[k], V(0, 0, -1)) > 0
        seam = smoothstep(0.006, 0.002, np.abs(off)) * out * (u < 1.5)
        tick = seam * (np.sin(u * 140) > 0.3)
        v = 0.97 + 0.07 * noise3(pos, 8, 21) + fold - 0.06 * np.clip(across - 0.7, 0, 1) - deep - 0.22 * seam - 0.10 * tick
        return COWL * v[:, None]
    lo, hi = P.min(0) - 0.10, P.max(0) + 0.10
    ch.add("hoodpoint", lambda p: tube(p) + 0.003 * noise3(p, 22, 2), lo, hi, 0.004, colour, skin, pattern="cowl", tris=620)


def add_collar(ch, rig):
    def f(p):
        q = p - COLLAR_C
        h = q @ COLLAR_AX
        rho = np.linalg.norm(q - h[:, None] * COLLAR_AX, axis=1)
        a = np.arctan2(q[:, 0], q[:, 2])
        R = COLLAR_R + 0.008 * np.sin(a * 5 + 1)
        # lumpy: fat rolls of fleece, fuller at the sides, a little flattened where it rests on the cape
        tube_r = COLLAR_TUBE + 0.012 * np.sin(a * 9 + 0.6 * np.sin(a * 3)) + 0.007 * np.cos(a * 5) + 0.008 * np.cos(a) ** 2 * 0
        d = np.hypot((rho - R) * 0.95, h * 1.12) - tube_r
        return d * 0.9 + 0.008 * noise3(p, 24, 5) + 0.005 * noise3(p, 50, 6)

    def colour(pos, nrm):
        k = noise3(pos, 26, 5) * 0.5 + noise3(pos, 55, 6) * 0.5
        return mix(FLEECE, FLEECE_DK, smoothstep(-0.1, 0.6, k)) * (0.97 + 0.05 * noise3(pos, 80, 1))[:, None]
    ch.add("collar", f, COLLAR_C - V(0.30, 0.22, 0.30), COLLAR_C + V(0.30, 0.20, 0.32), 0.004, colour,
           lambda pos: direct(rig, pos, [("Spine2", 0.8), ("Neck", 0.2 * smoothstep(1.76, 1.86, pos[:, 1]))]), pattern="fleece", tris=640)


# ---- the sack patch on the right hip ---------------------------------------------------------------


def add_sack(ch, rig, sk):
    """A grain-sack patch 26 x 30 cm on his right hip, itself re-patched, one corner curling."""
    phi0, y0 = np.radians(-110), 0.78
    nu, nv = 22, 24
    U, Vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(-1, 1, nv), indexing="ij")
    r_mid = np.hypot(*(skirt_point(np.array(phi0), np.array(y0))[[0, 2]] - V(0, 0, 0.06)[[0, 2]]))
    PH = phi0 + U * 0.13 / r_mid + 0.01 * Vv
    Y = y0 + Vv * 0.15 + 0.008 * U
    G = skirt_point(PH, Y)
    out = normalize(np.stack([np.sin(PH), np.zeros_like(PH), np.cos(PH)], -1))
    curl = smoothstep(0.35, 1.0, (U + Vv) / 2) ** 2                       # the bottom-front corner lifts and curls
    curl = smoothstep(0.4, 1.0, (U - Vv) / 2) ** 2
    G = G + out * (0.010 + 0.05 * curl)[..., None] + V(0, 1, 0) * (0.03 * curl)[..., None]
    mesh = sheet_mesh(G, 0.006, tris=340)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))

    def uv(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return U[i, j], Vv[i, j]

    def colour(p, n, sd):
        u, v = uv(p)
        c = SACK * (0.92 + 0.1 * noise3(p, 30, 3))[:, None]
        repatch = (np.abs(u + 0.25) < 0.38) & (np.abs(v - 0.3) < 0.34)
        c = np.where(repatch[:, None], mix(SACK, TICK, 0.35), c)
        ring = (np.maximum(np.abs(u), np.abs(v)) > 0.86)
        stitch = ring & (np.sin((u + v) * 22) > 0.2)
        c = np.where(stitch[:, None], TICK * 1.08, c)
        return np.where((sd < 0)[:, None], PEAT, c)

    ch.add_mesh("sack", mesh, colour, sk["skin"], pattern="sack")      # the same weights as the cloth under it


_ = (join_meshes, rot, SLATE, WORN, sphere)
