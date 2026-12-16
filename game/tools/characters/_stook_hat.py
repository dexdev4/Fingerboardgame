"""Stook's harvest hat: a wide flat coiled-straw hat whose front brim sags and rolls under into a
fat open scroll (his one silhouette curl), a crown of old straw that tapers, dents and slumps to
his right, a rotted half-moon bite at the back, a Valley ticking band and one crow feather
raking up and back on his right. Rigid on the Hat bone.

The brim is an oval 0.60 side to side (clearing the yoke stubs in the front silhouette, section
4: "a flat hat bar wider than the shoulders") and 0.55 front to back over the scroll, so in
profile, the game's view, it reads as a long flat bar. The crown is kept low and flat-topped so
the bar, not the crown, owns the outline. The scroll is the brim's own sheet rolled about 320
degrees round a horizontal axis along the flattened front edge, after the front has sagged the
full 3 cm: a fat curl (about 7.5 cm long and 5 cm deep) that sits below the brim line in profile,
with the tight coil inside it, its open eye lined up in pure profile."""

import numpy as np

from sculpt import hexcol, mix, noise3, normalize, sheet_mesh, smax, smin, smoothstep, wrapped_u

V = lambda *a: np.array(a, float)  # noqa: E731

STRAW = hexcol("#C9A44C")
STRAW_DEEP = hexcol("#86651F")
TICK_GROUND = hexcol("#BFAF8A")
FEATHER = hexcol("#14161C")

C = V(0, 1.67, 0.056)           # the crown's centre (the Hat bone's pivot is the band centre, (0, 1.67, 0.04))
BASE = 1.672                    # the brim's mid-surface at the band
TOP = 1.808                     # with the coil ridge the top stands at about 1.815
CA, CB = 0.118, 0.158           # the crown's outer half-axes at the band (inside 0.21 x 0.29)
RX, RZ, RZF = 0.30, 0.272, 0.246  # brim half-widths: side to side, back, front (longer in profile)
R = RX                          # the brim's widest radius
SAG = 0.03                      # the front of the brim sags the full 3 cm into the scroll
SLUMP = 0.016                   # the crown's top slumps toward his right (-X)

# The scroll: the front of the brim rolled under round a straight axis along X. Every slice of the
# roll has the same section, so in pure profile they line up and the open eye shows the sky.
X1 = 0.15                       # the roll spans |x| < X1 and unrolls toward its ends
ZF = 0.236                      # the straight front edge (chord) where the brim starts to roll, from C
ZS = C[2] + ZF
YS = BASE - SAG                 # the brim's mid-surface along that edge
R0, R1 = 0.035, 0.015          # the spiral's centreline radius at the brim edge and after a full roll
SQ = (1.42, 0.68)               # the section is longer than tall: fat in profile, hangs less over the sockets
TURN = 320.0                    # degrees rolled at the middle
SHEET = 0.009                   # the rolled sheet's thickness

# ---- the brim ----------------------------------------------------------------------------------


def _roll_w(x):
    """1 across the roll, 0 a few centimetres beyond its ends."""
    return smoothstep(X1 + 0.05, X1 - 0.005, np.abs(x))


def _brim_edge(x, z):
    """Signed distance-like value to the brim's outline in plan view: an oval (its front a
    flattened superellipse), with a straight chord across the front where the roll starts."""
    front = z > 0
    rz = np.where(front, RZF, RZ)
    n = np.where(front, 2.7, 2.0)
    e = (np.abs(x / RX) ** n + np.abs(z / rz) ** n) ** (1 / n)
    oval = (e - 1) * np.where(front, RZF, RZ)
    return smax(oval, z - (ZS - C[2]), 0.015)                     # the front cut straight where it rolls


def _brim_y(p):
    x, z = p[:, 0], p[:, 2] - C[2]
    th = np.arctan2(x, z)
    f = smoothstep(0.09, ZF - 0.01, z) * _roll_w(x)               # 1 along the roll's edge
    free = 0.006 * np.sin(3 * th + 1.0) + 0.004 * noise3(p * V(1, 0, 1), 6, 3) - 0.004 * (x / RX)
    return BASE - SAG * f + free * (1 - f)


def _spiral(phi, k=1.0):
    """The roll's section: (dz, dy) from the brim edge for spiral angles phi (radians, 90 deg = the
    brim edge, decreasing as it rolls forward, down, back and up), scaled by k."""
    r = k * (R0 + (R1 - R0) * (np.radians(90.0) - phi) / np.radians(TURN))
    return SQ[0] * r * np.cos(phi), SQ[1] * (-k * R0 + r * np.sin(phi))


def scroll_mesh():
    """The front of the brim rolled under, as a sheet: every slice lies on the same spiral, rolled
    300 degrees at the middle and tightening to a thin coil at the ends, so in pure profile the
    slices line up and the open eye shows the sky. The grid is
    built at its final density (no decimation, which collapses the curl): few slices across, where
    the section hardly changes and they bunch toward the ends where it unrolls, and 19 steps
    round the spiral."""
    xs = X1 * np.sin(np.linspace(-np.pi / 2, np.pi / 2, 9))
    w = smoothstep(0.0, 0.7, np.clip(1 - np.abs(xs) / X1, 0, 1))
    turn = 200 + (TURN - 200) * w                                  # the roll tightens and dies out at its ends
    k = (0.35 + 0.65 * w)[:, None]
    v = np.linspace(0, 1, 19)
    lead = np.array([-0.014, -0.006])                               # starts inside the brim's edge
    nl = len(lead)
    G = np.zeros((len(xs), nl + len(v), 3))
    G[..., 0] = xs[:, None]
    G[:, :nl, 2] = ZS + lead[None]
    G[:, :nl, 1] = YS
    phi = np.radians(90.0 - turn[:, None] * v[None])
    dz, dy = _spiral(phi, k)
    G[:, nl:, 2] = ZS + dz
    G[:, nl:, 1] = YS + dy
    G[..., 1] += 0.0015 * np.sin(xs * 37)[:, None] * np.linspace(0, 1, G.shape[1])[None]   # hand-made, barely
    # dG/du x dG/dv must point out of the curl (its outside is the brim's top): u runs along +x, v rolls forward
    return sheet_mesh(G, SHEET)


def scroll_eye():
    """The centre of the curl's open eye, (z, y)."""
    return ZS, YS - SQ[1] * R0


# ---- the crown ---------------------------------------------------------------------------------


def _crown_q(p):
    """Crown space: the top slumps toward his right (a 7 degree lean) as old straw does."""
    q = p.copy()
    h = smoothstep(1.70, TOP, p[:, 1])
    q[:, 0] = p[:, 0] + SLUMP * h ** 1.5
    return q


def _crown_solid(p):
    q = _crown_q(p)
    x, y, z = q[:, 0], q[:, 1], q[:, 2] - C[2]
    s = 1 - 0.13 * smoothstep(1.695, 1.81, y)                       # tapers a little toward the top: a low drum
    e = np.hypot(x / CA, z / CB)
    d = (e - s) * CA
    # the top: domed and sagging on his right, pinched by a crease running front to back
    top = TOP - 0.012 * smoothstep(-0.02, -0.09, x) + 0.004 * smoothstep(0.0, 0.08, x)
    crease = 0.012 * np.exp(-((x - 0.012 + 0.12 * z) / 0.03) ** 2) * smoothstep(-0.13, -0.04, z) * smoothstep(0.14, 0.05, z)
    dent = 0.012 * np.exp(-(((x - 0.06) / 0.035) ** 2 + ((z - 0.07) / 0.04) ** 2))        # a thumb dent at the front left
    d = smax(d, y - (top - crease - dent), 0.03)                      # a flat top on a firm shoulder
    return d


def coil(p):
    """One uneven spiral ridge with a 4 cm pitch over the crown and brim."""
    x, z = p[:, 0], (p[:, 2] - C[2]) / 1.25
    rho = np.hypot(x, z)
    u = rho + np.clip(TOP - p[:, 1], 0, 0.16)
    th = np.arctan2(x, z)
    s = u / 0.04 + th / (2 * np.pi) + 0.15 * noise3(p, 9, 4)
    return 0.003 * (1 + np.cos(2 * np.pi * s))


def hat_f(p):
    crown = _crown_solid(p)
    cl = coil(p)
    crown_shell = np.maximum(crown - cl, -(crown + 0.012))                    # ridged outside, smooth inside
    crown_shell = smax(crown_shell, (BASE - 0.004) - p[:, 1], 0.004)
    x, z = p[:, 0], p[:, 2] - C[2]
    by = _brim_y(p)
    edge = _brim_edge(x, z) - 0.007 * noise3(p * V(1, 0, 1), 20, 6) * (1 - smoothstep(ZF - 0.11, ZF - 0.03, z) * _roll_w(x))
    ht = 0.0065 - 0.0024 * smoothstep(ZF - 0.08, ZF - 0.01, z) * _roll_w(x)
    brim = np.maximum(p[:, 1] - (by + ht + cl * (1 - 0.8 * smoothstep(ZF - 0.06, ZF - 0.01, z) * _roll_w(x))), (by - ht) - p[:, 1])
    brim = smax(brim, edge, 0.006)
    brim = smax(brim, -(crown + 0.012), 0.004)                                 # the opening for the head
    # a rotted half-moon bite out of the back
    bite = np.hypot(x - 0.052, z + RZ - 0.005) - 0.062 - 0.006 * noise3(p, 50, 2)
    brim = smax(brim, -bite, 0.005)
    d = smin(crown_shell, brim, 0.012)
    return d + 0.0012 * noise3(p, 60, 9)


def hat_colour(pos, nrm):
    shade = np.clip(0.55 + 0.45 * noise3(pos, 25, 5), 0, 1)
    c = mix(STRAW_DEEP, STRAW, 0.55 + 0.45 * shade)
    under = (nrm[:, 1] < -0.4) & (pos[:, 1] < BASE + 0.01)
    c[under] = mix(c[under], STRAW_DEEP, 0.5)
    # the inside of the curl is in its own shadow
    ez, ey = scroll_eye()
    inner = smoothstep(0.026, 0.01, np.hypot(pos[:, 2] - ez, pos[:, 1] - ey)) * _roll_w(pos[:, 0])
    return mix(c, STRAW_DEEP * 0.8, 0.55 * inner)


def band_f(p):
    crown = _crown_solid(p)
    d = np.abs(crown - 0.0045) - 0.0035
    return smax(d, smax((BASE + 0.003) - p[:, 1], p[:, 1] - (BASE + 0.043), 0.002), 0.002)


def feather():
    """A crow feather tucked in the band on his right, raking up and back, 0.14 long."""
    base = V(-0.122, 1.69, 0.03)
    tip = V(-0.175, 1.805, -0.07)
    ax = normalize(tip - base)
    side = normalize(np.cross(ax, V(-1, 0, 0.2)))
    nu, nv = 10, 3
    u = np.linspace(0, 1, nu)[:, None]
    v = np.linspace(-1, 1, nv)[None, :]
    width = 0.016 * np.sin(np.pi * np.clip(u * 1.05, 0, 1)) ** 0.7 * (1 - 0.3 * u)
    bend = 0.012 * np.sin(np.pi * u)
    G = base + (u * 0.145)[..., None] * ax + (v * width)[..., None] * side + (bend - 0.004 * v ** 2)[..., None] * normalize(np.cross(side, ax))
    keep = lambda uu, vv: ~((uu > 0.55) & (np.abs(np.sin(uu * 40)) > 0.85) & (vv > 0.5))   # a couple of splits in the vane
    return sheet_mesh(G, 0.003, keep=keep)


def add_hat(ch, rig):
    ch.add("hat", hat_f, V(-0.34, 1.6, -0.26), V(0.34, 1.83, 0.33), 0.0026, hat_colour, "Hat", pattern="straw", tris=1150)
    ch.add_mesh("hatscroll", scroll_mesh(), lambda pos, nrm, side: hat_colour(pos, nrm) * np.where(side < 0, 0.8, 1.0)[:, None], "Hat",
                pattern="straw")
    a, b = C + V(0, -0.1, 0), C + V(0, 0.2, 0)
    ch.add("hatband", band_f, V(-0.15, BASE - 0.006, -0.13), V(0.15, BASE + 0.05, 0.24), 0.0022, TICK_GROUND, "Hat", pattern="ticking",
           puv=lambda pos: wrapped_u(pos, a, b, mirror=False, seam=180, snap=0.16), tris=180)
    ch.add_mesh("feather", feather(), lambda pos, nrm, side: FEATHER * (1 + 0.3 * smoothstep(0.0, 1.0, (pos[:, 1] - 1.69) / 0.1))[:, None],
                "Hat", mat="gloss")
