"""Old Woolgather's body and his own coat (bible 3.3 rows 1, 2, 13): a pear on drumsticks. Thin
upper arms and club forearms, drumstick thighs on thin pale shins, plantigrade paddle paws with
three fat toes, the shoulder masses and the hidden shoulder balls, the fur under the skirt, the
tail of six lumps, the knitted Mufflers with claw tips poking through, and the chunky fur cones
(elbow spikes, thigh fringes, hock tufts)."""

import numpy as np

from sculpt import (capsule, chain, ell, join_meshes, mix, noise3, normalize, rot, sd_round_cone, smax, smin, smoothstep, sphere,
                    spline, sweep, torus, tube_mesh)

from characters._woolgather_common import (BELLY_C, BELLY_R, CHARCOAL, FROST, HORN, OATMEAL, SLATE, SOOT, TAIL_DIR, TAIL_DIR1, TAIL_DIR2,
                                           TAIL_ROOT, V, J, direct, rigid, weights)


def cone(base, d, length, r0, bend=(0, 0, 0), n=6, seg=6, power=0.8, swell=0.0):
    """A chunky curved cone (fur tuft, claw, tooth, spike) as a direct mesh: from `base` along
    direction d, curving toward `bend` (a vector added in proportion to t squared)."""
    d = normalize(np.asarray(d, float))
    t = np.linspace(0, 1, n)
    P = base + np.outer(t, d) * length + np.outer(t * t, np.asarray(bend, float)) * length
    r = r0 * (1 - t) ** power * (1 + swell * np.sin(np.pi * t))
    r[-1] = 0.0
    return tube_mesh(P, r, seg=seg)


def fur_colour(top, bottom, y0, y1):
    """A colour ramp from `top` (above y1) to `bottom` (below y0) with a little noise."""
    def f(pos, nrm):
        c = mix(bottom, top, smoothstep(y0, y1, pos[:, 1]))
        return c * (0.94 + 0.08 * noise3(pos, 14, 3))[:, None]
    return f


# ---- legs and paws ------------------------------------------------------------------------------


def paw_field(hp, kn, an, toe):
    x0 = an[0]

    def f(p):
        d = ell(p, V(x0, 0.058, -0.015), V(0.072, 0.062, 0.085))                       # heel and ankle
        d = smin(d, ell(p, V(x0, 0.052, 0.085), V(0.098, 0.052, 0.105)), 0.05)          # the broad pad
        for k, dx in enumerate((-0.064, 0.0, 0.066)):                                   # three fat toes
            c = V(x0 + dx, 0.046, 0.195 + 0.012 * (k == 1))
            d = smin(d, ell(p, c, V(0.036, 0.044, 0.062), R=rot([0, 1, 0], dx * 160)), 0.018)
        d = smin(d, sd_round_cone(p, an + V(0, 0.02, -0.01), an + V(0, -0.04, 0.02), 0.052, 0.06), 0.03)
        # toe grooves on top and the flat sole
        for gx in (-0.032, 0.033):
            g = capsule(p, V(x0 + gx, 0.09, 0.15), V(x0 + gx * 1.3, 0.07, 0.27), 0.006)
            d = smax(d, -g, 0.01)
        return smax(d, 0.004 - p[:, 1], 0.012)
    return f


def leg_field(hp, kn, an, toe):
    paw = paw_field(hp, kn, an, toe)

    def f(p):
        thigh = chain(p, [hp + V(0, 0.06, -0.01), hp + V(0, -0.12, -0.012), kn + V(0, 0.02, -0.005)], [0.115, 0.118, 0.07], 0.0)
        thigh = smin(thigh, ell(p, hp + V(0.0, -0.17, -0.035), V(0.105, 0.15, 0.105)), 0.06)      # the drumstick's meat at the back
        shin = chain(p, [kn + V(0, 0.01, 0), kn + V(0, -0.08, 0.004), an + V(0, 0.03, 0)], [0.068, 0.054, 0.05], 0.0)
        d = smin(thigh, shin, 0.03)
        d = smin(d, paw(p), 0.04)
        return d + 0.0025 * noise3(p, 30, 11)
    return f


def leg_colour(hp, kn, an):
    def f(pos, nrm):
        c = mix(FROST, SLATE, smoothstep(kn[1] - 0.04, kn[1] + 0.06, pos[:, 1]))
        c = c * (0.93 + 0.08 * noise3(pos, 16, 4))[:, None]
        sole = (pos[:, 1] < 0.016) | ((pos[:, 1] < 0.03) & (nrm[:, 1] < -0.6))
        return np.where(sole[:, None], HORN, c)
    return f


def add_legs(ch, rig):
    hp, kn, an, toe = (J(rig, n) for n in ("LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"))
    bones = ["Hips", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"]

    def skin(pos):
        top = smoothstep(hp[1] - 0.08, hp[1] + 0.06, pos[:, 1])
        return weights(rig, pos, [(bones[1:], 1 - top, 0.035), (["Hips", "LeftUpLeg"], top, 0.08)])
    ch.add("leg", leg_field(hp, kn, an, toe), V(0.03, -0.02, -0.17), V(0.34, 1.20, 0.31), 0.005, leg_colour(hp, kn, an), skin,
           pattern="fur", tris=740, mirror=True)
    # fur: hock tufts behind the ankle, a fringe of three tufts on the back of each thigh
    tufts = []
    for k, (dx, ang) in enumerate(((-0.02, -8), (0.025, 10))):
        tufts.append(cone(an + V(dx, 0.06, -0.035), rot([0, 1, 0], ang) @ V(0, -0.35, -1), 0.075, 0.024, bend=(0, -0.5, 0), n=5, seg=5))
    for k, (dx, y, ln) in enumerate(((-0.06, 0.66, 0.12), (0.0, 0.62, 0.15), (0.07, 0.65, 0.11))):
        tufts.append(cone(V(hp[0] + dx, y, -0.08 + 0.02 * abs(dx) / 0.07), V(dx * 2, -1.0, -0.55), ln, 0.03, bend=(0, -0.2, 0.25), n=5, seg=5))
    ch.add_mesh("legfur", join_meshes(tufts), lambda pos, nrm: SOOT * (1.05 + 0.25 * smoothstep(0.3, 0.0, pos[:, 1]))[:, None],
                lambda pos: weights(rig, pos, [(["LeftUpLeg", "LeftLeg", "LeftFoot"], 1.0, 0.03)]), pattern="fur", mirror=True)


# ---- the fur under the skirt: lower belly, pelvis, rump ------------------------------------------


def add_hips(ch, rig):
    def f(p):
        d = ell(p, V(0, 0.95, -0.03), V(0.31, 0.19, 0.27))
        d = smin(d, ell(p, BELLY_C, BELLY_R - 0.012), 0.10)
        d = smin(d, ell(p, V(0, 0.98, -0.12), V(0.27, 0.16, 0.20)), 0.06)                    # the rump
        d = smax(d, p[:, 1] - 1.08, 0.02)                                                    # hidden above: culled under the frock
        return d + 0.003 * noise3(p, 20, 7)

    def colour(pos, nrm):
        belly = smoothstep(0.02, 0.22, pos[:, 2]) * smoothstep(0.92, 0.80, pos[:, 1])
        return mix(SLATE, FROST, belly) * (0.94 + 0.07 * noise3(pos, 12, 9))[:, None]

    def skin(pos):
        front = smoothstep(0.15, 0.35, pos[:, 2]) * smoothstep(0.80, 0.95, pos[:, 1])
        legs = smoothstep(0.08, 0.20, np.abs(pos[:, 0])) * smoothstep(0.92, 0.80, pos[:, 1])
        core = np.clip(1 - front - legs, 0, 1)
        return weights(rig, pos, [(["Hips", "Spine"], core, 0.08), (["Belly"], front, 0.1),
                                  (["LeftUpLeg", "RightUpLeg", "Hips"], legs, 0.05)])
    ch.add("hips", f, V(-0.42, 0.70, -0.36), V(0.42, 1.12, 0.56), 0.008, colour, skin, pattern="fur", tris=300)


# ---- shoulders, arms --------------------------------------------------------------------------

SHOULDER_MASS, SHOULDER_R = V(0.24, 1.615, 0.0), V(0.12, 0.09, 0.13)


def _arm_colour(el, paint=None):
    def colour(pos, nrm):
        # slate upper arm, frost from the elbow down
        c = mix(FROST, SLATE, smoothstep(el[1] - 0.02, el[1] + 0.07, pos[:, 1]))
        c = c * (0.93 + 0.08 * noise3(pos, 15, 6))[:, None]
        return paint(pos, c) if paint else c
    return colour


def _arm_pattern(bald):
    def pattern(pos):
        return np.where(bald(pos), "plain", "fur")
    return pattern


def arm_field(rig, s):
    """The arm on side s ("Left"/"Right"): a thin upper arm, then a club of a forearm (7 cm at the
    elbow, 11 cm at 70%, 8.5 cm at the wrist) with a pointed elbow."""
    side = 1 if s == "Left" else -1
    arm, el, wr = J(rig, s + "Arm"), J(rig, s + "ForeArm"), J(rig, s + "Hand")
    at = lambda b, q: rig.at(s + b, [q[0] * side, q[1], q[2]])   # noqa: E731
    club = [at("ForeArm", [-0.02, 0, 0]), at("ForeArm", [0.10, 0.004, -0.004]), at("ForeArm", [0.32, 0.012, -0.01]), wr]
    u_arm = [arm, at("Arm", [0.24, 0, 0]), el]
    swell = rig.at(s + "ForeArm", [0.30 * side, 0.025, -0.012])
    point = el + rig.W[rig.i[s + "ForeArm"]] @ V(0, 0, -0.03)

    def f(p):
        d = chain(p, u_arm, [0.06, 0.058, 0.062], 0.0)
        d = smin(d, chain(p, club, [0.068, 0.085, 0.11, 0.084], 0.0), 0.04)
        d = smin(d, ell(p, swell, V(0.10, 0.10, 0.09)), 0.05)          # the club's swell
        d = smin(d, sphere(p, point, 0.06), 0.03)                       # the elbow point
        return d + 0.0025 * noise3(p, 28, 5 + side)
    return f


def add_arms(ch, rig, bite=None):
    """bite = (paint, bald) for the right forearm's scar (see the gear module)."""
    for s, side in (("Left", 1), ("Right", -1)):
        sh = J(rig, s + "Shoulder")
        arm, el, wr = J(rig, s + "Arm"), J(rig, s + "ForeArm"), J(rig, s + "Hand")
        # the deltoid and trapezius mass, low and tucked under the sloping cowl (no padded shoulder line)
        sm = SHOULDER_MASS * V(side, 1, 1)
        ch.add(f"shoulder{s}", lambda p, c=sm: ell(p, c, SHOULDER_R) + 0.003 * noise3(p, 18, 2), sm - 0.17, sm + 0.17, 0.008,
               SLATE, s + "Shoulder", pattern="fur", tris=140)
        ch.add(f"ball{s}", lambda p, c=arm: sphere(p, c - V(0, 0.02, 0), 0.066), arm - 0.15, arm + 0.15, 0.008, SLATE, s + "Arm", pattern="fur", tris=110)

        f = arm_field(rig, s)

        scar = bite if (bite and side < 0) else None
        colour = _arm_colour(el, scar[0] if scar else None)
        lo = np.minimum(arm, wr) - 0.16
        hi = np.maximum(arm, wr) + 0.16
        ch.add(f"arm{s}", f, lo, hi, 0.005, colour, lambda pos, s=s: weights(rig, pos, [([s + "Arm", s + "ForeArm", s + "Hand"], 1.0, 0.045)]),
               pattern=_arm_pattern(scar[1]) if scar else "fur", tris=550)
        # three soot spikes off the back of each elbow, not matched left and right
        Wf = rig.W[rig.i[s + "ForeArm"]]
        spikes = []
        for k, (a, ln, up) in enumerate(((-30, 0.13, 0.02), (5, 0.16, -0.01), (38, 0.11, 0.0))):
            ang = a + (8 if side < 0 else 0)
            dl = rot([1, 0, 0], ang) @ V(-0.55 * side, 0.0, -1.0)
            base = el + Wf @ V(0.015 * side, up + 0.02 * np.sin(np.radians(ang)), -0.05)
            spikes.append(cone(base, Wf @ dl, ln * (0.9 if side < 0 else 1.0), 0.026, bend=Wf @ V(0.25 * side, 0, 0.1), n=5, seg=5))
        ch.add_mesh(f"elbowfur{s}", join_meshes(spikes), SOOT, lambda pos, s=s: weights(rig, pos, [([s + "Arm", s + "ForeArm"], 1.0, 0.03)]),
                    pattern="fur")


# ---- the Mufflers -------------------------------------------------------------------------------


def mitten_local(q):
    """The left mitten in the hand's own frame (x along the hand from the wrist, y the back of
    the hand, z the thumb side): a knitted bag 0.28 x 0.20 x 0.11 in a loose C grip."""
    d = sd_round_cone(q, V(-0.035, 0.0, 0.0), V(0.05, 0.0, 0.0), 0.088, 0.086)                  # cuff
    rib = 0.003 * np.sin(np.arctan2(q[:, 1], q[:, 2]) * 18) * smoothstep(0.06, 0.02, q[:, 0])
    d = d + rib
    # the bag: a flattened block running out, its end curling toward the palm (-y)
    curl_c = V(0.15, -0.07, 0.0)
    ang = np.clip(np.arctan2(q[:, 0] - curl_c[0], q[:, 1] - curl_c[1]) - np.pi / 2, -2.0, 0.0)  # how far round the curl
    body = ell(q, V(0.10, 0.004, 0.006), V(0.115, 0.058, 0.10))
    tip = ell(q, V(0.215, -0.045, 0.004), V(0.07, 0.07, 0.095), R=rot([0, 0, 1], -55))
    d = smin(d, smin(body, tip, 0.05), 0.03)
    thumb = sd_round_cone(q, V(0.06, -0.025, 0.08), V(0.14, -0.07, 0.115), 0.037, 0.03)
    d = smin(d, thumb, 0.02)
    _ = ang
    return d + 0.0022 * noise3(q, 55, 21)


def _mitten_colour(W, Jh, side):
    def colour(pos, nrm):
        q = ((pos - Jh) @ W) * V(side, 1, 1)
        c = OATMEAL * (0.95 + 0.06 * noise3(pos, 25, 8))[:, None]
        # the ribbed cuff a shade darker, so the wrist reads between the frost forearm and the mitten
        return mix(c, OATMEAL * 0.74, smoothstep(0.055, 0.035, q[:, 0]))
    return colour


def _project_local(f, q, iters=6, h=1e-3):
    q = np.array(q, float).reshape(-1, 3)
    for _ in range(iters):
        g = normalize(np.stack([(f(q + h * e) - f(q - h * e)) / (2 * h) for e in np.eye(3)], 1))
        q = q - g * f(q)[:, None]
    return q


def add_mittens(ch, rig):
    for s, side in (("Left", 1), ("Right", -1)):
        W, Jh = rig.W[rig.i[s + "Hand"]], J(rig, s + "Hand")
        f = lambda p, W=W, Jh=Jh, side=side: mitten_local(((p - Jh) @ W) * V(side, 1, 1))   # noqa: E731
        to_world = lambda q, W=W, Jh=Jh, side=side: Jh + (q * V(side, 1, 1)) @ W.T            # noqa: E731
        ends = [Jh + W @ V(x * side, y, z) for x in (-0.13, 0.34) for y in (-0.21, 0.14) for z in (-0.14, 0.17)]
        lo, hi = np.min(ends, 0) - 0.02, np.max(ends, 0) + 0.02

        colour = _mitten_colour(W, Jh, side)
        ch.add(f"mitt{s}", f, lo, hi, 0.0032, colour, s + "Hand", pattern="knit", tris=520)
        # five dark claw tips poking through the end: never a matched pair. Each base sits on the
        # knit and sinks 1 cm into it, so the tips come out through the wool
        claws = []
        tips = [(0.255, -0.105, -0.06, 0.030), (0.27, -0.112, -0.02, 0.034), (0.268, -0.108, 0.025, 0.031), (0.25, -0.1, 0.065, 0.026),
                (0.145, -0.088, 0.128, 0.028)]
        for k, (x, y, z, ln) in enumerate(tips):
            jit = (0.006 * np.sin(k * 3.1 + side), 0.004 * np.cos(k * 2.3 - side))
            dq = normalize(V(0.35, -1.0, 0.25 * (z - 0.02) / 0.08))
            qb = _project_local(mitten_local, V(x, y + jit[0], z + jit[1]))[0] - dq * 0.010
            base = to_world(qb[None])[0]
            dl = (dq * V(side, 1, 1)) @ W.T
            claws.append(cone(base, dl, ln * (1.0 + 0.15 * np.sin(k * 1.7 + 2 * side)) + 0.010, 0.006, bend=W @ V(-0.3 * side, 0, 0), n=4, seg=4))
        ch.add_mesh(f"claws{s}", join_meshes(claws), HORN, s + "Hand", mat="gloss")
        # a yarn bow on the back of the wrist, big enough to mark it
        bow = []
        c0 = Jh + W @ V(0.0, 0.090, 0.0)
        for k, sgn in enumerate((1, -1)):
            ang = np.linspace(0, 2 * np.pi, 9)
            loop = [c0 + W @ V(0.018 * side * np.sin(a), 0.010 + 0.016 * (1 - np.cos(a)), sgn * (0.016 + 0.028 * (1 - np.cos(a)) / 2)) for a in ang]
            bow.append(tube_mesh(np.array(loop), 0.0062, seg=3))
            tail = [c0 + W @ V(0.0, 0.004, sgn * 0.005), c0 + W @ V(0.03 * side, -0.006, sgn * 0.022), c0 + W @ V(0.062 * side, -0.022, sgn * 0.028)]
            bow.append(tube_mesh(np.array(tail), 0.0055, seg=3))
        bow.append(tube_mesh([c0 + W @ V(0, 0.002, -0.009), c0 + W @ V(0, 0.002, 0.009)], 0.010, seg=5))     # the knot
        yarn = CHARCOAL if side < 0 else OATMEAL * 0.88
        ch.add_mesh(f"bow{s}", join_meshes(bow), yarn, s + "Hand", pattern="knit")
        if side < 0:
            # the right Muffler's two bands of the black ewe's wool, knitted in: raised rings round
            # the hand (not round the thumb)
            def band(p, W=W, Jh=Jh, side=side):
                q = ((p - Jh) @ W) * V(side, 1, 1)
                m = mitten_local(q)
                d = np.full(len(p), 1.0)
                for xc, hw in ((0.092, 0.014), (0.168, 0.013)):
                    d = np.minimum(d, np.maximum(np.abs(m - 0.0028) - 0.0042, np.abs(q[:, 0] - xc) - hw))
                return np.maximum(d, q[:, 2] - 0.068)
            ch.add("mittbands", band, lo, hi, 0.0028, lambda pos, nrm: CHARCOAL * (0.92 + 0.12 * noise3(pos, 60, 3))[:, None], s + "Hand",
                   pattern="knit", tris=170)


# ---- the tail: a wolf's brush, flattened, shingled with ragged tufts, a pointed pale tip ------------

TAIL_LEN = 0.60


def tail_curve(n=40):
    """The brush's centre line: from the root along the Tail bone, then the TailTip bone, curving
    gently to his right; returns points and their t (0 root .. 1 tip)."""
    mid = TAIL_ROOT + TAIL_DIR1 * 0.30
    tip = mid + TAIL_DIR2 * 0.30
    ctrl = [TAIL_ROOT - TAIL_DIR1 * 0.04, TAIL_ROOT + TAIL_DIR1 * 0.15, mid, mid + TAIL_DIR2 * 0.17, tip]
    P, (t,) = spline(ctrl, 0.004, [[-0.07, 0.25, 0.5, 0.78, 1.0]])
    return P, np.clip(t, 0, 1)


def tail_frame(P):
    T = normalize(np.gradient(P, axis=0))
    up = normalize(np.cross(T, V(1, 0, 0)))          # across the brush's thin direction
    side = np.cross(up, T)
    return T, up, side


def add_tail(ch, rig):
    P, t = tail_curve()
    T, up, side = tail_frame(P)
    # wider (across x) than deep, fullest past the middle, drawn to a point
    width = 0.046 + 0.056 * np.sin(np.pi * np.clip(t, 0, 1) ** 0.75) ** 0.8
    width = np.where(t > 0.78, width * smoothstep(1.02, 0.70, t) + 0.003, width)
    depth = width * (0.70 - 0.1 * np.clip(t, 0, 1))
    core = sweep(P, up, depth, width)
    # shingled fur: flat ragged locks lying back along the brush toward its tip, overlapping in
    # rows over the top and both edges; the last pale lock draws the tip to one point
    rng = np.random.default_rng(11)
    locks = []
    for k, tr in enumerate((0.10, 0.22, 0.34, 0.46, 0.58, 0.70)):
        i = int(np.argmin(np.abs(t - tr)))
        for j, a in enumerate((-1.15, -0.6, 0.0, 0.6, 1.15)):
            a = a + 0.18 * (k % 2) + 0.12 * rng.standard_normal()
            out = up[i] * np.cos(a * np.pi / 2) + side[i] * np.sin(a * np.pi / 2)
            rad = depth[i] * abs(np.cos(a * np.pi / 2)) + width[i] * abs(np.sin(a * np.pi / 2))
            ln = (0.12 + 0.05 * rng.random()) * (1 - 0.25 * k / 5)
            j2 = min(len(P) - 1, int(np.argmin(np.abs(t - (tr + ln / TAIL_LEN)))))
            a0 = P[i] + out * rad * 0.55
            a1 = P[(i + j2) // 2] + out * rad * 1.02
            a2 = P[j2] + out * (rad * 0.9 + 0.016) + side[i] * 0.012 * rng.standard_normal()
            Q, (rq,) = spline([a0, a1, a2], 0.004, [[0.030, 0.026, 0.002]])
            Nq = normalize(np.cross(np.gradient(Q, axis=0), np.cross(out, T[i])))
            locks.append(sweep(Q, out, rq * 0.32, rq))
    i = int(np.argmin(np.abs(t - 0.80)))
    tipQ, (tipr,) = spline([P[i], P[-1] + T[-1] * 0.03], 0.004, [[0.04, 0.002]])
    locks.append(sweep(tipQ, up[i], tipr * 0.6, tipr))
    from scipy.spatial import cKDTree
    tree = cKDTree(P)

    def t_of(pos):
        return t[tree.query(pos)[1]]

    def f(p):
        d = core(p)
        for L in locks:
            d = smin(d, L(p), 0.006)
        d = smin(d, sphere(p, TAIL_ROOT + TAIL_DIR * 0.02, 0.06), 0.03)
        return d + 0.0025 * noise3(p, 30, 13)

    def colour(pos, nrm):
        tt = t_of(pos)
        c = mix(SLATE, SOOT * 1.3, 0.45 * smoothstep(0.25, 0.6, tt) + 0.25 * smoothstep(0.2, 0.8, noise3(pos, 25, 6)))
        c = mix(c, FROST, smoothstep(0.76, 0.86, tt))
        return c * (0.92 + 0.09 * noise3(pos, 14, 2))[:, None]

    def skin(pos):
        tt = t_of(pos)
        return direct(rig, pos, [("Hips", smoothstep(0.12, 0.0, tt)), ("Tail", smoothstep(0.0, 0.15, tt) * smoothstep(0.62, 0.42, tt)),
                                 ("TailTip", smoothstep(0.42, 0.62, tt))])
    lo, hi = P.min(0) - 0.15, P.max(0) + 0.15
    ch.add("tail", f, lo, hi, 0.004, colour, skin, pattern="fur", clamp=lambda pos: t_of(pos) > 0.5, tris=720)


_ = (capsule, torus, rigid, smax)
