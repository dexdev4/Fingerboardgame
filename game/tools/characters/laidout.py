"""The Laid-Out, the common one of the Unburied (combat design section 8.1): the dead who were
washed and laid out for a burial that never came, and got up again in their laying-out clothes.

Its primitive is the plank: 1.85 m, stiff and upright, narrow and flat front to back, the arms
hanging dead straight with the palms turned back. It wears a linen laying-out nightshirt to the
shins (the hem dirty and mouldy, the back of it torn into a long tail on the ShroudHem spring),
a linen jaw-strap knotted on the crown that has slipped down to the throat (so the jaw hangs
open too far), and a tarnished penny on each eye; the right penny has slid down the cheek, so
the right eye shows bigger. Bare shins and long bare feet.

Extras: Jaw, ShroudHem (spring). Material slots: body, glow (the pips). The pennies are tarnished
matte (body): a glint beside the black sockets would break the world rules.

    DRAFT=1 python3 game/tools/bake_characters.py laidout && node game/tools/shot.mjs laidout --draft
"""

import numpy as np

from sculpt import (Character, blend_skin, capsule, ell, hexcol, join_meshes, mix, noise3, rot, sheet_mesh, smin, smoothstep,
                    spline, sweep, torus, tube_mesh)

from characters._undead import (MOULD, add_head, add_jaw, add_pip, bare_foot, disc, fit_budget, grave, hand_paddle, hem_dirt, hug,
                                joints, limb, mould_w, oval_body, seat, undead_rig, unburied_info)

V = lambda *a: np.array(a, float)  # noqa: E731

SKIN = "#6B6E5E"
LINEN = hexcol("#8E8A76")
LINEN_WORN = "#97927E"
STRAP = hexcol("#958F7B")
DIRT = hexcol("#3B3A33")
PENNY = hexcol("#4E6A58")
PENNY_DARK = hexcol("#33473B")
HEM_Y = 0.30
BUDGET = 7300


def make_rig():
    return undead_rig(1.83, shoulder=0.30, hip=0.17, arm=(0.31, 0.29, 0.20), leg=(0.45, 0.45, 0.08), head=0.25, neck=0.11,
                      toe=0.15, arm_out=35,
                      extras=[("Jaw", "Head", [0, 0.012, 0.035], [0, -0.09, 0.07]),
                              ("ShroudHem", "Hips", [0, -0.10, -0.115], [0, -0.55, -0.04])])


def build():
    rig = make_rig()
    ch = Character("laidout", rig)
    J = joints(rig)
    hj = J("Head")
    skin = grave(SKIN, seed=11)
    ch.region("linen", base="none", overlay="threadbare", worn=LINEN_WORN, under="#2A2822", grime="#34322B", amount=0.8, holes=0.13)

    # ---- head: long and narrow, a heavy brow over two sockets, the right one bigger -----------------
    P = {
        "cran": (V(0, 0.13, -0.012), V(0.083, 0.12, 0.103)),
        "face": (V(0, 0.03, 0.035), V(0.072, 0.088, 0.08)),
        "brow": (0.095, 0.083, 0.017, 0.052),
        "eyes": [(V(0.035, 0.064, 0.088), V(0.022, 0.02, 0.02)), (V(-0.036, 0.061, 0.086), V(0.027, 0.024, 0.024))],
        "nose": (V(0, 0.075, 0.103), V(0, 0.028, 0.118), 0.011),
        "notch": (V(0, 0.03, 0.118), V(0.011, 0.014, 0.014)),
        "hollow": (0.07, 0.005, 0.055, V(0.028, 0.038, 0.04)),
        "mouth": (-0.012, 0.108),
        "ears": (0.083, 0.05, -0.01, V(0.009, 0.026, 0.018)),
        # the outer orbital rims cut back, so the camera sees the pips from the side
        "cut": lambda p: np.minimum(ell(p, hj + V(0.058, 0.064, 0.082), V(0.02, 0.017, 0.022)),
                                    ell(p, hj + V(-0.068, 0.06, 0.074), V(0.027, 0.023, 0.03))),
    }
    head_f, _ = add_head(ch, rig, P, skin, tris=1300)
    add_jaw(ch, rig, {"centre": hj + V(0, -0.03, 0.045), "radii": V(0.064, 0.05, 0.072), "wall": 0.012, "top": hj[1] - 0.012,
                      "back": hj[2] - 0.015, "chin": (hj + V(0, -0.072, 0.092), V(0.028, 0.024, 0.024)), "teeth": 0.011, "gaps": 20},
            skin, tris=420)

    # The eyes: the left penny lies over its socket, a little low, so a sliver of the left pip
    # shows over its top edge; the right penny has slid down the cheek, so the right pip shows whole.
    # The outer rims are cut back (in P["extra cut"]) so the pips read in profile.
    eL, eR = hj + P["eyes"][0][0], hj + P["eyes"][1][0]
    add_pip(ch, "pipL", "pipL", eL + V(0.002, 0.0115, 0.006), (0.0155, 0.0062, 0.0055), normal=(0.35, 0.1, 1), tris=48)
    add_pip(ch, "pipR", "pipR", eR + V(-0.007, 0.001, 0.011), (0.0185, 0.0165, 0.0085), normal=(-0.75, 0.05, 1), tris=80)
    cL, nL = seat(head_f, eL + V(0.002, -0.009, 0.0), 0.021, n0=(0.3, 0.05, 1), lift=0.0035)
    cR, nR = seat(head_f, eR + V(-0.01, -0.047, 0.0), 0.021, n0=(-0.5, -0.2, 1), lift=0.003)
    pc = lambda pos, nrm: mix(PENNY, PENNY_DARK, smoothstep(-0.3, 0.6, noise3(pos, 160, 4)) * 0.7)  # noqa: E731
    for name, c, n in (("pennyL", cL, nL), ("pennyR", cR, nR)):
        coin = disc(c, n, 0.021, 0.0032)
        ch.add(name, lambda p, coin=coin: coin(p) + 0.0004 * noise3(p, 300, 2), c - 0.035, c + 0.035, 0.001, pc, "Head", tris=70)

    # ---- the jaw-strap: a linen band from a knot on the crown, down the cheeks in front of the ears,
    # slipped off the chin and round the throat (so nothing holds the jaw). It lies on the skull. --
    ctr = hj + V(0, 0.085, 0.0)
    upper = [V(0.0, 0.26, -0.03), V(0.048, 0.245, -0.022), V(0.078, 0.19, -0.008), V(0.09, 0.12, 0.008), V(0.088, 0.06, 0.022)]
    upper = hug(head_f, [hj + q for q in upper], ctr, lift=0.0025)
    lower = [hj + V(0.074, -0.012, 0.028), hj + V(0.056, -0.075, 0.022), hj + V(0.042, -0.107, 0.022), hj + V(0.0, -0.118, 0.046)]
    left = list(upper) + lower
    path = [q * V(-1, 1, 1) + V(2 * hj[0], 0, 0) for q in left[:0:-1]] + left
    Pp, _ = spline(path, 0.003)
    U = Pp - V(0, hj[1] + 0.03, hj[2] + 0.01)
    U = U / np.linalg.norm(U, axis=1)[:, None]
    band = sweep(Pp, U, 0.0035, 0.016)
    # The knot sits right of the crown and its two ends lie flopped down the right of the skull.
    kc = hug(head_f, [hj + V(-0.028, 0.26, -0.03)], ctr, lift=0.009)[0]
    ends = []
    for tip, mid in ((V(-0.092, 0.15, -0.05), V(-0.07, 0.215, -0.05)), (V(-0.084, 0.17, 0.035), V(-0.066, 0.225, 0.01))):
        e = hug(head_f, [hj + mid, hj + tip], ctr, lift=0.0042)
        E, (rr,) = spline([kc, e[0], e[1]], 0.003, [[0.009, 0.0085, 0.0065]])
        Ue = E - ctr
        ends.append(sweep(E, Ue / np.linalg.norm(Ue, axis=1)[:, None], 0.0035, rr))

    def strap(p):
        d = smin(band(p), ell(p, kc, V(0.017, 0.011, 0.015)), 0.006)
        for e in ends:
            d = smin(d, e(p), 0.004)
        return d
    stc = lambda pos, nrm: STRAP * (0.93 + 0.07 * noise3(pos, 70, 8))[:, None]  # noqa: E731
    ch.add("strap", strap, hj + V(-0.13, -0.15, -0.12), hj + V(0.13, 0.32, 0.12), 0.0026, stc, ["Head", "Neck"], sigma=0.05,
           bias={"Head": 0.06}, pattern="linen", alpha=0.25, tris=480)

    # ---- the neck: thin, going down into the collar ----------------------------------------------
    nk = J("Neck")
    ch.add("neck", lambda p: capsule(p, nk + V(0, -0.06, -0.01), hj + V(0, 0.03, 0.0), 0.037), nk + V(-0.08, -0.1, -0.09),
           hj + V(0.08, 0.1, 0.08), 0.004, skin, ["Spine2", "Neck", "Head"], sigma=0.04, tris=180)

    # ---- the nightshirt: a plank, narrow and flat front to back, to mid-shin ------------------------
    hips, sp2 = J("Hips"), J("Spine2")
    shL = J("LeftArm")
    y1 = shL[1] + 0.02

    def prof(y):
        rx = 0.165 - 0.012 * smoothstep(1.25, 1.05, y) + 0.01 * smoothstep(1.0, 0.75, y) + 0.016 * smoothstep(0.6, HEM_Y, y)
        rz = 0.098 - 0.006 * smoothstep(1.25, 1.05, y) + 0.004 * smoothstep(1.0, 0.8, y) + 0.018 * smoothstep(0.6, HEM_Y, y)
        return rx, rz
    body = oval_body(0, -0.005, prof, HEM_Y, y1, hem=0.022, seed=7)

    def shirt(p):
        d = body(p)
        d = smin(d, capsule(p, shL + V(-0.04, -0.02, -0.01), shL * V(-1, 1, 1) + V(0.04, -0.02, -0.01), 0.058), 0.05)   # the shoulders
        d = smin(d, torus(p, nk + V(0, -0.03, 0.005), 0.05, 0.013), 0.012)                                          # the collar
        return d + 0.0025 * noise3(p, 22, 2)

    def shirt_col(pos, nrm):
        c = LINEN * (0.95 + 0.05 * noise3(pos, 15, 3))[:, None]
        c = mix(c, DIRT, 0.85 * hem_dirt(pos, HEM_Y, 0.2))
        return mix(c, MOULD, 0.85 * mould_w(pos, 13, 6) * smoothstep(0.62, 0.42, pos[:, 1]))
    wear = lambda pos: 0.15 + 0.85 * smoothstep(0.6, HEM_Y, pos[:, 1])  # noqa: E731
    low = lambda pos: smoothstep(hips[1] - 0.02, hips[1] - 0.32, pos[:, 1])  # noqa: E731
    ch.add("shirt", shirt, V(-0.3, HEM_Y - 0.06, -0.18), V(0.3, nk[1] + 0.03, 0.17), 0.0055, shirt_col,
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine", "Spine1", "Spine2", "LeftShoulder", "RightShoulder"],
                                  ["Hips", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"], low(pos), sigma=0.07),
           pattern="linen", alpha=wear, tris=1500)

    # ---- sleeves to the wrist, long flat hands (palms turned back by the posture) -------------------
    el, wr = J("LeftForeArm"), J("LeftHand")
    sleeve = limb([shL + V(-0.03, 0.0, 0.0), el, wr + (wr - el) * 0.02], [0.056, 0.047, 0.044], k=0.02)
    ch.add("sleeve", lambda p: sleeve(p) + 0.002 * noise3(p, 30, 5), np.minimum(shL, wr) - 0.09, np.maximum(shL, wr) + 0.09, 0.005,
           lambda pos, nrm: LINEN * (0.92 + 0.05 * noise3(pos, 15, 3))[:, None], ["Spine2", "LeftShoulder", "LeftArm", "LeftForeArm"],
           sigma=0.035, pattern="linen", alpha=0.2, mirror=True, tris=320)
    hand = hand_paddle(rig, "Left", 0.20, 0.085, 0.028, fingers=4, splay=1.0, curl=8, finger_r=0.0105)
    tip = rig.at("LeftHand", [0.2, 0, 0])
    ch.add("hand", lambda p: smin(hand(p), capsule(p, wr - (wr - el) * 0.12, wr, 0.027), 0.02), np.minimum(wr, tip) - 0.09,
           np.maximum(wr, tip) + 0.09, 0.003, skin, ["LeftForeArm", "LeftHand"], sigma=0.02, bias={"LeftHand": 0.02}, mirror=True, tris=260)

    # ---- bare shins and long bare feet (the toes drag) ------------------------------------------------
    kn, an, toe = J("LeftLeg"), J("LeftFoot"), J("LeftToeBase")
    shin = limb([kn + V(0, -0.02, 0), an], [0.047, 0.034], k=0.0)
    foot = bare_foot(an, toe, 0.27, 0.09, 0.075)
    ch.add("leg", lambda p: smin(shin(p), foot(p), 0.035), V(kn[0] - 0.1, -0.02, -0.12), V(kn[0] + 0.1, kn[1] + 0.03, 0.3), 0.004,
           skin, ["LeftLeg", "LeftFoot", "LeftToeBase"], sigma=0.03, mirror=True, tris=380)

    # ---- the torn back of the shirt: a long tail on the ShroudHem spring -------------------------------
    nu, nv = 14, 22
    u, v = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(0, 1, nv), indexing="ij")
    y = (hips[1] - 0.12) - v * (hips[1] - 0.12 - (HEM_Y - 0.1))
    rx, rz = prof(np.clip(y, HEM_Y, 2))
    a = u * 0.8
    G = np.stack([rx * 0.98 * np.sin(a) * 0.85, y, -(rz + 0.006 + 0.03 * v ** 1.5) * np.cos(a) - 0.005], -1)
    tail = sheet_mesh(G, 0.008, keep=lambda uu, vv: vv < 0.86 + 0.1 * np.sin(uu * 19) * (0.4 + 0.6 * np.abs(uu - 0.5) * 2) - 0.25 * (np.abs(uu - 0.5) * 2) ** 2,
                      tris=300)
    hemw = lambda pos: smoothstep(hips[1] - 0.15, HEM_Y + 0.05, pos[:, 1])  # noqa: E731
    ch.add_mesh("shroudhem", tail, lambda pos, nrm, side: mix(shirt_col(pos, nrm), DIRT, 0.25 * (side < 0)),
                lambda pos: blend_skin(rig, pos, ["Hips"], ["ShroudHem"], hemw(pos), sigma=0.05),
                pattern="linen", alpha=lambda pos, nrm, side: 0.3 + 0.7 * smoothstep(0.6, HEM_Y, pos[:, 1]))

    # ---- what the game needs ------------------------------------------------------------------------
    ch.anchor("head", "Head", hj + V(0, 0.25, 0))
    ch.anchor("chest", "Spine2", sp2 + V(0, 0.02, 0.1))
    for s in ("Left", "Right"):
        ch.anchor("hand" + s[0], s + "Hand", rig.at(s + "Hand", [0.1 if s == "Left" else -0.1, 0, 0]))
    total = fit_budget(ch, BUDGET)
    print(f"  laidout: {total} triangles")
    ch.info = unburied_info(
        "The Laid-Out",
        posture={"Spine": [-1, 0, 0], "Spine2": [-2, 0, 0], "Neck": [3, 0, 0], "Head": [-5, 0, 0], "armsOut": 3, "elbows": 0,
                 "LeftArm": [90, 0, 0], "RightArm": [90, 0, 0], "knees": 2,
                 "note": "stiff and upright, the arms hanging dead straight with the palms turned back (the arms' +90 about X is "
                         "the twist about their own axis); degrees about X, + pitches forward"},
        jaw={"rest": 6, "open": 70, "before": 25, "headBackFirst": 25, "chatter": 2, "chatterHz": 9},
        palette={"skin": SKIN, "linen": "#8E8A76", "linenWorn": LINEN_WORN, "linenStrap": "#958F7B", "hemDirt": "#3B3A33",
                 "pennies": "#4E6A58", "mould": "#8FA33A", "hole": "#16140F", "tooth": "#7E7A66"},
        notes="the plank: narrow, flat front to back, 1.85 m; the right penny has slipped, so the right eye shows bigger; "
              "the strap has slipped to the throat, so the jaw hangs open too far",
    )
    ch.info["halfWidth"] = 0.22
    return ch
