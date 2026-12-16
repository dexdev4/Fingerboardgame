"""Pompiliu Ciorba, "Pomp" (character bible 3.2): a short, round, half-turned vampire cook in
the last Count's evening suit. A risen-dumpling head with two proud ivory eye domes, one fang,
a boot-polish widow's peak; a round tailcoat over a waistcoat that cannot close, a red brau,
accordion trousers and lacquered clogs; the Count's cape far too long for him, its train
dragging, and a high collar that leans back and wilts at one corner. Props: the castle soup
ladle and the dinner napkin. He casts no shadow.

The pieces live in helper modules:
  _pomp_common  palette, measurements, eye geometry, the rig (12 extra bones), skin helpers
  _pomp_body    belly, shirt, waistcoat, brau, coat, sleeves, gloves and fingers, legs, clogs
  _pomp_head    the head, jaw drawer, eye domes and rims, pupils, lid-brows, nose, fang,
                ring of teeth, ears, hair
  _pomp_cloth   the cape with its floor train and curl and facing strips, the standing collar with
                its wilted scroll and rim facing, rosettes and chain
  _pomp_props   the ladle and napkin (props), the Dwindle Seal and its chain, the hidden neck
  _pomp_mesh    field pieces polygonized and decimated in several passes (fine steps), casting AO"""

from sculpt import Character
from characters._pomp_common import make_rig
from characters._pomp_body import add_body
from characters._pomp_head import add_head
from characters._pomp_cloth import add_cape, add_collar, add_chain, scroll_axis
from characters._pomp_props import add_ladle, add_napkin, add_neck_tube, add_seal


def build():
    rig = make_rig()
    ch = Character("pomp", rig)
    ch.region("coat", base="wool", scale=0.8)
    ch.region("lapels", base="velvet")
    ch.region("trousers", base="wool", scale=1.2)
    # The hem's wear lightens toward dust and its grime is dust too (a dark cape gets paler, not
    # darker, where it drags); the moth holes stay dark.
    ch.region("cape", base="wool", overlay="threadbare", worn="#6E6456", under="#1A1414", grime="#5E5548", amount=0.8)
    ch.region("lining", base="velvet")
    add_body(ch, rig, None)
    add_head(ch, rig)
    add_neck_tube(ch)
    add_cape(ch, rig)
    add_collar(ch, rig)
    add_chain(ch)
    add_seal(ch, rig, getattr(ch, "torso_skin", None))
    add_ladle(ch, rig)
    add_napkin(ch, rig)
    pivot, axis, _ = scroll_axis()
    ch.info = {
        "title": "Pomp",
        "castShadow": False,
        # The rig's rest is upright; clips add his lean (bible: leaned back 8, chin up 10).
        "posture": {"Spine": [-4, 0, 0], "Spine1": [-4, 0, 0], "Head": [-10, 0, 0], "armsOut": 35, "toeIn": 5,
                    "note": "degrees about X, + pitches forward; clips add these on top of every pose"},
        "jaw": {"bone": "Jaw", "axis": [1, 0, 0], "rest": 0, "speech": [0, 12], "open": 70, "teethShowFrom": 40,
                "headUpFirst": 0.12, "headBackFirst": 30,
                "note": "+X opens (hinge y 0.87, z -0.04); past 12 only for the feeding lunge, after Head has risen 0.12 and pitched back 30"},
        "lids": {"bones": ["LidBrow_L", "LidBrow_R"], "innerRaise": 14,
                 "note": "pivots at the dome centres: +X brings the hood down over the dome (drowsy, puppet blink); roll about Z from worry to a flat glare"},
        "thirst": {"uniform": "uThirst", "pupils": {"bones": ["Pupil_L", "Pupil_R"], "channel": "pupils", "rest": "#0B0A0E",
                                                     "thirst": "#E0343F", "scale": [1.0, 2.5]},
                   "gem": {"channel": "gem", "bone": "Belly", "rest": "#4A0E16", "thirst": "#E0343F"}},
        "belly": {"bone": "Belly", "sloshHz": 0.6, "scale": [0.72, 1.10], "hurtScaleY": 0.9,
                  "note": "leaf bone: the belly front, waistcoat, seal, chain end and napkin pocket ride it"},
        "collar": {"Collar": {"axis": [1, 0, 0], "clap": 35, "fullHeightScaleY": 1.4, "note": "+X claps it forward over him in the Hurt"},
                   "CollarScroll": {"pivot": [round(float(v), 3) for v in pivot], "axis": [round(float(v), 3) for v in axis], "flick": 80,
                                    "note": "the wilted corner, rolled outward along a diagonal fold: rotate + about axis (rig space, at the pivot) to flick it upright; it flops back"}},
        "cape": {"CapeL": {"axis": [0, 1, 0], "out": [50, 60]}, "CapeR": {"axis": [0, -1, 0], "out": [50, 60]},
                 "note": "spring lag; + about the given axis swings the front edge out to flash the red lining (jumps, glide)"},
        "train": {"Train": {"axis": [1, 0, 0], "note": "-X pitches the train down at ledges (ground under its tip more than 5 cm below uGroundY); +X lifts the tip; lags and drags"},
                  "TrainCurl": {"axis": [1, 0, 0], "note": "+X rolls the curl up and over toward the hem (tighter when he stops); -X lays it out behind (streaming in the glide)"}},
        "ladle": {"socket": "ladle", "hand": "RightHand", "tilt": 15, "uprightHand": [-0.5, 0.5, 0.5, 0.5],
                  "fist": [-0.30, 0.60, 0.10], "bowlTop": 1.04,
                  "note": "shaft along hand +z tipped 15 deg toward hand +y. Held like a sceptre the RightHand's world rotation is uprightHand "
                          "(forearm forward, rolled -90 about the arm: thumb up, palm to the belly); the shaft then leans 15 deg away from "
                          "the body and, with the fist at (-0.30, 0.60, 0.10), the bowl tops out at about 1.04. Other sockets: ladle_left, ladle_sash"},
        "napkin": {"socket": "napkin", "held": "napkin_held", "note": "in the right breast pocket on Belly; the idle's dab moves it to the left hand"},
    }
    return ch
