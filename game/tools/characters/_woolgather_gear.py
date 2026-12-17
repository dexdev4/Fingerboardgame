"""Old Woolgather's gear (bible 3.3 rows 1, 4, 5, 12, 14-17): the tally rope and its counted end,
Old Agnes's bell on its loop, the ten flock bells in three clusters on his right (camera) side,
Thistle's empty collar and the bite on the right forearm, the scruff spikes through the hood
tears, the fur tuft out of the split right shoulder seam, and the upright-wolf shadow proxy."""

import numpy as np

from sculpt import capsule, chain, ell, mix, noise3, normalize, rot, sd_round_cone, sheet_mesh, smax, smin, smoothstep, sphere, tube_mesh

from characters._woolgather_body import arm_field, cone
from characters._woolgather_cloth import FROCK_T, REAR_TONGUE, FRONT_TONGUE, TEAR_X, TEARS, TONGUES, belt_y, skirt_point, torso_body
from characters._woolgather_common import (BELL_KNOT, BRASS, HEAD_J, HEMP, HORN, NECK_J, SCAR, SLATE, SOOT, STITCH, TAR, TOOTH, VERDIGRIS,
                                           WORN, CHARCOAL, OATMEAL, LEATHER, V, J, weights)

ROPE_R = 0.02
KNOT_DEG = -92                     # the belt knot on his right hip (phi 0 = front, + his left)


# ---- little helpers ---------------------------------------------------------------------------------


def join(meshes):
    """Join meshes, keeping sheet_mesh's side array (0 for plain meshes)."""
    n = np.cumsum([0] + [len(m[0]) for m in meshes])
    side = [np.asarray(m[3], float) if len(m) > 3 else np.zeros(len(m[0])) for m in meshes]
    return (np.vstack([m[0] for m in meshes]), np.vstack([m[1] + n[k] for k, m in enumerate(meshes)]),
            np.vstack([m[2] for m in meshes]), np.concatenate(side))


def project(f, p, out=0.0, iters=5, h=1e-3):
    """Move points onto the level set f = out along the field's gradient."""
    p = np.array(p, float).reshape(-1, 3)
    for _ in range(iters):
        g = np.stack([(f(p + h * e) - f(p - h * e)) / (2 * h) for e in np.eye(3)], 1)
        g = normalize(g)
        p = p - g * (f(p) - out)[:, None]
    return p


def gradient(f, p, h=1e-3):
    p = np.asarray(p, float).reshape(-1, 3)
    return normalize(np.stack([(f(p + h * e) - f(p - h * e)) / (2 * h) for e in np.eye(3)], 1))


def skirt_frame(phi_deg, y):
    """A point on the skirt's outside at (phi, y), its outward normal and its downhill direction."""
    ph, e = np.radians(phi_deg), 1e-3
    P = skirt_point(np.array(ph), np.array(y))
    du = skirt_point(np.array(ph + e), np.array(y)) - skirt_point(np.array(ph - e), np.array(y))
    dv = skirt_point(np.array(ph), np.array(y - e)) - skirt_point(np.array(ph), np.array(y + e))
    n = normalize(np.cross(dv, du))                                       # outward
    return P + n * FROCK_T / 2, n, normalize(dv)


def belt_surface(phi_deg):
    """Where the belt rope's centre runs at angle phi: on the outside of the skirt top or the
    bodice, whichever stands further out, sunk 4 mm into the cloth."""
    ph = np.radians(phi_deg)
    y = belt_y(ph) - 0.005
    c = V(0, y, 0.08)
    sp = skirt_point(np.array(ph), np.array(y))
    dirn = normalize(sp - c)
    r_sk = np.linalg.norm(sp - c) + FROCK_T / 2
    r_bo = 0.0
    for r in np.linspace(0.1, 0.7, 121):
        if torso_body((c + dirn * r)[None])[0] > FROCK_T:
            r_bo = r
            break
    return c + dirn * (max(r_sk, r_bo) + ROPE_R - 0.004), dirn


# ---- the flock bells: folded trapezoids with open mouths, each dented differently --------------------


def bell_grid(h, mw, md, top=0.58, nu=8, rows=None, dent=None, flare=0.08):
    """Local grid (u round the section, v from the crown down to the mouth); y up, mouth at -h,
    the broad faces facing +-z. dent = (u index, depth as a share of the half depth)."""
    rows = rows or [(0.0, 0.22), (-0.06, 1.0), (-1.0, 1.0)]
    ang = (np.arange(nu + 1) + 0.5) * 2 * np.pi / nu
    c, s = np.cos(ang), np.sin(ang)
    ex = 2 / 4.0                                                         # a superellipse: flat sides, round corners
    sx, sz = np.sign(c) * np.abs(c) ** ex, np.sign(s) * np.abs(s) ** ex
    G = np.zeros((nu + 1, len(rows), 3))
    for j, (t, k) in enumerate(rows):
        frac = -t                                                          # 0 at the crown, 1 at the mouth
        scale = top + (1 - top) * frac + flare * smoothstep(0.75, 1.0, frac)
        a, b = mw / 2 * scale * k, md / 2 * scale * k
        G[:, j] = np.stack([a * sx, np.full(nu + 1, t * h), b * sz], 1)
    if dent is not None:
        iu, depth = dent
        for j in range(1, len(rows)):
            w = np.exp(-((np.arange(nu + 1) - iu) % nu) ** 2) + np.exp(-((iu - np.arange(nu + 1)) % nu) ** 2)
            w = np.clip(w, 0, 1) * (0.4 + 0.6 * (j / (len(rows) - 1)))
            G[:, j, [0, 2]] *= (1 - depth * w)[:, None]
    G[-1] = G[0]
    return G


def place(G, origin, R):
    return origin + G @ R.T


def bell_frame(down, face):
    """Axes (columns x, y, z) for a bell hanging along `down` with its broad face toward `face`."""
    y = -normalize(down)
    z = normalize(face - y * (face @ y))
    x = np.cross(y, z)
    return np.stack([x, y, z], 1)


def small_bell(top, R, h, seed, cord=0.03):
    """One flock bell: the folded shell, a dark clapper showing in the mouth, and its cord up to
    the attachment point (top + cord along the bell's up axis)."""
    rng = np.random.default_rng(seed)
    G = bell_grid(h, h * 0.92, h * 0.62, nu=6, dent=(int(rng.integers(0, 6)), 0.18 + 0.1 * rng.random()))
    tilt = rot(R[:, 2], rng.uniform(-8, 8)) @ R
    shell = sheet_mesh(place(G, top, tilt), 0.003)
    y = tilt[:, 1]
    clap = tube_mesh([top - y * 0.01, top - y * (h * 0.95)], [0.004, 0.007], seg=4)
    cordm = tube_mesh([top + y * cord, top + y * (cord * 0.5) + tilt[:, 2] * 0.004, top - y * 0.004], 0.0035, seg=4)
    return shell, clap, cordm


def brass(pos, nrm, side):
    v = smoothstep(0.15, 0.55, noise3(pos, 45, 13))
    c = mix(BRASS * (0.92 + 0.12 * noise3(pos, 90, 5))[:, None], VERDIGRIS, 0.7 * v)
    c = np.where((side < 0)[:, None], BRASS * 0.3, c)                     # the dark inside and the clappers
    return np.where((side == 0)[:, None], BRASS * 1.12, c)                # the worn bright lip


def add_bells(ch, rig, sk):
    """Ten flock bells in three clusters, all on his right (camera) side."""
    # four on the belt knot at the right hip, on Hips
    K, kn = belt_surface(KNOT_DEG)
    shells, claps, cords = [], [], []
    for k, (h, dphi, drop, yaw) in enumerate(((0.08, 6, 0.085, -10), (0.07, -4, 0.105, 12), (0.07, 13, 0.125, 4), (0.06, -12, 0.08, -18))):
        P, n, down = skirt_frame(KNOT_DEG + dphi, belt_y(np.radians(KNOT_DEG + dphi)) - drop)
        top = P + n * (h * 0.31 + 0.008)
        R = bell_frame(down, n)
        R = rot(R[:, 1], yaw) @ R
        a, b, c = small_bell(top, R, h, 11 + k, cord=0.035 + 0.01 * k)
        shells.append(a), claps.append(b), cords.append(c)
    mesh = join(shells + claps)
    ch.add_mesh("bellsKnot", mesh, brass, "Hips", mat="metal")
    ch.add_mesh("bellsKnotCord", join(cords), HEMP, "Hips", pattern="rope")

    # three on the right front hem tongue (SkirtFront) and three on the right rear one (Skirt),
    # stitched on, so each takes the cloth's own weights at the stitch
    for tag, ti, layout in (("Front", FRONT_TONGUE, ((0.07, 5, 0.085), (0.06, -1, 0.045), (0.05, -6.5, 0.075))),
                            ("Rear", REAR_TONGUE, ((0.07, 6, 0.08), (0.06, 0, 0.04), (0.05, -6, 0.07)))):
        deg, half, L = TONGUES[ti]
        shells, claps, cords, attach = [], [], [], []
        for k, (h, dphi, up) in enumerate(layout):
            phi = deg + dphi
            tip_y = np.interp(abs(phi), [0, 36, 90, 150, 180], [0.52, 0.52, 0.37, 0.355, 0.37]) - L * 0.8
            y_att = tip_y + up + h + 0.03
            P, n, down = skirt_frame(phi, y_att)
            top = P + n * (h * 0.31 + 0.006) + down * 0.03
            R = bell_frame(down, n)
            a, b, c = small_bell(top, R, h, 31 + 7 * ti + k, cord=0.03)
            for m in (a, b, c):
                attach.append(np.repeat(P[None], len(m[0]), 0))
            shells.append(a), claps.append(b), cords.append(c)
        mesh = join(shells + claps + cords)
        # one weight per bell, taken from the skirt where it is stitched (keeps it rigid on the cloth)
        from scipy.spatial import cKDTree
        allpos = mesh[0]
        att = np.vstack(attach[0::3] + attach[1::3] + attach[2::3])
        tree = cKDTree(allpos)
        bones = (lambda pos, tree=tree, att=att: sk["skin"](att[tree.query(pos)[1]]))
        nb = sum(len(m[0]) for m in shells + claps)
        is_cord = np.arange(len(allpos)) >= nb

        def colour(pos, nrm, side, tree=tree, is_cord=is_cord):
            c = brass(pos, nrm, side)
            return np.where(is_cord[tree.query(pos)[1]][:, None], HEMP * 0.85, c)
        ch.add_mesh("bells" + tag, mesh, colour, bones, mat="metal", clamp=True)


# ---- Old Agnes: the lead ewe's flat-sided riveted wether bell on its rope loop ------------------------

AGNES_DIR = normalize(V(0, -0.245, 0.114))       # the Bell bone hangs 25 degrees forward
AGNES_LOOP, AGNES_H = 0.12, 0.15


def agnes_frame():
    top = BELL_KNOT + AGNES_DIR * AGNES_LOOP
    R = bell_frame(AGNES_DIR, V(0, 0, 1))
    return top, R


def add_agnes(ch, rig):
    top, R = agnes_frame()
    rows = [(0.0, 0.2), (-0.03, 0.97), (-0.3, 1.0), (-0.65, 1.0), (-1.0, 1.0)]
    G = bell_grid(AGNES_H, 0.13, 0.09, top=0.6, nu=12, rows=rows, flare=0.05)
    # one big dent in the front face, low and off-centre
    q = G.reshape(-1, 3)
    dc = V(-0.022, -0.105, 0.04)
    w = np.exp(-np.sum(((q - dc) / V(0.03, 0.035, 0.1)) ** 2, 1)) * (q[:, 2] > 0)
    q[:, 2] -= 0.016 * w
    G = q.reshape(G.shape)
    shell = sheet_mesh(place(G, top, R), 0.0035)

    def colour(pos, nrm, side):
        c = brass(pos, nrm, side)
        loc = (pos - top) @ R
        # rivets down both narrow sides and round the crown seam
        riv = np.zeros(len(pos), bool)
        for x in (-1, 1):
            for yy in np.linspace(-0.03, -0.13, 5):
                width = 0.065 * (0.6 + 0.4 * (-yy / AGNES_H))
                riv |= np.hypot(np.abs(loc[:, 0]) - width * 0.97, loc[:, 1] - yy) < 0.0045
        c = np.where((riv & (side > 0))[:, None], BRASS * 0.45, c)
        dent = np.exp(-np.sum(((loc - dc) / V(0.03, 0.035, 0.1)) ** 2, 1)) * (loc[:, 2] > 0)
        return mix(c, VERDIGRIS * 0.9, 0.6 * smoothstep(0.3, 0.8, dent)[:, None] * (side > 0)[:, None])
    ch.add_mesh("agnes", shell, colour, "Bell", mat="metal")

    # the handle, the rope loop up to the collar's front knot and the knot itself
    y, x, z = R[:, 1], R[:, 0], R[:, 2]
    handle = tube_mesh([top + x * 0.022, top + x * 0.018 + y * 0.022, top - x * 0.018 + y * 0.022, top - x * 0.022], 0.0055, seg=5)
    loop = []
    for sx in (-1, 1):
        pts = [top + y * 0.024 + x * 0.004 * sx, top + y * 0.06 + x * 0.011 * sx + z * 0.004,
               BELL_KNOT - AGNES_DIR * -0.03 + x * 0.008 * sx, BELL_KNOT + x * 0.004 * sx]
        loop.append(tube_mesh(pts, 0.0075, seg=5))
    knot = tube_mesh([BELL_KNOT - z * 0.012 + y * 0.004, BELL_KNOT + z * 0.012], [0.017, 0.016], seg=6)
    ch.add_mesh("agnesLoop", join([handle] + loop + [knot]), HEMP * 0.9, "Bell", pattern="rope")

    # the clapper: a sheep's knucklebone on a wire, showing in the mouth
    cb = top - y * (AGNES_H * 0.93)
    wire = tube_mesh([top - y * 0.01, cb + y * 0.012], 0.0022, seg=4)
    ch.add_mesh("agnesWire", wire, CHARCOAL, "Bell", mat="metal")

    def knuckle(p):
        qq = (p - cb) @ R
        d = ell(qq, V(0, 0, 0), V(0.016, 0.012, 0.011))
        d = smin(d, ell(qq, V(0.008, -0.005, 0.003), V(0.009, 0.008, 0.008)), 0.004)
        d = smax(d, -ell(qq, V(-0.004, 0.0, 0.011), V(0.006, 0.005, 0.004)), 0.002)
        return d + 0.0008 * noise3(p, 200, 3)
    ch.add("agnesClapper", knuckle, cb - 0.03, cb + 0.03, 0.0015, TOOTH * 0.92, "Bell", tris=90)


# ---- the tally rope: three mismatched ropes knotted end to end, and the counted end -------------------


def belt_path(n=40):
    degs = KNOT_DEG + np.linspace(0, 360, n + 1)
    degs = (degs + 180) % 360 - 180
    pts = np.array([belt_surface(d)[0] for d in degs])
    return pts, degs


def rope_colour(pos, nrm):
    """Tan hemp from the knot round the front, tarred black across the back, then the braided
    bell-rope back to the knot (by angle round the body)."""
    deg = np.degrees(np.arctan2(pos[:, 0], pos[:, 2] - 0.08))
    rel = (deg - KNOT_DEG) % 360                                          # 0 at the knot, round by his front
    hemp = HEMP * (0.93 + 0.1 * noise3(pos, 60, 4))[:, None]
    tar = TAR * (1.0 + 0.25 * noise3(pos, 50, 7))[:, None]
    braid = np.where((np.sin(pos[:, 1] * 260 + deg * 0.9) * np.sin(pos[:, 1] * 260 - deg * 0.9) > 0)[:, None], OATMEAL * 0.95, WORN * 0.8)
    return np.where((rel < 150)[:, None], hemp, np.where((rel < 290)[:, None], tar, braid))


def add_rope(ch, rig, sk):
    pts, degs = belt_path()
    belt = tube_mesh(np.vstack([pts, pts[1:2]]), ROPE_R, seg=4)
    ch.add_mesh("ropeBelt", belt, rope_colour, sk["skin"], pattern="rope")

    # the knots: the big one on the right hip, and where hemp meets tar and tar meets the bell-rope
    K, kn = belt_surface(KNOT_DEG)
    J1, n1 = belt_surface(KNOT_DEG + 150)
    J2, n2 = belt_surface(KNOT_DEG + 290 - 360)

    def knots(p):
        d = ell(p, K + kn * 0.012, V(0.045, 0.04, 0.045))
        d = smin(d, ell(p, K + kn * 0.02 + V(0.012, -0.02, 0), V(0.03, 0.035, 0.03)), 0.01)
        for Jc, nc in ((J1, n1), (J2, n2)):
            d = np.minimum(d, ell(p, Jc + nc * 0.008, V(0.03, 0.032, 0.03)))
        return d + 0.003 * noise3(p, 70, 9)
    lo = np.min([K, J1, J2], 0) - 0.07
    hi = np.max([K, J1, J2], 0) + 0.07
    ch.add("ropeKnots", knots, lo, hi, 0.003, rope_colour, sk["skin"], pattern="rope", tris=140)

    # the braided bell-rope's tassel, hanging from the knot
    tassel = []
    base = K + kn * 0.03 + V(0.03, -0.02, 0.01)
    for k in range(5):
        a = k / 5 * 2 * np.pi
        off = V(np.cos(a) * 0.008, 0, np.sin(a) * 0.008)
        tassel.append(tube_mesh([base + off, base + off * 2.2 + V(0, -0.05, 0) + kn * 0.006, base + off * 2.8 + V(0, -0.095 - 0.01 * (k % 3), 0) + kn * 0.012],
                                [0.004, 0.0035, 0.001], seg=3))
    tassel.append(tube_mesh([base + V(0, 0.012, 0), base - V(0, 0.012, 0)], 0.012, seg=6))
    ch.add_mesh("ropeTassel", join(tassel), OATMEAL * 0.9, sk["skin"], pattern="rope")

    # the hanging end: seven fist knots for good moons, a chewed-through splice, three more
    knots_y = [0.0, 0.065, 0.125, 0.185, 0.245, 0.305, 0.365, None, 0.475, 0.535, 0.595]
    phis = np.linspace(KNOT_DEG - 4, KNOT_DEG - 12, 20)
    ys = np.linspace(belt_y(np.radians(KNOT_DEG)) - 0.04, belt_y(np.radians(KNOT_DEG)) - 0.66, 20)
    path = np.array([skirt_frame(ph, y)[0] + skirt_frame(ph, y)[1] * (ROPE_R + 0.008) for ph, y in zip(phis, ys)])
    path[0] = K + kn * 0.01 + V(0, -0.03, 0)
    seglen = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]

    def along(s):
        return np.array([np.interp(s, seglen, path[:, i]) for i in range(3)])
    total = seglen[-1]

    def end(p):
        d = chain(p, list(path), [0.016] * len(path), 0.0)
        for k, s in enumerate(knots_y):
            if s is None:
                continue
            c = along(min(s + 0.03, total - 0.02))
            d = smin(d, ell(p, c, V(0.028, 0.025, 0.028)), 0.008)
        # the splice: the rope thins, frayed, where it was chewed through and tied back
        sc = along(0.42)
        d = smax(d, -(np.abs(capsule(p, sc - V(0, 0.015, 0), sc + V(0, 0.015, 0), 0.0) - 0.022) - 0.006), 0.004)
        d = smin(d, ell(p, sc + V(0, 0.022, 0), V(0.022, 0.012, 0.022)), 0.006)
        return d + 0.0025 * noise3(p, 80, 2)
    lo, hi = path.min(0) - 0.05, path.max(0) + 0.05
    ch.add("ropeEnd", end, lo, hi, 0.003, HEMP, sk["skin"], pattern="rope", tris=230, clamp=True)
    # frayed fibres at the very end
    tip = path[-1]
    fibres = [tube_mesh([tip, tip + V(0.01 * np.cos(a), -0.035 - 0.01 * np.sin(a * 3), 0.01 * np.sin(a))], [0.003, 0.0008], seg=3)
              for a in np.linspace(0, 2 * np.pi, 4, endpoint=False)]
    ch.add_mesh("ropeFray", join(fibres), HEMP * 1.05, sk["skin"], pattern="rope", clamp=True)


# ---- Thistle's collar and the bite on the right forearm -----------------------------------------------

STRAP_A = 0.355              # how far down the forearm from the elbow


def add_collar_and_bite(ch, rig):
    s = "Right"
    f = arm_field(rig, s)
    el, W = J(rig, s + "ForeArm"), rig.W[rig.i[s + "ForeArm"]]
    bones = lambda pos: weights(rig, pos, [([s + "Arm", s + "ForeArm", s + "Hand"], 1.0, 0.045)])   # noqa: E731

    def along(p):
        return -((p - el) @ W)[:, 0]

    def strap(p):
        d = np.maximum(np.abs(f(p) - 0.006) - 0.0035, np.abs(along(p) - STRAP_A) - 0.016)
        return d
    centre = el - W[:, 0] * STRAP_A
    lo, hi = centre - 0.16, centre + 0.16
    ch.add("thistleStrap", strap, lo, hi, 0.002, lambda pos, nrm: LEATHER * (0.95 + 0.12 * noise3(pos, 60, 3))[:, None], bones, tris=180)

    # the buckle on the outside and the empty bell ring on the front
    out_pt = project(f, centre + W[:, 1] * 0.15, 0.012)[0]
    front_pt = project(f, centre + W[:, 2] * 0.15, 0.010)[0]
    Rb = np.stack([-W[:, 0], W[:, 2], W[:, 1]], 1)                                       # buckle: x along the arm, z out

    def metal(p):
        q = (p - out_pt) @ Rb
        frame = np.maximum(np.maximum(np.abs(q[:, 0]) - 0.02, np.abs(q[:, 1]) - 0.018), np.abs(q[:, 2]) - 0.003)
        hole = np.maximum(np.abs(q[:, 0]) - 0.013, np.abs(q[:, 1]) - 0.011)
        d = np.maximum(frame, -hole)
        d = np.minimum(d, capsule(q, V(-0.013, 0, 0.002), V(0.012, 0, 0.004), 0.0022))          # the tongue
        rq = (p - (front_pt - W[:, 0] * 0.018)) @ np.stack([W[:, 1], -W[:, 0], W[:, 2]], 1)
        ring = np.hypot(np.hypot(rq[:, 0], rq[:, 1] + 0.004) - 0.013, rq[:, 2]) - 0.0028        # the D-ring, empty
        ring = np.maximum(ring, -rq[:, 1] - 0.012)
        return np.minimum(d, ring)
    lo2 = np.minimum(out_pt, front_pt) - 0.05
    hi2 = np.maximum(out_pt, front_pt) + 0.05
    ch.add("thistleBuckle", metal, lo2, hi2, 0.0012, BRASS, bones, mat="metal", tris=150)

    # the bite: a hairless raised crescent closed with six X-stitches of dark yarn, two of them
    # heavy hero stitches (painting alone is lost on a mesh this coarse)
    arc = np.array([stitch_point(bite_arc(t), 0.0, 1, 0, el, W) for t in np.linspace(-1, 1, 11)])
    arc = project(f, arc, -0.003)
    welt = tube_mesh(arc, np.r_[0.002, np.full(9, 0.0065), 0.002], seg=5)
    ch.add_mesh("biteScar", welt, SCAR, bones)
    xs = []
    for k, (c, ang) in enumerate(bite_stitches()):
        hero = k in (1, 4)
        for sgn in (1, -1):
            ends = np.array([stitch_point(c, ang, sgn, j * (1.25 if hero else 1.0), el, W) for j in (-1, 0, 1)])
            pts = project(f, ends, 0.0)
            pts = pts + gradient(f, pts) * (np.array([0.001, 0.0045, 0.001]) if hero else np.array([0.002, 0.0038, 0.002]))[:, None]
            xs.append(tube_mesh(pts, 0.0026 if hero else 0.0016, seg=4 if hero else 3))
    ch.add_mesh("biteStitches", join(xs), STITCH, bones)


BITE_A, BITE_R, BITE_SPAN = 0.20, 0.075, 0.80


def bite_arc(t):
    """Along the crescent (t -1..1): (along the arm, across it in metres round the outside)."""
    th = t * BITE_SPAN
    return BITE_A + BITE_R * np.sin(th), -0.045 + BITE_R * np.cos(th)


def bite_stitches():
    out = []
    for t in np.linspace(-0.82, 0.82, 6):
        a, v = bite_arc(t)
        out.append(((a, v), t * BITE_SPAN))
    return out


def stitch_point(c, ang, sgn, k, el, W):
    """A point of an X-stitch's leg (k -1..1) as a 3D point off the right forearm (el, W: the
    forearm's joint and frame)."""
    a, v = c
    # the leg runs diagonally across the arc's tangent
    ta, tv = np.cos(ang), -np.sin(ang)
    a = a + (ta * sgn - tv) * 0.0065 * k
    v = v + (tv * sgn + ta) * 0.0065 * k
    th = v / 0.10
    radial = W[:, 1] * np.cos(th) + W[:, 2] * np.sin(th)
    return el - W[:, 0] * a + radial * 0.10


def bite_paint(rig):
    """Paints the hairless crescent and its six X-stitches onto the right forearm's colour."""
    el, W = J(rig, "RightForeArm"), rig.W[rig.i["RightForeArm"]]
    st = bite_stitches()

    def paint(pos, c):
        q = (pos - el) @ W
        a = -q[:, 0]
        v = np.arctan2(q[:, 2], q[:, 1]) * 0.10
        r = np.hypot(a - BITE_A, v - (-0.045))
        th = np.arctan2(a - BITE_A, v + 0.045)
        on = (np.abs(r - BITE_R) < 0.0075 - 0.004 * (np.abs(th) / BITE_SPAN) ** 2) & (np.abs(th) < BITE_SPAN + 0.05)
        halo = (np.abs(r - BITE_R) < 0.016) & (np.abs(th) < BITE_SPAN + 0.15)
        c = np.where(halo[:, None], c * 0.82 + SCAR * 0.18, c)
        c = np.where(on[:, None], SCAR, c)
        for (sa, sv), ang in st:
            ta, tv = np.cos(ang), -np.sin(ang)
            da, dv = a - sa, v - sv
            u1, u2 = da * ta + dv * tv, -da * tv + dv * ta
            x = (np.abs(np.abs(u1) - np.abs(u2)) < 0.0018) & (np.maximum(np.abs(u1), np.abs(u2)) < 0.0062)
            c = np.where(x[:, None], STITCH, c)
        return c

    def bald(pos):
        q = (pos - el) @ W
        a = -q[:, 0]
        v = np.arctan2(q[:, 2], q[:, 1]) * 0.10
        r = np.hypot(a - BITE_A, v + 0.045)
        th = np.arctan2(a - BITE_A, v + 0.045)
        return (np.abs(r - BITE_R) < 0.012) & (np.abs(th) < BITE_SPAN + 0.1)
    return paint, bald


# ---- the side gussets' cross-stitches (rule 7: 3 cm crosses in 6 mm thread) --------------------------


def add_gusset_stitches(ch, rig, sk):
    """Pale cross-stitches down the middle of each side gusset, from the armpit to the slit."""
    from characters._woolgather_cloth import _belly_point, bodice_skin, TICK as PALE
    top, bot = [], []
    for side in (1, -1):
        for k, y in enumerate((1.50, 1.37, 1.24, 1.12)):
            phi = 90 * side + (3 * np.sin(k * 2.3 + side))
            P = _belly_point(phi, y, 0.001)
            n = normalize(P - V(0, y, 0.12))
            top.append((P, n, k))
        for k, y in enumerate((0.89, 0.77)):
            phi = 90 * side + (2 * np.sin(k * 1.7 - side))
            P, n, down = skirt_frame(phi, y)
            bot.append((P + n * 0.001, n, k))

    def crosses(items):
        legs = []
        for P, n, k in items:
            u = normalize(np.cross(V(0, 1, 0), n))
            v = np.cross(n, u)
            tw = np.radians(8 * np.sin(k * 3.7))
            u, v = u * np.cos(tw) + v * np.sin(tw), v * np.cos(tw) - u * np.sin(tw)
            for a, b in ((u + v, -u - v), (u - v, -u + v)):
                legs.append(tube_mesh([P + a * 0.0106 + n * 0.0025, P + b * 0.0106 + n * 0.0025], 0.003, seg=3))
        return join(legs)
    ch.add_mesh("gussetStitches", crosses(top), PALE, lambda pos: bodice_skin(rig, pos))
    ch.add_mesh("gussetStitchesSkirt", crosses(bot), PALE, sk["skin"])


# ---- the scruff: four jagged spikes through the hood tears, and the shoulder-seam tuft ---------------


def add_scruff(ch, rig):
    cones = []
    # (tear, rake direction (y, z), lengths of the fan's three cones)
    specs = [(0, (0.10, -1.0), (0.13, 0.17, 0.12)), (1, (0.12, -1.0), (0.14, 0.18, 0.13)),
             (2, (-0.05, -1.0), (0.12, 0.15, 0.12)), (3, (-0.30, -1.0), (0.12, 0.14, 0.12))]
    for k, (ti, (dy, dz), lens) in enumerate(specs):
        z, y = TEARS[ti]
        base = V(TEAR_X[ti], y - 0.016, z + 0.01)                  # raked low: no more than 3 cm over the hump
        for j, (yaw, ln) in enumerate(zip((-24, 3, 27), lens)):
            yaw = yaw * (1.0 + 0.6 * (k >= 2)) + (5 if k % 2 else -4) - 10 * (k >= 2)
            d = rot([0, 1, 0], yaw) @ normalize(V(0, dy - 0.04 + 0.06 * (j == 1), dz))
            b = base + V(0.012 * (j - 1), 0.002 * j, 0.0)
            cones.append(cone(b, d, ln, 0.046 - 0.008 * abs(j - 1), bend=V(0, 0.05, 0) + rot([0, 1, 0], yaw) @ V(0.08 * (j - 1), 0, 0),
                              n=5, seg=4, power=1.3, swell=0.35))
    m = join(cones)

    def colour(pos, nrm):
        root = smoothstep(0.03, 0.0, np.abs(pos[:, 1] - 1.9) - 0.03)
        return SOOT * (1.0 + 0.15 * noise3(pos, 30, 4))[:, None] * (1 + 0.25 * root)[:, None]
    ch.add_mesh("scruff", m, colour, "Spine2", pattern="fur")

    # a slate tuft poking out of the split right shoulder seam
    base = V(-0.24, 1.82, 0.0)
    tuft = [cone(base + V(0.01 * j, 0, 0.012 * j), normalize(V(-0.5 + 0.12 * j, 1.0, 0.1 * j)), 0.08 + 0.02 * (j == 0), 0.02,
                 bend=V(-0.03, 0, 0), n=4, seg=5) for j in (-1, 0, 1)]
    ch.add_mesh("seamtuft", join(tuft), SLATE * 1.05, "Spine2", pattern="fur")


# ---- the shadow proxy: an upright wolf, straight back, ears erect, no robe ----------------------------


def add_shadow(ch, rig):
    hips, sp2 = J(rig, "Hips"), J(rig, "Spine2")

    def torso(p):
        d = capsule(p, hips + V(0, 0.02, -0.02), sp2 + V(0, 0.12, 0.0), 0.2)
        d = smin(d, ell(p, V(0, 1.45, 0.06), V(0.27, 0.26, 0.22)), 0.08)            # a deep wolf's chest
        return d
    ch.add("shadowTorso", torso, V(-0.35, 0.7, -0.35), V(0.35, 1.95, 0.4), 0.02, SOOT,
           lambda pos: weights(rig, pos, [(["Hips", "Spine", "Spine1", "Spine2"], 1.0, 0.08)]), mat="shadow", tris=110)
    nk = J(rig, "Neck")
    ch.add("shadowNeck", lambda p: capsule(p, sp2 + V(0, 0.15, 0), nk + V(0, 0.06, 0.08), 0.12), V(-0.2, 1.5, -0.2), V(0.2, 2.05, 0.45), 0.02,
           SOOT, lambda pos: weights(rig, pos, [(["Spine2", "Neck"], 1.0, 0.06)]), mat="shadow", tris=50)

    def head(p):
        d = ell(p, HEAD_J + V(0, 0.06, 0.06), V(0.13, 0.12, 0.15))
        d = smin(d, sd_round_cone(p, HEAD_J + V(0, 0.03, 0.18), HEAD_J + V(0, -0.03, 0.52), 0.075, 0.04), 0.04)
        for s in (1, -1):                                                           # tall erect ears
            d = np.minimum(d, sd_round_cone(p, HEAD_J + V(0.08 * s, 0.14, 0.02), HEAD_J + V(0.13 * s, 0.42, -0.04), 0.05, 0.008))
        return d
    ch.add("shadowHead", head, HEAD_J + V(-0.25, -0.2, -0.2), HEAD_J + V(0.25, 0.5, 0.6), 0.015, SOOT, "ShadowHead", mat="shadow", tris=110)

    for s in ("Left",):
        up, kn, ft, toe = J(rig, s + "UpLeg"), J(rig, s + "Leg"), J(rig, s + "Foot"), J(rig, s + "ToeBase")

        def leg(p, up=up, kn=kn, ft=ft, toe=toe):
            d = chain(p, [up + V(0, 0.04, 0), kn, ft], [0.12, 0.075, 0.05], 0.0)
            return smin(d, capsule(p, ft + V(0, -0.03, -0.03), toe + V(0, 0.0, 0.09), 0.04), 0.03)
        ch.add("shadowLeg" + s, leg, V(0.0, -0.02, -0.2), V(0.4, 1.2, 0.35), 0.015, SOOT,
               lambda pos, s=s: weights(rig, pos, [([s + "UpLeg", s + "Leg", s + "Foot", s + "ToeBase"], 1.0, 0.05)]),
               mat="shadow", mirror=True, tris=70)
        ar, el, wr = J(rig, s + "Arm"), J(rig, s + "ForeArm"), J(rig, s + "Hand")
        tip = rig.at(s + "Hand", [0.24, 0, 0])

        def arm(p, ar=ar, el=el, wr=wr, tip=tip):
            return chain(p, [ar, el, wr, tip], [0.09, 0.075, 0.07, 0.05], 0.0)
        lo, hi = np.minimum(ar, tip) - 0.12, np.maximum(ar, tip) + 0.12
        ch.add("shadowArm" + s, arm, lo, hi, 0.015, SOOT,
               lambda pos, s=s: weights(rig, pos, [([s + "Arm", s + "ForeArm", s + "Hand"], 1.0, 0.05)]), mat="shadow", mirror=True, tris=60)

    tr = J(rig, "Tail")
    tip = J(rig, "TailTip") + normalize(J(rig, "TailTip") - tr) * 0.3
    ch.add("shadowTail", lambda p: sd_round_cone(p, tr, tip, 0.07, 0.03), np.minimum(tr, tip) - 0.1, np.maximum(tr, tip) + 0.1, 0.015, SOOT,
           lambda pos: weights(rig, pos, [(["Tail", "TailTip"], 1.0, 0.08)]), mat="shadow", tris=40)


# ---- sockets and anchors ---------------------------------------------------------------------------------


def add_sockets(ch, rig):
    from characters._woolgather_cloth import SADDLE
    ch.socket("MouthCarry", "Jaw", V(0, 1.795, 0.63))                   # fetched things, held across the jaw
    ch.socket("Saddle", "Spine2", SADDLE + V(0, 0.02, 0))                # a rider in the dip on the hump
    ch.socket("Overhead", "Spine2", V(0, 2.50, 0.10))                    # gates and crates held up between the mitts
    top, R = agnes_frame()
    ch.anchor("agnes", "Bell", top - R[:, 1] * AGNES_H)                  # the clonk and the Toll come from the mouth
    K, kn = belt_surface(KNOT_DEG)
    ch.anchor("bellsKnot", "Hips", K + kn * 0.05 + V(0, -0.08, 0))
    ch.anchor("bellsFront", "SkirtFront", skirt_frame(TONGUES[FRONT_TONGUE][0], 0.36)[0])
    ch.anchor("bellsRear", "Skirt", skirt_frame(TONGUES[REAR_TONGUE][0], 0.29)[0])
    ch.anchor("drool", "Jaw", V(0.03, 1.76, 0.70))                       # the thread of drool off the lower lip
    ch.anchor("howl", "Head", V(0, 1.84, 0.74))
    ch.anchor("gripL", "LeftHand", rig.at("LeftHand", [0.13, -0.06, 0.0]))
    ch.anchor("gripR", "RightHand", rig.at("RightHand", [-0.13, -0.06, 0.0]))
