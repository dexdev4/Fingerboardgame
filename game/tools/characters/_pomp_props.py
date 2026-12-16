"""Pomp's props and hard parts (bible 3.2, rows 8 and 11, Props, Build notes):
  - the castle soup ladle: a rigid prop in his right fist, with sockets for the left hand and
    tucked in the brau at his left hip;
  - the folded dinner napkin with one round beet blot: a prop in the right breast pocket, with a
    socket in the left hand for the idle's dab;
  - the Dwindle Seal: a ring of twelve inward teeth round a glowing cabochon (channel "gem"),
    hung on a short chain from his right lapel;
  - the hidden neck tube on Neck that slides out of the head at Full Height."""

import numpy as np

from sculpt import box, capsule, join_meshes, mix, noise3, normalize, planar_u, rot, sd_round_cone, smax, smin, smoothstep, sphere, sweep, tube_mesh
from characters._pomp_common import BELLY_C, BELLY_R, BRASS, CREASE, DOUGH, GEM_REST, LAPEL, LINEN, SILVER, STAIN, VERDIGRIS, weights

TICK_GROUND = np.array([0.749, 0.686, 0.541])
TUCK = rot([1, 0, 0], 16)                          # the napkin's hidden fold slants down into the coat     # Valley ticking ground #BFAF8A (stripes from the region)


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

def ladle_frames(rig):
    """Origin at the grip (5 cm above the finial), y along the shaft toward the bowl, z the way
    the bowl opens. In the fist the shaft runs along hand-local +z (the knuckle line), so with the
    forearm raised and the thumb up it stands like a sceptre."""
    Rh = {s: rig.W[rig.i[s + "Hand"]] @ _frame([0, 0, 1.0], [0, 1.0, 0]) for s in ("Left", "Right")}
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

    def handle(p):
        d = capsule(p, L(0, -0.05, 0), L(0, 0.30, 0), 0.0098)
        d = smin(d, sd_round_cone(p, neck_a, neck_b, 0.0098, 0.0068), 0.008)       # the swan neck down to the bowl's back
        d = smin(d, finial(p), 0.006)
        return d

    def bowl(p):
        d = sphere(p, bowl_c, bowl_R)
        d = smax(d, (p - bowl_c) @ bowl_n - 0.014, 0.004)                         # cut open at the rim
        d = smax(d, -sphere(p, bowl_c + bowl_n * 0.006, bowl_R - 0.0045), 0.003)  # hollow
        return d

    def tarnish(pos):
        return mix(SILVER, SILVER * 0.6, np.clip(0.18 + 0.3 * noise3(pos, 30, 4), 0, 1)[:, None])

    top = bowl_c + bowl_n * 0.014
    lo = np.minimum.reduce([O - 0.07, top - 0.08, L(0, -0.09, 0) - 0.04])
    hi = np.maximum.reduce([O + 0.07, top + 0.08, L(0, -0.09, 0) + 0.04])
    ch.add("ladle_handle", handle, lo, hi, 0.002, tarnish, bone, mat="metal", prop="ladle", tris=340)
    ch.add("ladle_bowl", bowl, bowl_c - 0.07, bowl_c + 0.07, 0.002, tarnish, bone, mat="metal", prop="ladle", tris=340)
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


def _tri(q, a, b, c):
    """Signed distance (approximate, convex) to the 2D triangle abc in the local xy plane."""
    d = np.full(len(q), -1.0)
    P = [np.asarray(v, float) for v in (a, b, c)]
    for k in range(3):
        e = P[(k + 1) % 3] - P[k]
        nrm = np.array([e[1], -e[0]]) / np.linalg.norm(e)
        if (P[(k + 2) % 3] - P[k]) @ nrm > 0:
            nrm = -nrm
        d = np.maximum(d, (q[:, :2] - P[k]) @ nrm)
    return d


def add_napkin(ch, rig):
    """A folded dinner napkin with one neat round beet blot: two linen points peeking over the
    welt of the right breast pocket, the rest of it inside the coat."""
    fr = napkin_frames(rig, ch)
    bone, O, R = fr["napkin"]
    ch.prop("napkin", bone, O, R)
    ch.socket("napkin_held", *fr["napkin_held"])
    BIG = ([-0.006, -0.012], [0.036, -0.012], [0.017, 0.046])
    SMALL = ([-0.034, -0.012], [0.006, -0.012], [-0.016, 0.035])

    def nap(p):
        q = (p - O) @ R
        d = box(q - [0, -0.006, -0.002] - TUCK @ [0, -0.024, 0], [0, 0, 0], [0.036, 0.024, 0.0022], R=TUCK, r=0.0018)   # folded down into the pocket
        d = smin(d, smax(_tri(q, *BIG) + 0.002, np.abs(q[:, 2] - 0.0032) - 0.0022, 0.002), 0.002)
        d = smin(d, smax(_tri(q, *SMALL) + 0.002, np.abs(q[:, 2] - 0.0006) - 0.0022, 0.002), 0.002)
        return d

    def col(pos):
        q = (pos - O) @ R
        blot = (np.hypot(q[:, 0] - 0.016, q[:, 1] - 0.018) < 0.0068) & (q[:, 2] > 0.002)
        return np.where(blot[:, None], STAIN, LINEN * (0.95 + 0.05 * noise3(pos, 50, 3))[:, None])
    ch.add("napkin", nap, O - 0.07, O + 0.07, 0.003, col, bone, prop="napkin", tris=360)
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


def add_seal(ch, rig):
    c, n = seal_frame()
    up = normalize(np.array([0, 1.0, 0]) - n * n[1])
    side = np.cross(up, n)
    Rr = 0.052                    # 12 cm across the teeth tips' outer ring

    def ring(p):
        q = p - c
        a, b, h = q @ side, q @ up, q @ n
        rho = np.hypot(a, b)
        ang = np.arctan2(b, a)
        d = np.hypot(rho - Rr, h * 1.25) - 0.0078                                  # the band
        step = 2 * np.pi / 12
        dang = ang - (np.floor(ang / step) + 0.5) * step
        w = 0.0115 * np.clip((rho - 0.012) / (Rr - 0.012), 0, 1)                  # teeth narrow inward
        tooth = np.maximum(np.abs(rho * np.sin(dang)) - w, np.maximum(0.0205 - rho, rho - Rr))
        tooth = np.maximum(tooth, np.abs(h) - 0.0045 * (0.5 + 0.5 * np.clip((rho - 0.02) / 0.03, 0, 1)))
        d = smin(d, tooth, 0.0025)
        d = smin(d, np.hypot(rho - 0.0165, h * 1.2) - 0.0032, 0.002)              # the bezel round the stone
        return d + 0.0004 * noise3(p, 80, 2)

    def brass(pos):
        q = pos - c
        rho = np.hypot(q @ side, q @ up)
        k = 0.5 + 0.5 * noise3(pos, 60, 5)
        g = 0.45 * smoothstep(0.045, 0.025, rho) * smoothstep(0.003, -0.002, q @ n) + 0.3 * k * smoothstep(0.6, 0.9, k)
        return mix(BRASS, VERDIGRIS, np.clip(g, 0, 0.75)[:, None])
    ch.add("seal", ring, c - 0.07, c + 0.07, 0.0011, brass, "Belly", mat="metal", tris=520)
    ch.add("gem", lambda p: smax(sphere(p, c - n * 0.006, 0.0165), -((p - c) @ n), 0.0015), c - 0.03, c + 0.03, 0.0017,
           GEM_REST, "Belly", mat="glow", glow="gem", ao=0, tris=140)
    # the short chain from the right lapel to the top of the ring, graded Spine2 -> Belly
    top = c + up * (Rr + 0.009)
    lap = np.array([-0.128, 0.67, 0.215])
    ax = normalize(top - lap)
    links = []
    nl = 4
    for k in range(nl):
        t = (k + 0.5) / nl
        q = lap + (top - lap) * t + n * 0.008 * np.sin(np.pi * t)
        w = normalize(np.cross(ax, n)) if k % 2 == 0 else n
        ang = np.linspace(0, 2 * np.pi, 8)
        links.append(tube_mesh(np.array([q + ax * 0.0105 * np.cos(a) + w * 0.0065 * np.sin(a) for a in ang]), 0.0022, seg=5))
    grade = lambda pos: smoothstep(0.66, 0.60, pos[:, 1])
    ch.add_mesh("sealchain", join_meshes(links), BRASS,
                lambda pos: weights(ch.rig, pos, [(["Spine2"], 1 - grade(pos), 0.05), (["Belly"], grade(pos), 0.05)]), mat="metal")
    return c, n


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
