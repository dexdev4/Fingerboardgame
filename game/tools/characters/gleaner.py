"""The Gleaner, the fast one of the Unburied (combat design section 8.1): an old field-woman who
gleaned what the reapers left all her life, and still goes over the stubble bent double, picking
up what is left: now it is embers.

Its primitive is the arch, a bent bow: 1.70 m stood up, but she goes doubled over at the hips at
about 1.00 m, the very long arms used as forelegs. A dark kirtle hitched to the knee, a gleaner's
apron with two empty pockets sagging, the sleeves pushed up over long bare forearms and long
splayed hands, bare feet. A headscarf drawn down over the left eye, knotted at the nape, its tails
on the Scarf spring. Under it a small gaunt head: the right eye bare and wide, the left one
peering from under the scarf's edge.

Extras: Jaw, Scarf (spring). Material slots: body, glow (the pips).

    DRAFT=1 python3 game/tools/bake_characters.py gleaner && node game/tools/shot.mjs gleaner --draft
"""

import numpy as np

from sculpt import Character, blend_skin, capsule, ell, hexcol, mix, noise3, sheet_mesh, smax, smin, smoothstep, spline, sweep, torus

from characters._undead import (MOULD, add_head, add_jaw, add_pip, bare_foot, fit_budget, grave, hand_paddle, hem_dirt, hug, joints,
                                limb, mould_w, oval_body, undead_rig, unburied_info)

V = lambda *a: np.array(a, float)  # noqa: E731

SKIN = "#66695A"
DRESS = hexcol("#4B4740")
APRON = hexcol("#5A5040")
SCARF = hexcol("#5C6146")
DIRT = hexcol("#3B3A33")
WAIST_Y = 0.98
HEM_Y = 0.47
BUDGET = 7300


def make_rig():
    return undead_rig(1.70, shoulder=0.33, hip=0.19, arm=(0.36, 0.34, 0.22), leg=(0.42, 0.41, 0.07), head=0.19, neck=0.13,
                      stoop=0.03, spine=(0.18, 0.27, 0.27), toe=0.14, arm_out=40,
                      extras=[("Jaw", "Head", [0, 0.004, 0.026], [0, -0.07, 0.055]),
                              ("Scarf", "Head", [0, -0.005, -0.085], [0, -0.17, -0.05])])


def scarf_edge(hj):
    """The height of the scarf's front edge across the face: low over the left eye, high over the
    right brow (offsets from the head joint, x is the figure's left)."""
    return lambda x: hj[1] + 0.07 - 0.75 * (x - hj[0])


def build():
    rig = make_rig()
    ch = Character("gleaner", rig)
    J = joints(rig)
    hj, nk, sp2, hips = J("Head"), J("Neck"), J("Spine2"), J("Hips")
    skin = grave(SKIN, seed=31, livid=0.45)

    # ---- head: small and gaunt, a long face; the right socket big, the left under the scarf --------
    P = {
        "cran": (V(0, 0.10, -0.01), V(0.07, 0.09, 0.085)),
        "face": (V(0, 0.012, 0.03), V(0.06, 0.078, 0.07)),
        "brow": (0.07, 0.078, 0.014, 0.046),
        "eyes": [(V(0.031, 0.052, 0.078), V(0.018, 0.017, 0.018)), (V(-0.032, 0.058, 0.076), V(0.024, 0.022, 0.022))],
        "nose": (V(0, 0.07, 0.096), V(0, 0.022, 0.107), 0.01),
        "notch": (V(0, 0.02, 0.1), V(0.01, 0.012, 0.012)),
        "hollow": (0.056, -0.005, 0.045, V(0.022, 0.034, 0.034)),
        "mouth": (-0.022, 0.092),
        "cut": lambda p: ell(p, hj + V(-0.06, 0.058, 0.068), V(0.024, 0.02, 0.026)),
    }
    add_head(ch, rig, P, skin, tris=1000)
    add_jaw(ch, rig, {"centre": hj + V(0, -0.04, 0.036), "radii": V(0.056, 0.05, 0.064), "wall": 0.011, "top": hj[1] - 0.022,
                      "back": hj[2] - 0.012, "chin": (hj + V(0, -0.085, 0.078), V(0.022, 0.022, 0.022)), "teeth": 0.01, "gaps": 18},
            skin, tris=380)
    eL, eR = hj + P["eyes"][0][0], hj + P["eyes"][1][0]
    edge = scarf_edge(hj)
    add_pip(ch, "pipL", "pipL", V(eL[0] + 0.002, edge(eL[0]) - 0.011, eL[2] + 0.009), (0.0152, 0.0065, 0.006), normal=(0.4, -0.1, 1), tris=48)
    add_pip(ch, "pipR", "pipR", eR + V(-0.006, 0.0, 0.01), (0.018, 0.017, 0.0085), normal=(-0.7, 0.05, 1), tris=80)

    # ---- the headscarf: over the crown and the ears, drawn down over the left eye, knotted at the nape
    c0, r0 = hj + P["cran"][0], np.asarray(P["cran"][1])
    knot = hj + V(0.0, -0.01, -0.095)

    cap = lambda p: smin(ell(p, c0, r0 + 0.016), ell(p, hj + V(0, 0.02, -0.012), V(0.082, 0.1, 0.088)), 0.03)  # noqa: E731
    # The rolled hem along the face edge, lying on the cap.
    xs = np.linspace(-0.088, 0.088, 13)
    hem_pts = hug(cap, [V(hj[0] + x, edge(hj[0] + x), hj[2] + 0.12) for x in xs], hj + V(0, 0.05, -0.03), lift=-0.004)
    Hp, _ = spline(hem_pts, 0.003)
    hem = sweep(Hp, Hp - (hj + V(0, 0.05, -0.03)), 0.009, 0.011)

    def scarf(p):
        d = smin(cap(p), ell(p, knot, V(0.034, 0.028, 0.026)), 0.012)
        # The face opening: in front, under the slanted edge (the edge rolled into a soft hem).
        opening = np.maximum(p[:, 1] - edge(p[:, 0]), (hj[2] + 0.015) - p[:, 2])
        d = smax(d, -opening, 0.01)
        d = smin(d, hem(p), 0.006)
        # Open underneath (the neck and jaw come out), lower at the back.
        floor = hj[1] - 0.045 - 0.04 * smoothstep(0.0, -0.08, p[:, 2] - hj[2])
        d = smax(d, floor - p[:, 1], 0.01)
        return d + 0.0025 * noise3(p, 30, 12)

    def scarf_col(pos, nrm):
        c = SCARF * (0.92 + 0.08 * noise3(pos, 20, 4))[:, None]
        return mix(c, SCARF * 0.6, smoothstep(0.012, 0.0, np.abs(pos[:, 1] - edge(pos[:, 0]))) * smoothstep(hj[2], hj[2] + 0.04, pos[:, 2]))
    ch.add("scarf", scarf, hj + V(-0.13, -0.15, -0.15), hj + V(0.13, 0.23, 0.14), 0.0035, scarf_col, "Head", pattern="wool", tris=900)

    # The tails, hanging from the knot down the back of the neck (on the Scarf spring).
    nu, nv = 8, 14
    u, v = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
    tail_l = 0.2
    G = np.stack([knot[0] + u * (0.025 + 0.03 * v) + 0.02 * v * np.sin(v * 3), knot[1] - 0.01 - v * tail_l,
                  knot[2] - 0.012 - 0.03 * v - 0.01 * np.cos(u * 1.5)], -1)
    tails = sheet_mesh(G, 0.007, keep=lambda uu, vv: (np.abs(uu - 0.5) > 0.08) & (vv < 0.92 - 0.25 * (np.abs(uu - 0.5) < 0.2)), tris=160)
    ch.add_mesh("scarftail", tails, lambda pos, nrm, side: SCARF * (0.85 + 0.1 * (side > 0))[:, None],
                lambda pos: blend_skin(rig, pos, ["Head"], ["Scarf"], smoothstep(knot[1] - 0.01, knot[1] - 0.06, pos[:, 1]), sigma=0.03),
                pattern="wool")

    # ---- the long thin neck ---------------------------------------------------------------------------
    ch.add("neck", lambda p: capsule(p, nk + V(0, -0.05, -0.01), hj + V(0, 0.02, 0.0), 0.034), nk + V(-0.08, -0.1, -0.09),
           hj + V(0.08, 0.08, 0.08), 0.004, skin, ["Spine2", "Neck", "Head"], sigma=0.04, tris=160)

    # ---- the kirtle: a thin bodice, the skirt hitched to just under the knee ---------------------------
    shL = J("LeftArm")
    y1 = shL[1] + 0.03

    def prof(y):
        top = smoothstep(WAIST_Y, WAIST_Y + 0.15, y)
        skirt = smoothstep(WAIST_Y, WAIST_Y - 0.4, y)
        rx = 0.128 + 0.022 * top - 0.012 * smoothstep(1.3, 1.4, y) + 0.06 * skirt
        rz = 0.092 + 0.012 * top - 0.012 * smoothstep(1.3, 1.4, y) + 0.05 * skirt
        return rx, rz
    body = oval_body(0, -0.005, prof, HEM_Y, y1, hem=0.025, seed=29)

    def kirtle(p):
        d = body(p)
        d = smin(d, capsule(p, shL + V(-0.03, -0.02, -0.01), shL * V(-1, 1, 1) + V(0.03, -0.02, -0.01), 0.05), 0.05)  # the shoulders
        d = smin(d, torus(p, nk + V(0, -0.025, 0.0), 0.045, 0.011), 0.01)
        return d + 0.0025 * noise3(p, 20, 8)

    def dress_col(pos, nrm):
        c = DRESS * (0.93 + 0.07 * noise3(pos, 14, 9))[:, None]
        return mix(c, DIRT, 0.8 * hem_dirt(pos, HEM_Y, 0.14))
    low = lambda pos: smoothstep(hips[1] + 0.02, hips[1] - 0.3, pos[:, 1])  # noqa: E731
    ch.add("kirtle", kirtle, V(-0.3, HEM_Y - 0.06, -0.2), V(0.3, nk[1] + 0.04, 0.2), 0.0055, dress_col,
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine", "Spine1", "Spine2", "LeftShoulder", "RightShoulder"],
                                  ["Hips", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"], low(pos), sigma=0.07),
           pattern="wool", tris=1300)

    # ---- the apron: a panel over the front of the skirt, two empty pockets sagging, the strings -----
    nu, nv = 16, 14
    u, v = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
    y = WAIST_Y + 0.01 - v * (WAIST_Y + 0.01 - (HEM_Y + 0.04))
    rx, rz = prof(y)
    a = u * 1.05
    pocket = np.exp(-(((np.abs(u) - 0.52) / 0.22) ** 2 + ((v - 0.55) / 0.13) ** 2))
    G = np.stack([np.sin(a) * (rx + 0.008), y, -0.005 + np.cos(a) * (rz + 0.012) + 0.022 * pocket], -1)
    apron = sheet_mesh(G, 0.007, keep=lambda uu, vv: vv < 0.97 - 0.05 * np.abs(np.sin(uu * 21)), tris=260)

    def apron_col(pos, nrm, side):
        c = APRON * (0.92 + 0.08 * noise3(pos, 16, 2))[:, None]
        # the pockets' mouths, dark and empty
        for sx in (1, -1):
            m = ell(pos, V(sx * 0.1, WAIST_Y - 0.17, 0.15), V(0.05, 0.012, 0.06))
            c = mix(c, DIRT * 0.7, smoothstep(0.004, -0.004, m))
        c = mix(c, MOULD, 0.8 * mould_w(pos, 16, 3) * smoothstep(HEM_Y + 0.15, HEM_Y + 0.05, pos[:, 1]))
        c = mix(c, DIRT, 0.5 * hem_dirt(pos, HEM_Y + 0.04, 0.1))
        return c * np.where(side < 0, 0.6, 1.0)[:, None]          # the underside stays dark when she bends
    ch.add_mesh("apron", apron, apron_col,
                lambda pos: blend_skin(rig, pos, ["Hips", "Spine"], ["Hips", "LeftUpLeg", "RightUpLeg"], low(pos), sigma=0.07),
                pattern="burlap")
    rx, rz = prof(WAIST_Y)
    m = min(rx, rz)

    def strings(p):
        """The apron strings: a cord round the waist (an elliptical ring)."""
        e = np.hypot(p[:, 0] / (rx + 0.012), (p[:, 2] + 0.005) / (rz + 0.014)) * m - m
        return np.hypot(e, p[:, 1] - WAIST_Y - 0.005) - 0.008
    ch.add("strings", strings, V(-0.25, WAIST_Y - 0.05, -0.2), V(0.25, WAIST_Y + 0.05, 0.2), 0.004, APRON * 0.8, ["Hips", "Spine"],
           sigma=0.05, tris=200)

    # ---- the very long arms: sleeves pushed to the elbow, long bare forearms, long splayed hands ----
    el, wr = J("LeftForeArm"), J("LeftHand")
    ax = (el - shL) / np.linalg.norm(el - shL)
    sleeve = limb([shL + V(-0.03, 0.0, 0.0), el - ax * 0.01], [0.05, 0.045], k=0.02)
    cuff = lambda p: torus(p, el - ax * 0.02, 0.044, 0.014, ax)  # noqa: E731
    ch.add("sleeve", lambda p: smin(sleeve(p), cuff(p), 0.01) + 0.002 * noise3(p, 30, 5), np.minimum(shL, el) - 0.1,
           np.maximum(shL, el) + 0.1, 0.0045, dress_col, ["Spine2", "LeftShoulder", "LeftArm", "LeftForeArm"], sigma=0.035,
           bias={"LeftArm": 0.03}, pattern="wool", mirror=True, tris=300)
    fore = limb([el - ax * 0.03, wr], [0.036, 0.03], k=0.0)
    hand = hand_paddle(rig, "Left", 0.22, 0.09, 0.026, fingers=4, splay=6.0, curl=18, finger_r=0.011)
    tip = rig.at("LeftHand", [0.23, 0, 0])
    ch.add("arm", lambda p: smin(fore(p), hand(p), 0.025), np.minimum(el, tip) - 0.1, np.maximum(el, tip) + 0.1, 0.0035,
           lambda pos, nrm: mix(skin(pos, nrm), DIRT, 0.5 * smoothstep(0.08, 0.2, (pos - wr) @ ax)),
           ["LeftArm", "LeftForeArm", "LeftHand"], sigma=0.03, bias={"LeftHand": 0.02}, mirror=True, tris=560)

    # ---- bare shins and bare feet --------------------------------------------------------------------
    up, kn, an, toe = J("LeftUpLeg"), J("LeftLeg"), J("LeftFoot"), J("LeftToeBase")
    shin = limb([up + V(0, -0.03, 0), kn, an], [0.07, 0.044, 0.032], k=0.02)
    foot = bare_foot(an, toe, 0.25, 0.09, 0.07)
    ch.add("leg", lambda p: smin(shin(p), foot(p), 0.03), V(an[0] - 0.12, -0.02, -0.12), V(an[0] + 0.12, up[1] + 0.1, 0.3), 0.004,
           lambda pos, nrm: mix(skin(pos, nrm), DIRT, 0.7 * smoothstep(0.08, 0.0, pos[:, 1])),
           ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"], sigma=0.03, mirror=True, tris=520)

    # ---- what the game needs ------------------------------------------------------------------------
    ch.anchor("head", "Head", hj + V(0, 0.22, 0))
    ch.anchor("chest", "Spine2", sp2 + V(0, 0.02, 0.11))
    for s, sx in (("Left", 1), ("Right", -1)):
        ch.anchor("hand" + s[0], s + "Hand", rig.at(s + "Hand", [0.1 * sx, 0, 0]))
    total = fit_budget(ch, BUDGET)
    print(f"  gleaner: {total} triangles")
    ch.info = unburied_info(
        "The Gleaner",
        posture={"Hips": [70, 0, 0], "LeftUpLeg": [-70, 0, 0], "RightUpLeg": [-70, 0, 0], "Spine": [4, 0, 0], "Spine1": [5, 0, 0],
                 "Spine2": [8, 0, 0], "Neck": [-50, 0, 0], "Head": [-28, 0, 0], "armsBehind": -92, "armsOut": 10, "elbows": 20,
                 "knees": 56,
                 "note": "the arch: doubled over at the hips, the thighs and the long arms both near vertical (forelegs), the "
                         "head lifted to look ahead; degrees about X, + pitches forward"},
        jaw={"rest": 8, "open": 70, "before": 25, "headBackFirst": 25, "chatter": 3, "chatterHz": 11},
        palette={"skin": SKIN, "kirtle": "#4B4740", "apron": "#5A5040", "scarf": "#5C6146", "hemDirt": "#3B3A33", "mould": "#8FA33A",
                 "hole": "#16140F", "tooth": "#7E7A66"},
        notes="the arch: 1.70 m stood up, about 1.00 m prowling on her long arms; the scarf is drawn over the left eye, so the "
              "right eye shows bigger",
    )
    ch.info["halfWidth"] = 0.40
    return ch
