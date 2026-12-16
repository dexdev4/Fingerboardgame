"""Stook's harvest hat: a wide flat coiled-straw hat with a sagging front brim rolled under into a
fat scroll (his silhouette curl), a rotted half-moon bite at the back, a Valley ticking band and
one crow feather raking up and back on his right. Rigid on the Hat bone."""

import numpy as np

from sculpt import hexcol, mix, noise3, normalize, sheet_mesh, smax, smin, smoothstep, sweep, wrapped_u

V = lambda *a: np.array(a, float)  # noqa: E731

STRAW = hexcol("#C9A44C")
STRAW_DEEP = hexcol("#86651F")
TICK_GROUND = hexcol("#BFAF8A")
FEATHER = hexcol("#14161C")

C = V(0, 1.67, 0.056)           # the crown's centre (the Hat bone's pivot is the band centre, (0, 1.67, 0.04))
BASE = 1.672                    # the brim's mid-surface at the band
TOP = 1.82
CA, CB = 0.118, 0.158           # the crown's outer half-axes at the band (inside 0.21 x 0.29)
R = 0.25                        # brim radius (0.50 across)


def _crown_solid(p):
    x, y, z = p[:, 0], p[:, 1], p[:, 2] - C[2]
    s = 1 - 0.1 * smoothstep(1.72, 1.81, y)
    e = np.hypot(x / CA, z / CB)
    d = (e - s) * CA
    return smax(d, y - TOP, 0.03)


def _brim_y(p):
    x, z = p[:, 0], p[:, 2] - C[2]
    th = np.arctan2(x, z)
    front = smoothstep(0.1, 0.25, z) * smoothstep(0.24, 0.05, np.abs(x))
    return BASE - 0.03 * front + 0.006 * np.sin(3 * th + 1.0) + 0.004 * noise3(p * V(1, 0, 1), 6, 3) - 0.004 * (x / R)


def _scroll():
    """The front of the brim rolled under into a fat scroll (2.5 cm radius): his silhouette curl."""
    th = np.radians(np.linspace(-75, 75, 80))
    taper = np.cos(th * 1.2) ** 1.4
    rr = R - 0.012
    P = np.stack([rr * np.sin(th), np.zeros_like(th), C[2] + rr * np.cos(th)], 1)
    P[:, 1] = _brim_y(P) - 0.017 * taper
    r = 0.006 + 0.019 * taper
    return sweep(P, V(0, 1, 0), r, r)


_SCROLL = _scroll()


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
    rho = np.hypot(x, z)
    by = _brim_y(p)
    edge = R + 0.007 * noise3(p * V(1, 0, 1), 20, 6)
    brim = np.maximum(p[:, 1] - (by + 0.0065 + cl), (by - 0.0065) - p[:, 1])
    brim = smax(brim, rho - edge, 0.006)
    brim = smax(brim, -(crown + 0.012), 0.004)                                 # the opening for the head
    # a rotted half-moon bite out of the back
    bite = np.hypot(x - R * np.sin(np.radians(168)), z - R * np.cos(np.radians(168))) - 0.062 - 0.006 * noise3(p, 50, 2)
    brim = smax(brim, -bite, 0.005)
    d = smin(crown_shell, brim, 0.012)
    d = smin(d, _SCROLL(p), 0.01)
    return d + 0.0012 * noise3(p, 60, 9)


def hat_colour(pos, nrm):
    shade = np.clip(0.55 + 0.45 * noise3(pos, 25, 5), 0, 1)
    c = mix(STRAW_DEEP, STRAW, 0.55 + 0.45 * shade)
    under = (nrm[:, 1] < -0.4) & (pos[:, 1] < BASE + 0.01)
    c[under] = mix(c[under], STRAW_DEEP, 0.5)
    return c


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
    ch.add("hat", hat_f, V(-0.29, 1.58, -0.24), V(0.29, 1.84, 0.33), 0.0028, hat_colour, "Hat", pattern="straw", tris=1400)
    a, b = C + V(0, -0.1, 0), C + V(0, 0.2, 0)
    ch.add("hatband", band_f, V(-0.15, BASE - 0.006, -0.13), V(0.15, BASE + 0.05, 0.24), 0.0022, TICK_GROUND, "Hat", pattern="ticking",
           puv=lambda pos: wrapped_u(pos, a, b, mirror=False, seam=180, snap=0.16), tris=240)
    ch.add_mesh("feather", feather(), lambda pos, nrm, side: FEATHER * (1 + 0.3 * smoothstep(0.0, 1.0, (pos[:, 1] - 1.69) / 0.1))[:, None],
                "Hat", mat="gloss")
