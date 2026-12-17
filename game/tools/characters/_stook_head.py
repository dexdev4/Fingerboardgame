"""Stook's head: the coffin-lid skull, its mismatched sockets and keyhole nose, the hinged jaw
with blocky teeth, the pips (glowing teardrop flames) and the twine repairs.

All positions are in the rig's rest (sculpting) space: metres, Y up, facing +Z, his left +X.
The skull is on Head; the jaw, lower teeth and twine bows on Jaw; each pip on its own bone.
"""

import numpy as np

from sculpt import (box, ell, hexcol, join_meshes, mix, noise3, normalize, rot, sd_round_cone, smax, smin, smoothstep,
                    sphere, spline, sweep, tube_mesh)

V = lambda *a: np.array(a, float)  # noqa: E731

BONE = hexcol("#DED4B8")
SMOKE = hexcol("#8E8468")
HOLE = hexcol("#0E0B0A")
CORN = hexcol("#D9982B")
HEMP = hexcol("#A08C5F")
PIP = hexcol("#FFE9B8")
PIP_TIP = hexcol("#FFD27A")
ROOT = hexcol("#6FD3FF")

HEAD = V(0, 1.555, 0.05)
HINGE = V(0, 1.565, 0.10)
# The jaw is sculpted where it rests: 4 degrees open and 4 degrees askew (dropped on the cracked
# left hinge). Identity on the Jaw bone is this pose; +X opens it.
JAW_R = rot([0, 0, 1], -4) @ rot([1, 0, 0], 4)


def jaw_rest(f):
    """A field sculpted with the jaw shut -> the same field in its resting (ajar) pose."""
    return lambda p: f(HINGE + (p - HINGE) @ JAW_R)


def jaw_pos(p):
    """A point sculpted with the jaw shut -> where it rests."""
    return HINGE + (np.asarray(p, float) - HINGE) @ JAW_R.T


# ---- sockets -------------------------------------------------------------------------------------
class Socket:
    """A socket's frame: centre c on the rim plane, axis a (looking out of it), u outward and v up
    in the rim plane (slanted so the outer corner is low)."""

    def __init__(self, side, c, cant=22, slant=12):
        self.side, self.c = side, V(*c)
        self.a = rot([0, 1, 0], side * cant) @ V(0, 0, 1)
        u = side * (rot([0, 1, 0], side * cant) @ V(1, 0, 0))
        v = V(0, 1, 0)
        t = np.radians(slant)
        self.u = u * np.cos(t) - v * np.sin(t)
        self.v = v * np.cos(t) + u * np.sin(t)

    def local(self, p):
        q = p - self.c
        return q @ self.u, q @ self.v, q @ self.a


R_SOCK = Socket(-1, (-0.056, 1.583, 0.188))      # his right: a 7.4 cm circle, top at 1.62
L_SOCK = Socket(+1, (0.056, 1.571, 0.186))       # his left: a 6.0 x 5.2 teardrop, set 1.2 cm lower
DEPTH = 0.058                                    # 4.5 cm behind the pips


def socket_cavity(s, p, big):
    su, sv, sw = s.local(p)
    k = 1 - 0.4 * np.clip(-sw / DEPTH, 0, 1)      # narrows toward the back
    su, sv = su / k, sv / k
    if big:
        d2 = np.hypot(su, sv) - 0.037
    else:
        # teardrop: the round part (r 2.5 cm) with a long sharp point drooping outward and down,
        # tilted out so it shows at play size
        tip = V(np.cos(np.radians(-48)), np.sin(np.radians(-48))) * 0.041
        q = np.stack([su, sv, np.zeros_like(su)], 1)
        d2 = sd_round_cone(q, V(0, 0, 0), V(tip[0], tip[1], 0), 0.025, 0.0028)
    d2 = d2 * k
    d = np.maximum(d2, np.maximum(-sw - DEPTH, sw - 0.03))
    # the outer orbital rim cut back 2 cm, so the pip shows from the side
    rim = ell(np.stack([su, sv, sw], 1), V(0.036 if big else 0.03, -0.004, 0.006), [0.022, 0.026, 0.024])
    return smin(d, rim, 0.008)


def sockets(p):
    return np.minimum(socket_cavity(R_SOCK, p, True), socket_cavity(L_SOCK, p, False))


def nose(p):
    """The keyhole: round above, flared below, 2.4 x 4.2 cm, 3 cm deep."""
    q = p.copy()
    q[:, 2] = 0
    d2 = smin(sphere(q, V(0, 1.534, 0), 0.0105), sd_round_cone(q, V(0, 1.525, 0), V(0, 1.508, 0), 0.005, 0.012), 0.004)
    return np.maximum(d2, np.abs(p[:, 2] - 0.19) - 0.034)


def septum(p):
    R = rot([0, 0, 1], 14)                         # leaning to his right
    return box(p, V(-0.002, 1.515, 0.182), [0.0022, 0.016, 0.014], R, r=0.0015)


# ---- the skull -----------------------------------------------------------------------------------
def _brow():
    pts = [V(-0.09, 1.624, 0.14), V(-0.072, 1.634, 0.184), V(-0.03, 1.648, 0.204), V(0, 1.646, 0.206),
           V(0.03, 1.646, 0.202), V(0.07, 1.63, 0.182), V(0.088, 1.62, 0.14)]
    P, _ = spline(pts, 0.002)
    return sweep(P, V(0, 1, 0), np.full(len(P), 0.0085), np.full(len(P), 0.017))


_BROW = _brow()
_ARCH = {s: sweep(spline([V(0.104 * s, 1.532, 0.11), V(0.1 * s, 1.545, 0.075), V(0.09 * s, 1.568, 0.04)], 0.002)[0],
                  V(0, 1, 0), 0.0085, 0.0065) for s in (1, -1)}

CRACK = [V(-0.064, 1.642, 0.17), V(-0.052, 1.675, 0.168), V(-0.058, 1.705, 0.15), V(-0.04, 1.735, 0.13), V(-0.045, 1.755, 0.095),
         V(-0.026, 1.765, 0.06), V(-0.03, 1.758, 0.02)]


def _lean(p):
    """The crown leans 5 degrees to his right: shear the cranium toward -X with height."""
    q = p.copy()
    h = np.clip(p[:, 1] - 1.58, 0, None)
    q[:, 0] = p[:, 0] + np.tan(np.radians(5)) * h
    return q


def cranium(p):
    q = _lean(p)
    d = ell(q, V(0, 1.648, 0.058), [0.096, 0.112, 0.132])
    d = smin(d, ell(q, V(0, 1.665, -0.02), [0.082, 0.085, 0.06]), 0.04)              # stretched back
    d = smax(d, (1.548 + 0.02 * np.clip((p[:, 2] - 0.03) / 0.06, 0, 1)) - p[:, 1], 0.02)  # cranial base
    for s in (1, -1):
        d = smax(d, -ell(p, V(0.106 * s, 1.59, 0.06), [0.014, 0.026, 0.03]), 0.012)   # temples
    return d


_FY = np.array([1.468, 1.50, 1.535, 1.57, 1.60, 1.64, 1.675])
_FW = np.array([0.066, 0.096, 0.114, 0.108, 0.1, 0.095, 0.086])      # half-width: a coffin lid seen front-on
_FB = np.array([0.13, 0.112, 0.104, 0.085, 0.05, 0.03, 0.03])        # how far back the face block reaches


def face(p):
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    w = np.interp(y, _FY, _FW)
    zb = np.interp(y, _FY, _FB)
    zf = 0.205 - 0.24 * x - 0.5 * np.clip(x - 0.075, 0, None) - 0.55 * np.clip(y - 1.645, 0, None)   # a flat mid-face turning back at the sides
    d = smax(x - w, z - zf, 0.016)
    d = smax(d, zb - z, 0.02)
    d = smax(d, smax(y - 1.675, 1.468 - y, 0.01), 0.016) * 0.82
    for s in (1, -1):
        d = smin(d, ell(p, V(0.097 * s, 1.531, 0.128), [0.02, 0.019, 0.026]), 0.014)   # cheekbones
        d = smin(d, _ARCH[s](p), 0.01)
    d = smin(d, _BROW(p), 0.012)
    d = smin(d, box(p, V(0, 1.494, 0.162), [0.062, 0.022, 0.04], r=0.016), 0.012)    # maxilla
    return d


def skull_f(p):
    d = smin(cranium(p), face(p), 0.04)
    d = smax(d, -sockets(p), 0.004)
    d = smax(d, -nose(p), 0.003)
    d = np.minimum(d, septum(p))                                                 # septum sliver inside the nose
    d = smax(d, -box(p, V(-0.118, 1.528, 0.124), [0.016, 0.014, 0.016], rot([0, 1, 1], 30), r=0.003), 0.003)   # chipped cheekbone
    # the crack over the crown: a shallow jagged groove
    d = smax(d, -_CRACK_F(p), 0.002)
    d = smax(d, -ell(p, V(0, 1.548, 0.05), [0.016, 0.012, 0.02]), 0.004)          # foramen
    return d + 0.0012 * noise3(p, 45, 11)


_CRACK_F = sweep(spline(CRACK, 0.002)[0], V(0, 1, 0), 0.0028, 0.0028)


def palate_dark(p):
    """Where the mouth lining is: behind the upper teeth, under the maxilla."""
    return (p[:, 1] < 1.498) & (p[:, 2] < 0.19 - 6 * p[:, 0] ** 2) & (np.abs(p[:, 0]) < 0.07)


def skull_colour(pos, nrm):
    c = BONE * (1 + 0.035 * noise3(pos, 30, 3) + 0.02 * noise3(pos, 120, 4))[:, None]
    # soot: under the brow ledge, round the nose
    under_brow = smoothstep(0.01, 0.0, np.abs(pos[:, 1] - 1.622)) * (pos[:, 2] > 0.14) * (nrm[:, 1] < 0.3)
    round_nose = smoothstep(0.016, 0.0, nose(pos))
    c = mix(c, SMOKE, np.clip(0.75 * under_brow + 0.8 * round_nose + 0.9 * cavity_dark(pos, soot=True), 0, 0.9))
    c = mix(c, HOLE, cavity_dark(pos))
    c = mix(c, HOLE, palate_dark(pos).astype(float))
    crack = smoothstep(0.008, 0.002, _CRACK_F(pos))
    return mix(c, SMOKE * 0.6, crack)


def socket_outline(s, p, big):
    """The socket's outline seen down its axis (in-plane signed distance, no narrowing and no
    rim cut): what reads as the hole from the front."""
    su, sv, _ = s.local(p)
    if big:
        return np.hypot(su, sv) - 0.037
    tip = V(np.cos(np.radians(-48)), np.sin(np.radians(-48))) * 0.041
    q = np.stack([su, sv, np.zeros_like(su)], 1)
    return sd_round_cone(q, V(0, 0, 0), V(tip[0], tip[1], 0), 0.025, 0.0028)


def cavity_dark(pos, soot=False):
    """How dark the cavity lining is: by depth below each socket's rim plane and behind the nose's
    opening, only on the cavity walls and only inside each socket's own outline, so the dark stops
    at the rim instead of smudging past it (a panda look). The walls of the outer rim's cut-back
    notch, outside the outline, get soot instead (soot=True returns that amount)."""
    out = np.zeros(len(pos))
    sm = np.zeros(len(pos))
    for s, big in ((R_SOCK, True), (L_SOCK, False)):
        near = smoothstep(0.003, 0.001, socket_cavity(s, pos, big))
        _, _, sw = s.local(pos)
        depth = smoothstep(0.0015, 0.0075, -sw)
        core = smoothstep(0.0015, -0.0035, socket_outline(s, pos, big))
        out = np.maximum(out, near * depth * core)
        sm = np.maximum(sm, near * smoothstep(0.0, 0.004, -sw) * (1 - core))
    near = smoothstep(0.003, 0.001, nose(pos)) * smoothstep(0.0, 0.002, septum(pos))
    out = np.maximum(out, near * smoothstep(0.2035, 0.1975, pos[:, 2] + 0.24 * np.abs(pos[:, 0])))
    return sm if soot else out


def onto(f, pts, iters=8, e=0.0005):
    """Points pulled onto the surface of field f (for stitches and decals)."""
    p = np.asarray(pts, float).copy()
    for _ in range(iters):
        d = f(p)
        g = normalize(np.stack([f(p + dd) - f(p - dd) for dd in np.eye(3) * e], 1))
        p = p - g * d[:, None]
    return p


def surface_normal(f, p, e=0.0008):
    return normalize(np.stack([f(p + dd) - f(p - dd) for dd in np.eye(3) * e], 1))


def crack_stitches(f):
    """Five twine X-stitches laced across the crack (6 mm thread, 3 cm crosses)."""
    P, _ = spline(CRACK, 0.002)
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    meshes = []
    for k in range(5):
        s = L[-1] * (0.1 + 0.8 * k / 4)
        i = int(np.searchsorted(L, s))
        c = onto(f, P[i:i + 1])[0]
        n = surface_normal(f, c[None])[0]
        t = normalize(P[min(i + 3, len(P) - 1)] - P[max(i - 3, 0)])
        b = normalize(np.cross(n, t))
        for sgn in (1, -1):
            a0, a1 = c + (t * sgn + b) * 0.0106, c - (t * sgn + b) * 0.0106
            mid = c + n * 0.004
            pts = onto(f, [a0, a1]) + n * 0.002
            meshes.append(tube_mesh([pts[0], mid, pts[1]], [0.003, 0.0032, 0.003], seg=4))
    return join_meshes(meshes)


# ---- teeth ---------------------------------------------------------------------------------------
def arch(s, R, zc, y):
    """A point along a dental arch: s = arc length from the middle (signed), radius R."""
    phi = s / R
    return V(R * np.sin(phi), y, zc + R * np.cos(phi)), V(np.cos(phi), 0, -np.sin(phi))


def teeth_f(items):
    """items: [(centre, tangent, half sizes)] -> a field of blocky rounded teeth."""
    def f(p):
        d = np.full(len(p), 1e9)
        for c, t, h in items:
            out = np.cross(t, V(0, 1, 0))
            R = np.stack([t, V(0, 1, 0), -out], 1)
            d = np.minimum(d, box(p, c, h, R, r=0.0035))
        return d
    return f


UPPER = []
for k in range(8):
    s = (k - 3.5) * 0.018                      # 1.4 cm teeth with 4 mm grooves
    c, t = arch(s, 0.075, 0.13, 1.4865)
    UPPER.append((c, t, [0.007, 0.0105, 0.0065]))
CORN_TOOTH = 2                                  # the upper-right canine: a kernel of seed corn
LOWER = []
for k in range(7):
    s = (k - 3) * 0.018
    outer = k in (0, 6)
    c, t = arch(s, 0.073 + (0.009 if outer else 0), 0.13, 1.4655 + (0.004 if outer else 0))
    LOWER.append((c, t, [0.0068, 0.0125 if outer else 0.0085, 0.006]))


def upper_teeth_colour(pos, nrm):
    c = BONE * (1.02 + 0.03 * noise3(pos, 90, 7))[:, None]
    corn = np.linalg.norm(pos - UPPER[CORN_TOOTH][0], axis=1) < 0.012
    c = mix(c, SMOKE, smoothstep(1.478, 1.496, pos[:, 1]) * 0.7)          # candle smoke on the upper teeth
    c[corn] = CORN * (1 + 0.05 * noise3(pos[corn], 200, 2))[:, None]
    return c


# ---- the jaw (sculpted shut, then hung ajar) -------------------------------------------------------
def _jaw_closed():
    body_pts = [V(0.084, 1.458, 0.094), V(0.078, 1.452, 0.14), V(0.052, 1.448, 0.18), V(0, 1.449, 0.196)]
    body_pts = body_pts + [V(-x, y, z) for x, y, z in body_pts[-2::-1]]
    P, _ = spline(body_pts, 0.002)
    body = sweep(P, V(0, 1, 0), np.full(len(P), 0.018), np.full(len(P), 0.012))
    rami = [sweep(spline([V(0.082 * s, 1.456, 0.096), V(0.081 * s, 1.5, 0.097), V(0.079 * s, 1.54, 0.1), V(0.078 * s, 1.562, 0.1)], 0.002)[0],
                  V(0, 0, 1), 0.019, 0.0075) for s in (1, -1)]

    def f(p):
        d = body(p)
        d = smin(d, box(p, V(0, 1.452, 0.19), [0.036, 0.0145, 0.013], r=0.008), 0.012)        # square chin
        for s, r in zip((1, -1), rami):
            d = smin(d, r(p), 0.012)
            d = smin(d, ell(p, V(0.078 * s, 1.565, 0.1), [0.011, 0.008, 0.009]), 0.006)      # condyles
            d = smax(d, -capsule(p, V(0.07 * s, 1.464, 0.098), V(0.1 * s, 1.464, 0.098), 0.0045), 0.002)   # drilled holes
        # the left hinge is cracked
        d = smax(d, -box(p, V(0.08, 1.535, 0.1), [0.02, 0.0018, 0.03], rot([0, 0, 1], 25), r=0.0005), 0.0015)
        floor = ell(p, V(0, 1.456, 0.145), [0.06, 0.007, 0.045])                                # the mouth's dark floor
        return np.minimum(d + 0.001 * noise3(p, 45, 12), floor)
    return f


def capsule(p, a, b, r):
    ab = b - a
    t = np.clip((p - a) @ ab / (ab @ ab), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1) - r


JAW_CLOSED = _jaw_closed()


def jaw_colour(pos, nrm):
    q = HINGE + (pos - HINGE) @ JAW_R                # back to the shut pose
    c = BONE * (1 + 0.035 * noise3(q, 30, 5))[:, None]
    inner = (q[:, 1] > 1.452) & (q[:, 2] < 0.188 - 6 * q[:, 0] ** 2) & (np.abs(q[:, 0]) < 0.066)
    return mix(c, HOLE, inner.astype(float))


# ---- twine bows on the jaw ------------------------------------------------------------------------
def jaw_ties():
    meshes = []
    for s in (1, -1):
        hole = V(0.085 * s, 1.464, 0.098)
        bow = V(0.099 * s, 1.508, 0.112)
        loop = [hole + V(0.008 * s, 0.0, -0.006), hole + V(0.01 * s, -0.012, 0.0), hole + V(0.0, -0.012, 0.008),
                hole + V(0.008 * s, 0.006, 0.01), V(0.094 * s, 1.488, 0.11), bow]
        meshes.append(tube_mesh(spline(loop, 0.006)[0][::2], 0.003, seg=4))
        for ang in (35, 145):                                       # two loops of the bow
            r = np.radians(ang)
            d = V(np.cos(r) * s * 0.9, np.sin(r) * 0.25, 0.25)
            ring = [bow + d * 0.017 * np.sin(t) + V(0, 0.006, 0.004) * np.cos(t) - V(0, 0.006, 0.004) for t in np.linspace(0, np.pi, 5)]
            meshes.append(tube_mesh(ring, 0.003, seg=4))
        for ang in (-60, -115):                                     # two tails
            r = np.radians(ang)
            d = V(np.cos(r) * s, np.sin(r), 0.2)
            meshes.append(tube_mesh([bow, bow + d * 0.012 + V(0, 0, 0.003), bow + d * 0.022], [0.003, 0.0028, 0.0022], seg=4))
        meshes.append(tube_mesh([bow - V(0.004 * s, 0, 0), bow + V(0.004 * s, 0, 0.002)], 0.0045, seg=4))   # the knot
    pos, tris, nrm = join_meshes(meshes)
    return jaw_pos(pos), tris, nrm @ JAW_R.T


# ---- pips ----------------------------------------------------------------------------------------
def pip_centre(s, behind=0.012):
    return s.c - s.a * behind


def pip_f(s, h, w, lean, kink=0.0):
    """A small candle flame standing in the socket: a round bowl a third of the way up (wider than
    a drop's), a long tip leaning `lean` degrees toward his right (-X), with an S `kink` (degrees
    the other way at mid height). Flattened front to back."""
    c = pip_centre(s)
    a = s.a
    side = normalize(V(-1, 0, 0) - a * (a @ V(-1, 0, 0)))
    bowl = c + V(0, -h / 2 + 0.5 * w, 0)
    mid = c + V(0, 0.12 * h, 0) + side * (np.tan(np.radians(lean * 0.4 - kink)) * 0.45 * h)
    top = c + V(0, h / 2 - 0.0012, 0) + side * (np.tan(np.radians(lean)) * 0.9 * h * 0.5)
    rb, rm = 0.52 * w, 0.27 * w

    def f(p):
        q = p - c
        dz = q @ a
        q = q - a[None] * dz[:, None] * (1 - 1 / 0.6)           # flattened front to back
        q = q + c
        d = smin(sd_round_cone(q, bowl, mid, rb, rm), sd_round_cone(q, mid, top, rm, 0.0011), 0.004)
        return d * 0.6
    return f, c, bowl[1] - rb, h + 0.02 * w


def pip_colour(bottom, h):
    """A pilot-blue bead at the root (the lowest eighth), a pale gold core, a warmer tip."""
    def f(pos, nrm):
        t = (pos[:, 1] - bottom) / h
        c = mix(ROOT, PIP, smoothstep(0.05, 0.16, t)[:, None] * np.ones((1, 3)))
        return mix(c, PIP_TIP, smoothstep(0.5, 0.95, t)[:, None] * np.ones((1, 3)))
    return f


def throat_f(p):
    """The dark back of the mouth: a curtain behind the jaw's floor, bowed forward at its sides,
    seen only when the jaw drops (dark on both faces, so no angle shows a pale card)."""
    x, y, z = p[:, 0], p[:, 1] - 1.478, p[:, 2] - 0.118 - 0.25 * p[:, 0] ** 2
    a, b = 0.05, 0.021                                  # an oval, not a box: from behind it reads as shadow
    k0 = np.hypot(x / a, y / b)
    k1 = np.hypot(x / a ** 2, y / b ** 2)
    d2 = k0 * (k0 - 1) / np.maximum(k1, 1e-9)
    dz = np.abs(z) - 0.0025
    return np.hypot(np.maximum(d2, 0), np.maximum(dz, 0)) + np.minimum(np.maximum(d2, dz), 0) - 0.0015


def add_head(ch, rig):
    lo, hi = V(-0.135, 1.44, -0.1), V(0.135, 1.785, 0.24)
    ch.add("skull", skull_f, lo, hi, 0.0022, skull_colour, "Head", tris=2950, inside=lambda p: np.minimum(sockets(p), nose(p)))
    ch.add_mesh("skullstitch", crack_stitches(skull_f), HEMP, "Head", pattern="rope")
    ch.add("teethup", teeth_f(UPPER), V(-0.08, 1.46, 0.1), V(0.08, 1.51, 0.225), 0.0012, upper_teeth_colour, "Head", tris=420)
    jaw = jaw_rest(JAW_CLOSED)
    ch.add("jaw", jaw, V(-0.11, 1.41, 0.06), V(0.11, 1.6, 0.225), 0.0022, jaw_colour, "Jaw", tris=720)
    lower = jaw_rest(teeth_f(LOWER))
    ch.add("teethlow", lower, V(-0.09, 1.43, 0.1), V(0.09, 1.5, 0.23), 0.0012,
           lambda pos, nrm: BONE * (1.02 + 0.03 * noise3(pos, 90, 8))[:, None], "Jaw", tris=340)
    ch.add_mesh("jawties", jaw_ties(), HEMP, "Jaw", pattern="rope")
    # the dark back of the mouth: a curtain behind the jaw's floor, seen only when the jaw drops
    ch.add("throat", throat_f, V(-0.07, 1.44, 0.09), V(0.07, 1.51, 0.14), 0.003, HOLE * 1.4, "Head", tris=60, ao=0)
    for s, name, h, w, glow, lean, kink in ((R_SOCK, "EyeR", 0.040, 0.026, "pipR", 13, 0), (L_SOCK, "EyeL", 0.032, 0.021, "pipL", 9, 7)):
        f, c, bottom, hh = pip_f(s, h, w, lean, kink)
        ch.add("pip" + name[-1], f, c - 0.035, c + 0.035, 0.0011, pip_colour(bottom, hh), name, mat="glow", glow=glow, tris=120, ao=0)


def eye_offsets():
    """The pips' centres relative to the Head joint (the EyeL / EyeR bones)."""
    return (pip_centre(L_SOCK) - HEAD).round(4).tolist(), (pip_centre(R_SOCK) - HEAD).round(4).tolist()
