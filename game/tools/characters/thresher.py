"""The Thresher, the heavy one of the Unburied (combat design section 8.1): a farmhand who threshed
the valley's sheaves all his life and still swings at anything on the threshing floor.

Its primitive is the wedge: 1.65 m, the shoulders 0.62 m wide over a barrel chest, tapering to
short bowed legs, with a small head set low between the shoulders on a bull neck. He wears a
sack-cloth smock to the knees, girt with a rope belt; the sleeves are rolled to the elbow over
thick bare forearms and fists like mallets, the right one bound in harness leather, bile-green
mould on the left knuckles. The right eye is wide; the left is swollen half shut.

Extras: Jaw. Material slots: body, glow (the pips).

    DRAFT=1 python3 game/tools/bake_characters.py thresher && node game/tools/shot.mjs thresher --draft
"""

import numpy as np

from sculpt import Character, blend_skin, capsule, ell, hexcol, mix, noise3, smin, smoothstep, spline, sweep, torus

from characters._undead import (MOULD, add_head, add_jaw, add_pip, bare_foot, fist, fit_budget, grave, hem_dirt, joints, limb,
                                mould_w, oval_body, undead_rig, unburied_info)

V = lambda *a: np.array(a, float)  # noqa: E731

SKIN = "#6B6E5E"
SMOCK = hexcol("#5E5648")
ROPE = hexcol("#7A7058")
LEATHER = hexcol("#3E342C")
DIRT = hexcol("#3B3A33")
HEM_Y = 0.43
BELT_Y = 0.86
BUDGET = 7300


def mouldy(skin, k0, k1):
    """Skin with bile-green mould along the knuckle line k0-k1."""
    def col(pos, nrm):
        c = skin(pos, nrm)
        t = np.clip((pos - k0) @ (k1 - k0) / ((k1 - k0) @ (k1 - k0)), 0, 1)
        dk = np.linalg.norm(pos - (k0 + t[:, None] * (k1 - k0)), axis=1)
        return mix(c, MOULD, 0.85 * smoothstep(0.04, 0.02, dk) * (0.5 + 0.5 * mould_w(pos, 40, 9)))
    return col


def leathered(w0, e0):
    """Harness leather in bands round the forearm axis e0 -> w0."""
    axis = (w0 - e0) / np.linalg.norm(w0 - e0)

    def col(pos, nrm):
        s = (pos - w0) @ axis
        band = 0.5 + 0.5 * np.sin(s * 95 + 2.0 * noise3(pos, 20, 3))
        c = LEATHER * (0.85 + 0.25 * smoothstep(0.6, 0.95, band))[:, None]
        return c * (0.93 + 0.07 * noise3(pos, 50, 4))[:, None]
    return col


def wrapped(f, w0, e0):
    """The fist f wrapped in leather up over the wrist."""
    return lambda p: smin(f(p) - 0.004, capsule(p, w0 - (w0 - e0) * 0.25, w0, 0.06), 0.02)


def make_rig():
    return undead_rig(1.65, shoulder=0.47, hip=0.24, arm=(0.27, 0.25, 0.15), leg=(0.33, 0.32, 0.08), head=0.19, neck=0.07,
                      stoop=0.06, spine=(0.18, 0.27, 0.27), shoulder_y=0.55, toe=0.16, arm_out=40,
                      extras=[("Jaw", "Head", [0, 0.004, 0.028], [0, -0.075, 0.06])])


def build():
    rig = make_rig()
    ch = Character("thresher", rig)
    J = joints(rig)
    hj, nk, sp2, hips = J("Head"), J("Neck"), J("Spine2"), J("Hips")
    skin = grave(SKIN, seed=23, livid=0.55)

    # ---- head: small, low-browed, set low; the right socket wide, the left swollen half shut -------
    P = {
        "cran": (V(0, 0.10, -0.012), V(0.074, 0.09, 0.088)),
        "face": (V(0, 0.02, 0.032), V(0.07, 0.068, 0.074)),
        "brow": (0.074, 0.08, 0.021, 0.05),
        "eyes": [(V(0.033, 0.046, 0.083), V(0.019, 0.011, 0.017)), (V(-0.034, 0.052, 0.08), V(0.025, 0.023, 0.022))],
        "nose": (V(0, 0.064, 0.1), V(0, 0.022, 0.11), 0.012),
        "notch": (V(0, 0.018, 0.105), V(0.011, 0.012, 0.012)),
        "hollow": (0.062, 0.0, 0.05, V(0.02, 0.028, 0.032)),
        "mouth": (-0.018, 0.098),
        "ears": (0.074, 0.04, -0.012, V(0.008, 0.02, 0.015)),
        # the swollen left lid, bulging over the slit of the left eye
        "extra": lambda p: ell(p, hj + V(0.035, 0.064, 0.088), V(0.026, 0.016, 0.018)),
        # the outer rims cut back so the pips read in profile
        "cut": lambda p: np.minimum(ell(p, hj + V(0.056, 0.047, 0.078), V(0.018, 0.01, 0.02)),
                                    ell(p, hj + V(-0.062, 0.052, 0.07), V(0.025, 0.022, 0.028))),
    }
    add_head(ch, rig, P, skin, tris=1100)
    add_jaw(ch, rig, {"centre": hj + V(0, -0.034, 0.04), "radii": V(0.07, 0.048, 0.07), "wall": 0.013, "top": hj[1] - 0.018,
                      "back": hj[2] - 0.022, "chin": (hj + V(0, -0.066, 0.086), V(0.045, 0.03, 0.03)), "teeth": 0.011, "gaps": 16},
            skin, tris=420)
    eL, eR = hj + P["eyes"][0][0], hj + P["eyes"][1][0]
    add_pip(ch, "pipL", "pipL", eL + V(0.004, -0.001, 0.008), (0.0155, 0.005, 0.006), normal=(0.5, 0.05, 1), tris=48)
    add_pip(ch, "pipR", "pipR", eR + V(-0.007, 0.0, 0.01), (0.019, 0.018, 0.009), normal=(-0.75, 0.05, 1), tris=80)

    # ---- the bull neck: a thick column, the trapezius sloping from it to the shoulders --------------
    shL, shR = J("LeftArm"), J("RightArm")
    ch.add("neck", lambda p: smin(capsule(p, nk + V(0, -0.06, -0.02), hj + V(0, 0.04, 0.0), 0.066),
                                  ell(p, hj + V(0, -0.02, -0.04), V(0.07, 0.07, 0.06)), 0.03),
           nk + V(-0.16, -0.14, -0.16), hj + V(0.16, 0.12, 0.14), 0.005, skin, ["Spine2", "Neck", "Head"], sigma=0.05, tris=260)

    # ---- the smock: a wedge, a barrel chest over a narrower skirt to the knees ----------------------
    y1 = shL[1] + 0.05

    def prof(y):
        chest = smoothstep(0.88, 1.12, y)
        rx = 0.205 + 0.05 * chest - 0.01 * smoothstep(1.2, 1.35, y) + 0.012 * smoothstep(0.75, HEM_Y, y)
        rz = 0.16 + 0.05 * chest - 0.02 * smoothstep(1.22, 1.36, y) + 0.008 * smoothstep(0.75, HEM_Y, y)
        return rx, rz
    body = oval_body(0, -0.01, prof, HEM_Y, y1, hem=0.025, seed=17, z_shift=lambda y: 0.05 * smoothstep(0.9, 1.15, y))

    def smock(p):
        d = body(p)
        for s in (shL, shR):
            d = smin(d, capsule(p, s * V(0.25, 1, 1) + V(0, -0.01, -0.02), s + V(0, -0.015, -0.01), 0.085), 0.07)   # the shoulders
            d = smin(d, capsule(p, nk + V(0, -0.02, -0.03), s + V(-0.04 * np.sign(s[0]), 0.01, -0.02), 0.06), 0.05)  # the trapezius
        d = smin(d, torus(p, nk + V(0, -0.035, 0.0), 0.075, 0.018), 0.015)                                     # the rolled neckband
        # The rope belt draws the sack in.
        d = d + 0.012 * smoothstep(0.05, 0.0, np.abs(p[:, 1] - BELT_Y))
        return d + 0.003 * noise3(p, 18, 4)

    def smock_col(pos, nrm):
        c = SMOCK * (0.93 + 0.07 * noise3(pos, 12, 5) + 0.03 * noise3(pos, 40, 6))[:, None]
        c = mix(c, DIRT, 0.8 * hem_dirt(pos, HEM_Y, 0.16))
        return c
    low = lambda pos: smoothstep(hips[1] + 0.02, hips[1] - 0.25, pos[:, 1])  # noqa: E731
    ch.add("smock", smock, V(-0.4, HEM_Y - 0.06, -0.25), V(0.4, nk[1] + 0.06, 0.3), 0.006, smock_col,
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine", "Spine1", "Spine2", "LeftShoulder", "RightShoulder", "LeftArm", "RightArm"],
                                  ["Hips", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"], low(pos), sigma=0.08),
           pattern="burlap", tris=1700)

    # ---- the rope belt: twice round the waist, knotted at the front left, two ends hanging ----------
    ang = np.linspace(0, 2 * np.pi, 49)
    rx, rz = prof(BELT_Y)
    ring = np.stack([(rx - 0.006) * np.sin(ang), BELT_Y + 0.008 * np.sin(ang * 2), -0.01 + (rz - 0.006) * np.cos(ang)], 1)
    Pr, _ = spline(ring, 0.004)
    belt = sweep(Pr, V(0, 1, 0), 0.014, 0.014)
    knot = V(0.11, BELT_Y - 0.005, -0.01 + rz * 0.93)
    ends = [spline([knot, knot + V(0.012, -0.08, 0.02), knot + V(0.02, -0.17, 0.012)], 0.004)[0],
            spline([knot, knot + V(-0.01, -0.07, 0.024), knot + V(-0.016, -0.13, 0.018)], 0.004)[0]]
    ropes = [sweep(E, V(1, 0, 0), 0.012, 0.012) for E in ends]

    def rope(p):
        d = smin(belt(p), ell(p, knot, V(0.026, 0.022, 0.02)), 0.008)
        for r in ropes:
            d = smin(d, r(p), 0.006)
        return d
    ch.add("rope", rope, V(-0.3, BELT_Y - 0.22, -0.24), V(0.3, BELT_Y + 0.05, 0.28), 0.004,
           lambda pos, nrm: ROPE * (0.92 + 0.08 * noise3(pos, 60, 7))[:, None],
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine"], ["Hips", "LeftUpLeg"], smoothstep(BELT_Y - 0.03, BELT_Y - 0.15, pos[:, 1]),
                                  sigma=0.06), pattern="rope", tris=420)

    # ---- rolled sleeves to the elbow, thick bare forearms ---------------------------------------------
    el, wr = J("LeftForeArm"), J("LeftHand")
    ax = (el - shL) / np.linalg.norm(el - shL)
    sleeve = limb([shL + V(-0.05, 0.0, 0.0), el - ax * 0.02], [0.088, 0.074], k=0.02)
    cuff = lambda p: torus(p, el - ax * 0.03, 0.068, 0.022, ax)  # noqa: E731
    ch.add("sleeve", lambda p: smin(sleeve(p), cuff(p), 0.01) + 0.002 * noise3(p, 30, 5), np.minimum(shL, el) - 0.16,
           np.maximum(shL, el) + 0.16, 0.005, smock_col, ["Spine2", "LeftShoulder", "LeftArm", "LeftForeArm"], sigma=0.04,
           bias={"LeftArm": 0.03}, pattern="burlap", mirror=True, tris=360)
    fore = limb([el - ax * 0.05, wr], [0.058, 0.05], k=0.0)
    ch.add("forearm", fore, np.minimum(el, wr) - 0.12, np.maximum(el, wr) + 0.12, 0.005, skin, ["LeftArm", "LeftForeArm", "LeftHand"],
           sigma=0.035, bias={"LeftForeArm": 0.03}, mirror=True, tris=240)

    # ---- mallet fists: the right one bound in harness leather, mould on the left knuckles ------------
    size = (0.16, 0.13, 0.14)
    for side, sx in (("Left", 1), ("Right", -1)):
        f = fist(rig, side, size, knuckles=4)
        w0, tip = J(side + "Hand"), rig.at(side + "Hand", [0.17 * sx, 0, 0])
        k0, k1 = rig.at(side + "Hand", [0.15 * sx, 0.025, -0.055]), rig.at(side + "Hand", [0.15 * sx, 0.025, 0.055])
        e0, e1 = J(side + "ForeArm"), w0

        if side == "Left":
            col, field = mouldy(skin, k0, k1), f
        else:
            # Harness leather: the fist and wrist wrapped in a strap, the bands a little proud.
            col, field = leathered(w0, e0), wrapped(f, w0, e0)
        ch.add("fist" + side[0], field, np.minimum(e1, tip) - 0.14, np.maximum(e1, tip) + 0.14, 0.004, col, [side + "ForeArm", side + "Hand"],
               sigma=0.02, bias={side + "Hand": 0.04}, tris=420 if side == "Right" else 380)

    # ---- short bowed legs: thighs inside the smock, bowed bare shins, big bare feet -----------------
    up, kn, an, toe = J("LeftUpLeg"), J("LeftLeg"), J("LeftFoot"), J("LeftToeBase")
    bow = V(0.035, 0, 0.0)
    shin = limb([up + V(0, -0.02, 0), kn, (kn + an) / 2 + bow, an], [0.085, 0.07, 0.058, 0.044], k=0.03)
    foot = bare_foot(an, toe, 0.29, 0.115, 0.085)
    ch.add("leg", lambda p: smin(shin(p), foot(p), 0.04), V(an[0] - 0.14, -0.02, -0.14), V(an[0] + 0.16, up[1] + 0.1, 0.32), 0.005,
           lambda pos, nrm: mix(skin(pos, nrm), DIRT, 0.6 * smoothstep(0.1, 0.0, pos[:, 1])), ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"],
           sigma=0.04, mirror=True, tris=620)

    # ---- what the game needs ------------------------------------------------------------------------
    ch.anchor("head", "Head", hj + V(0, 0.2, 0))
    ch.anchor("chest", "Spine2", sp2 + V(0, 0.0, 0.2))
    for s, sx in (("Left", 1), ("Right", -1)):
        ch.anchor("hand" + s[0], s + "Hand", rig.at(s + "Hand", [0.07 * sx, 0, 0]))
    total = fit_budget(ch, BUDGET)
    print(f"  thresher: {total} triangles")
    ch.info = unburied_info(
        "The Thresher",
        posture={"Spine": [3, 0, 0], "Spine1": [3, 0, 0], "Spine2": [10, 0, 0], "Neck": [-3, 0, 0], "Head": [-10, 0, 0],
                 "armsOut": 18, "elbows": 22, "knees": 16, "toeOut": 16,
                 "note": "the wedge: the chest forward 10 over bowed knees turned out, the head low, the fists hanging off the "
                         "hips; degrees about X, + pitches forward"},
        jaw={"rest": 5, "open": 68, "before": 22, "headBackFirst": 22, "chatter": 1.5, "chatterHz": 7},
        palette={"skin": SKIN, "smock": "#5E5648", "rope": "#7A7058", "leather": "#3E342C", "hemDirt": "#3B3A33", "mould": "#8FA33A",
                 "hole": "#16140F", "tooth": "#7E7A66"},
        notes="the wedge: shoulders 0.62 wide over a barrel chest, short bowed legs, mallet fists; the right eye wide, the left "
              "swollen half shut",
    )
    ch.info["halfWidth"] = 0.35
    return ch
