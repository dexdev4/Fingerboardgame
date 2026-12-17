"""Stook's clothes: the Wages Coat (with its pecked windows, back hole, rear flap and hinged front
panels), the turned-up right collar, the Kind Face sack collar, the red mitten pocket, the
toggle, the yoke stubs, the sacking breeches, rope braces, belt, wrist ropes, and the bo staff's
sling (two hemp loops; no strap across the chest).

The coat's skinning follows the bible: torso on Spine2, front panels on CoatL / CoatR (the top
6 cm graded back to Spine2), the rear flap on CoatHem, sleeves Spine2 -> Arm (lower 60% on Arm).
"""

import numpy as np

from sculpt import (box, capsule, ell, hexcol, join_meshes, mix, noise3, normalize, planar_u, ragged, rot, sd_round_cone, sheet_mesh,
                    shell, smax, smin, smoothstep, sphere, spline, sweep, top4, torus, tube_mesh)

V = lambda *a: np.array(a, float)  # noqa: E731

COAT_UP = hexcol("#5E6E6A")
COAT_LO = hexcol("#4A6A58")
LINING = hexcol("#2E3A36")
OAT = hexcol("#A39066")
HEMP = hexcol("#A08C5F")
ASH = hexcol("#6B6257")
ASH_PALE = hexcol("#857A68")
FRESH = hexcol("#B09E7E")
MITTEN = hexcol("#A63A2A")
SACK = hexcol("#9A8660")
TICK_GROUND = hexcol("#BFAF8A")
SLATE = hexcol("#4E5A74")
HOLE = hexcol("#0E0B0A")


def _ell2(x, z, a, b):
    """Approximate signed distance to an ellipse (half axes a, b) in the plane."""
    k0 = np.hypot(x / a, z / b)
    k1 = np.hypot(x / a ** 2, z / b ** 2)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


# ---- the coat's outer shape -----------------------------------------------------------------------
CY = np.array([0.98, 1.10, 1.18, 1.26, 1.32, 1.37])
CA = np.array([0.163, 0.158, 0.153, 0.154, 0.17, 0.19])        # half width
CB = np.array([0.13, 0.127, 0.124, 0.12, 0.11, 0.096])          # half depth
CC = np.array([0.016, 0.016, 0.018, 0.015, 0.006, -0.008])      # centre z
FRONT_ROOM = 0.016                                              # room for the braces under the front panels
BACK_ROOM = 0.012                                               # and where they cross at the back


class Coat:
    def __init__(self, rig):
        self.rig = rig
        self.J = {s: rig.J[rig.i[s + "Arm"]] for s in ("Left", "Right")}
        self.d = {s: normalize(rig.J[rig.i[s + "ForeArm"]] - rig.J[rig.i[s + "Arm"]]) for s in ("Left", "Right")}

    def torso(self, p):
        y = p[:, 1]
        a, b, c = np.interp(y, CY, CA), np.interp(y, CY, CB), np.interp(y, CY, CC)
        z = p[:, 2] - c
        b = b + np.where(z > 0, FRONT_ROOM * smoothstep(1.06, 1.16, y), BACK_ROOM)
        d = _ell2(p[:, 0], z, a, b)
        return smax(d, smax(0.95 - y, y - 1.39, 0.02), 0.02)

    def shoulders(self, p):
        """Padded square shoulders: flat-topped out to the yoke stubs (the coat-hanger line)."""
        return box(p, V(0, 1.356, -0.024), [0.205, 0.042, 0.084], r=0.03)

    def sleeve(self, p, s):
        J, d = self.J[s], self.d[s]
        return smin(sphere(p, J, 0.058), sd_round_cone(p, J, J + d * 0.4, 0.056, 0.09), 0.02)

    def outer(self, p):
        o = smin(self.torso(p), self.shoulders(p), 0.045)
        return smin(o, np.minimum(self.sleeve(p, "Left"), self.sleeve(p, "Right")), 0.035)

    # -- what is cut out of the cloth --
    def sleeveness(self, p):
        """0 on the body, 1 on a sleeve (by side), for cuts and weights."""
        out = {}
        for s in ("Left", "Right"):
            q = p - self.J[s]
            t = q @ self.d[s]
            perp = np.linalg.norm(q - t[:, None] * self.d[s], axis=1)
            r = 0.056 + 0.034 * np.clip(t / 0.4, 0, 1)
            out[s] = smoothstep(-0.02, 0.14, t) * smoothstep(r + 0.04, r + 0.012, perp)
        return out

    def cuts(self, p):
        """A field that is negative where the cloth is cut away (union of all the cuts)."""
        y, z = p[:, 1], p[:, 2]
        sl = self.sleeveness(p)
        body = 1 - np.clip(sl["Left"] + sl["Right"], 0, 1)
        c = np.interp(y, CY, CC)
        # hem: 1.13 in front, 1.07 behind, ragged zigzag
        hem = 1.10 + 0.03 * np.clip((z - 0.02) / 0.12, -1, 1) + ragged(p, V(0, 1.1, 0.02), 0.011, 5)
        hem = hem + 0.024 * np.exp(-((p[:, 0] - 0.06) / 0.032) ** 2) * smoothstep(-0.04, -0.08, z)   # worn away where the pole rubs
        cut = (y - hem) + (1 - body) * 0.5
        # front opening: 0.16 at the hem, 0.10 at the chest, shut at the throat toggle, a small V above
        hw = np.interp(y, [1.0, 1.13, 1.25, 1.335, 1.39], [0.08, 0.074, 0.046, 0.006, 0.045])
        front = np.maximum(np.abs(p[:, 0] + 0.004) - hw, (c + 0.03) - z)
        cut = np.minimum(cut, front)
        # neck hole
        cut = np.minimum(cut, capsule(p, V(0, 1.31, -0.006), V(0, 1.5, 0.03), 0.068))
        # pecked windows (10 x 13 cm in the front quarters) and the hole between the shoulder blades
        for sx, seed in ((1, 1), (-1, 2)):
            w = ell(p, V(0.145 * sx, 1.215, 0.07), [0.046, 0.058, 0.052]) + 0.009 * noise3(p, 45, seed) + 0.005 * noise3(p, 110, seed + 5)
            cut = np.minimum(cut, w)
        cut = np.minimum(cut, ell(p, V(0.004, 1.242, -0.13), [0.046, 0.046, 0.06]) + 0.009 * noise3(p, 50, 7))
        # slits each side of the rear flap (hinge at y 1.17)
        for sx in (1, -1):
            a = np.radians(127) * sx
            n = V(np.cos(a), 0, -np.sin(a))
            dirn = V(np.sin(a), 0, np.cos(a))
            q = p - V(0, 0, 0.015)
            slit = np.maximum(np.abs(q @ n) - 0.0045, np.maximum(y - 1.172, -(q @ dirn)))
            cut = np.minimum(cut, slit)
        # sleeve ends: slant cut 2 cm above the elbow crease inside, 7 cm past the elbow point outside
        for s in ("Left", "Right"):
            J, d = self.J[s], self.d[s]
            n = normalize(d + 0.53 * V(0, 0, 1))
            F = J + d * 0.29 + V(0, 0, 0.085)
            end = np.maximum(-((p - F) @ n) + 0.004 * noise3(p, 60, 9), 0.2 - (p - J) @ d)
            cut = np.minimum(cut, end)
        # holes where the yoke's snapped ends come through
        for sx in (1, -1):
            cut = np.minimum(cut, box(p, V(0.245 * sx, YOKE_Y, YOKE_Z), [0.05, 0.026, 0.026], r=0.01))
        return cut

    def field(self, p):
        d = shell(self.outer(p), 0.01)
        return smax(d, -self.cuts(p), 0.003)

    # -- skinning --
    def skin(self, pos):
        rig = self.rig
        sl = self.sleeveness(pos)
        y = pos[:, 1]
        th = np.degrees(np.arctan2(pos[:, 0], pos[:, 2] - 0.01))
        top = 1 - smoothstep(1.32, 1.38, y)
        arm = np.clip(sl["Left"] + sl["Right"], 0, 1)
        pL = (th > 0) * smoothstep(97, 83, th) * top * (1 - arm)
        pR = (th < 0) * smoothstep(97, 83, -th) * top * (1 - arm)
        flap = smoothstep(1.176, 1.148, y) * smoothstep(124, 130, np.abs(th)) * (1 - arm)
        full = np.zeros((len(pos), rig.n))
        full[:, rig.i["LeftArm"]] = sl["Left"]
        full[:, rig.i["RightArm"]] = sl["Right"]
        full[:, rig.i["CoatL"]] = pL
        full[:, rig.i["CoatR"]] = pR
        full[:, rig.i["CoatHem"]] = flap
        full[:, rig.i["Spine2"]] = np.clip(1 - full.sum(1), 0, 1)
        return top4(full + 1e-6 * (np.arange(rig.n) == rig.i["Spine2"]))

    def outside(self, pos, nrm, e=0.002):
        g = np.stack([self.outer(pos + dd) - self.outer(pos - dd) for dd in np.eye(3) * e], 1)
        return np.sum(normalize(g) * nrm, 1) > 0


def coat_colour(coat):
    def f(pos, nrm):
        out = coat.outside(pos, nrm)
        c = mix(COAT_LO, COAT_UP, smoothstep(1.24, 1.30, pos[:, 1]))
        c = c * (1 + 0.06 * noise3(pos, 14, 3))[:, None]
        hem = smoothstep(0.03, 0.0, pos[:, 1] - (1.10 + 0.03 * np.clip((pos[:, 2] - 0.02) / 0.12, -1, 1)) + 0.01)
        c = c * (1 - 0.25 * hem)[:, None]
        return np.where(out[:, None], c, LINING)
    return f


# ---- the pieces on top of the coat -----------------------------------------------------------------
COLLAR_BASE = 1.386


def _collar_frame(p):
    q = p - V(0, 0, -0.004)
    rho = np.hypot(q[:, 0], q[:, 2])
    th = np.degrees(np.arctan2(q[:, 0], q[:, 2]))          # 0 at the front, -90 his right, -180 the back
    front = smoothstep(-72, -30, th)                         # 1 toward the collar's front point
    top = 1.49 - 0.046 * front - 0.007 * smoothstep(-125, -172, th) + 0.005 * np.sin(np.radians(th) * 3 - 0.31) \
        + 0.004 * noise3(p * V(1, 0, 1), 40, 3)
    h = np.clip((p[:, 1] - COLLAR_BASE) / (top - COLLAR_BASE), 0, 1)
    return rho, th, front, top, h


def _collar_r(th, front, h, p):
    """The collar's radius: hugging the neck where it leaves the sack's roll, flaring out about
    18 degrees as it rises (the front point turns out further), with soft wool flutes."""
    flute = 0.0042 * np.sin(np.radians(th) * 7 + 0.8) * h
    return 0.071 + 0.021 * h ** 1.5 + 0.011 * front * h ** 1.3 + flute + 0.0025 * noise3(p, 30, 5)


def collar_right(p):
    """The coat's collar turned up on his right only: soft wool standing out of the sack's roll
    round the right side and back of the neck, flaring out as it rises, fluted, its top edge
    rolled back into a soft bead, and its front point turned out and low (about 1.44) so the
    dropped jaw stays clear in profile."""
    rho, th, front, top, h = _collar_frame(p)
    y = p[:, 1]
    r = _collar_r(th, front, h, p)
    d = np.abs(rho - r) - 0.0033
    d = smax(d, smax(COLLAR_BASE - y, y - top, 0.003), 0.003)
    # the top edge rolled back: a soft bead just outside and below the rim
    rt = _collar_r(th, front, np.ones_like(h), p)
    bead = np.hypot(rho - (rt + 0.0035), y - (top - 0.0035)) - 0.0058
    d = smin(d, bead, 0.004)
    # from the right front round to the back; the front edge leans forward as it rises
    th_front = -22 - 9 * (1 - h)
    span = np.maximum(th - th_front, -173 - th)
    return smax(d, np.radians(span) * rho, 0.003)


def collar_colour(pos, nrm):
    rho, th, front, top, h = _collar_frame(pos)
    radial = normalize(np.stack([pos[:, 0], np.zeros(len(pos)), pos[:, 2] + 0.004], 1))
    out = np.sum(nrm * radial, 1) > 0
    c = COAT_UP * (1 + 0.05 * noise3(pos, 25, 4))[:, None]
    c = mix(c * 0.8, c, smoothstep(0.0, 0.45, h)[:, None])                # shaded where it leaves the roll
    c = mix(c, hexcol("#7C8A84"), (0.55 * smoothstep(0.82, 1.0, h))[:, None])   # the rolled edge, worn pale
    return np.where(out[:, None], c, LINING)


def collar_region(pos, nrm):
    radial = normalize(np.stack([pos[:, 0], np.zeros(len(pos)), pos[:, 2] + 0.004], 1))
    return np.where(np.sum(nrm * radial, 1) > 0, "coat", "lining")


def sack_field(coat):
    """The Kind Face: the flour sack torn open and worn as a ragged collar 0.36 across, draped over
    the shoulders and rolled round the neck base."""
    def f(p):
        o = coat.outer(p)
        d = np.abs(o - 0.011) - 0.0055
        reach = np.linalg.norm((p - V(0, 1.40, -0.004)) / V(0.182, 0.062, 0.145), axis=1)
        drape = np.linalg.norm((p - V(-0.2, 1.375, 0.005)) / V(0.07, 0.065, 0.075), axis=1)      # it hangs over his right shoulder
        reach = np.minimum(reach, drape) - 1 + torn_edge(p)
        d = smax(d, reach * 0.06, 0.003)
        d = smax(d, -capsule(p, V(0, 1.3, -0.004), V(0, 1.5, 0.03), 0.052), 0.004)
        roll = torus(p, V(0, 1.425, 0.004), 0.06, 0.0155) + 0.004 * noise3(p, 50, 9)
        return smin(d, roll, 0.012)
    return f


def torn_edge(p):
    """How far the sack's torn edge is pulled in (+) or out (-) round the neck: unrelated sines,
    a few hard notches and one long tear down his left front."""
    th = np.arctan2(p[:, 0], p[:, 2])
    e = 0.05 * np.sin(th * 4.3 + 0.6) + 0.035 * np.sin(th * 7.9 + 2.1) + 0.022 * np.sin(th * 13.7 + 0.3)
    for t0, w, depth in ((0.55, 0.07, 0.28), (-1.25, 0.05, 0.2), (2.4, 0.06, 0.24), (-2.75, 0.045, 0.18)):
        e = e + depth * np.clip(1 - np.abs(np.angle(np.exp(1j * (th - t0)))) / w, 0, 1)            # notches
    e = e + 0.55 * np.clip(1 - np.abs(np.angle(np.exp(1j * (th - 0.25)))) / 0.11, 0, 1) ** 0.7 * smoothstep(1.39, 1.33, p[:, 1])  # the long tear
    return e + 0.07 * noise3(p, 30, 8)


EYE_AT = (V(-0.26, 1.40, 0.008), V(-0.84, 0.54, 0.05))     # the painted eye: found from outside his right shoulder


def painted_eye(f):
    """The child-painted eye on the sack's right side: a flaking oatmeal disc 6 cm across with a
    slate ring and a two-turn spiral iris, staring sideways at the camera (tier B)."""
    from characters._stook_head import onto, surface_normal
    c0, n0 = EYE_AT
    c = onto(f, [c0])[0]
    n = surface_normal(f, c[None])[0]
    up = normalize(V(0, 1, 0) - n * n[1])
    rt = np.cross(up, n)
    nr, na = 4, 13
    r = np.linspace(0.002, 0.03, nr)
    a = np.linspace(0, 2 * np.pi, na)
    R, A = np.meshgrid(r, a, indexing="ij")
    G = c + (R * np.cos(A))[..., None] * rt + (R * np.sin(A))[..., None] * up
    G = onto(f, (G + n * 0.008).reshape(-1, 3)).reshape(G.shape) + n * 0.0035
    disc = sheet_mesh(G, 0.002)
    ring = [onto(f, [c + n * 0.008 + 0.026 * (np.cos(t) * rt + np.sin(t) * up)])[0] + n * 0.005 for t in np.linspace(0, 2 * np.pi, 15)]
    spiral = [onto(f, [c + n * 0.008 + (0.003 + 0.016 * t / (4 * np.pi)) * (np.cos(t) * rt + np.sin(t) * up)])[0] + n * 0.0055
              for t in np.linspace(0, 4 * np.pi, 17)]
    lines = join_meshes([tube_mesh(ring, 0.0032, seg=3), tube_mesh(spiral, 0.0026, seg=3)])
    return disc, lines


def mitten_field(coat):
    """A child's red wool mitten sewn on crookedly as a pocket on the right breast, thumb up and
    forward (8 x 11 cm)."""
    from characters._stook_head import onto, surface_normal
    c = onto(coat.outer, [V(-0.098, 1.322, 0.12)])[0]
    n = surface_normal(coat.outer, c[None])[0]
    up = normalize(V(0, 1, 0) - n * n[1])
    R0 = np.stack([np.cross(up, n), up, n], 1) @ rot([0, 0, 1], -11)

    def f(p):
        q = (p - c) @ R0
        d = ell(q, V(0, 0.006, 0.008), [0.038, 0.048, 0.013])
        d = smin(d, box(q, V(0, -0.044, 0.008), [0.036, 0.012, 0.012], r=0.006), 0.01)      # the cuff
        d = smin(d, sd_round_cone(q, V(0.026, 0.0, 0.012), V(0.04, 0.042, 0.03), 0.012, 0.0105), 0.008)   # thumb, up and forward
        d = smax(d, -q[:, 2] + 0.0, 0.004)                                                     # flat against the coat
        return d + 0.0012 * noise3(p, 70, 4)
    return f, c


def toggle(p):
    d = capsule(p, V(-0.019, 1.334, 0.142), V(0.019, 1.337, 0.142), 0.0065)
    return smin(d, torus(p, V(0.012, 1.33, 0.138), 0.012, 0.003, axis=(0, 0, 1)), 0.003)


YOKE_Y, YOKE_Z = 1.362, -0.078


def yoke_stub(sx, kink, end, seed):
    """The scarecrow's crossbar, sewn in behind the shoulder blades: 4 cm square with worn round
    edges, its snapped ends poking out of the coat's shoulders and kinked up `kink` degrees
    past the shoulder, splintered and pale where they broke. sx: +1 his left, -1 his right."""
    def f(p):
        u = sx * p[:, 0]
        yc = YOKE_Y + np.tan(np.radians(kink)) * np.clip(u - 0.225, 0, None)
        a, b = np.abs(p[:, 1] - yc), np.abs(p[:, 2] - YOKE_Z)
        rr, h = 0.009, 0.019
        qa, qb = a - (h - rr), b - (h - rr)
        d = np.hypot(np.maximum(qa, 0), np.maximum(qb, 0)) - rr + np.minimum(np.maximum(qa, qb), 0)
        cut = end + 0.012 * noise3(p, 60, seed) + 0.013 * np.abs(np.sin(p[:, 1] * 300 + p[:, 2] * 210 + seed))
        d = smax(d, u - cut, 0.004)
        d = smax(d, 0.13 - u, 0.004)
        grain = 0.0012 * (np.abs(np.sin((p[:, 1] - yc) * 800)) + np.abs(np.sin((p[:, 2] - YOKE_Z) * 760)))
        return d + grain
    return f


def yoke_colour(sx, end):
    def f(pos, nrm):
        u = sx * pos[:, 0]
        c = mix(ASH, ASH_PALE, smoothstep(0.21, 0.25, u)[:, None] * np.ones((1, 3)))
        c = c * (1 + 0.08 * noise3(pos * V(0.3, 3, 3), 40, 7))[:, None]
        return mix(c, FRESH, smoothstep(end - 0.022, end - 0.004, u)[:, None] * np.ones((1, 3)))
    return f


# ---- breeches ------------------------------------------------------------------------------------
BY = np.array([0.80, 0.84, 0.88, 0.93, 0.985])
BA = np.array([0.17, 0.172, 0.168, 0.155, 0.132])
BB = np.array([0.118, 0.122, 0.125, 0.122, 0.112])
BC = np.array([-0.006, -0.008, -0.01, -0.01, -0.005])


def breeches_outer(p):
    y = p[:, 1]
    sack = _ell2(p[:, 0], p[:, 2] - np.interp(y, BY, BC), np.interp(y, BY, BA), np.interp(y, BY, BB))
    sack = smax(sack, smax(0.80 - y, y - 1.0, 0.03), 0.03)
    legs = np.minimum(sd_round_cone(p, V(0.09, 0.86, -0.006), V(0.1, 0.5, 0.008), 0.082, 0.077),
                      sd_round_cone(p, V(-0.09, 0.86, -0.006), V(-0.1, 0.5, 0.008), 0.082, 0.077))
    return smin(sack, legs, 0.05)


def breeches_hem(p):
    q = p * V(1, 1, 1)
    q[:, 0] = np.abs(q[:, 0])
    rag = np.where(p[:, 0] > 0, ragged(q, V(0.1, 0.5, 0.004), 0.009, 11), ragged(q, V(0.1, 0.5, 0.004), 0.01, 13))
    return 0.505 - 0.045 * np.clip((p[:, 2] - 0.004) / 0.075, -1, 1) + rag


_T = np.linspace(0, 2 * np.pi, 160)
_HOOP = sweep(np.stack([0.132 * np.sin(_T), np.full(160, 0.982), -0.005 + 0.112 * np.cos(_T)], 1), V(0, 1, 0), 0.008, 0.008)


def breeches_f(p):
    d = shell(breeches_outer(p), 0.01)
    d = smax(d, p[:, 1] - 0.985 - 0.003 * noise3(p, 40, 2), 0.004)
    d = smax(d, breeches_hem(p) - p[:, 1], 0.004)
    d = np.minimum(d, _HOOP(p))
    return d + 0.0015 * noise3(p, 35, 12)


def breeches_skin(rig):
    def f(pos):
        y = pos[:, 1]
        t = smoothstep(0.98, 0.83, y)
        left = smoothstep(-0.03, 0.03, pos[:, 0])
        full = np.zeros((len(pos), rig.n))
        full[:, rig.i["Hips"]] = 1 - t
        full[:, rig.i["LeftUpLeg"]] = t * left
        full[:, rig.i["RightUpLeg"]] = t * (1 - left)
        return top4(full + 1e-6 * (np.arange(rig.n) == rig.i["Hips"]))
    return f


def breeches_colour(pos, nrm):
    c = OAT * (1 + 0.07 * noise3(pos, 16, 5))[:, None]
    shadow = smoothstep(0.035, 0.0, pos[:, 1] - breeches_hem(pos))
    out = np.sum(nrm * normalize(np.stack([pos[:, 0] - np.sign(pos[:, 0]) * 0.09, np.zeros(len(pos)), pos[:, 2]], 1)), 1) > -0.2
    c = c * (1 - 0.45 * shadow)[:, None]
    # the seat's underside and the fold under the bag face the ground: shade them, so a crouch
    # shows shadowed sacking there rather than a pale stretched band
    under = smoothstep(-0.05, -0.6, nrm[:, 1]) * smoothstep(0.9, 0.82, pos[:, 1])
    c = c * (1 - 0.4 * under)[:, None]
    return np.where(out[:, None], c, c * 0.45)


def _knee_point(u, y, off):
    a, b = V(-0.09, 0.86, -0.006), V(-0.1, 0.5, 0.008)
    t = (y - a[1]) / (b[1] - a[1])
    c = a + (b - a) * t
    r = 0.082 + (0.077 - 0.082) * t + off
    return c + r * V(np.sin(u), 0, np.cos(u))


KNEE_U = (-0.72, 0.6)
KNEE_Y = (0.497, 0.635)


def knee_patch():
    """Valley ticking, 12 x 14 cm, sewn flat on the right knee flap (2 cm up off the hem) with
    the stripes horizontal; its front face thins toward the edges so it lies into the cloth
    instead of standing as a card."""
    u, v = np.meshgrid(np.linspace(*KNEE_U, 9), np.linspace(*KNEE_Y, 7), indexing="ij")
    G = np.stack([[_knee_point(uu, vv, 0.0034) for uu, vv in zip(ru, rv)] for ru, rv in zip(u, v)])
    G = G + 0.0015 * np.stack([noise3(G.reshape(-1, 3), 30, 4).reshape(u.shape)] * 3, -1) * V(1, 0, 1)
    a, b = V(-0.09, 0.86, -0.006), V(-0.1, 0.5, 0.008)

    def disp(pos, nrm, side):
        t = (pos[:, 1] - a[1]) / (b[1] - a[1])
        c = a + (b - a) * t[:, None]
        uu = np.arctan2(pos[:, 0] - c[:, 0], pos[:, 2] - c[:, 2])
        e = np.maximum(np.abs(uu - np.mean(KNEE_U)) / (np.ptp(KNEE_U) / 2), np.abs(pos[:, 1] - np.mean(KNEE_Y)) / (np.ptp(KNEE_Y) / 2))
        return -0.0013 * smoothstep(0.55, 1.0, e) * (side > 0)

    return sheet_mesh(G, 0.0028, disp=disp)


def knee_stitches():
    """Fat pale running stitches (6 x 20 mm dashes) along the patch's top and sides."""
    ms = []
    u0, u1 = KNEE_U
    y0, y1 = KNEE_Y
    dashes = [((u - 0.085, y1 - 0.01), (u + 0.085, y1 - 0.008)) for u in np.linspace(u0 + 0.2, u1 - 0.2, 3)]
    dashes += [((uu, y - 0.01), (uu + 0.012, y + 0.01)) for uu in (u0 + 0.07, u1 - 0.07) for y in np.linspace(y0 + 0.025, y1 - 0.035, 3)]
    for (ua, ya), (ub, yb) in dashes:
        A, B = _knee_point(ua, ya, 0.0058), _knee_point(ub, yb, 0.0058)
        M = _knee_point((ua + ub) / 2, (ya + yb) / 2, 0.0072)
        ms.append(tube_mesh([A, M, B], [0.0026, 0.003, 0.0026], seg=4))
    return join_meshes(ms)


# ---- ropes ---------------------------------------------------------------------------------------
def brace_path(sx):
    pts = [V(0.068, 0.986, 0.102), V(0.07, 1.06, 0.118), V(0.068, 1.14, 0.13), V(0.062, 1.24, 0.137), V(0.068, 1.31, 0.118),
           V(0.088, 1.36, 0.05), V(0.09, 1.372, -0.01), V(0.075, 1.33, -0.088), V(0.03, 1.24, -0.098), V(-0.03, 1.13, -0.103),
           V(-0.066, 1.04, -0.112), V(-0.072, 0.986, -0.118)]
    return [q * V(sx, 1, 1) for q in pts]


def braces(rig):
    m = [tube_mesh(spline(brace_path(sx), 0.05)[0], 0.0095, seg=4) for sx in (1, -1)]
    return join_meshes(m)


def hips_to_chest(rig):
    def f(pos):
        t = smoothstep(1.0, 1.13, pos[:, 1])
        full = np.zeros((len(pos), rig.n))
        full[:, rig.i["Hips"]] = 1 - t
        full[:, rig.i["Spine2"]] = t
        return top4(full + 1e-6 * (np.arange(rig.n) == rig.i["Hips"]))
    return f


KNOT = V(-0.15, 0.962, 0.02)


def belt():
    t = np.linspace(0, 2 * np.pi, 27)
    ring = np.stack([0.15 * np.sin(t), 0.964 + 0.004 * np.sin(3 * t), -0.006 + 0.13 * np.cos(t)], 1)
    ms = [tube_mesh(ring, 0.0085, seg=4)]
    ms.append(tube_mesh([KNOT + V(-0.006, 0.006, 0.004), KNOT + V(-0.016, 0.0, 0.006), KNOT + V(-0.01, -0.012, 0.004)], 0.014, seg=5))   # the knot
    tail = [KNOT + V(-0.012, -0.01, 0.006), KNOT + V(-0.03, -0.06, 0.02), KNOT + V(-0.028, -0.12, 0.035), KNOT + V(-0.022, -0.18, 0.03)]
    ms.append(tube_mesh(spline(tail, 0.03)[0], np.linspace(0.008, 0.007, len(spline(tail, 0.03)[0])), seg=5))
    end = tail[-1]
    for k, d in enumerate((V(-0.012, -0.03, 0.006), V(0.006, -0.032, 0.0), V(-0.002, -0.03, -0.01))):  # frayed
        ms.append(tube_mesh([end, end + d * 0.5 + V(0.002 * k, 0, 0), end + d], [0.004, 0.003, 0.0012], seg=4))
    return join_meshes(ms)


def _belt_point(t_deg, out=0.0085):
    """A point on the belt's rope (the ring in belt()), `out` metres out from its centreline."""
    t = np.radians(t_deg)
    c = V(0.15 * np.sin(t), 0.964 + 0.004 * np.sin(3 * t), -0.006 + 0.13 * np.cos(t))
    n = normalize(V(np.sin(t) / 0.15, 0, np.cos(t) / 0.13))
    return c + n * out


def _sag(a, b, drop, n):
    """n points along a rope from a to b hanging `drop` metres at its middle (a quadratic curve)."""
    m = (a + b) / 2 - V(0, 2 * drop, 0)
    t = np.linspace(0, 1, n)[:, None]
    return (1 - t) ** 2 * a + 2 * t * (1 - t) * m + t ** 2 * b


def _wrap(c, axis, rho, n=9):
    """A rope ring round the staff's shaft: centre c, the shaft's direction `axis`, radius rho."""
    u = normalize(np.cross(axis, V(0, 0, 1)))
    w = np.cross(axis, u)
    return [c + rho * (np.cos(a) * u + np.sin(a) * w) for a in np.linspace(0, 2 * np.pi, n)]


def _toward(c, axis, p):
    """The unit direction from the shaft's axis at c toward p, square to the shaft."""
    d = p - c
    return normalize(d - axis * (d @ axis))


SLING_R = 0.0068                    # hemp, a little thinner than the braces
LOW_KNOT = _belt_point(145)          # tied into the belt behind his left hip
UP_KNOT = V(0.0, 1.205, -0.112)      # tied round the braces where they cross, showing in the coat's back hole


def sling():
    """The bo staff's sling (design: two hemp loops, no strap across the chest).
    The lower loop is tied into the belt behind his left hip and hangs a short rope round the
    shaft 0.48 m up from its foot; the slack upper loop comes out of the coat's back hole from the
    braces' cross and goes round the shaft 1.0 m up (where the slung staff pivots). Returns the
    two meshes and the lower one's skinning (belt end on Hips, shaft end on Spine2)."""
    from characters import _stook_pole as pole
    low = []
    c, a = pole.shaft_point(pole.LOW_LOOP), pole.shaft_dir(pole.LOW_LOOP)
    rho = float(pole.shaft_r(pole.LOW_LOOP - pole.GRIP)) + SLING_R + 0.0015
    low.append(tube_mesh(_wrap(c, a, rho), SLING_R, seg=3))
    near = c + _toward(c, a, LOW_KNOT) * rho
    low.append(tube_mesh(_sag(LOW_KNOT, near, 0.012, 5), SLING_R, seg=4))
    k = LOW_KNOT
    low.append(tube_mesh([k + V(0.004, 0.014, 0.002), k + V(0.0, 0.0, -0.004), k + V(-0.003, -0.014, 0.0)], 0.0105, seg=4))   # the knot
    up = []
    c2, a2 = pole.shaft_point(pole.PIVOT), pole.shaft_dir(pole.PIVOT)
    rho2 = float(pole.shaft_r(pole.PIVOT - pole.GRIP)) + SLING_R + 0.0015
    up.append(tube_mesh(_wrap(c2, a2, rho2), SLING_R, seg=3))
    d = _toward(c2, a2, UP_KNOT)
    w = np.cross(a2, d)
    for sgn in (1, -1):                                        # the doubled rope: one strand to each side of the shaft
        end = c2 + rho2 * (np.cos(np.radians(65)) * d + sgn * np.sin(np.radians(65)) * w)
        start = UP_KNOT + V(0, 0, -0.004) + sgn * w * 0.006
        up.append(tube_mesh(_sag(start, end, 0.042, 5), SLING_R, seg=4))
    k = UP_KNOT
    up.append(tube_mesh([k + V(0.013, 0.004, 0.0), k + V(0.0, -0.002, -0.006), k + V(-0.013, 0.004, 0.0)], 0.0105, seg=4))   # the knot
    span = c - LOW_KNOT

    def low_skin(rig):
        def f(pos):
            t = np.clip(((pos - LOW_KNOT) @ span) / (span @ span), 0, 1)
            s = smoothstep(0.2, 0.85, t)
            full = np.zeros((len(pos), rig.n))
            full[:, rig.i["Hips"]] = 1 - s
            full[:, rig.i["Spine2"]] = s
            return top4(full + 1e-6 * (np.arange(rig.n) == rig.i["Hips"]))
        return f
    return join_meshes(low), join_meshes(up), low_skin


def add_sling(ch, rig):
    low, up, low_skin = sling()
    ch.add_mesh("sling_low", low, HEMP, low_skin(rig), pattern="rope")
    ch.add_mesh("sling_up", up, HEMP, "Spine2", pattern="rope")


def wrist_rope(rig):
    """A rope bracelet at the left wrist with a 6 cm frayed end, in the forearm's frame (mirrored)."""
    ms = []
    pts = [V(0.272, 0.022 * np.sin(a) * 1.05, 0.034 * np.cos(a)) for a in np.linspace(0, 2 * np.pi, 11)]
    ms.append(tube_mesh(pts, 0.0065, seg=4))
    end = [V(0.27, -0.02, 0.028), V(0.282, -0.045, 0.036), V(0.276, -0.075, 0.03)]
    ms.append(tube_mesh(end, [0.006, 0.005, 0.004], seg=4))
    for d in (V(0.008, -0.018, 0.004), V(-0.006, -0.02, 0.0)):
        ms.append(tube_mesh([end[-1], end[-1] + d], [0.003, 0.0012], seg=4))
    pos, tris, nrm = join_meshes(ms)
    b = rig.i["LeftForeArm"]
    return rig.J[b] + pos @ rig.W[b].T, tris, nrm @ rig.W[b].T


# ---- adding the pieces --------------------------------------------------------------------------
def add_cloth(ch, rig):
    coat = Coat(rig)
    ch.region("coat", base="wool", overlay="patchwork", cell=0.16, density=0.6,
              tints=["#A88A3C", "#5C6144", "#23252A", "#9A8660"], stitch="#D6CDB2", border=0.011)
    ch.region("lining", base="wool")
    coat_region = lambda pos, nrm: np.where(coat.outside(pos, nrm), "coat", "lining")  # noqa: E731
    ch.add("coat", coat.field, V(-0.6, 0.92, -0.2), V(0.6, 1.47, 0.21), 0.0042, coat_colour(coat), coat.skin,
           pattern=coat_region, alpha=lambda pos, nrm: 0.6 * coat.outside(pos, nrm), tris=2250)
    # no patch falls on the small collar (alpha 0): a mustard cell used to cover all of it
    ch.add("collar", collar_right, V(-0.14, 1.375, -0.14), V(0.07, 1.51, 0.12), 0.0024, collar_colour, "Spine2",
           pattern=collar_region, alpha=0.0, tris=300)
    sack = sack_field(coat)
    ch.region("sack", base="burlap")
    ch.add("sack", sack, V(-0.3, 1.28, -0.18), V(0.25, 1.47, 0.19), 0.0034,
           lambda pos, nrm: SACK * (1 + 0.08 * noise3(pos, 25, 6))[:, None], coat.skin, pattern="sack", tris=570)
    disc, lines = painted_eye(sack)
    ch.add_mesh("kindeye", disc, lambda pos, nrm, side: TICK_GROUND * (0.85 + 0.15 * (noise3(pos, 300, 3) > -0.3))[:, None],
                coat.skin)
    ch.add_mesh("kindeyeink", lines, SLATE, coat.skin)
    mf, mc = mitten_field(coat)
    ch.region("mitten", base="wool")
    ch.add("mitten", mf, mc - 0.075, mc + 0.075, 0.0024, lambda pos, nrm: MITTEN * (1 + 0.06 * noise3(pos, 40, 2))[:, None], coat.skin,
           pattern="mitten", tris=280)
    ch.add("toggle", toggle, V(-0.04, 1.31, 0.12), V(0.04, 1.36, 0.16), 0.002, ASH, "Spine2", tris=80)
    for name, sx, kink, end, seed in (("yokeL", 1, 4, 0.268, 3), ("yokeR", -1, 7, 0.279, 5)):
        lo, hi = V(0.12, 1.32, -0.12), V(0.315, 1.41, -0.035)
        if sx < 0:
            lo, hi = V(-hi[0], lo[1], lo[2]), V(-lo[0], hi[1], hi[2])
        ch.add(name, yoke_stub(sx, kink, end, seed), lo, hi, 0.0028, yoke_colour(sx, end), "Spine2", tris=140)
    # breeches and their knee patch
    ch.region("breeches", base="burlap")
    ch.add("breeches", breeches_f, V(-0.22, 0.42, -0.16), V(0.22, 1.01, 0.16), 0.004, breeches_colour, breeches_skin(rig),
           pattern="breeches", tris=900)
    ch.region("ticking", base="ticking", stripe="#4E5A74", fade=0.25)
    patch = knee_patch()
    ch.add_mesh("kneepatch", patch, TICK_GROUND, breeches_skin(rig), pattern="ticking",
                puv=lambda pos, nrm, side: planar_u(pos, V(0, 0.49, 0), V(0, 1, 0)))
    ch.add_mesh("kneestitch", knee_stitches(), hexcol("#D6CDB2"), breeches_skin(rig))
    # ropes
    ch.add_mesh("braces", braces(rig), HEMP, hips_to_chest(rig), pattern="rope")
    ch.add_mesh("belt", belt(), HEMP, "Hips", pattern="rope")
    ch.add_mesh("wristrope", wrist_rope(rig), HEMP, "LeftForeArm", pattern="rope", mirror=True)
    return coat
