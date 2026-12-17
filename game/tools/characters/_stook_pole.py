"""Stook's bo staff: his lamplighter's pole, re-cut as a fighting staff (game/docs/character-bible.md
section 3.1; the combat design's staff). Separate rigid props:

- `pole`: straight ash 1.825 long with one gentle hand-cut bend, shaft radius about 0.022, two
  Valley-ticking grip bands (the rear one centred 0.62 from the foot for the right hand's C-hook
  channel, the front one at 1.10 for the left hand) and a turned wooden ferrule cap on the foot.
  At the head the lamplighter's fittings are kept as they were (scale 1.0): a tin snuffer bell
  seated mouth-down on the very tip (coaxial with the shaft, on an iron ferrule: no bracket arm),
  a small open iron J-hook below it (its shank strapped along the back of the shaft, one curl of
  about 200 degrees rolling back and down, its throat 0.15 below the tip, open toward the ground
  and never a closed ring), a wick clamp with an unlit cream wick and one bent nail.
- `tether`: the 0.20 frayed rope on the nail (a pendulum the game swings).
- `irons`: the cold-iron shoe (a 0.12 cap ringed with hobnails) that slips over the ferrule cap
  on the foot end. Hidden until earned (`info.irons.hidden`).

The staff is sculpted where it rides stowed in the bind pose (STAFF.stow in chars/staff.js, the
rest pose's root space): head end over his right shoulder, foot behind his left hip, 43 degrees
from vertical seen from behind, carried on Spine2. Its frame: origin at the rear grip on the
shaft, y up the shaft toward the tip, z its front (the hook curls toward -z, away from him)."""

import numpy as np

from sculpt import (box, capsule, hexcol, join_meshes, mix, noise3, normalize, planar_u, smax, smin, smoothstep, sphere, sweep,
                    torus, tube_mesh)

V = lambda *a: np.array(a, float)  # noqa: E731

ASH = hexcol("#6B6257")
ASH_DARK = hexcol("#4A433B")
CAP_WOOD = hexcol("#574E45")
END_GRAIN = hexcol("#8A7A60")
TIN = hexcol("#6F6A5E")
VERDIGRIS = hexcol("#4F7A6B")
IRON = hexcol("#3C4048")
WICK = hexcol("#E8DCAE")
CHAR = hexcol("#1A1614")
HEMP = hexcol("#A08C5F")
TICK_GROUND = hexcol("#BFAF8A")

# ---- where it rides: STAFF.stow, in the rest pose's root space (T-pose, facing +Z) ------------------
# The bake raises Stook 5.4 mm to stand his soles on the floor, so the sculpting space sits that
# much lower than the root space the game measures in.
LIFT = 0.0054
STOW_FOOT = V(0.47, 0.565, -0.28)
STOW_TIP = V(-0.77, 1.90, -0.38)
FOOT = STOW_FOOT - V(0, LIFT, 0)
TIP = STOW_TIP - V(0, LIFT, 0)
AXIS = normalize(TIP - FOOT)
Z = normalize(V(0, 0, 1) - AXIS * AXIS[2])   # its front: toward his back (the hook curls away from him)
X = np.cross(AXIS, Z)
R = np.stack([X, AXIS, Z], 1)                # columns: the prop's x, y, z in sculpting space
LENGTH = float(np.linalg.norm(TIP - FOOT))   # 1.825, foot to the bell's button
GRIPS = {"rear": 0.62, "front": 1.10}        # band centres, metres from the foot
GRIP = GRIPS["rear"]                         # the frame's origin
O = FOOT + AXIS * GRIP
S0, S1 = -GRIP, LENGTH - GRIP                # the staff runs from s = -0.62 (foot) to +1.205 (tip)
FRONT = GRIPS["front"] - GRIP
BAND = 0.075                                 # each grip band reaches 7.5 cm either side of its centre
PIVOT = 1.0                                  # the sling's upper loop (m from the foot): the stabiliser turns about it
LOW_LOOP = 0.48                              # the belt loop round the shaft (m from the foot)
# The head's fittings keep the old pole's numbers, measured from its grip, whose tip stood 0.793
# above it: head coordinates h = s - H0.
H0 = S1 - 0.793
WOOD_END = H0 + 0.692                        # the wood ends inside the iron ferrule under the bell
BEND_END = H0 + 0.30                         # straight from here up through the fittings


def to_world(q):
    return O + np.asarray(q, float) @ R.T


def to_local(p):
    return (p - O) @ R


def local(f):
    return lambda p: f(to_local(p))


def bends(s):
    """The hand-cut bend: one gentle bow away from his back (-z) through the middle and a slight
    drift to the side higher up; straight at the foot and through the head's fittings. Offsets
    (dx, dz) of the centreline from the foot-to-tip line, in the prop's frame."""
    u = np.clip((np.asarray(s, float) - S0) / (BEND_END - S0), 0, 1)
    bow = np.sin(np.pi * u) ** 2
    dz = -0.013 * bow
    dx = 0.006 * bow * np.sin(np.pi * (1.6 * u - 0.45))
    return dx, dz


def _centre(s):
    dx, dz = bends(s)
    return np.stack([dx, np.asarray(s, float), dz], -1)


def shaft_r(s):
    """About 0.022, a little uneven (hand-cut), thinning toward the head so its old fittings sit snug."""
    s = np.asarray(s, float)
    h = s - H0
    wob = 0.03 * np.sin(s * 23 + 0.5) * (1 - smoothstep(0.15, 0.35, h))
    return 0.022 * (1 - 0.18 * smoothstep(0.05, 0.70, h)) * (1 + wob)


def _hc(h):
    """The shaft's centre at head coordinate h (the fittings' frame)."""
    c = _centre(np.asarray(h, float) + H0)
    return c - V(0, H0, 0)


def shaft_point(m):
    """The shaft's centre m metres up from the foot, in sculpting space (where the sling's loops go)."""
    return to_world(_centre(np.array([m - GRIP]))[0])


def shaft_dir(m):
    """The shaft's direction there (sculpting space)."""
    a, b = _centre(np.array([m - GRIP - 0.01, m - GRIP + 0.01]))
    return normalize((b - a) @ R.T)


_S = np.arange(S0 + 0.02, WOOD_END, 0.003)
_SHAFT = sweep(_centre(_S), V(1, 0, 0), shaft_r(_S), shaft_r(_S))
GRIP_R = 0.0245                              # the wrapped bands stand 2-3 mm proud of the shaft (the C-hook channel is 4.5 cm)
_BS = np.arange(-BAND - 0.006, BAND + 0.0061, 0.003)
_BANDS = [sweep(_centre(_BS + c), V(1, 0, 0), GRIP_R, GRIP_R) for c in (0.0, FRONT)]


def _theta(q):
    dx, dz = bends(q[:, 1])
    return np.arctan2(q[:, 0] - dx, q[:, 2] - dz)


def _rho(q):
    dx, dz = bends(q[:, 1])
    return np.hypot(q[:, 0] - dx, q[:, 2] - dz)


def shaft_local(q):
    th = _theta(q)
    d = _SHAFT(q)
    # grain grooves along the wood and two knots
    d = d + 0.0009 * np.abs(np.sin(th * 5 + 9 * q[:, 1] + 0.6 * noise3(q, 30, 2))) - 0.0006
    for s, a in ((0.27, 2.2), (-0.36, -0.9)):
        c = _centre(np.array([s]))[0]
        d = smin(d, sphere(q, c + 0.019 * V(np.sin(a), 0, np.cos(a)), 0.0095), 0.006)
    # under the grip bands the wood is carved down, so only the wraps' surfaces show there (no z-fight)
    under = _rho(q) - 0.0185
    for c in (0.0, FRONT):
        d = smax(d, -smax(-under, np.abs(q[:, 1] - c) - BAND + 0.004, 0.003), 0.002)
    return d


def band_local(q):
    """The two ticking grip bands: a strip wound round, a fatter turn of wrap at each end."""
    th = _theta(q)
    d = np.minimum(_BANDS[0](q), _BANDS[1](q))
    wrap = np.abs(np.sin((q[:, 1] * 2 * np.pi / 0.024) + th * 0.5))
    d = d + 0.0009 * wrap
    near = np.where(np.abs(q[:, 1]) < np.abs(q[:, 1] - FRONT), 0.0, FRONT)
    d = smax(d, np.abs(q[:, 1] - near) - BAND - 0.003 * noise3(q, 120, 3), 0.004)    # bevelled ends
    for c in (0.0, FRONT):
        for y0 in (c - BAND + 0.008, c + BAND - 0.008):
            d = smin(d, torus(q, _centre(np.array([y0]))[0], GRIP_R + 0.0005, 0.0032), 0.003)
    return d


CAP = (S0, S0 + 0.071)                       # the turned ferrule cap on the foot (s range)
CAP_R = 0.0252


def cap_mesh():
    """A plain turned wooden cap on the foot: a collar with a bevelled foot and a bead at its top
    (a turned profile, so it is a direct mesh; the decimator cannot take so small a solid low)."""
    s = np.array([CAP[0], CAP[0] + 0.004, CAP[1] - 0.009, CAP[1] - 0.005, CAP[1]])
    r = np.array([0.0205, CAP_R, CAP_R, CAP_R + 0.0022, 0.0236])
    return tube_mesh(to_world(np.stack([np.zeros(len(s)), s, np.zeros(len(s))], 1)), r, seg=8)


def wood_colour(pos, nrm):
    q = to_local(pos)
    g = 0.5 + 0.5 * noise3(q * V(3, 0.25, 3), 40, 6)
    c = mix(ASH_DARK, ASH, 0.5 + 0.5 * g)
    soot = smoothstep(H0 + 0.55, H0 + 0.75, q[:, 1])                  # smoke from the lamps he lit, under the bell
    c = mix(c, ASH_DARK * 0.7, (0.5 * soot)[:, None])
    worn = np.zeros(len(q))                                            # hand-polished paler either side of the bands
    for cc in (0.0, FRONT):
        worn = np.maximum(worn, smoothstep(BAND + 0.06, BAND, np.abs(q[:, 1] - cc)))
    return mix(c, ASH * 1.12, (0.35 * worn)[:, None])


def cap_colour(pos, nrm):
    q = to_local(pos)
    c = CAP_WOOD * (1 + 0.08 * noise3(q * V(3, 0.4, 3), 50, 3))[:, None]
    end = smoothstep(CAP[0] + 0.002, CAP[0] + 0.0005, q[:, 1])           # the flat foot: pale end grain
    return mix(c, END_GRAIN, end[:, None])


# ---- iron and tin fittings (head coordinates h) ----------------------------------------------------
# The snuffer bell sits on the very tip, coaxial with the shaft and mouth-down over an iron
# ferrule that caps the wood (no bracket arm: the top must never read as a gallows). It is cocked
# 4 degrees toward the front, hand-made.
FERRULE = (0.672, 0.706)                  # the iron sleeve over the wood's end (h range)
_FC = _hc(np.array([0.68]))[0]           # the shaft's centre there
BELL_D = normalize(V(0, -1.0, -0.07))    # the bell's axis, crown to mouth (mouth-down, its crown leaning forward)
BELL_T = _FC + V(0, 0.103, 0.0)          # the top of the bell's rounded crown
BELL_L = 0.08                             # crown top to mouth
BELL_RD = 0.0165                          # the crown's dome radius
BELL_M = BELL_T + BELL_D * BELL_L         # the mouth's centre (6 cm across)
BELL_A = BELL_T + BELL_D * BELL_RD        # the dome's centre
TOP = BELL_T - BELL_D * 0.01              # the very tip: the button on the crown


def head(f):
    """A field written in head coordinates, as a field in sculpting space."""
    return lambda p: f(to_local(p) - V(0, H0, 0))


def h_to_world(q):
    return to_world(np.asarray(q, float) + V(0, H0, 0))


def _bell_r(a):
    """The bell's profile: a rounded crown, a narrow waist, then a flared skirt (never a cone)."""
    t = np.clip((a - BELL_RD) / (BELL_L - BELL_RD), 0, 1)
    return BELL_RD + 0.0145 * t ** 2.2


def bell_head(q):
    o = q - BELL_T
    a = o @ BELL_D
    rho = np.linalg.norm(o - a[:, None] * BELL_D, axis=1)
    wall = np.abs(rho - _bell_r(a)) * 0.85 - 0.0022
    d = smax(wall, smax(BELL_RD - a, a - BELL_L, 0.002), 0.002)
    d = smin(d, sphere(q, BELL_A, BELL_RD + 0.0006), 0.004)                     # the solid rounded crown
    d = smin(d, capsule(q, BELL_T - BELL_D * 0.004, BELL_T + BELL_D * 0.002, 0.0062), 0.004)   # a squat button on top
    lip = torus(q, BELL_M - BELL_D * 0.0015, 0.0305, 0.0034, axis=BELL_D)
    d = smin(d, lip, 0.003)
    # the iron ferrule capping the wood, and the neck rod it carries up into the crown
    f0, f1 = _hc(np.array(FERRULE))
    d = smin(d, capsule(q, f0, f1, 0.0205), 0.003)
    d = smin(d, torus(q, f1 - V(0, 0.002, 0), 0.0205, 0.0028), 0.002)             # a bead round its top
    d = smin(d, capsule(q, f1, BELL_A, 0.0075), 0.006)
    return d


def bell_inside(p):
    """The bell's hollow (its walls go dark): inside the skirt, below the crown."""
    q = to_local(p) - V(0, H0, 0)
    o = q - BELL_T
    a = o @ BELL_D
    rho = np.linalg.norm(o - a[:, None] * BELL_D, axis=1)
    # scaled so the inner wall (2.6 mm inside r) reads as deep in the cavity and the outer wall not at all
    return np.maximum((rho - _bell_r(a) + 0.001) * 15, np.maximum((BELL_RD + 0.006 - a) * 3, (a - BELL_L + 0.004) * 3))


# The J-hook: its shank lies along the back of the shaft (strapped to it), then one curl of about
# 200 degrees rises off the pole and rolls backward and down, so it opens downward and away from
# the shaft (a gap of 8-9 cm, never a ring), ending in a blunt knob pointing down and back. Its
# throat (where a hung collar rests) is 0.150 below the tip.
HOOK_S = (0.5286, 0.6086)                 # the shank's ends (h)
HOOK_R = 0.041                            # the curl's centreline radius (about 5 cm to its outside)
HOOK_BAR = 0.0066


def _hook_points():
    s1 = HOOK_S[1]
    c1 = _hc(np.array([s1]))[0]
    zb = -(0.0195 + HOOK_BAR - 0.001)                       # the shank's offset behind the shaft's centre
    shank = [_hc(np.array([s]))[0] + V(0, 0, zb) for s in np.linspace(HOOK_S[0], s1, 3)]
    C = c1 + V(0, 0, zb - HOOK_R)
    th = np.radians(np.linspace(0, 198, 14))[1:]
    lean = np.linspace(0, 0.006, len(th))                     # hand-forged: the curl drifts a little sideways
    curl = [C + V(l, HOOK_R * np.sin(t), HOOK_R * np.cos(t)) for t, l in zip(th, lean)]
    end = curl[-1]
    tail = [end + normalize(V(0, -1, -0.32)) * 0.012]
    return np.array(shank + curl + tail)


def hook_mesh():
    P = _hook_points()
    n = len(P)
    r = np.full(n, HOOK_BAR)
    r[3:] = np.linspace(HOOK_BAR, 0.0058, n - 3)
    r[-1] = 0.0068                                             # a blunt knob at the tip
    P = np.vstack([P, P[-1] + normalize(P[-1] - P[-2]) * 0.006])
    r = np.append(r, 0.0035)
    P0 = np.vstack([P[0] - normalize(P[1] - P[0]) * 0.004, P])     # a rounded foot on the shank
    r = np.append(0.0035, r)
    return tube_mesh(h_to_world(P0), r, seg=5)


def hook_seat():
    """Where a hung thing rests: the inside of the curl's crown (head coordinates)."""
    c1 = _hc(np.array([HOOK_S[1]]))[0]
    zb = -(0.0195 + HOOK_BAR - 0.001)
    return c1 + V(0, HOOK_R - HOOK_BAR, zb - HOOK_R)


def hook_head(q):
    """The two straps holding the hook's shank to the shaft, each with a rivet head."""
    d = np.full(len(q), 1e9)
    for s in (HOOK_S[0] + 0.014, HOOK_S[1] - 0.018):
        c = _hc(np.array([s]))[0]
        d = np.minimum(d, torus(q, c + V(0, 0, -0.003), 0.0232, 0.0034))
        d = smin(d, sphere(q, c + V(0, 0, -(0.0195 + 2 * HOOK_BAR) + 0.002), 0.0048), 0.002)
    return d


def _bend_at(h):
    """The shaft's centreline offset at head coordinate h, so fittings sit on the wood."""
    c = _hc(np.array([h]))[0]
    return V(c[0], 0.0, c[2])


_CO = _bend_at(0.50)


def clamp_head(q):
    d = torus(q, _CO + V(0, 0.50, 0), 0.0185, 0.0048)
    d = smin(d, box(q, _CO + V(0.0, 0.505, 0.024), [0.008, 0.012, 0.006], r=0.002), 0.003)
    d = smin(d, capsule(q, _CO + V(0, 0.508, 0.027), _CO + V(0, 0.532, 0.036), 0.0062), 0.003)   # the wick holder
    d = smin(d, capsule(q, _CO + V(0.006, 0.497, 0.03), _CO + V(0.014, 0.497, 0.03), 0.003), 0.002)  # the clamp's screw
    return d


def metal_colour(pos, nrm):
    q = to_local(pos)
    v = smoothstep(0.1, 0.6, noise3(q, 55, 8)) * 0.9
    return mix(TIN, VERDIGRIS, v[:, None])


WICK_TOP = _CO + V(0, 0.562, 0.045)


def wick_mesh():
    P = h_to_world(_CO + np.array([V(0, 0.528, 0.034), V(0, 0.545, 0.04), V(0, 0.562, 0.045)]))
    return tube_mesh(P, [0.0036, 0.0034, 0.0028], seg=6)


def wick_colour(pos, nrm):
    q = to_local(pos) - V(0, H0, 0)
    return mix(WICK, CHAR, smoothstep(0.553, 0.562, q[:, 1])[:, None])


# The nail stands out of the shaft's lower side as it rides (-x: down and out over his right
# shoulder), so the tether hangs clear of the shaft below it.
_NO = _bend_at(0.40)
NAIL = _NO + V(-0.04, 0.401, 0.002)        # where the tether is tied (head coordinates)


def nail_mesh():
    shank = h_to_world(_NO + np.array([V(-0.012, 0.40, 0.0), V(-0.03, 0.401, 0.0), V(-0.043, 0.405, 0.0), V(-0.047, 0.418, 0.0)]))
    head_ = h_to_world(_NO + np.array([V(-0.046, 0.418, 0.0), V(-0.048, 0.424, 0.0)]))
    return join_meshes([tube_mesh(shank, [0.003, 0.003, 0.0028, 0.0028], seg=5), tube_mesh(head_, [0.0055, 0.0055], seg=7)])


# ---- the tether: its own prop, hanging straight down from the nail -----------------------------
TETHER_O = h_to_world(NAIL)


def tether_mesh():
    rng = np.random.default_rng(11)
    n = 8
    t = np.linspace(0, 1, n)
    main = TETHER_O + np.stack([0.008 * np.sin(t * 2.2), -0.19 * t, 0.01 * np.sin(t * 3.1 + 0.4)], 1)
    knot = TETHER_O + np.array([[0.0, 0.006, -0.008], [0.009, 0.0, 0.0], [0.0, -0.006, 0.008], [-0.009, 0.002, 0.0], [0.0, 0.006, -0.008]])
    parts = [tube_mesh(main, np.full(n, 0.0055), seg=5), tube_mesh(knot, 0.0045, seg=4)]
    end = main[-1]
    for k in range(3):                                         # a plain cut end, a little unlaid
        a = rng.uniform(0, 2 * np.pi)
        d = V(np.cos(a) * 0.35, -1, np.sin(a) * 0.35)
        parts.append(tube_mesh(np.array([end + V(0, 0.01, 0), end + d * 0.008, end + d * 0.016]), [0.0028, 0.0022, 0.0012], seg=3))
    return join_meshes(parts)


# ---- the irons: a cold-iron shoe over the ferrule cap, ringed with hobnails ---------------------
IRONS = (S0 - 0.003, S0 + 0.12)          # the shoe's sole (3 mm under the wood) to its rim


def irons_mesh():
    s = np.array([IRONS[0], IRONS[0] + 0.004, IRONS[0] + 0.012, IRONS[1] - 0.012, IRONS[1] - 0.005, IRONS[1]])
    r = np.array([0.024, 0.0294, 0.0302, 0.0292, 0.0312, 0.0288])
    P = np.stack([np.zeros(len(s)), s, np.zeros(len(s))], 1)
    parts = [tube_mesh(to_world(P), r, seg=10)]
    for k in range(6):                                         # hobnails: square forged heads round the toe
        a = np.radians(30 + 60 * k)
        n = V(np.sin(a), 0, np.cos(a))
        c = V(0, IRONS[0] + 0.026 + 0.004 * (k % 2), 0)
        parts.append(tube_mesh(to_world([c + n * 0.0288, c + n * 0.0352]), [0.0058, 0.0026], seg=4))
    return join_meshes(parts)


def irons_colour(pos, nrm):
    q = to_local(pos)
    c = IRON * (1 + 0.1 * noise3(q, 70, 5))[:, None]
    proud = smoothstep(0.0304, 0.034, _rho(q))                        # the hobnail heads and the rim, rubbed bright
    return mix(c, IRON * 1.45, proud[:, None])


# ---- the sockets ----------------------------------------------------------------------------------
def held_frame(rig, channel):
    """The staff's frame when held in the right hand's C-hook: the rear grip in the channel, the
    shaft along the channel toward the thumb, the front toward the back of the hand."""
    c_local = channel
    W = rig.W[rig.i["LeftHand"]]
    origin = rig.at("LeftHand", c_local) * [-1, 1, 1]
    y = (W @ V(0, 0, 1)) * [-1, 1, 1]
    z = (W @ V(0, 1, 0)) * [-1, 1, 1]
    z = normalize(z - y * (z @ y))
    x = np.cross(y, z)
    return origin, np.stack([x, y, z], 1)


def grip_centre():
    """The rear grip's centre on the bent shaft (the prop frame's origin), in the sculpting frame."""
    return _centre(np.array([0.0]))[0]


def add_pole(ch, rig, channel):
    g = grip_centre()
    FO = to_world(g)                          # the prop's frame sits on the shaft at the rear grip
    ch.prop("pole", "Spine2", FO, R)
    ch.socket("stowed", "Spine2", FO, R)
    Oh, Rh = held_frame(rig, channel)
    ch.socket("held", "RightHand", Oh, Rh)
    lo, hi = np.minimum(FOOT, TIP) - 0.06, np.maximum(FOOT, TIP) + 0.06
    ch.add("pole_shaft", local(shaft_local), lo, hi, 0.0034, wood_colour, "Spine2", prop="pole", tris=400)
    ch.region("grip", base="ticking", stripe="#4E5A74", scale=0.6, fade=0.0)
    blo, bhi = to_world(V(0, -0.1, 0)), to_world(V(0, FRONT + 0.1, 0))
    ch.add("pole_grip", local(band_local), np.minimum(blo, bhi) - 0.035, np.maximum(blo, bhi) + 0.035, 0.0022, TICK_GROUND, "Spine2",
           prop="pole", pattern="grip", puv=lambda pos: planar_u(pos, O + AXIS * 0.02, AXIS), tris=230)
    ch.add_mesh("pole_cap", cap_mesh(), cap_colour, "Spine2", prop="pole")
    tlo, thi = h_to_world(V(0, 0.65, 0)), h_to_world(V(0, 0.82, 0))
    ch.add("pole_bell", head(bell_head), np.minimum(tlo, thi) - 0.05, np.maximum(tlo, thi) + 0.05, 0.0017, metal_colour, "Spine2",
           prop="pole", mat="metal", tris=230, inside=bell_inside)
    ch.add_mesh("pole_hook", hook_mesh(), metal_colour, "Spine2", prop="pole", mat="metal")
    slo, shi = h_to_world(V(0, HOOK_S[0] - 0.02, 0)), h_to_world(V(0, HOOK_S[1] + 0.02, 0))
    ch.add("pole_hookstrap", head(hook_head), np.minimum(slo, shi) - 0.05, np.maximum(slo, shi) + 0.05, 0.0015, metal_colour, "Spine2",
           prop="pole", mat="metal", tris=90)
    klo, khi = h_to_world(V(0, 0.46, 0)), h_to_world(V(0, 0.56, 0))
    ch.add("pole_clamp", head(clamp_head), np.minimum(klo, khi) - 0.05, np.maximum(klo, khi) + 0.05, 0.0016, metal_colour, "Spine2",
           prop="pole", mat="metal", tris=70)
    ch.add_mesh("pole_wick", wick_mesh(), wick_colour, "Spine2", prop="pole")
    ch.add_mesh("pole_nail", nail_mesh(), TIN, "Spine2", mat="metal", prop="pole")
    # the tether: its own prop, so the game can parent it to the staff and swing it
    ch.prop("tether", "Spine2", TETHER_O, np.eye(3))
    ch.socket("tether_held", "RightHand", Oh + Rh @ (NAIL + V(0, H0, 0) - g), Rh @ R.T)
    ch.add_mesh("tether_rope", tether_mesh(), HEMP, "Spine2", pattern="rope", prop="tether")
    # the irons: their own prop on the foot, turned as the staff (hidden until earned)
    IO = to_world(V(0, S0, 0))
    ch.prop("irons", "Spine2", IO, R)
    ch.socket("irons_held", "RightHand", Oh + Rh @ (V(0, S0, 0) - g), Rh)
    ch.add_mesh("irons_shoe", irons_mesh(), irons_colour, "Spine2", mat="metal", prop="irons")
    return dict(frame_origin=O, R=R)


def info(rig, channel):
    """What the game needs about the staff beyond its sockets, in the prop's own frame (origin at
    the rear grip on the shaft, y toward the tip)."""
    g = grip_centre()
    r = lambda v: [round(float(x), 4) for x in np.asarray(v, float) - g]  # noqa: E731
    hh = lambda v: r(np.asarray(v, float) + V(0, H0, 0))  # noqa: E731
    tip, seat = TOP + V(0, H0, 0), hook_seat() + V(0, H0, 0)
    return {
        "pole": {"length": round(LENGTH, 3), "foot": r(V(0, S0, 0)), "tip": hh(TOP), "bell": hh(BELL_M), "hook": hh(hook_seat()),
                 "hookThroat": hh(hook_seat()), "gripRear": r(_centre(np.array([0.0]))[0]), "gripFront": r(_centre(np.array([FRONT]))[0]),
                 "wick": hh(WICK_TOP), "nail": hh(NAIL), "grip": [-BAND, BAND], "gripFrontBand": [round(FRONT - BAND, 3), round(FRONT + BAND, 3)],
                 "frame": "origin at the rear grip on the shaft, y toward the tip, z its front",
                 "sockets": {"stowed": "stowed", "held": "held"}, "planted": "foot on the ground, the shaft along +y",
                 "bo": {"length": round(LENGTH, 3), "radius": 0.022, "grips": dict(GRIPS), "hookBelowTip": round(float(tip[1] - seat[1]), 3),
                        "plantDepth": 0.08, "pivot": PIVOT, "pitchFollow": 0.4, "spring": 5,
                        "note": "metres from the foot along the staff; pitchFollow is the share of the chest's pitch the slung staff "
                                "follows about the pivot (the sling counters the other 0.6); spring in degrees"}},
        "tether": {"parent": "pole", "at": hh(NAIL), "length": 0.2, "pendulum": True,
                   "sockets": {"stowed": "tether", "held": "tether_held"}},
        "irons": {"parent": "pole", "at": r(V(0, S0, 0)), "sockets": {"stowed": "irons", "held": "irons_held"}, "hidden": True,
                  "length": round(IRONS[1] - IRONS[0], 3),
                  "note": "the cold-iron shoe over the ferrule cap on the foot end; hidden until earned"},
    }
