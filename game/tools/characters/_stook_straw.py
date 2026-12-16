"""Stook's straw: 28 clumps of 3-5 tapered spikes (about 110), placed where they break his outline:
3 from each sleeve bell, 2 from each boot top, 6 hanging from under the hat at the back and
sides, 2 bristling from the lower and rear edge of each coat window, 1 from the back hole, 4 in
the neck ruff and 3 from the nest in the ribs. Each spike is a round cone of about 24 triangles
with a tip at least 5 mm across. Every clump is rigid on the bone it grows from."""

import numpy as np

from sculpt import hexcol, join_meshes, mix, noise3, normalize, smoothstep, tube_mesh

V = lambda *a: np.array(a, float)  # noqa: E731

STRAW = hexcol("#C9A44C")
STRAW_DEEP = hexcol("#86651F")
STRAW_PALE = hexcol("#DCC07A")


def _perp(d, hint):
    e = np.asarray(hint, float) - d * (d @ hint)
    if np.linalg.norm(e) < 1e-6:
        e = np.cross(d, V(1, 0, 0))
    return normalize(e)


def clump(base, d, n, length, seed, spread=24, droop=0.25, fan=None, width=0.032):
    """One fan of n spikes from a 3-4 cm base, around direction d, fanned in the plane of d and
    `fan` (a hint perpendicular to d). Returns a list of tube meshes and the base."""
    rng = np.random.default_rng(seed)
    d = normalize(np.asarray(d, float))
    e1 = _perp(d, fan if fan is not None else V(0, 1, 0) if abs(d[1]) < 0.8 else V(1, 0, 0))
    e2 = np.cross(d, e1)
    out = []
    for k in range(n):
        f = (k / max(n - 1, 1)) * 2 - 1
        ang = np.radians(spread * f + rng.uniform(-6, 6))
        tilt = np.radians(rng.uniform(-10, 10))
        dk = normalize(d * np.cos(ang) + e1 * np.sin(ang) + e2 * np.sin(tilt))
        L = length * rng.uniform(0.8, 1.1)
        b = np.asarray(base, float) + e1 * (f * width / 2) + e2 * rng.uniform(-0.006, 0.006) - dk * 0.012
        t = np.array([0.0, 0.5, 1.0])
        P = b + dk * (L * t)[:, None] + V(0, -1, 0) * (droop * L * t ** 2)[:, None] \
            + e2 * (rng.uniform(-0.012, 0.012) * t ** 2)[:, None]
        r0 = rng.uniform(0.0055, 0.007)
        out.append(tube_mesh(P, [r0, r0 * 0.7, 0.0026], seg=4))
    return out


def straw_colour(bases):
    B = np.asarray(bases, float)

    def colour(pos, nrm):
        d = np.min(np.linalg.norm(pos[:, None, :] - B[None], axis=2), 1)
        t = smoothstep(0.0, 0.07, d)
        c = mix(STRAW_DEEP, STRAW, t[:, None])
        pale = smoothstep(0.2, 0.8, noise3(pos, 90, 4))
        return mix(c, STRAW_PALE, (0.5 * pale * t)[:, None])
    return colour


def add_straw(ch, rig, coat):
    from characters._stook_head import onto
    J = lambda n: rig.J[rig.i[n]]  # noqa: E731
    groups = {}

    def put(bone, base, d, n, length, seed, **kw):
        groups.setdefault(bone, ([], []))
        meshes = clump(base, d, n, length, seed, **kw)
        groups[bone][0].extend(meshes)
        groups[bone][1].append(np.asarray(base, float))

    seed = 100
    # sleeve bells: 3 each, from inside the bell rim round the forearm
    for s, sx in (("Left", 1), ("Right", -1)):
        Ja, d = coat.J[s], coat.d[s]
        up = normalize(V(0, 1, 0) - d * d[1])
        fwd = np.cross(d, up) * sx
        for k, (a, n, L) in enumerate(((-150 * sx, 4, 0.13), (150 * sx + 40 * sx, 4, 0.12), (-95 * sx, 3, 0.11))):
            rad = up * np.cos(np.radians(a)) + fwd * np.sin(np.radians(a)) * sx
            base = Ja + d * 0.25 + rad * 0.062
            put(s + "Arm", base, d + 0.75 * rad, n, L, seed, droop=0.35, fan=np.cross(d, rad))
            seed += 1
    # boot tops: 2 each, out of the open top beside the shin
    for s, sx in (("Left", 1), ("Right", -1)):
        A = J(s + "Foot")
        for k, (off, dirn, n, L) in enumerate(((V(0.026 * sx, 0.075, -0.022), V(0.8 * sx, 1, -0.55), 4, 0.11),
                                               (V(-0.02 * sx, 0.07, 0.012), V(-0.5 * sx, 1, 0.45), 3, 0.10))):
            put(s + "Foot", A + off, dirn, n, L, seed, droop=0.3, spread=20, width=0.026)
            seed += 1
    # hat: 6 hanging from under the hat at the back and sides (framing the skull)
    from characters._stook_hat import C as HAT_C, CA, CB
    for k, a in enumerate((75, 120, 160, -165, -125, -82)):
        t = np.radians(a)
        rad = V(np.sin(t), 0, np.cos(t))
        base = HAT_C + V(CA * 0.96 * np.sin(t), -0.004, CB * 0.96 * np.cos(t))
        put("Hat", base, rad * 0.55 + V(0, -1, 0), 4 if k % 2 == 0 else 3, 0.12 + 0.02 * (k % 3 == 1), seed, droop=0.12,
            fan=np.cross(V(0, 1, 0), rad), spread=22)
        seed += 1
    # coat windows: 2 each, from the lower and rear edges, bristling outward (never across the hole)
    for s, sx in (("Left", 1), ("Right", -1)):
        bone = "Coat" + ("L" if sx > 0 else "R")
        c = V(0.145 * sx, 1.215, 0.07)
        for k, (off, away, n, L) in enumerate(((V(0.004 * sx, -0.062, 0.006), V(0.3 * sx, -0.55, 0.3), 4, 0.11),
                                               (V(0.03 * sx, -0.01, -0.05), V(0.55 * sx, -0.2, -1), 3, 0.10))):
            base = onto(coat.outer, [c + off])[0]
            n_out = normalize(V(base[0], 0, base[2] - 0.016))
            put(bone, base, normalize(away) + 1.2 * n_out, n, L, seed, droop=0.18, spread=20, width=0.026)
            seed += 1
    # the hole between the shoulder blades: 1 clump from its lower edge
    base = onto(coat.outer, [V(0.004, 1.19, -0.13)])[0]
    put("Spine2", base, V(0.1, -1, -0.9), 4, 0.11, seed, droop=0.2, spread=20, width=0.026)
    seed += 1
    # neck ruff: 4 clumps out of the sack collar round the neck, standing out and up
    for k, a in enumerate((38, -42, 145, -140)):
        t = np.radians(a)
        rad = V(np.sin(t), 0, np.cos(t))
        base = V(0, 1.425, 0.0) + rad * 0.066
        put("Spine2", base, rad + V(0, 0.75, 0), 3 if k < 2 else 4, 0.10, seed, droop=0.12, fan=V(0, 1, 0) * 0 + np.cross(V(0, 1, 0), rad),
            spread=26, width=0.03)
        seed += 1
    # the nest: 3 clumps poking down and out of the lower ribcage
    for k, (b, dirn) in enumerate(((V(0.05, 1.1, 0.075), V(0.7, -0.6, 0.6)), (V(-0.055, 1.095, 0.07), V(-0.8, -0.6, 0.5)),
                                   (V(0.0, 1.085, 0.03), V(0.1, -1, 0.7)))):
        put("Spine2", b, dirn, 3, 0.085, seed, droop=0.15, spread=22, width=0.028)
        seed += 1
    count = 0
    for bone, (meshes, bases) in groups.items():
        ch.add_mesh("straw_" + bone, join_meshes(meshes), straw_colour(bases), bone, pattern="straw")
        count += len(meshes)
    return count
