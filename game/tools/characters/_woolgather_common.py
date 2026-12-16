"""Shared measurements, palette, rig and skinning helpers for Old Woolgather (characters/woolgather.py,
character bible 3.3). Every number here is in the T-pose rest (metres, Y up, he faces +Z, his left
is +X); only the arms differ in the sculpting A-pose (14 degrees out from hanging)."""

import numpy as np

from sculpt import Rig, hexcol, normalize, rot, skin, smoothstep, top4

V = lambda *a: np.array(a, float)  # noqa: E731

# ---- palette (bible 3.3) ------------------------------------------------------------------------
UMBER = hexcol("#6B5840")         # frock, skirt, sleeves (bible #5F4C3E, lifted and warmed so it stays brown under the moon)
COWL = hexcol("#584736")          # hood and hump, capelet (bible #4A3B31, lifted the same way)
PEAT = hexcol("#403225")          # gussets, insides, folds, grimed hem (bible #35291F)
WORN = hexcol("#8C7A64")          # threadbare zones
SLATE = hexcol("#3C4048")         # main coat
SOOT = hexcol("#1F2126")          # scruff, ear backs, tufts
FROST = hexcol("#A9A08A")         # muzzle, chops, brow, belly, shins, paws, tail tip
FLEECE = hexcol("#9E957E")        # collar roll
FLEECE_DK = hexcol("#7E7766")     # collar crevices
OATMEAL = hexcol("#A59B84")       # mittens
CHARCOAL = hexcol("#3A3A40")      # the right mitten's bands
TICK = hexcol("#BFAF8A")          # Valley ticking ground (and the darn)
TICK_STRIPE = "#4E5A74"
HEMP = hexcol("#A38C5F")          # tally rope, bell loop
TAR = hexcol("#2A2622")           # tarred rope
SACK = hexcol("#8F7B55")          # hip patch
MAW = hexcol("#2A0E14")
TONGUE = hexcol("#8E5560")
TOOTH = hexcol("#CFC4A6")
SOCKET = hexcol("#0B0A0E")        # lid rings, nostrils
HORN = hexcol("#2A262B")          # claws, pads
NOSE = hexcol("#141217")
SCAR = hexcol("#6E6368")          # the bite, the left lid
STITCH = hexcol("#2B2E3A")
BRASS = hexcol("#A8853A")
VERDIGRIS = hexcol("#4E9A88")
LEATHER = hexcol("#33261F")
MAUVE = hexcol("#7D5C62")         # inside the ears
MOON = hexcol("#D9E86E")          # the hungry eye colour (glow channel "eyes", hungry state)
EYE_CALM = hexcol("#AEBB58")      # the eye domes as baked: calm, a step under the hungry glow and the Lull

# ---- measurements (bible 3.3) -------------------------------------------------------------------
HIPS_Y = 1.00
HEAD_J = V(0, 1.90, 0.26)
NECK_J = V(0, 1.82, 0.14)
BELLY_C, BELLY_R = V(0, 1.16, 0.12), V(0.38, 0.38, 0.42)
CHEST_C, CHEST_R = V(0, 1.56, 0.02), V(0.32, 0.28, 0.28)
HUMP_C, HUMP_R = V(0, 1.76, -0.22), V(0.30, 0.17, 0.22)
EYE_R = V(-0.09, 1.975, 0.42)     # his right eye (the bigger one, 1 cm higher)
EYE_L = V(0.09, 1.965, 0.42)
NOSE_TIP = V(0, 1.84, 0.80)
HINGE = V(0, 1.885, 0.245)        # the jaw's hinge, under the ear base, behind the hidden lip seam
SEAM_FRONT = V(0, 1.790, 0.735)   # where the lip seam meets the front of the lower jaw (raised to the tapered lip line)
BROW_PIVOT = V(0, 2.005, 0.30)
EAR_BASE = V(0.100, 2.040, 0.272)  # left ear base, at the cranium's back corner (the right one mirrors it)
BELL_KNOT = V(0, 1.72, 0.30)
TAIL_ROOT = V(0, 0.98, -0.30)
BELT_FRONT_Y, BELT_BACK_Y = 0.92, 1.06
HOOD_CURL = V(-0.229, 1.200, -0.255)   # where the hood point's cone turns into its curl (on the back, to his right)

TAIL_DIR = normalize(V(0, -np.sin(np.radians(35)), -np.cos(np.radians(35))))
# the brush is kinked to his right (rule 4): the root half yawed 3 degrees, the tip half 9
TAIL_DIR1 = rot([0, 1, 0], 3) @ TAIL_DIR
TAIL_DIR2 = rot([0, 1, 0], 9) @ TAIL_DIR


def ear_axis(side):
    """The ear's long axis at rest: swept back 15 degrees on average, splayed 19 outward (a tired
    dog's ears, never a jackal's horns). Left and right never match: the right swept back 9, the notched left 27, so in profile they
    part into two spikes instead of one."""
    return normalize(rot([0, 0, 1], -19 * side) @ rot([1, 0, 0], -27 if side > 0 else -9) @ V(0, 1, 0))


def make_rig():
    off = {
        "Hips": [0, HIPS_Y, 0],
        "Spine": [0, 0.14, 0], "Spine1": [0, 0.20, 0], "Spine2": [0, 0.22, 0],
        "Neck": (NECK_J - V(0, 1.56, 0)).tolist(), "Head": (HEAD_J - NECK_J).tolist(),
    }
    for s, sx in (("Left", 1), ("Right", -1)):
        off.update({
            # sloped shoulders (the cowl slopes from the neck like a bell's crown): the arm joints sit
            # at (+-0.38, 1.67), 9 cm lower and 2 cm narrower than the bible's first figure
            s + "Shoulder": [0.09 * sx, 0.09, 0], s + "Arm": [0.29 * sx, 0.02, 0],
            s + "ForeArm": [0.46 * sx, 0, 0], s + "Hand": [0.46 * sx, 0, 0],
            s + "UpLeg": [0.18 * sx, -0.02, 0], s + "Leg": [0, -0.45, 0], s + "Foot": [0, -0.41, 0],
            s + "ToeBase": [0, -0.07, 0.12],
        })
    tail_half = (TAIL_DIR1 * 0.30).tolist()
    tail_tip = (TAIL_DIR2 * 0.30).tolist()
    ear_l, ear_r = EAR_BASE, EAR_BASE * V(-1, 1, 1)
    extras = [
        # (name, parent, offset from the parent joint, tip offset)
        ("Jaw", "Head", (HINGE - HEAD_J).tolist(), [0, -0.12, 0.46]),
        ("Brow", "Head", (BROW_PIVOT - HEAD_J).tolist(), [0, 0.0, 0.15]),
        ("EarL", "Head", (ear_l - HEAD_J).tolist(), (ear_axis(1) * 0.30).tolist()),
        ("EarR", "Head", (ear_r - HEAD_J).tolist(), (ear_axis(-1) * 0.30).tolist()),
        ("Belly", "Spine", [0, 0.02, 0.10], [0, 0, 0.44]),
        ("Bell", "Spine2", (BELL_KNOT - V(0, 1.56, 0)).tolist(), [0, -0.245, 0.114]),
        ("Tail", "Hips", (TAIL_ROOT - V(0, HIPS_Y, 0)).tolist(), tail_half),
        ("TailTip", "Tail", tail_half, tail_tip),
        ("Skirt", "Hips", [0, -0.02, -0.02], [0, -0.55, 0]),
        ("SkirtFront", "Hips", [0, BELT_FRONT_Y - HIPS_Y, 0.47], [0, -0.40, 0.05]),
        # the hood point's curl, at the bottom of the cone lying on his back (rope-belt height): on
        # Spine, like the frock it lies on, so it stays on the back when he bends; the game can bob it
        ("HoodPoint", "Spine", (HOOD_CURL - V(0, 1.14, 0)).tolist(), [0.0, -0.02, -0.07]),
        ("ShadowHead", "Neck", (HEAD_J - NECK_J).tolist(), [0, 0.03, 0.44]),
    ]
    tips = {"LeftHand": [0.28, 0, 0], "RightHand": [-0.28, 0, 0], "LeftToeBase": [0, 0, 0.13], "RightToeBase": [0, 0, 0.13],
            "Head": [0, 0.04, 0.44]}
    return Rig(off, extras=extras, tips=tips, arm_out=14)


def J(rig, name):
    return rig.J[rig.i[name]]


def weights(rig, pos, parts):
    """Blend several skin sets: parts = [(bones, t per vertex (or a number), sigma)]; the sets are
    mixed in proportion to t (normalised per vertex)."""
    full = np.zeros((len(pos), rig.n))
    tot = np.zeros(len(pos))
    for bones, t, sigma in parts:
        t = np.broadcast_to(np.asarray(t, float), (len(pos),))
        if not np.any(t > 0):
            continue
        j, w = skin(rig, pos, bones, sigma)
        np.add.at(full, (np.arange(len(pos))[:, None], j), w * t[:, None])
        tot += t
    full /= np.maximum(tot, 1e-9)[:, None]
    return top4(full)


def direct(rig, pos, table):
    """Weights given directly: table = [(bone, weight per vertex)], normalised per vertex."""
    full = np.zeros((len(pos), rig.n))
    for b, w in table:
        full[:, rig.i[b]] += np.broadcast_to(np.asarray(w, float), (len(pos),))
    full /= np.maximum(full.sum(1, keepdims=True), 1e-9)
    return top4(full)


def rigid(rig, pos, bone):
    j = np.zeros((len(pos), 4), int)
    j[:, 0] = rig.i[bone]
    w = np.zeros((len(pos), 4))
    w[:, 0] = 1
    return j, w


def frame(x_hint, y):
    """A rotation whose y column is `y` and x column is as close to x_hint as possible."""
    y = normalize(np.asarray(y, float))
    x = np.asarray(x_hint, float)
    x = normalize(x - y * (x @ y))
    return np.stack([x, y, np.cross(x, y)], 1)


__all__ = [n for n in dir() if not n.startswith("_")]
_ = smoothstep
