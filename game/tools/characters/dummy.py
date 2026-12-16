"""A plain test puppet: the worked example for the sculpting kit, and the stand-in the game uses
in tests. It shows every technique a real character needs: per-character proportions, smooth
skinned body parts, mirrored limbs, a cloth shell with a ragged hem, a coat running into its
sleeves (blend_skin), rigid props, glowing eyes in dark sockets, patterns with parameters
(ticking wrapped round a limb, patchwork, threadbare wear painted by height), and an extra bone.

    DRAFT=1 python3 game/tools/bake_characters.py dummy && node game/tools/shot.mjs dummy --draft
"""

import numpy as np

from sculpt import (PATTERN, Character, Rig, V, blend_skin, capsule, chain, ell, hexcol, mix, noise3, ragged, revolve,
                    sd_round_cone, shell, smax, smin, smoothstep, sphere, torus, wrapped_u)

CLOTH = hexcol("#5b4a6b")
SKIN = hexcol("#c9c2b0")
DARK = hexcol("#1b1820")


def build():
    # Proportions: only the bones that differ from the default human (web/js/motion/skeleton.js).
    # Offsets are from the parent joint, in the T-pose. Keep left and right mirrored.
    rig = Rig({
        "Hips": [0, 0.80, 0],
        "Neck": [0, 0.12, 0], "Head": [0, 0.07, 0],
        "LeftUpLeg": [0.08, -0.04, 0], "LeftLeg": [0, -0.36, 0], "LeftFoot": [0, -0.34, 0],
        "RightUpLeg": [-0.08, -0.04, 0], "RightLeg": [0, -0.36, 0], "RightFoot": [0, -0.34, 0],
    }, extras=[("Tail", "Hips", [0, 0.02, -0.11], [0, -0.05, -0.2])])   # (name, parent, offset, tip offset)
    ch = Character("dummy", rig)
    J = rig.J                    # joint positions in the sculpting (A) pose
    at = rig.at                  # at(bone, [x, y, z]) -> a point given in that bone's own frame
    hips, chest, head = J[rig.i["Hips"]], J[rig.i["Spine2"]], J[rig.i["Head"]]

    # Head: a smooth union of shapes, eye sockets cut in, a little noise so it isn't perfect.
    sockets = lambda p: np.minimum(sphere(p, head + [0.045, 0.1, 0.085], 0.03), sphere(p, head + [-0.045, 0.1, 0.085], 0.03))

    def head_f(p):
        d = ell(p, head + [0, 0.1, 0.005], [0.105, 0.12, 0.11])
        d = smin(d, ell(p, head + [0, 0.035, 0.03], [0.07, 0.06, 0.075]), 0.04)        # jaw
        d = smax(d, -sockets(p), 0.01)
        return d + 0.002 * noise3(p, 40, 1)
    ch.add("head", head_f, head + [-0.13, -0.05, -0.13], head + [0.13, 0.24, 0.14], 0.004, SKIN, "Head", tris=2500, inside=sockets)
    for sx in (1, -1):
        c = head + [0.045 * sx, 0.1, 0.07]
        ch.add(f"eye{sx}", lambda p, c=c: sphere(p, c, 0.012), c - 0.02, c + 0.02, 0.002, hexcol("#ffb347"), "Head", mat="glow", tris=120, ao=0)

    # Torso and neck: smooth weights across the spine bones.
    def torso(p):
        d = ell(p, hips + [0, 0.08, 0], [0.15, 0.14, 0.11])
        d = smin(d, ell(p, chest + [0, 0.02, 0], [0.17, 0.15, 0.115]), 0.08)
        return smin(d, capsule(p, chest + [0, 0.1, 0], head + [0, 0.02, 0], 0.045), 0.03)
    ch.add("torso", torso, hips + [-0.24, -0.12, -0.18], head + [0.24, 0.08, 0.18], 0.006, mix(SKIN, DARK, 0.15),
           ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"], tris=2200, sigma=0.04)

    # Arms and legs: sculpt the left one, mirror=True adds the right. Smooth weights along the limb.
    sh, el, wr = J[rig.i["LeftArm"]], J[rig.i["LeftForeArm"]], J[rig.i["LeftHand"]]
    tip = at("LeftHand", [0.11, 0, 0])
    ch.add("arm", lambda p: chain(p, [sh, el, wr, tip], [0.05, 0.04, 0.035, 0.028], 0.02),
           np.minimum(sh, tip) - 0.08, np.maximum(sh, tip) + 0.08, 0.005, SKIN,
           ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand"], tris=900, mirror=True)
    hp, kn, an, toe = J[rig.i["LeftUpLeg"]], J[rig.i["LeftLeg"]], J[rig.i["LeftFoot"]], J[rig.i["LeftToeBase"]]

    def leg(p):
        d = chain(p, [hp, kn, an], [0.075, 0.055, 0.04], 0.03)
        return smin(d, sd_round_cone(p, an + [0, -0.03, 0.0], toe + [0, 0.005, 0.03], 0.04, 0.03), 0.02)   # foot
    # Ticking stripes wrapped round the leg (puv gives the shader a coordinate round the limb, so the
    # stripes run down it and show in profile); the foot below the ankle stays plain.
    ch.add("leg", leg, [hp[0] - 0.1, -0.02, -0.12], [hp[0] + 0.1, hp[1] + 0.1, 0.22], 0.005,
           lambda pos, nrm: np.where(pos[:, 1:2] > an[1] + 0.02, hexcol("#CDC4AC"), DARK),
           ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"], tris=1000, mirror=True,
           pattern=lambda pos: np.where(pos[:, 1] > an[1] + 0.02, PATTERN["ticking"], 0),
           puv=lambda pos, nrm: wrapped_u(pos, hp, an))

    # Cloth: a thin shell just outside a body shape, cut open with planes, ragged at the hem.
    # A tunic as a surface of revolution (radius by height), open at the neck and the bottom.
    def tunic(p):
        prof = lambda y, a: 0.19 + 0.07 * smoothstep(0.25, -0.35, y) + 0.012 * np.sin(a * 6)     # flares down, soft folds
        d = shell(revolve(p, chest, prof), 0.012)
        hem = hips[1] - 0.2 + ragged(p, hips, 0.03, 3)
        d = smax(d, hem - p[:, 1], 0.004)                    # nothing below the hem
        return smax(d, p[:, 1] - (chest[1] + 0.12), 0.004)   # nothing above the collar
    # Patterns with parameters, per vertex: patchwork over wool on the chest (density 0.5, tint set 0),
    # threadbare over wool below the waist, wearing through toward the hem (W painted by height).
    def tunic_pattern(pos):
        out = np.zeros((len(pos), 4), int)
        low = pos[:, 1] < hips[1] + 0.05
        out[~low] = [PATTERN["patchwork"], 128, 0, PATTERN["wool"]]
        W = smoothstep(hips[1] + 0.05, hips[1] - 0.2, pos[:, 1])
        out[low, 0], out[low, 1], out[low, 2], out[low, 3] = PATTERN["threadbare"], (W[low] * 255).round(), 0, PATTERN["wool"]
        return out
    # Skirt part follows hips and thighs (so it swings with the legs), top part the spine.
    ch.add("tunic", tunic, hips + [-0.32, -0.3, -0.32], chest + [0.32, 0.16, 0.32], 0.005,
           lambda pos, nrm: CLOTH * (0.9 + 0.15 * noise3(pos, 12, 5))[:, None],
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine", "Spine1", "Spine2"], ["Hips", "LeftUpLeg", "RightUpLeg"],
                                  smoothstep(hips[1] + 0.02, hips[1] - 0.15, pos[:, 1]), sigma=0.06),
           pattern=tunic_pattern, puv=lambda pos, nrm: wrapped_u(pos, hips + [0, 0.6, 0], hips - [0, 0.4, 0], mirror=False),
           tris=3000)

    # Rigid props: one bone name. A belt (torus) with a metal buckle.
    ch.add("belt", lambda p: torus(p, hips + [0, 0.1, 0], 0.215, 0.014), hips + [-0.26, 0.07, -0.26], hips + [0.26, 0.13, 0.26], 0.004,
           hexcol("#3a2a1c"), "Spine", pattern="rope", tris=500)
    ch.add("buckle", lambda p: ell(p, hips + [0, 0.1, 0.225], [0.03, 0.03, 0.01]), hips + [-0.05, 0.05, 0.2], hips + [0.05, 0.15, 0.25], 0.003,
           hexcol("#b9a24a"), "Spine", mat="metal", tris=120)

    # An extra bone: the tail follows its own bone at the tip, the hips at the root.
    a, b = rig.J[rig.i["Tail"]], rig.E[rig.i["Tail"]]
    ch.add("tail", lambda p: sd_round_cone(p, hips + [0, 0.0, -0.08], b, 0.035, 0.012), np.minimum(a, b) - 0.08, np.maximum(a, b) + 0.08, 0.004,
           DARK, ["Hips", "Tail"], pattern="fur", tris=300, sigma=0.05)
    ch.info = {"title": "Test puppet"}
    return ch
