"""Pomp's props and hard parts (bible 3.2, rows 8 and 11, Props, Build notes):
  - the castle soup ladle: a rigid prop in his right fist, with sockets for the left hand and
    tucked in the brau at his left hip;
  - the folded dinner napkin with one round beet blot: a prop in the right breast pocket, with a
    socket in the left hand for the idle's dab;
  - the Dwindle Seal: a ring of twelve inward teeth round a glowing cabochon (channel "gem"),
    hung on a short chain from his right lapel;
  - the hidden neck tube on Neck that slides out of the head at Full Height."""

import numpy as np

from sculpt import box, capsule, ell, join_meshes, mix, noise3, normalize, planar_u, rot, sd_round_cone, smax, smin, smoothstep, sphere, sweep, top4, tube_mesh
from characters._pomp_mesh import add_field_mesh
from characters._pomp_common import BELLY_C, BELLY_R, BRASS, CREASE, DOUGH, GEM_REST, LAPEL, LINEN, SILVER, STAIN, VERDIGRIS, weights

TICK_GROUND = np.array([0.749, 0.686, 0.541])     # Valley ticking ground #BFAF8A (stripes from the region)


def _frame(y, z):
    """Axes (columns x, y, z) from a y axis and an approximate z axis."""
    y = normalize(np.asarray(y, float))
    z = np.asarray(z, float)
    z = normalize(z - y * (z @ y))
    return np.stack([np.cross(y, z), y, z], 1)


def _on_coat(x, y, out=0.03):
    """A point on the belly's outer offset surface (the coat front) at (x, y) and its normal."""
    R = BELLY_R + out
    q = 1 - (x / R[0]) ** 2 - ((y - BELLY_C[1]) / R[1]) ** 2
    p = np.array([x, y, BELLY_C[2] + R[2] * np.sqrt(max(q, 0.0))])
    return p, normalize((p - BELLY_C) / R ** 2)


# ---- the ladle ---------------------------------------------------------------------------------

LADLE_TILT = 15.0
SILVER_BRIGHT = np.array([0.659, 0.671, 0.698])       # #A8ABB2: worn high spots
SILVER_DARK = np.array([0.42, 0.42, 0.44])            # tarnish in the hollows


def ladle_frames(rig):
    """Origin at the grip (5 cm above the finial), y along the shaft toward the bowl, z the way
    the bowl opens. In the fist the shaft runs along hand-local +z (the knuckle line), so with the
    forearm raised and the thumb up it stands like a sceptre."""
    # The shaft leans LADLE_TILT degrees off the knuckle line toward the back of the hand, so with the
    # fist thumb-up beside the belly it leans away from the body instead of into the belly's curve.
    shaft = [0, np.tan(np.radians(LADLE_TILT)), 1.0]
    Rh = {s: rig.W[rig.i[s + "Hand"]] @ _frame(shaft, [0, 1.0, 0]) for s in ("Left", "Right")}
    right = rig.at("RightHand", [-0.071, -0.036, 0.0])
    left = rig.at("LeftHand", [0.071, -0.036, 0.0])
    # tucked behind the brau at his left hip, bowl up, leaning back a little
    sash = np.array([0.255, 0.30, 0.06])
    Rs = _frame(rot([1, 0, 0], -12) @ rot([0, 0, 1], -8) @ np.array([0, 1.0, 0]), [0.6, 0, 1.0])
    return {"ladle": ("RightHand", right, Rh["Right"]), "ladle_left": ("LeftHand", left, Rh["Left"]),
            "ladle_sash": ("Spine", sash, Rs)}


def add_ladle(ch, rig):
    """Tarnished silver, 0.50 long: a 2 cm shaft, an 11 cm bowl glazed beet-red inside, a
    one-and-a-half-turn spiral finial below the fist; the grip bound in Valley ticking."""
    ch.region("grip", base="ticking", stripe="#4E5A74", fade=0.35, scale=0.5)
    fr = ladle_frames(rig)
    bone, O, R = fr["ladle"]
    ch.prop("ladle", bone, O, R)
    for name in ("ladle_left", "ladle_sash"):
        ch.socket(name, *fr[name])
    X, Y, Z = R[:, 0], R[:, 1], R[:, 2]

    def L(a, b, c):
        return O + X * a + Y * b + Z * c

    bowl_R = 0.055
    bowl_n = normalize(Y * 0.45 + Z * 0.89)              # the bowl opens up and a little forward
    bowl_c = L(0, 0.40, 0.018)
    # the finial: one and a half turns curling back toward the hand, below the grip
    t = np.linspace(0, 3 * np.pi, 90)
    rr = 0.017 * (1 - 0.65 * t / (3 * np.pi))
    S = np.array([L(rr[k] * np.sin(t[k]), -0.052 - 0.006 * t[k] / (3 * np.pi), 0.017 - rr[k] * np.cos(t[k])) for k in range(len(t))])
    finial = sweep(S, Y, 0.0055, 0.0055)
    neck_a, neck_b = L(0, 0.30, 0.0), bowl_c - bowl_n * 0.035 - Y * (bowl_R * 0.80)

    # Rule 4: the old shaft is not true. It has taken a 7 degree bend a little below the middle
    # (sideways, above the bound grip, so the bowl still stands over the fist), from years of stirring.
    kink = L(0.0072, 0.16, 0.0)

    def handle(p):
        d = np.minimum(capsule(p, L(0, -0.05, 0), L(0, 0.06, 0), 0.0098), capsule(p, L(0, 0.06, 0), kink, 0.0098))
        d = np.minimum(d, capsule(p, kink, L(0, 0.30, 0), 0.0098))
        d = smin(d, sd_round_cone(p, neck_a, neck_b, 0.0098, 0.0068), 0.008)       # the swan neck down to the bowl's back
        d = smin(d, finial(p), 0.006)
        return d

    def bowl(p):
        d = sphere(p, bowl_c, bowl_R)
        d = smax(d, (p - bowl_c) @ bowl_n - 0.014, 0.004)                         # cut open at the rim
        d = smax(d, -sphere(p, bowl_c + bowl_n * 0.006, bowl_R - 0.0045), 0.003)  # hollow
        return d

    def tarnish(pos, nrm):
        """Pale old silver (#8F9197 to #A8ABB2), not a mirror: rubbed bright where the hand and the
        spoon's back wear it, tarnished grey-brown in blotches and round the neck and finial."""
        k = np.clip(0.5 + 0.5 * noise3(pos, 26, 4), 0, 1)
        c = mix(SILVER, SILVER_BRIGHT, k)
        blot = smoothstep(0.62, 0.85, 0.5 + 0.5 * noise3(pos, 55, 9))
        along = (pos - O) @ Y
        hollow = np.maximum(smoothstep(0.26, 0.33, along) * smoothstep(0.40, 0.36, along), smoothstep(-0.03, -0.06, along))
        return mix(c, SILVER_DARK, np.clip(0.45 * blot + 0.35 * hollow, 0, 0.6))

    top = bowl_c + bowl_n * 0.014
    lo = np.minimum.reduce([O - 0.07, top - 0.08, L(0, -0.09, 0) - 0.04])
    hi = np.maximum.reduce([O + 0.07, top + 0.08, L(0, -0.09, 0) + 0.04])
    ch.add("ladle_handle", handle, lo, hi, 0.002, tarnish, bone, mat="gloss", prop="ladle", tris=280)
    ch.add("ladle_bowl", bowl, bowl_c - 0.07, bowl_c + 0.07, 0.002, tarnish, bone, mat="gloss", prop="ladle", tris=280)
    # the permanent beet glaze lining the bowl (gloss), just proud of the silver
    glaze = lambda p: smax(sphere(p, bowl_c + bowl_n * 0.006, bowl_R - 0.0040), (p - bowl_c) @ bowl_n - 0.006, 0.003)
    ch.add("ladle_glaze", lambda p: smax(glaze(p), -sphere(p, bowl_c + bowl_n * 0.008, bowl_R - 0.0062), 0.001),
           bowl_c - 0.07, bowl_c + 0.07, 0.0016, STAIN, bone, mat="gloss", prop="ladle", tris=180)
    # the grip: a strip of ticking wound round the shaft
    ga, gb = L(0, -0.035, 0), L(0, 0.05, 0)
    ch.add("ladle_grip", lambda p: capsule(p, ga, gb, 0.0128) + 0.0007 * np.cos(((p - O) @ Y) * 2 * np.pi / 0.011),
           O - 0.07, O + 0.08, 0.0014, TICK_GROUND, bone, pattern="grip", prop="ladle", tris=150,
           puv=lambda pos: planar_u(pos, ga, Y))


# ---- the napkin --------------------------------------------------------------------------------

def _surface(ch, piece, p, n, reach=0.08):
    """The outermost point of a sculpted piece's surface along the line p + n t (its field's zero
    crossing coming in from outside); p itself if the piece is not baked (ONLY=...)."""
    pc = next((x for x in ch.pieces if x.name == piece and x.f is not None), None)
    if pc is None:
        return p
    t = np.linspace(reach, -reach, 801)
    f = pc.f(p[None] + t[:, None] * n[None])
    k = int(np.argmax(f < 0))
    return p + n * t[k] if f[k] < 0 else p


def napkin_frames(rig, ch=None):
    """The pocket on the coat's right breast; it rides the Belly bone like the coat around it.
    Origin on the coat's outer surface, y up, z out of the coat."""
    p, n = _on_coat(-0.232, 0.585, 0.03)                    # outboard of the lapel
    if ch is not None:
        p = _surface(ch, "coat", p, n)
        pc = next((x for x in ch.pieces if x.name == "coat" and x.f is not None), None)
        if pc is not None:                                       # follow the coat's own surface (the shoulder swell)
            g = np.array([(pc.f((p + e)[None]) - pc.f((p - e)[None]))[0] for e in np.eye(3) * 0.004])
            n = normalize(g)
    Rp = _frame(rot(n, 8) @ normalize(np.array([0, 1.0, 0]) - n * n[1]), n)
    W = rig.W[rig.i["LeftHand"]]
    held = rig.at("LeftHand", [0.075, -0.028, 0.03])
    Rhld = _frame(W @ np.array([1.0, -0.4, 0.3]), W @ np.array([0, -1.0, 0]))
    return {"napkin": ("Belly", p, Rp), "napkin_held": ("LeftHand", held, Rhld)}


def add_napkin(ch, rig):
    """A folded dinner napkin with one neat round beet blot: one soft, irregular linen puff
    peeking 4 cm over the welt of the right breast pocket (its tallest lobe off-centre toward the
    lapel), the blot on its face, the rest of it inside the coat."""
    fr = napkin_frames(rig, ch)
    bone, O, R = fr["napkin"]
    ch.prop("napkin", bone, O, R)
    ch.socket("napkin_held", *fr["napkin_held"])

    def nap(p):
        q = (p - O) @ R
        d = ell(q, [0.002, 0.010, 0.004], [0.031, 0.021, 0.0085])
        d = smin(d, ell(q, [-0.016, 0.018, 0.003], [0.015, 0.015, 0.0075]), 0.010)
        d = smin(d, ell(q, [0.014, 0.024, 0.0035], [0.012, 0.017, 0.0075], R=rot([0, 0, 1], -14)), 0.010)
        d = smin(d, ell(q, [0.020, 0.038, 0.002], [0.0055, 0.011, 0.0045], R=rot([0, 0, 1], -24)), 0.006)   # the off-centre point
        d = d + 0.0016 * np.exp(-((q[:, 0] * 0.6 - q[:, 1] + 0.012) / 0.0035) ** 2) * (q[:, 2] > 0)          # one soft fold across it
        d = d + 0.0011 * noise3(p, 70, 7)
        return smax(d, -(q[:, 1] + 0.016), 0.003)           # it goes on down into the pocket

    def col(pos, nrm):
        return LINEN * (0.95 + 0.05 * noise3(pos, 50, 3))[:, None]
    ch.add("napkin", nap, O - 0.06, O + 0.06, 0.0028, col, bone, prop="napkin", tris=120)
    # the blot: a crisp round beet disc 1.3 cm across on the puff's face
    tt = np.linspace(0.03, -0.01, 801)                       # from in front of the puff, in along its face
    ray = (O + R @ np.array([0.006, 0.006, 0.0]))[None] + tt[:, None] * R[:, 2][None]
    bc = ray[int(np.argmax(nap(ray) < 0))]
    bn = normalize(np.array([(nap((bc + e)[None]) - nap((bc - e)[None]))[0] for e in np.eye(3) * 1e-4]))
    ch.add_mesh("napkin_blot", tube_mesh(np.array([bc - bn * 0.0004, bc + bn * 0.0006]), 0.0078, seg=9), STAIN, bone,
                prop="napkin")
    # the pocket's velvet welt on the coat (part of the body), over the base of the points
    ch.add("pocket", lambda p: box((p - O) @ R, [0.0, -0.006, 0.002], [0.046, 0.0068, 0.0052], r=0.003),
           O - 0.06, O + 0.06, 0.0025, LAPEL, bone, pattern="lapels", tris=60)


# ---- the Dwindle Seal --------------------------------------------------------------------------

def seal_frame():
    """Centred about (-0.15, 0.58, +0.32) on the upper right of the belly, facing about 50 degrees
    toward his right (the camera side when he walks left) and a little up."""
    c, _ = _on_coat(-0.15, 0.58, 0.045)
    n = normalize(rot([0, 1, 0], -50) @ rot([1, 0, 0], -16) @ np.array([0, 0, 1.0]))
    return c, n


SEAL_OUT = 0.0600             # 12 cm across
SEAL_BAND = 0.0525            # the band's centre line
SEAL_BASE = 0.0470            # the teeth's bases (inside the band, touching each other)
SEAL_TIP = 0.0280             # the teeth's tips: a dark ring about 8 mm wide shows inside them
SEAL_BEZEL = 0.0165           # the bezel round the 3.3 cm cabochon


def _seal_axes():
    c, n = seal_frame()
    up = normalize(np.array([0, 1.0, 0]) - n * n[1])
    return c, n, up, np.cross(up, n)


def _seal_polar(p):
    """(rho, angle round the ring, height off the ring's plane, the angle within one tooth's sector)."""
    c, n, up, side = _seal_axes()
    q = p - c
    a, b, h = q @ side, q @ up, q @ n
    rho = np.hypot(a, b)
    ang = np.arctan2(b, a)
    step = 2 * np.pi / 12
    dang = ang - (np.floor(ang / step + 0.5)) * step            # a tooth points straight up (at the lug)
    return rho, ang, h, dang


def add_seal(ch, rig, chain_skin=None):
    """The Dwindle Seal: a tarnished brass ring of twelve short, broad, inward teeth whose bases
    touch (a solid jaw ring, never a star or a wheel), hooked a little at the tips, round a sunken
    dark field and a domed cabochon in a bezel (glow channel "gem"); a lug on top for the chain."""
    c, n, up, side = _seal_axes()
    step = 2 * np.pi / 12

    def ring(p):
        rho, ang, h, dang = _seal_polar(p)
        band = np.hypot(rho - SEAL_BAND, h * 1.3) - 0.0076                       # the outer band (rounded)
        t = np.clip((SEAL_BASE - rho) / (SEAL_BASE - SEAL_TIP), 0, 1)           # 0 at the base, 1 at the tip
        hook = 0.0035 * t ** 2                                                     # the tips hook round (all one way)
        w = SEAL_BASE * np.sin(step / 2) * (1 - t) ** 0.85                         # bases touch: no gaps between them
        x = rho * np.sin(dang) - hook
        tooth = (np.abs(x) - w) * 0.8                                              # flanks (scaled to a distance)
        tooth = np.maximum(tooth, SEAL_TIP - rho)
        tooth = np.maximum(tooth, rho - SEAL_BAND)
        ridge = 1 - np.clip(np.abs(x) / np.maximum(w, 1e-4), 0, 1)                # a ridge down each tooth catches the light
        top = 0.0016 + 0.0046 * ridge ** 0.6 * (1 - 0.3 * t)
        tooth = np.maximum(tooth, np.maximum(h - top, -h - 0.003) * 0.85)
        d = smin(band, tooth, 0.002)
        # the sunken field behind the teeth: a thin dark plate, so the gap reads as a dark ring
        field = np.maximum(rho - SEAL_BASE, np.abs(h + 0.0042) - 0.0016)
        d = np.minimum(d, field)
        d = smin(d, np.hypot(rho - SEAL_BEZEL, (h - 0.0005) * 1.2) - 0.0034, 0.0015)   # the bezel
        # the lug on top for the chain: a small eye standing across the band
        q = p - (c + up * (SEAL_OUT + 0.0028))
        lug = np.hypot(np.hypot(q @ up, q @ n) - 0.0046, q @ side) - 0.0019
        d = np.minimum(d, lug)
        return d + 0.00035 * noise3(p, 80, 2)

    def brass(pos):
        rho, ang, h, dang = _seal_polar(pos)
        k = 0.5 + 0.5 * noise3(pos, 55, 5)
        t = np.clip((SEAL_BASE - rho) / (SEAL_BASE - SEAL_TIP), 0, 1)
        # verdigris in the creases: the tooth roots (the notches between bases), where the band meets
        # the teeth, the bezel's foot, and blotches
        notch = smoothstep(0.78, 0.97, np.abs(dang) / (step / 2)) * smoothstep(0.55, 0.0, t) * (rho < SEAL_BASE + 0.002)
        root = np.exp(-((rho - (SEAL_BAND - 0.0072)) / 0.002) ** 2) * (h > -0.002)
        foot = np.exp(-((rho - (SEAL_BEZEL + 0.0036)) / 0.0018) ** 2)
        g = 0.7 * notch + 0.35 * root + 0.45 * foot + 0.2 * k * smoothstep(0.75, 0.95, k)
        col = mix(BRASS, VERDIGRIS, np.clip(g, 0, 0.75)[:, None])
        col = col * (0.9 + 0.2 * smoothstep(0.003, 0.006, h))[:, None]           # worn bright on the high points
        # the sunken field: black-brown only in the ring inside the tips (a vertex there never
        # belongs to a tooth, so the teeth stay brass); between the teeth' bases it is shadowed brass
        low = (h < -0.0022) & (rho > SEAL_BEZEL + 0.002)
        dark = low & (rho < SEAL_TIP - 0.0012)
        col = np.where((low & ~dark)[:, None], col * 0.7, col)
        return np.where(dark[:, None], mix(SEAL_FIELD, VERDIGRIS, 0.25 * k[:, None]), col)
    add_field_mesh(ch, "seal", ring, c - 0.075, c + 0.075, 0.0009, brass, "Belly", 720, mat=SEAL_MAT)
    ch.add("gem", lambda p: smax(sphere(p, c - n * 0.006, 0.0165), -((p - c) @ n), 0.0015), c - 0.03, c + 0.03, 0.0017,
           GEM_REST, "Belly", mat="glow", glow="gem", ao=0, tris=140)
    add_seal_chain(ch, rig, chain_skin)
    return c, n


SEAL_FIELD = np.array([0.17, 0.155, 0.12])
SEAL_MAT = "gloss"          # the sunken field: brass gone black-brown


def _coat_surface(ch, x, y, lift=0.0):
    """The outermost point of the coat, lapel or waistcoat at (x, y) (along the belly's normal), and
    that normal; lift metres above it."""
    p, nrm = _on_coat(x, y, 0.03)
    best = None
    for piece in ("lapel", "coat", "waistcoat"):
        q = _surface(ch, piece, p, nrm, reach=0.05)
        if q is p:
            continue
        s = (q - BELLY_C) @ nrm
        if best is None or s > best[1]:
            best = (q, s)
    q = best[0] if best is not None else _on_coat(x, y, 0.035)[0]
    return q + nrm * lift, nrm


def add_seal_chain(ch, rig, chain_skin=None):
    """The seal's short chain: from a buttonhole on his right lapel, lying over the curve of the
    coat, to the lug on the ring's top. Links overlap like a real chain. Skinned like the lapel
    and coat under it (chain_skin), going over to the seal's own Belly bone at the lug."""
    c, n, up, side = _seal_axes()
    lug = c + up * (SEAL_OUT + 0.0074)             # the top of the lug's eye
    # from a buttonhole on the lapel, a short drape to the lug; where the straight drape would
    # pass inside the coat it lies on the coat instead
    anchor, nrm0 = _coat_surface(ch, -0.168, 0.676, lift=0.0035)
    m = 14
    tt = np.linspace(0, 1, m)
    pts = anchor[None] + (lug - anchor)[None] * tt[:, None] - np.array([0, 0.012, 0])[None] * np.sin(np.pi * tt)[:, None]
    for k in range(1, m - 1):
        q, nk = _coat_surface(ch, pts[k, 0], pts[k, 1], lift=0.0035)
        if (pts[k] - q) @ nk < 0:                  # inside: lay it on the surface
            pts[k] = pts[k] + nk * ((q - pts[k]) @ nk)
    # resample the path by arc length into links at a pitch of 0.75 of a link's length
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L_link, pitch = 0.0145, 0.0105
    nl = max(int(np.floor((s[-1] - L_link * 0.95) / pitch)) + 1, 3)
    sk = np.linspace(L_link * 0.5, s[-1] - L_link * 0.45, nl)      # evenly spread, first and last at the ends
    centres = np.array([[np.interp(v, s, pts[:, i]) for i in range(3)] for v in sk])
    links = []
    for k, q in enumerate(centres):
        a = normalize(centres[min(k + 1, nl - 1)] - centres[max(k - 1, 0)])
        _, nrm = _on_coat(q[0], q[1], 0.03)
        flat = normalize(np.cross(a, nrm))
        w = flat if k % 2 == 0 else normalize(np.cross(flat, a))
        ang = np.linspace(0, 2 * np.pi, 7) + np.pi / 6
        ring = [q + a * (L_link / 2 - 0.0022) * np.cos(t) + w * 0.0052 * np.sin(t) for t in ang]
        links.append(tube_mesh(np.array(ring), 0.0022, seg=3))

    def skin(pos):
        if chain_skin is None:
            return weights(ch.rig, pos, [(["Belly"], 1.0, 0.05)])
        j1, w1 = chain_skin(pos)
        full = np.zeros((len(pos), ch.rig.n))
        to_seal = smoothstep(0.03, 0.008, np.linalg.norm(pos - lug, axis=1))
        np.add.at(full, (np.arange(len(pos))[:, None], j1), w1 * (1 - to_seal)[:, None])
        full[:, ch.rig.i["Belly"]] += to_seal
        return top4(full)
    ch.add_mesh("sealchain", join_meshes(links), lambda pos, nrm: mix(BRASS, VERDIGRIS, np.clip(0.12 + 0.3 * noise3(pos, 90, 4), 0, 0.45)[:, None]),
                skin, mat="metal")


# ---- the hidden neck ---------------------------------------------------------------------------

def add_neck_tube(ch):
    """r 0.09, 0.16 long, on Neck, tucked inside the head (its top stays inside when Head
    translates up 0.12) and inside the wing collar at the bottom."""
    def tube(p):
        rho = np.hypot(p[:, 0], (p[:, 2] + 0.012) * 1.08)
        d = np.maximum(rho - 0.088, np.abs(p[:, 1] - 0.825) - 0.08)
        for y in (0.775, 0.81):
            d = d + 0.0025 * np.exp(-((p[:, 1] - y) / 0.005) ** 2)                # two neck creases
        return d

    def col(pos):
        return mix(DOUGH, CREASE, (0.25 + 0.5 * np.exp(-((pos[:, 1] - 0.79) / 0.02) ** 2))[:, None])
    ch.add("necktube", tube, [-0.11, 0.73, -0.12], [0.11, 0.92, 0.1], 0.004, col, "Neck", tris=150)
