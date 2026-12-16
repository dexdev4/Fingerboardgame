"""Shared measurements, palette and skinning helpers for Pomp (characters/pomp.py)."""

import numpy as np

from sculpt import Rig, hexcol, normalize, rot, skin, smoothstep, top4

# ---- palette (bible 3.2) ------------------------------------------------------------------------
CAPE = hexcol("#2B2A26")          # cape and collar outside
DUST = hexcol("#4A4840")          # cape dust fade
COAT = hexcol("#23211F")          # tailcoat
LAPEL = hexcol("#2E2B27")
OXB_BRIGHT = hexcol("#B8203A")    # accent 1: collar inside and facing, cape facings, train curl
OXB = hexcol("#A3122A")           # cape lining, brau
OXB_CREASE = hexcol("#6E0C1F")
DOUGH = hexcol("#C6BFAD")
CREASE = hexcol("#9A8A94")
FLUSH = hexcol("#A6475C")
STAIN = hexcol("#7A1F33")
IVORY = hexcol("#EDE3C4")
BOOT = hexcol("#0B0A0E")
LINEN = hexcol("#D0C9B8")
GLOVE = hexcol("#C9C1AC")
PARCH = hexcol("#ADA387")
SLATE = hexcol("#3A3A38")
WOOD = hexcol("#B59B72")
LACQUER = hexcol("#1B181C")
BRASS = hexcol("#9C7B34")
VERDIGRIS = hexcol("#4F7F6C")
SILVER = hexcol("#8F9197")
FANG = hexcol("#E6DDC4")
VOID = hexcol("#2A0A12")
TWINE = hexcol("#B49A6A")
GEM_REST = hexcol("#4A0E16")

# ---- measurements (metres, T-pose rest; the sculpting A-pose differs only in the arms) ----------
BELLY_C = np.array([0.0, 0.47, 0.07])
BELLY_R = np.array([0.26, 0.27, 0.33])
SHOULDER = np.array([0.22, 0.71, -0.04])          # left arm joint
HEAD_J = np.array([0.0, 0.80, 0.0])

# Eyes: domes standing 1.4 cm proud, turned 28 degrees outward; sphere radius from the base
# width (chord a, cap height h): r = (a^2 + h^2) / 2h, so the centre sits r - h behind the face.
EYE_PROUD = 0.014
EYE_TURN = 28.0


def eye(side):
    """side +1 = his left (smaller, lower), -1 = his right. Returns (apex, axis, sphere centre, radius, base radius)."""
    a = 0.036 if side > 0 else 0.043
    y = 0.93 if side > 0 else 0.94
    r = (a * a + EYE_PROUD ** 2) / (2 * EYE_PROUD)
    axis = normalize(rot([0, 1, 0], EYE_TURN * side) @ rot([1, 0, 0], -6) @ np.array([0, 0, 1.0]))
    # The apex: on the face surface (see _pomp_head.FACE_Z) plus the proud height.
    x = 0.095 * side
    z = face_z(x, y)
    base = np.array([x, y, z])
    apex = base + axis * EYE_PROUD
    return apex, axis, apex - axis * r, r, a


def face_z(x, y):
    """Where the face surface sits at (x, y) near the eyes (the dome bases), matching the head field."""
    # The cranium (_pomp_head.HC, CR): an ellipsoid (0.162, 0.155, 0.17) centred (0, 0.925, 0.025).
    q = 1 - (x / 0.162) ** 2 - ((y - 0.925) / 0.155) ** 2
    return 0.025 + 0.17 * np.sqrt(max(q, 0.0)) - 0.004


def pupil(side):
    """The pupil's centre on its dome (1.8 cm above the dome's centre, fixed looking up) and the
    dome's normal there."""
    apex, a, C, r, base = eye(side)
    up = normalize(np.array([0, 1.0, 0]) - a * a[1])
    e = np.arcsin(0.018 / r)
    n = normalize(np.cos(e) * a + np.sin(e) * up)
    return C + n * r, n


def make_rig():
    from characters._pomp_cloth import scroll_pivot
    L = {
        "Hips": [0, 0.36, 0],
        "Spine": [0, 0.08, 0], "Spine1": [0, 0.11, 0], "Spine2": [0, 0.11, 0], "Neck": [0, 0.11, 0], "Head": [0, 0.03, 0],
        "LeftShoulder": [0.05, 0.05, -0.04], "LeftArm": [0.17, 0, 0], "LeftForeArm": [0.13, 0, 0], "LeftHand": [0.12, 0, 0],
        "RightShoulder": [-0.05, 0.05, -0.04], "RightArm": [-0.17, 0, 0], "RightForeArm": [-0.13, 0, 0], "RightHand": [-0.12, 0, 0],
        "LeftUpLeg": [0.11, 0, 0], "LeftLeg": [0, -0.15, 0], "LeftFoot": [0, -0.14, 0], "LeftToeBase": [0, -0.04, 0.10],
        "RightUpLeg": [-0.11, 0, 0], "RightLeg": [0, -0.15, 0], "RightFoot": [0, -0.14, 0], "RightToeBase": [0, -0.04, 0.10],
    }
    cL, cR = eye(1)[2], eye(-1)[2]
    extras = [
        # (name, parent, offset from the parent joint, tip offset)
        ("Jaw", "Head", [0, 0.07, -0.04], [0, -0.07, 0.22]),                      # hinge at y 0.87, z -0.04
        ("LidBrow_L", "Head", (cL - HEAD_J).tolist(), [0, 0.04, 0.05]),           # the left dome's sphere centre
        ("LidBrow_R", "Head", (cR - HEAD_J).tolist(), [0, 0.04, 0.07]),
        ("Belly", "Spine", [0, 0.03, 0.0], [0, 0, 0.40]),                        # belly centre line; leaf (scales)
        ("Collar", "Spine2", [0, 0.10, -0.12], [0, 0.31, -0.144]),                # base of the collar
        ("CollarScroll", "Collar", (scroll_pivot() - np.array([0, 0.76, -0.12])).tolist(), [0.0, -0.02, 0.07]),
        ("CapeL", "Spine2", [0.24, 0.08, -0.12], [0.1, -0.70, -0.2]),              # yoke corners
        ("CapeR", "Spine2", [-0.24, 0.08, -0.12], [-0.1, -0.70, -0.2]),
        ("Train", "Hips", [0, -0.35, -0.37], [0, 0, -0.26]),                      # back hem on the floor line
        ("TrainCurl", "Train", [0, 0.0, -0.27], [0, 0.07, -0.06]),                 # where the curl starts
        ("Pupil_L", "Head", (pupil(1)[0] - HEAD_J).tolist(), (pupil(1)[1] * 0.02).tolist()),   # scale 1 to 2.5 with thirst
        ("Pupil_R", "Head", (pupil(-1)[0] - HEAD_J).tolist(), (pupil(-1)[1] * 0.02).tolist()),
    ]
    return Rig(L, extras=extras, tips={"LeftHand": [0.13, 0, 0], "RightHand": [-0.13, 0, 0], "LeftToeBase": [0, 0, 0.05],
                                       "RightToeBase": [0, 0, 0.05], "Neck": [0, 0.03, 0]}, arm_out=35)




def weights(rig, pos, parts):
    """Blend several skin sets: parts = [(bones, t per vertex (or 1), sigma)], t >= 0; the sets
    are mixed in proportion to t (normalised per vertex)."""
    full = np.zeros((len(pos), rig.n))
    tot = np.zeros(len(pos))
    for bones, t, sigma in parts:
        t = np.broadcast_to(np.asarray(t, float), (len(pos),))
        j, w = skin(rig, pos, bones, sigma)
        np.add.at(full, (np.arange(len(pos))[:, None], j), w * t[:, None])
        tot += t
    full /= np.maximum(tot, 1e-9)[:, None]
    return top4(full)


def rigid(rig, pos, bone):
    j = np.zeros((len(pos), 4), int)
    j[:, 0] = rig.i[bone]
    w = np.zeros((len(pos), 4))
    w[:, 0] = 1
    return j, w


__all__ = [n for n in dir() if not n.startswith("_")]
_ = smoothstep
