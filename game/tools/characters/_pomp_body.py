"""Pomp's body and suit: the belly ball, waistcoat and trussing, brau, wing collar and tie, the
tailcoat with its lapels, tails and turned-back sleeves, the gloves and his own fingers, the
accordion trousers and the clogs (bible 3.2, costume rows 1, 3-10)."""

import numpy as np

from sculpt import (box, capsule, chain, ell, join_meshes, mix, noise3, normalize, rot, shell, smax, smin,
                    smoothstep, sphere, sweep, torus, tube_mesh, sheet_mesh)
from characters._pomp_common import (BELLY_C, BELLY_R, BRASS, COAT, DOUGH, GLOVE, LACQUER, LAPEL, LINEN, OXB, OXB_CREASE, PARCH, SLATE,
                          STAIN, TWINE, WOOD, weights)


def belly(p, grow=0.0):
    return ell(p, BELLY_C, BELLY_R + grow)


def belly_point(x, y, grow=0.0, back=False):
    """The point on the (grown) belly's surface at (x, y), front side (or back)."""
    r = BELLY_R + grow
    q = 1 - (x / r[0]) ** 2 - ((y - BELLY_C[1]) / r[1]) ** 2
    z = r[2] * np.sqrt(np.maximum(q, 0))
    return np.stack([np.broadcast_to(x, np.shape(z)), np.broadcast_to(y, np.shape(z)), BELLY_C[2] + (-z if back else z)], -1)


def belly_normal(P):
    q = (P - BELLY_C) / BELLY_R ** 2
    return normalize(q)


SH_BAR = (np.array([-0.17, 0.71, -0.04]), np.array([0.17, 0.71, -0.04]))


def core(p):
    """The body under the clothes: the belly ball, the shoulder bar and a short neck."""
    d = belly(p)
    d = smin(d, capsule(p, SH_BAR[0], SH_BAR[1], 0.048), 0.06)
    d = smin(d, capsule(p, [0, 0.70, -0.03], [0, 0.80, -0.01], 0.085), 0.04)
    return d


def gape(y):
    """Width of the waistcoat's gape (the wedge showing the shirt) at height y."""
    return np.where(y > 0.625, 0.0, 0.02 + (0.14 - 0.02) * np.clip((0.625 - y) / (0.625 - 0.47), 0, 1.6))


def waist_hem(x):
    """The waistcoat's pointed hem: points at y 0.36 beside the gape, rising to 0.43 at the sides."""
    ax = np.abs(x)
    return 0.36 + 0.07 * smoothstep(0.10, 0.22, ax) + 0.025 * smoothstep(0.1, 0.0, ax)


def coat_hem(p):
    """Height of the coat's hem round the body: short in front (0.40), the swallow-tails at the back."""
    a = np.degrees(np.arctan2(np.abs(p[:, 0]), p[:, 2] - 0.05))      # 0 front, 180 back
    front = 0.40 + 0.03 * smoothstep(40, 0, a)
    return np.where(a < 105, front, front - (front - 0.08) * smoothstep(105, 135, a))


def add_body(ch, rig, R):
    J, i = rig.J, rig.i

    def front_t(pos):
        """How much of the torso's front rides the Belly bone (the same for every layer)."""
        return smoothstep(-0.04, 0.14, pos[:, 2]) * (1 - smoothstep(0.62, 0.72, pos[:, 1]))

    def torso_skin(pos):
        """One skin for every torso layer (core, waistcoat, buttons, coat, lapels), so they move together."""
        ax = np.abs(pos[:, 0])
        up = smoothstep(0.60, 0.69, pos[:, 1])
        top = smoothstep(0.17, 0.07, pos[:, 2])                              # not the chest front (layers under it)
        arm = smoothstep(0.19, 0.25, ax) * up * 0.45 * top                   # the shoulder cap rides the arm a little
        sh = smoothstep(0.10, 0.19, ax) * up * (1 - arm) * top               # over the shoulder: the clavicle
        tails = smoothstep(0.34, 0.24, pos[:, 1]) * (pos[:, 2] < -0.05)
        rest = np.clip(1 - sh - arm - tails, 0, 1)
        t = front_t(pos)                                                    # exactly as the layers under it
        out = {}
        for side in ("Left", "Right"):
            out[side] = weights(rig, pos, [(["Hips", "Spine", "Spine1", "Spine2"], rest * (1 - t), 0.06), ([side + "Shoulder", "Spine2"], sh, 0.05),
                                           ([side + "Arm"], arm, 0.05), (["Hips"], tails, 0.05), (["Belly"], rest * t, 0.06)])
        L = pos[:, 0] >= 0
        return np.where(L[:, None], out["Left"][0], out["Right"][0]), np.where(L[:, None], out["Left"][1], out["Right"][1])

    # ---- 1. belly core: shirt in the gape and above the shelf, trousers below the brau -------
    def core_col(pos, nrm):
        shirt = (pos[:, 2] > 0.12) & (pos[:, 1] > 0.33)
        trous = pos[:, 1] < 0.30
        c = np.where(shirt[:, None], LINEN, np.where(trous[:, None], SLATE, COAT))
        # starched creases: faint vertical pleats on the shirt front
        pleat = 0.04 * np.sin(pos[:, 0] * 260) * shirt
        return c * (1 + pleat[:, None]) * (1 - 0.1 * smoothstep(0.30, 0.22, pos[:, 1]))[:, None]
    ch.add("belly", core, [-0.34, 0.17, -0.30], [0.34, 0.92, 0.45], 0.007, core_col,
           torso_skin, pattern=lambda pos: np.where(pos[:, 1] < 0.30, "trousers", "plain"), tris=900)

    # ---- 6. waistcoat: a shell on the belly front with the gape cut out ------------------------
    def waistcoat(p):
        d = shell(belly(p, 0.013) + 0.002 * noise3(p, 30, 4), 0.011)
        y, ax = p[:, 1], np.abs(p[:, 0])
        d = smax(d, y - 0.705, 0.004)                                 # top at the shelf
        d = smax(d, waist_hem(p[:, 0]) - y, 0.004)                     # pointed hem
        d = smax(d, ax - 0.235, 0.004)                                 # under the coat's sides
        d = smax(d, -p[:, 2] + 0.0, 0.01)                              # front only
        d = smax(d, gape(y) / 2 - ax, 0.003)                           # the gape
        # pull-creases from the two buttons (shallow grooves)
        for by in (0.665, 0.62):
            b = belly_point(0.0, by, 0.013)
            for ang in (-50, -25, 205, 230):
                dirv = np.array([np.cos(np.radians(ang)), np.sin(np.radians(ang)), 0])
                e = b + dirv * 0.06 * np.array([1, 1, 0]) + np.array([0, 0, -0.01])
                d = smax(d, -(capsule(p, b + dirv * 0.02, e, 0.004) - 0.0005), 0.004)
        return d
    ch.add("waistcoat", waistcoat, [-0.27, 0.33, -0.03], [0.27, 0.73, 0.45], 0.0045,
           lambda pos, nrm: PARCH * (0.95 + 0.05 * noise3(pos, 20, 8))[:, None], torso_skin, tris=900)

    # Two brass dome buttons (3 cm) that hold.
    for k, by in enumerate((0.665, 0.62)):
        b = belly_point(0.0, by, 0.024)
        n = belly_normal(b)
        ch.add(f"button{k}", lambda p, b=b, n=n: ell(p, b, [0.015, 0.015, 0.015 * 0.55], R=_frame(n)),
               b - 0.025, b + 0.025, 0.002, BRASS, torso_skin, mat="metal", tris=80)

    # Butcher's twine across the gape: three X crossings, 8 mm.
    tw = []
    ys = [0.585, 0.515, 0.445]
    for k, y0 in enumerate(ys):
        y1 = y0 - 0.06
        for s in (1, -1):
            a = belly_point(s * (gape(y0) / 2 + 0.012), y0, 0.016)
            b = belly_point(-s * (gape(y1) / 2 + 0.012), y1, 0.016)
            pts = [a + (b - a) * t for t in np.linspace(0, 1, 5)]
            pts = [belly_point(q[0], q[1], 0.016 + 0.004 * np.sin(np.pi * t)) for q, t in zip(pts, np.linspace(0, 1, 7))]
            tw.append(tube_mesh(np.array(pts), 0.004, seg=5))
    ch.add_mesh("twine", join_meshes(tw), TWINE, "Belly", pattern="rope")

    # ---- 7. brau: his red sash, 7 cm wide at y 0.32, lozenges, the knot on his right hip ------
    yb = 0.32
    th = np.linspace(-np.pi, np.pi, 160)
    sc = np.sqrt(1 - ((yb - BELLY_C[1]) / BELLY_R[1]) ** 2)
    P = np.stack([(BELLY_R[0] + 0.012) * sc * np.sin(th), np.full_like(th, yb), BELLY_C[2] + (BELLY_R[2] + 0.012) * sc * np.cos(th)], 1)
    Pw = np.vstack([P, P[1:6]])                                        # closed loop
    Nb = belly_normal(Pw)
    U = normalize(np.array([0, 1.0, 0]) - Nb * Nb[:, 1:2])
    band = sweep(Pw, U, 0.036, 0.011)

    def brau_f(p):
        return band(p) + 0.0015 * noise3(p, 40, 2)

    def brau_col(pos, nrm):
        crease = 0.5 + 0.5 * np.sin(pos[:, 1] * 160 + 2 * noise3(pos, 15, 3))
        return mix(OXB, OXB_CREASE, 0.35 * crease ** 3)
    ch.add("brau", brau_f, [-0.29, 0.26, -0.30], [0.29, 0.38, 0.43], 0.004, brau_col,
           torso_skin, tris=600)

    # Six raised cream lozenges 4 x 6 cm round the band (the knot side keeps a gap).
    loz = []
    for k, a in enumerate(np.radians([-25, 25, 70, 125, 180, -130])):
        q = np.array([(BELLY_R[0] + 0.024) * sc * np.sin(a), yb, BELLY_C[2] + (BELLY_R[2] + 0.024) * sc * np.cos(a)])
        loz.append((q, belly_normal(q[None])[0]))

    def loz_f(p):
        d = np.full(len(p), 1.0)
        for q, n in loz:
            l = (p - q) @ _frame(n)
            d2 = (np.abs(l[:, 0]) / 0.02 + np.abs(l[:, 1]) / 0.03 - 1) * 0.0166 + 0.002
            dz = np.abs(l[:, 2]) - 0.004
            d = np.minimum(d, np.minimum(np.maximum(d2, dz), 0) + np.hypot(np.maximum(d2, 0), np.maximum(dz, 0)) - 0.002)
        return d
    ch.add("lozenges", loz_f, [-0.30, 0.26, -0.31], [0.30, 0.38, 0.44], 0.0036, LINEN, torso_skin, tris=300)

    # The knot on his right hip and its two fringed 10 cm ends.
    ka = np.radians(-72)
    kn = np.array([(BELLY_R[0] + 0.03) * sc * np.sin(ka), yb + 0.004, BELLY_C[2] + (BELLY_R[2] + 0.03) * sc * np.cos(ka)])
    kn_n = belly_normal(kn[None])[0]

    def knot(p):
        d = ell(p, kn, [0.032, 0.03, 0.026], R=_frame(kn_n))
        d = smin(d, ell(p, kn + kn_n * 0.006 + [0, 0.012, 0], [0.026, 0.018, 0.02], R=_frame(kn_n) @ rot([0, 0, 1], 30)), 0.01)
        return d + 0.002 * noise3(p, 50, 6)
    ch.add("knot", knot, kn - 0.06, kn + 0.06, 0.003, brau_col, ["Spine", "Hips"], tris=200)
    ends = []
    for k, (dx, ln, sw) in enumerate(((0.018, 0.10, 8), (-0.022, 0.085, -10))):
        nu, nv = 7, 14
        uu, vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
        side = normalize(np.cross([0, 1.0, 0], kn_n))
        top = kn + kn_n * 0.02 + side * dx
        ang = np.radians(sw) * vv
        G = (top[None, None] + side[None, None] * (uu[..., None] * 0.03 + np.sin(ang)[..., None] * 0.1 * vv[..., None])
             + np.array([0, -1.0, 0])[None, None] * (vv[..., None] * ln) + kn_n[None, None] * (0.012 * vv[..., None] + 0.005 * np.sin(uu * 3)[..., None]))
        G = G[::-1] if k else G
        ends.append(sheet_mesh(G, 0.006, keep=lambda u, v: v < 0.86 + 0.14 * (np.sin(u * 40) > 0), tris=230))
    ch.add_mesh("brau_ends", join_meshes([e[:3] for e in ends]), lambda pos, nrm: mix(OXB, LINEN, smoothstep(0.235, 0.225, pos[:, 1])),
                ["Hips", "Spine"])

    # ---- 3. wing collar and white tie under the jowls ----------------------------------------
    def wing(p):
        d = shell(ell(p, [0, 0.755, 0.04], [0.125, 0.05, 0.14]), 0.008)
        d = smax(d, np.abs(p[:, 1] - 0.752) - 0.022, 0.003)
        # the wing points, turned down at the front
        for s in (1, -1):
            c = np.array([0.03 * s, 0.742, 0.178])
            d = np.minimum(d, box(p, c, [0.022, 0.014, 0.004], R=rot([0, 1, 0], 22 * s) @ rot([0, 0, 1], -28 * s), r=0.003))
        return d
    ch.add("wingcollar", wing, [-0.15, 0.70, -0.12], [0.15, 0.80, 0.2], 0.0028, LINEN, ["Spine2", "Neck"], tris=400)

    def tie(p):
        c = np.array([0.0, 0.735, 0.192])
        R = rot([1, 0, 0], -12)
        d = sphere(p, c, 0.011)
        for s in (1, -1):
            q = c + R @ np.array([0.03 * s, 0, 0.0])
            d = smin(d, ell(p, q, [0.026, 0.024, 0.009], R=R @ rot([0, 0, 1], 8 * s)), 0.008)
        return d + 0.001 * noise3(p, 60, 2)
    ch.add("tie", tie, [-0.07, 0.69, 0.15], [0.07, 0.78, 0.23], 0.002, LINEN, ["Spine2", "Neck"], tris=200)

    # ---- 8. tailcoat ---------------------------------------------------------------------------
    def coat_base(p):
        d = belly(p, 0.026)
        d = smin(d, capsule(p, SH_BAR[0] * [1.05, 1, 1] + [0, 0.008, 0], SH_BAR[1] * [1.05, 1, 1] + [0, 0.008, 0], 0.07), 0.07)
        return d

    def front_edge(y):
        return 0.15 - 0.05 * smoothstep(0.62, 0.76, y)                 # 0.30 apart; nearer at the neck

    def coat(p):
        d = shell(coat_base(p) + 0.0025 * noise3(p, 18, 11), 0.016)
        y, ax = p[:, 1], np.abs(p[:, 0])
        d = smax(d, np.minimum(front_edge(y) - ax, p[:, 2] - 0.02), 0.004)     # the open fronts
        d = smax(d, coat_hem(p) - y, 0.005)                             # front hem and the tails
        neck = np.hypot(p[:, 0] / 1.0, (p[:, 2] - 0.01) / 0.95) - 0.115
        d = smax(d, -neck - np.maximum(0.74 - y, 0) * 4, 0.006)        # neck opening
        # the tails' vent at the back
        vent = 0.016 - np.abs(p[:, 0])
        d = smax(d, np.minimum(vent, 0.30 - y) * ((p[:, 2] < -0.1) * 1.0) - (p[:, 2] >= -0.1) * 1.0, 0.003)
        return d

    def coat_col(pos, nrm):
        return COAT * (0.92 + 0.12 * noise3(pos, 14, 9) * 0.5)[:, None]

    ch.add("coat", coat, [-0.34, 0.06, -0.34], [0.34, 0.83, 0.43], 0.005, coat_col, torso_skin, pattern="coat", tris=1500)

    # Velvet peak lapels on the fronts, from the neck to y 0.55.
    def lapel(p):
        d = shell(coat_base(p) - 0.009, 0.008)
        y, ax = p[:, 1], np.abs(p[:, 0])
        fe = front_edge(y)
        width = 0.02 + 0.055 * smoothstep(0.55, 0.66, y) * (1 - smoothstep(0.69, 0.735, y))
        peak = 0.03 * smoothstep(0.66, 0.70, y) * (1 - smoothstep(0.70, 0.72, y))
        d = smax(d, ax - (fe + width + peak), 0.003)
        d = smax(d, fe - 0.004 - ax, 0.003)
        d = smax(d, 0.54 - y, 0.004)
        d = smax(d, y - 0.76, 0.004)
        d = smax(d, -p[:, 2] + 0.03, 0.004)
        return d
    ch.add("lapel", lapel, [-0.3, 0.5, 0.0], [0.3, 0.8, 0.42], 0.0035, LAPEL, torso_skin,
           pattern="lapels", tris=420)

    # Coat tails' turned pockets aside, the napkin is a prop (see _pomp_props).

    # ---- 9/8. sleeves, hidden balls, turned-back cuffs ------------------------------------------
    sh, el, wr = J[i["LeftArm"]], J[i["LeftForeArm"]], J[i["LeftHand"]]
    ax_u = normalize(el - sh)
    ax_f = normalize(wr - el)

    def sleeve(p):
        d = chain(p, [sh - ax_u * 0.01, el, el + ax_f * 0.035], [0.052, 0.045, 0.046], 0.015)
        d = smin(d, sphere(p, sh + [0.0, 0.01, 0], 0.056), 0.03)
        return d + 0.0015 * noise3(p, 30, 13)

    def sleeve_skin(pos):
        t = np.clip(((pos - sh) @ ax_u) / 0.13, -1, 2)
        top = smoothstep(0.35, -0.05, t)
        return weights(rig, pos, [(["LeftShoulder"], top * 0.6, 0.04), (["LeftArm", "LeftForeArm"], 1 - top * 0.6, 0.03)])
    ch.add("sleeve", sleeve, np.minimum(sh, el) - 0.09, np.maximum(sh, el) + 0.09, 0.004, coat_col, sleeve_skin,
           pattern="coat", mirror=True, tris=380)
    ch.add("shball", lambda p: sphere(p, sh, 0.048), sh - 0.06, sh + 0.06, 0.006, COAT, "LeftArm", mirror=True, tris=60)
    ch.add("elball", lambda p: sphere(p, el, 0.036), el - 0.05, el + 0.05, 0.006, COAT, "LeftForeArm", mirror=True, tris=50)

    def cuffs(p):
        d = capsule(p, el + ax_f * 0.03, wr - ax_f * 0.005, 0.044)
        for k, (t, r) in enumerate(((0.045, 0.052), (0.075, 0.056), (0.105, 0.06))):
            c = el + ax_f * (0.03 + t - 0.03)
            d = smin(d, torus(p, el + ax_f * (t + 0.003), r - 0.014, 0.0155, axis=ax_f), 0.006)
        return d + 0.001 * noise3(p, 40, 3)
    ch.add("cuffs", cuffs, np.minimum(el, wr) - 0.09, np.maximum(el, wr) + 0.09, 0.0032,
           lambda pos, nrm: COAT * (1.05 + 0.1 * noise3(pos, 20, 4))[:, None], ["LeftForeArm"], pattern="coat", mirror=True, tris=260)

    # ---- 10. gloves (rolled gauntlet cuffs) and his own fingers --------------------------------
    for side, name in ((1, "Left"), (-1, "Right")):
        add_hand(ch, rig, side, name)

    # ---- 4. accordion trousers ------------------------------------------------------------------
    hp, kn_, an = J[i["LeftUpLeg"]], J[i["LeftLeg"]], J[i["LeftFoot"]]
    folds = [(0.228, 0.092, 3.0, 0.004), (0.196, 0.087, -4.0, -0.003), (0.165, 0.094, 5.0, 0.002), (0.135, 0.088, -3.0, 0.003), (0.105, 0.095, 2.0, -0.002)]

    def trousers(p):
        q = p - [hp[0], 0, 0]
        d = capsule(q, np.array([0, 0.33, 0.0]), np.array([0, 0.24, 0.0]), 0.084)
        for y0, r, tilt, dx in folds:
            R = rot([1, 0, 0], tilt) @ rot([0, 0, 1], tilt * 0.6)
            d = smin(d, ell(q, [dx, y0, dx * 0.5], [r, 0.022, r * 0.97], R=R), 0.007)
        return d

    def trouser_skin(pos):
        y = pos[:, 1]
        tUp = smoothstep(0.17, 0.25, y)
        tFoot = smoothstep(0.15, 0.09, y)
        tLeg = np.clip(1 - tUp - tFoot, 0, 1)
        return weights(rig, pos, [(["LeftUpLeg"], tUp, 0.05), (["LeftLeg"], tLeg, 0.05), (["LeftFoot"], tFoot, 0.05)])

    def trouser_col(pos, nrm):
        return SLATE * (0.95 + 0.06 * noise3(pos, 25, 5))[:, None]
    ch.add("trousers", trousers, [hp[0] - 0.13, 0.065, -0.13], [hp[0] + 0.13, 0.43, 0.13], 0.004, trouser_col, trouser_skin,
           pattern="trousers", mirror=True, tris=650)

    # ---- 5. clogs: black lacquer, worn to pale wood at the toes and soles -----------------------
    Rt = rot([0, 1, 0], -5)          # pigeon-toed 5 degrees (left foot: toe turns toward -X)
    ac = np.array([an[0], 0.0, 0.0])

    def clog_shape(p):
        q = (p - ac) @ Rt              # clog-local (toe along +z)
        sole = box(q, [0, 0.013, 0.045], [0.05, 0.013, 0.096], r=0.012)
        rock = smoothstep(0.08, 0.14, q[:, 2]) * 0.012                      # toe spring
        upper = ell(q, [0, 0.036 + 0.0, 0.045], [0.052, 0.05, 0.098])
        upper = smax(upper, -q[:, 1] + 0.012, 0.01)
        heel = ell(q, [0, 0.055, -0.02], [0.046, 0.035, 0.035])
        d = smin(sole + rock * 0, upper, 0.012)
        d = smin(d, heel, 0.02)
        d = smax(d, -(q[:, 1] - rock * 0.0), 0.001)
        d = smax(d, q[:, 1] - 0.085, 0.01)
        return d

    def toe_tip(q):
        return q[:, 2] - 0.118

    def clog_lac(p):
        q = (p - ac) @ Rt
        d = smax(clog_shape(p), -(q[:, 1] - 0.014), 0.002)
        return smax(d, toe_tip(q), 0.004)

    def clog_wood(p):
        q = (p - ac) @ Rt
        return smax(clog_shape(p), np.minimum(q[:, 1] - 0.0145, -toe_tip(q)), 0.002)

    def clog_skin(pos):
        q = (pos - ac) @ Rt
        t = smoothstep(0.06, 0.11, q[:, 2]) * 0.6
        return weights(rig, pos, [(["LeftFoot"], 1 - t, 0.05), (["LeftToeBase"], t, 0.05)])
    lo, hi = ac + [-0.075, -0.01, -0.075], ac + [0.075, 0.1, 0.17]
    ch.add("clog", clog_lac, lo, hi, 0.003, LACQUER, clog_skin, mat="gloss", mirror=True, tris=350)
    ch.add("clogwood", clog_wood, lo, hi, 0.003, lambda pos, nrm: WOOD * (0.9 + 0.1 * noise3(pos * [1, 1, 0.3], 80, 2))[:, None],
           clog_skin, mirror=True, tris=200)


def _frame(n):
    """A rotation whose z column is n (x roughly horizontal)."""
    n = normalize(np.asarray(n, float))
    x = normalize(np.cross([0, 1.0, 0], n)) if abs(n[1]) < 0.95 else np.array([1.0, 0, 0])
    y = np.cross(n, x)
    return np.stack([x, y, n], 1)


def add_hand(ch, rig, sx, name):
    """A gloved hand (rolled gauntlet cuff, fingerless) with his own three stiff dough fingers and
    a thumb. The right one is closed round the ladle's shaft (local +z through the fist), the left
    is open. Sculpted in the hand's own frame (x along the hand)."""
    at = rig.at
    hb = name + "Hand"
    # Work in the left-hand local frame, mirrored for the right (local x along the hand).
    def L(v):
        v = np.asarray(v, float)
        return at(hb, [v[0] * sx, v[1], v[2]])

    closed = sx < 0

    def glove(p):
        d = box_local(p, [0.045, 0.0, 0.0], [0.04, 0.019, 0.032], 0.015)
        d = smin(d, torus_local(p, [0.006, 0, 0], 0.036, 0.016), 0.006)       # rolled gauntlet
        if closed:
            d = smin(d, ell_local(p, [0.075, -0.02, 0.0], [0.02, 0.025, 0.033]), 0.015)
        return d + 0.001 * noise3(p, 50, 7)

    # helpers in hand-local coordinates
    b = rig.i[hb]
    Jh, Wh = rig.J[b], rig.W[b]
    M = np.diag([sx, 1, 1])

    def loc(p):
        return ((p - Jh) @ Wh) @ M

    def box_local(p, c, h, r):
        return box(loc(p), c, h, r=r)

    def torus_local(p, c, R, r):
        return torus(loc(p), c, R, r, axis=(1, 0, 0))

    def ell_local(p, c, r):
        return ell(loc(p), c, r)

    if closed:
        # fingers curled round the shaft at local (0.07, -0.035, z)
        fz = [0.018, -0.002, -0.022]
        paths = [[[0.078, 0.004, z], [0.103, -0.012, z], [0.1, -0.045, z * 1.05], [0.072, -0.058, z * 1.05]] for z in fz]
        thumb = [[0.035, -0.012, 0.03], [0.06, -0.03, 0.045], [0.08, -0.05, 0.045], [0.085, -0.062, 0.03]]
    else:
        fz = [0.02, 0.0, -0.02]
        paths = [[[0.078, 0.0, z], [0.105, -0.003, z * 1.15], [0.128, -0.012, z * 1.3]] for z in fz]
        thumb = [[0.03, -0.008, 0.03], [0.055, -0.012, 0.055], [0.078, -0.018, 0.068]]
    rad = [0.0105, 0.0105, 0.0095]

    def fingers(p):
        q = loc(p)
        d = np.full(len(p), 1.0)
        for k, path in enumerate(paths):
            P = np.array(path)
            d = np.minimum(d, chain(q, P, [rad[k]] * len(P), 0.004))
        d = np.minimum(d, chain(q, np.array(thumb), [0.012, 0.0115, 0.011, 0.0105][:len(thumb)], 0.004))
        return d

    def fcol(pos, nrm):
        q = ((pos - Jh) @ Wh)                       # (pos is always left-side for mirrored pieces)
        tip = smoothstep(0.09, 0.115, np.abs(q[:, 0])) if closed else np.zeros(len(pos))
        if closed:
            tip = smoothstep(-0.035, -0.055, q[:, 1]) * smoothstep(0.06, 0.08, np.abs(q[:, 0]))
        return mix(DOUGH, STAIN, 0.85 * tip)

    lo, hi = Jh - 0.16, Jh + 0.16
    ch.add(f"glove{name}", glove, lo, hi, 0.0028, lambda pos, nrm: GLOVE * (0.96 + 0.05 * noise3(pos, 40, 1))[:, None], hb, tris=300)
    ch.add(f"fingers{name}", fingers, lo, hi, 0.0022, fcol, hb, tris=360)
