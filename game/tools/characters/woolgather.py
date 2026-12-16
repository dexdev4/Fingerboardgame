# COORDINATOR NOTE (delete this note before you finish): an earlier build of Woolgather was cut off by a
# usage limit just after its last bake. This file, _woolgather_*.py and assets/characters/woolgather.glb are
# that attempt's work; its last renders are /tmp/claude-0/s/548490832695/scratchpad/sculpt/woolgather/final-*.png.
# Continue from it rather than starting over: check it against bible 3.3 and finish. From the coordinator's
# look at final-night.png: the frock reads violet-black rather than brown at night (the bible wants brown over
# 70% of his profile), and the head (snout, ears, eye) needs a hard look against the bible's description.
"""Old Woolgather (character bible 3.3): a shepherd who woke up as the wolf and hung his lost
flock's eleven bells on himself. A sagging bell of cloth with a wolf's head thrust out of the top:
a tall, chubby werewolf in his old undyed frieze frock, let out with whatever cloth was to hand.

The pieces live in helper modules:
  _woolgather_common  palette, measurements, the rig (12 extra bones), skin helpers
  _woolgather_body    legs and paddle paws, the fur under the skirt, shoulder masses and balls,
                      thin upper arms and club forearms, the Mufflers, the tail, fur cones
  _woolgather_head    cranium and muzzle on the hidden lip seam, jaw, dewlaps, maw, teeth,
                      tongue, drip nose, eye domes, lid rings, pupils, the left lid, brow bar,
                      cheek ruffs, ears, neck
  _woolgather_cloth   the bodice and its darn, the skirt, sleeves, capelet, hood hump and its
                      spiral point, the fleece collar, the sack patch
  _woolgather_gear    the tally rope, Old Agnes and the ten flock bells, Thistle's collar, the
                      bite, the scruff spikes, the shoulder tuft, the shadow wolf"""

from sculpt import Character

from characters import _woolgather_body as body
from characters import _woolgather_cloth as cloth
from characters import _woolgather_gear as gear
from characters import _woolgather_head as head
from characters._woolgather_common import TICK_STRIPE, make_rig


def regions(ch):
    ch.region("fur", base="fur")
    ch.region("frock", base="wool", overlay="threadbare", worn="#8C7A64", under="#1F2126", grime="#2A241C", amount=1.0, holes=0.07)
    ch.region("peat", base="wool", scale=1.0)
    ch.region("lining", base="ticking", stripe=TICK_STRIPE, fade=0.25, scale=0.75)
    ch.region("cowl", base="wool", scale=1.2)
    ch.region("fleece", base="wool", scale=2.2)
    ch.region("knit", base="wool", scale=1.6)
    ch.region("sack", base="burlap")
    ch.region("rope", base="rope")


def build():
    rig = make_rig()
    ch = Character("woolgather", rig)
    regions(ch)
    head.add_head(ch, rig)
    body.add_legs(ch, rig)
    body.add_hips(ch, rig)
    body.add_arms(ch, rig, bite=gear.bite_paint(rig))
    body.add_mittens(ch, rig)
    body.add_tail(ch, rig)
    cloth.add_bodice(ch, rig)
    cloth.add_darn(ch, rig)
    sk = cloth.add_skirt(ch, rig)
    cloth.add_sleeves(ch, rig)
    cloth.add_capelet(ch, rig)
    cloth.add_hood(ch, rig)
    cloth.add_collar(ch, rig)
    cloth.add_sack(ch, rig, sk)
    gear.add_rope(ch, rig, sk)
    gear.add_agnes(ch, rig)
    gear.add_bells(ch, rig, sk)
    gear.add_collar_and_bite(ch, rig)
    gear.add_scruff(ch, rig)
    gear.add_shadow(ch, rig)
    gear.add_sockets(ch, rig)
    ch.info = info()
    return ch


def info():
    return {
        "title": "Old Woolgather",
        "posture": {"Spine": [3, 0, 0], "Spine1": [3, 0, 0], "Spine2": [3, 0, 0], "Neck": [10, 0, 0], "Head": [-5, 0, 0],
                    "armsOut": 14, "elbows": 15, "knees": 8, "pawsOut": 10, "mitts": "clasped on the belly shelf under the bell",
                    "note": "added by every clip: degrees about X, + pitches forward; he peers from under the brow, muzzle thrust out"},
        "jaw": {"bone": "Jaw", "axis": [1, 0, 0], "rest": 0, "mumble": [3, 5], "pant": [5, 10], "open": 65, "headLiftFirst": 40,
                "before": 30, "note": "+X opens; the head lifts at least 40 degrees before the jaw passes 30. The cheek ruffs stay on Head"},
        "brow": {"bone": "Brow", "pitch": [-10, 20], "roll": 8, "note": "-10 worried (default raised), +20 hoods the eyes to pale slits"},
        "ears": {"EarR": {"swivel": 40, "pin": {"pitch": -55, "yaw": 35}, "halfMast": {"splay": 25, "pitch": -30}},
                 "EarL": {"follows": "EarR", "delay": 0.15, "scale": 0.8},
                 "note": "pitch about X (- lays the ear back); EarL is a real bone that copies EarR late (the bible's shader workaround)"},
        "belly": {"bone": "Belly", "spring": 0.03, "bounces": 2, "breathe": [1.0, 1.035], "period": 4.0,
                  "note": "squashes when a companion bounces on it; its offset sets the Bell's back limit"},
        "bell": {"bone": "Bell", "pendulumHz": 1.1, "restContact": 25, "forward": 70, "axis": [1, 0, 0],
                 "note": "a free pendulum; -X swings Old Agnes forward off the belly, the back limit is the belly contact; "
                         "clonk on contact (anchor agnes); locked while a mitt covers it"},
        "tail": {"bone": "Tail", "tip": "TailTip", "sweep": 15, "wag": 25, "tuck": -50, "lift": 35, "curl": 30,
                 "note": "droops at rest; +X lifts; tucks into the rip when ashamed; TailTip curls (a real bone)"},
        "skirt": {"Skirt": {"lag": 12, "squatScaleY": 0.7, "note": "flares on jumps, balloons on falls, streams back on all fours"},
                  "SkirtFront": {"note": "hitched up in one mitt in the run and the Lull; swings ahead of the knees"},
                  "HoodPoint": {"note": "the hood's spiral point: a pendulum hanging 0.45 down his back"}},
        "shadow": "proxy",
        "shadowHead": {"bone": "ShadowHead", "lead": 0.3, "note": "the wolf shadow's head is driven 0.3 s ahead and turns to Stook first"},
        "glow": {"eyes": {"calm": "#D9E86E", "ashamed": "#8C9548", "ashamedScale": 0.9, "lull": "#F2FFB0", "lullScale": 1.2},
                 "halo": {"rest": 0.35, "note": "the Lull's halo ring round each dome; 0 when calm"}},
        "bells": {"agnes": "Bell", "knot": ["Dumpling", "Pudding", "Nettle", "Soot"], "front": ["Clover", "Burr", "Mallow"],
                  "rear": ["Teasel", "Bramble", "Hob"], "anchors": ["agnes", "bellsKnot", "bellsFront", "bellsRear"]},
        "sockets": {"MouthCarry": "Jaw", "Saddle": "Spine2", "Overhead": "Spine2 (abduction at most 130 from hanging, elbows out)"},
        "crown": 0.16, "armRadius": 0.1, "hand": 0.14, "foot": {"heel": 0.08, "toe": 0.11},
        "clearance": 2.6,
    }
