"""Stook's lamp-pole: a separate rigid prop. Crooked ash 1.30 long and 4 cm thick with two gentle
bends, a splintered foot, a Valley-ticking grip, a tin snuffer bell at the very tip, a small iron
J-hook curling back and down below it, a wick clamp with an unlit cream wick and one bent nail
carrying a 0.20 tether rope (a prop of its own, so the game can swing it as a pendulum).

The pole is sculpted where it sits stowed in the bind pose: its foot in the belt-back loop, the
shaft 18 degrees back from vertical and 9 degrees toward his right, the tip at about
(-0.12, 2.17, -0.56). Its frame: origin at the grip, y up the shaft toward the tip, z its front
(the hook curls toward -z, away from his head)."""

import numpy as np

from sculpt import (box, capsule, hexcol, mix, noise3, normalize, planar_u, smax, smin, smoothstep, sphere, spline, sweep,
                    torus, tube_mesh, join_meshes)

V = lambda *a: np.array(a, float)  # noqa: E731

ASH = hexcol("#6B6257")
ASH_DARK = hexcol("#4A433B")
FRESH = hexcol("#A39377")
TIN = hexcol("#6F6A5E")
VERDIGRIS = hexcol("#4F7A6B")
WICK = hexcol("#E8DCAE")
CHAR = hexcol("#1A1614")
HEMP = hexcol("#A08C5F")
TICK_GROUND = hexcol("#BFAF8A")

FOOT = V(0.08, 0.95, -0.16)            # in the belt-back loop
TIP = V(-0.12, 2.17, -0.56)
AXIS = normalize(TIP - FOOT)
Z = normalize(V(0, 0, 1) - AXIS * AXIS[2])
X = np.cross(AXIS, Z)
R = np.stack([X, AXIS, Z], 1)          # columns: the prop's x, y, z in sculpting space
GRIP = 0.50                             # the grip (the frame's origin) is 0.50 up from the foot
O = FOOT + AXIS * GRIP
LENGTH = float(np.linalg.norm(TIP - FOOT))
S0, S1 = -GRIP, LENGTH - GRIP           # the shaft runs from s = -0.50 (foot) to +0.80 (tip)


def to_world(q):
    return O + np.asarray(q, float) @ R.T


def to_local(p):
    return (p - O) @ R


def local(f):
    return lambda p: f(to_local(p))


def bends(s):
    """The two gentle bends: a bow backward low down (clear of the rear coat flap) and a kink
    toward his left higher up. Offsets (dx, dz) of the centreline in the prop's frame."""
    dz = -0.045 * smoothstep(-0.5, -0.25, s) * (1 - 0.6 * smoothstep(-0.1, 0.8, s))
    dx = 0.016 * np.exp(-((s - 0.42) / 0.2) ** 2) - 0.006 * np.exp(-((s - 0.05) / 0.2) ** 2)
    return dx, dz


def _centre(s):
    dx, dz = bends(s)
    return np.stack([dx, s, dz], -1)


_S = np.arange(S0 - 0.01, 0.765, 0.003)
_C = _centre(_S)
_RAD = 0.02 * (1 - 0.1 * smoothstep(0.2, 0.75, _S)) * (1 + 0.04 * np.sin(_S * 23))
_SHAFT = sweep(_C, V(1, 0, 0), _RAD, _RAD)
_GS = np.arange(-0.125, 0.126, 0.003)
GRIP_R = 0.0236                         # the wrapped grip stands 3-4 mm proud of the shaft and its grain
_GRIP = sweep(_centre(_GS), V(1, 0, 0), GRIP_R, GRIP_R)


def _theta(q):
    dx, dz = bends(q[:, 1])
    return np.arctan2(q[:, 0] - dx, q[:, 2] - dz)


def shaft_local(q):
    th = _theta(q)
    d = _SHAFT(q)
    # grain grooves along the wood and a knot
    d = d + 0.0009 * np.abs(np.sin(th * 5 + 9 * q[:, 1] + 0.6 * noise3(q, 30, 2))) - 0.0006
    d = smin(d, sphere(q, V(-0.017, 0.28, 0.006), 0.009), 0.006)
    # under the grip the wood is carved down, so only the wrap's surface shows there (no z-fight)
    under = np.hypot(q[:, 0] - bends(q[:, 1])[0], q[:, 2] - bends(q[:, 1])[1]) - 0.0175
    d = smax(d, -smax(-under, np.abs(q[:, 1]) - 0.117, 0.003), 0.002)
    # the splintered break at the foot: long spikes standing down from a ragged edge
    t = np.mod(th * 7 / (2 * np.pi) + 0.25 * noise3(q * V(1, 0, 1), 60, 4), 1.0)
    spikes = np.clip(1 - np.abs(t - 0.5) * 2.6, 0, 1) ** 1.5 * (0.6 + 0.4 * noise3(q * V(1, 0, 1), 90, 5))
    cut = S0 + 0.04 - 0.045 * spikes
    return smax(d, cut - q[:, 1], 0.002)


def grip_local(q):
    th = _theta(q)
    d = _GRIP(q)
    wrap = np.abs(np.sin((q[:, 1] * 2 * np.pi / 0.024) + th * 0.5))           # the strip wound round
    d = d + 0.0009 * wrap
    d = smax(d, np.abs(q[:, 1]) - 0.12 - 0.003 * noise3(q, 120, 3), 0.004)    # bevelled ends
    for y0 in (-0.112, 0.112):                                                  # a fatter turn of wrap at each end
        c = V(*_centre(np.array([y0]))[0])
        d = smin(d, torus(q, c, GRIP_R + 0.0005, 0.0032), 0.003)
    return d


def wood_colour(pos, nrm):
    q = to_local(pos)
    g = 0.5 + 0.5 * noise3(q * V(3, 0.25, 3), 40, 6)
    c = mix(ASH_DARK, ASH, 0.5 + 0.5 * g)
    fresh = smoothstep(S0 + 0.05, S0 + 0.005, q[:, 1])
    c = mix(c, FRESH, (0.8 * fresh)[:, None])
    soot = smoothstep(0.55, 0.75, q[:, 1])
    return mix(c, ASH_DARK * 0.7, (0.5 * soot)[:, None])


# ---- iron and tin fittings ------------------------------------------------------------------
BELL_A = V(0, 0.79, 0.046)               # the bell's crown, hung from a bracket at the top of the shaft
BELL_D = normalize(V(0, -1.0, 0.3))       # it hangs mouth-down like a real snuffer (the hook curls the other way)
TOP = V(0, 0.792, 0)                      # the very tip: the shaft's capped end


def bell_local(q):
    o = q - BELL_A
    a = o @ BELL_D
    rho = np.linalg.norm(o - a[:, None] * BELL_D, axis=1)
    t = np.clip(a / 0.08, 0, 1)
    r = 0.012 + 0.018 * t ** 1.4
    wall = np.abs(rho - r) * 0.85 - 0.0022
    d = smax(wall, smax(-a, a - 0.08, 0.002), 0.002)
    d = smin(d, sphere(q, BELL_A + BELL_D * 0.006, 0.0135), 0.006)              # the bell's rounded crown
    lip = torus(q, BELL_A + BELL_D * 0.079, 0.0302, 0.0032, axis=BELL_D)
    d = smin(d, lip, 0.003)
    d = smin(d, capsule(q, V(0, 0.735, -0.016), TOP - V(0, 0.008, 0.012), 0.0145), 0.006)   # the iron ferrule capping the shaft
    d = smin(d, sphere(q, TOP - V(0, 0, 0.012), 0.009), 0.004)
    d = smin(d, capsule(q, TOP - V(0, 0.004, 0.008), BELL_A + V(0, 0.004, 0), 0.0042), 0.003)       # the bracket the bell hangs from
    return d


def _hook_path():
    c, r = V(0, 0.615, -0.078), 0.05
    a = np.radians(np.linspace(90, -138, 40))
    arc = np.stack([np.zeros_like(a), c[1] + r * np.sin(a), c[2] - r * np.cos(a)], 1)
    lead = np.array([V(0, 0.66, -0.012), V(0, 0.665, -0.04)])
    P, _ = spline(np.vstack([lead, arc[1:]]), 0.003)
    return P


_HOOK_P = _hook_path()
_HOOK = sweep(_HOOK_P, V(1, 0, 0), np.linspace(0.0062, 0.0045, len(_HOOK_P)), np.linspace(0.0062, 0.0045, len(_HOOK_P)))


def hook_local(q):
    d = _HOOK(q)
    d = smin(d, torus(q, V(*_centre(np.array([0.655]))[0]), 0.0195, 0.005), 0.003)   # the collar it is forged onto (round the shaft)
    return d


def clamp_local(q):
    d = torus(q, V(*_centre(np.array([0.50]))[0]), 0.0185, 0.0048)
    d = smin(d, box(q, V(0.0, 0.505, 0.024), [0.008, 0.012, 0.006], r=0.002), 0.003)
    d = smin(d, capsule(q, V(0, 0.508, 0.027), V(0, 0.532, 0.036), 0.0062), 0.003)   # the wick holder
    d = smin(d, capsule(q, V(0.006, 0.497, 0.03), V(0.014, 0.497, 0.03), 0.003), 0.002)  # the clamp's screw
    return d


def metal_colour(pos, nrm):
    q = to_local(pos)
    v = smoothstep(0.1, 0.6, noise3(q, 55, 8)) * 0.9
    return mix(TIN, VERDIGRIS, v[:, None])


def wick_mesh():
    P = to_world(np.array([V(0, 0.528, 0.034), V(0, 0.545, 0.04), V(0, 0.562, 0.045)]))
    return tube_mesh(P, [0.0036, 0.0034, 0.0028], seg=6)


def wick_colour(pos, nrm):
    q = to_local(pos)
    return mix(WICK, CHAR, smoothstep(0.553, 0.562, q[:, 1])[:, None])


NAIL = V(0.04, 0.401, 0.002)               # where the tether is tied (prop frame)


def nail_mesh():
    shank = to_world(np.array([V(0.012, 0.40, 0.0), V(0.03, 0.401, 0.0), V(0.043, 0.405, 0.0), V(0.047, 0.418, 0.0)]))
    head = to_world(np.array([V(0.046, 0.418, 0.0), V(0.048, 0.424, 0.0)]))
    return join_meshes([tube_mesh(shank, [0.003, 0.003, 0.0028, 0.0028], seg=5), tube_mesh(head, [0.0055, 0.0055], seg=7)])


# ---- the tether: its own prop, hanging straight down from the nail -----------------------------
TETHER_O = to_world(NAIL)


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


def held_frame(rig, channel):
    """The pole's frame when held in the right hand's C-hook: the grip in the channel, the shaft
    along the channel toward the thumb, the front toward the back of the hand."""
    c_local = channel
    W = rig.W[rig.i["LeftHand"]]
    origin = rig.at("LeftHand", c_local) * [-1, 1, 1]
    y = (W @ V(0, 0, 1)) * [-1, 1, 1]
    z = (W @ V(0, 1, 0)) * [-1, 1, 1]
    z = normalize(z - y * (z @ y))
    x = np.cross(y, z)
    return origin, np.stack([x, y, z], 1)


def grip_centre():
    """The grip's centre on the bent shaft (the prop frame's origin), in the sculpting frame."""
    return _centre(np.array([0.0]))[0]


def add_pole(ch, rig, channel):
    g = grip_centre()
    FO = to_world(g)                          # the prop's frame sits on the shaft at the grip
    ch.prop("pole", "Hips", FO, R)
    ch.socket("stowed", "Hips", FO, R)
    Oh, Rh = held_frame(rig, channel)
    ch.socket("held", "RightHand", Oh, Rh)
    lo, hi = np.minimum(FOOT, TIP) - 0.07, np.maximum(FOOT, TIP) + 0.07
    ch.add("pole_shaft", local(shaft_local), lo, hi, 0.0032, wood_colour, "Hips", prop="pole", tris=380)
    glo, ghi = to_world(_centre(np.array([-0.14]))[0]), to_world(_centre(np.array([0.14]))[0])
    ch.region("grip", base="ticking", stripe="#4E5A74", scale=0.6, fade=0.0)
    ch.add("pole_grip", local(grip_local), np.minimum(glo, ghi) - 0.035, np.maximum(glo, ghi) + 0.035, 0.0022, TICK_GROUND, "Hips",
           prop="pole", pattern="grip", puv=lambda pos: planar_u(pos, O + AXIS * 0.02, AXIS), tris=200)
    tlo, thi = to_world(V(0, 0.54, 0)), to_world(V(0, 0.83, 0))
    ch.add("pole_bell", local(bell_local), np.minimum(tlo, thi) - 0.13, np.maximum(tlo, thi) + 0.13, 0.0018, metal_colour, "Hips",
           prop="pole", mat="metal", tris=180)
    ch.add("pole_hook", local(hook_local), np.minimum(tlo, thi) - 0.09, np.maximum(tlo, thi) + 0.09, 0.0018, metal_colour, "Hips",
           prop="pole", mat="metal", tris=110)
    clo, chi = to_world(V(0, 0.46, 0)), to_world(V(0, 0.56, 0))
    ch.add("pole_clamp", local(clamp_local), np.minimum(clo, chi) - 0.05, np.maximum(clo, chi) + 0.05, 0.0016, metal_colour, "Hips",
           prop="pole", mat="metal", tris=70)
    ch.add_mesh("pole_wick", wick_mesh(), wick_colour, "Hips", prop="pole")
    ch.add_mesh("pole_nail", nail_mesh(), TIN, "Hips", mat="metal", prop="pole")
    # the tether: its own prop, so the game can parent it to the pole and swing it
    ch.prop("tether", "Hips", TETHER_O, np.eye(3))
    ch.socket("tether_held", "RightHand", Oh + Rh @ (NAIL - g), Rh @ R.T)
    ch.add_mesh("tether_rope", tether_mesh(), HEMP, "Hips", pattern="rope", prop="tether")
    return dict(frame_origin=O, R=R)


def info(rig, channel):
    """What the game needs about the pole beyond its sockets, in the prop's own frame."""
    g = grip_centre()
    r = lambda v: [round(float(x), 4) for x in np.asarray(v, float) - g]  # noqa: E731
    return {
        "pole": {"length": round(LENGTH, 3), "foot": r(V(0, S0, 0)), "tip": r(TOP), "bell": r(BELL_A + BELL_D * 0.08), "hook": r(V(0, 0.615, -0.128)),
                 "wick": r(V(0, 0.562, 0.045)), "nail": r(NAIL), "grip": [-0.12, 0.12], "frame": "origin at the grip on the shaft, y toward the tip, z its front",
                 "stowed": {"back_deg": 18, "right_deg": 9, "spring_deg": 10},
                 "sockets": {"stowed": "stowed", "held": "held"}, "planted": "foot on the ground, the shaft along +y"},
        "tether": {"parent": "pole", "at": r(NAIL), "length": 0.2, "pendulum": True,
                   "sockets": {"stowed": "tether", "held": "tether_held"}},
    }
