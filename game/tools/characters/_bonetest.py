"""Kit check (not a character): the anatomical bones placed on a lanky rig with place_bone()."""
import numpy as np
from sculpt import Character, Rig, anatomy, hexcol, place_bone

IVORY = hexcol("#e6dcc0")


def build():
    rig = Rig({"Hips": [0, 1.05, 0], "LeftLeg": [0, -0.5, 0], "LeftFoot": [0, -0.48, 0], "RightLeg": [0, -0.5, 0], "RightFoot": [0, -0.48, 0],
               "LeftForeArm": [0.34, 0, 0], "LeftHand": [0.32, 0, 0], "RightForeArm": [-0.34, 0, 0], "RightHand": [-0.32, 0, 0]})
    ch = Character("_bonetest", rig)
    length = {"LeftArm": 0.34 / 0.28, "LeftForeArm": 0.32 / 0.26, "LeftHand": 1.25, "LeftUpLeg": 0.5 / 0.43, "LeftLeg": 0.48 / 0.42}
    for group in ("skull", "arms", "legs", "pelvis", "ribs", "sternum", "spine", "shoulders"):
        for n, item in enumerate(anatomy(group)):
            b = item["bone"]
            k = length.get(b, 1.0)
            stretch = (k, 1.15, 1.15) if "Arm" in b or "Hand" in b else (1.15, k, 1.15) if "Leg" in b else (1.3, 1.3, 1.3) if group == "skull" else (1, 1, 1)
            f, lo, hi, _ = place_bone(rig, item, stretch)
            ch.add(f"{group}{n}", f, lo, hi, item["step"] * 2.2, IVORY, b, tris=700 if group != "skull" else 4000, mirror=item["mirror"])
    return ch
