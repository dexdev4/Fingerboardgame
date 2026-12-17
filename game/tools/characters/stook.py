"""Stook, the hero (game/docs/character-bible.md section 3.1): the valley's dead lamplighter, hung up
as its scarecrow, with the last hearth flame burning in his ribs.

The pieces live in helper modules: _stook_head (skull, jaw, teeth, pips), _stook_body (bones,
boots, the Hearth-end), _stook_cloth (the Wages Coat, the Kind Face, mitten, yoke stubs,
breeches, ropes, the staff's sling), _stook_hat (the harvest hat), _stook_straw (28 clumps) and
_stook_pole (the bo staff, its tether and the irons shoe, separate props)."""

import numpy as np

from sculpt import Character, Rig

from characters import _stook_body as body
from characters import _stook_cloth as cloth
from characters import _stook_hat as hat
from characters import _stook_head as head
from characters import _stook_pole as pole
from characters import _stook_straw as straw

V = lambda *a: np.array(a, float)  # noqa: E731

# The six pieces of the forty-second patch, revealed one per relit district (the last carries his name).
PATCH_TINTS = ["#C9A54E", "#B0583C", "#7E9A5E", "#D9C9A0", "#5A7BA6", "#E3BC62"]


def make_rig():
    off = {
        "Hips": [0, 0.93, 0],
        "Spine": [0, 0.07, 0], "Spine1": [0, 0.10, 0], "Spine2": [0, 0.11, 0],
        "Neck": [0, 0.15, 0], "Head": [0, 0.195, 0.05],
    }
    for s, sx in (("Left", 1), ("Right", -1)):
        off.update({
            s + "Shoulder": [0.04 * sx, 0.11, -0.04], s + "Arm": [0.16 * sx, 0, 0],
            s + "ForeArm": [0.31 * sx, 0, 0], s + "Hand": [0.32 * sx, 0, 0],
            s + "UpLeg": [0.075 * sx, -0.02, 0], s + "Leg": [0, -0.41, 0], s + "Foot": [0, -0.41, 0],
            s + "ToeBase": [0, -0.055, 0.15],
        })
    extras = [
        ("Jaw", "Head", [0, 0.01, 0.05], [0, -0.10, 0.09]),
        ("EyeL", "Head", head.eye_offsets()[0], [0, 0, 0.03]),
        ("EyeR", "Head", head.eye_offsets()[1], [0, 0, 0.03]),
        ("Hat", "Head", [0, 0.115, -0.01], [0, 0.15, 0]),
        ("Flame", "Spine2", [0, -0.04, 0.055], [0, 0.10, 0]),
        ("CoatHem", "Spine2", [0, -0.04, -0.118], [0, -0.10, -0.01]),
        ("CoatL", "Spine2", [0.15, 0.0, -0.01], [-0.07, 0, 0.12]),
        ("CoatR", "Spine2", [-0.15, 0.0, -0.01], [0.07, 0, 0.12]),
    ]
    tips = {"LeftHand": [0.21, 0, 0], "RightHand": [-0.21, 0, 0], "LeftToeBase": [0, 0, 0.08], "RightToeBase": [0, 0, 0.08],
            "Head": [0, 0.2, 0.03]}
    return Rig(off, extras=extras, tips=tips, arm_out=45)


def build():
    rig = make_rig()
    ch = Character("stook", rig)
    J = lambda n: rig.J[rig.i[n]]  # noqa: E731
    ch.region("rope", base="rope")
    ch.region("straw", base="straw")
    head.add_head(ch, rig)
    body.add_bones(ch, rig)
    body.add_hearth(ch, rig)
    coat = cloth.add_cloth(ch, rig)
    hat.add_hat(ch, rig)
    straw.add_straw(ch, rig, coat)
    pole.add_pole(ch, rig, body.CHANNEL[0])
    cloth.add_sling(ch, rig)

    # the forty-second patch: six 5 cm bands round the right upper sleeve, hidden until earned
    Ja, d = coat.J["Right"], coat.d["Right"]
    for k, tint in enumerate(PATCH_TINTS):
        ch.slot("coat", tint, Ja + d * (0.05 + 0.046 * k), (0.18, 0.18), normal=d, depth=0.023, round=0.04)

    # the Hearth-end's light. The term has no normal factor, so a sphere round the wick tinted the
    # whole cage cream and the flame read white on bone. It is centred in front of the sternum
    # instead, reaching 0.15: the sternum, the front rib faces and the front of the nest catch it,
    # while the smoked back ribs and spine behind the flame stay dark (a lit flame on a dark field)
    ch.bounce(V(0, 1.20, 0.125), radius=0.15, colour="#F2DFB0")
    ch.anchor("flame", "Flame", body.WICK + V(0, 0.04, 0))
    ch.anchor("wick", "Spine2", body.WICK)
    ch.anchor("chest", "Spine2", V(0, 1.21, 0.13))
    ch.anchor("seed", "CoatR", V(-0.098, 1.37, 0.135))
    ch.anchor("skull", "Head", V(0, 1.6, 0.06))
    ch.anchor("hatTop", "Hat", V(0, hat.TOP, hat.C[2]))
    ch.anchor("soleR", "RightToeBase", J("RightToeBase") + V(0, -0.03, 0.06))

    ch.info = {
        "title": "Stook",
        "posture": {"Spine2": [18, 0, 0], "Neck": [20, 0, 0], "Head": [-30, 0, 0], "shoulderHitch": 0.03, "knees": 15,
                    "armsBehind": 10, "note": "hung by the nape: degrees about X, + pitches forward"},
        "jaw": {"bone": "Jaw", "axis": [1, 0, 0], "rest": 4, "chatter": 3, "chatterHz": 12, "open": 70,
                "headBackFirst": 30, "note": "+X opens; past 40 degrees the head must be 30 back first"},
        "eyes": {"bones": ["EyeL", "EyeR"], "channels": ["pipL", "pipR"], "gaze": 0.01, "fear": 0.4, "surprise": 1.4,
                 "lit": "#FFE9B8", "root": "#6FD3FF", "coal": "#7A2A18", "coalScale": 0.5},
        "flame": {"bone": "Flame", "channel": "flame", "flickerHz": 7, "runStretch": 1.6, "bead": 0.25, "strike": 2.5,
                  "colour": "#FFF3D6", "root": "#6FD3FF", "note": "the waxtop shares the flame channel; uniform scale is health"},
        "coat": {"CoatL": {"axis": [0, 1, 0], "open": 70, "flap": [5, 15]},
                 "CoatR": {"axis": [0, -1, 0], "open": 70, "flap": [5, 15]},
                 "CoatHem": {"axis": [1, 0, 0], "max": 45, "note": "+X flips the rear flap up and back"}},
        "hat": {"bone": "Hat", "pitch": 12, "lift": 0.08, "slamDrop": 0.04, "slamPitch": 12, "counterRotate": True},
        "rightSole": {"bone": "RightToeBase", "swing": -20, "flat": 0, "maxDorsiflex": 0, "openAtRest": 5},
        "patches": {"region": "coat", "slots": list(range(1, len(PATCH_TINTS) + 1)), "name": 6},
        **pole.info(rig, body.CHANNEL[0]),
    }
    # B4 caps the sling's two loops at 300 triangles. The GLB merges them into the body's mesh, so
    # their own count is kept here (tests/unit/staff.test.js checks it)
    sling = [p for p in ch.pieces if p.name.startswith("sling")]
    ch.info["sling"] = {"pieces": [p.name for p in sling], "triangles": int(sum(len(p.tris) for p in sling))}
    return ch
