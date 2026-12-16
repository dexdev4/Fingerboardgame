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
    ch.region("frock", base="wool", overlay="threadbare", worn="#8C7A64", under="#241C17", grime="#3A2C20", amount=1.0, holes=0.12)
    ch.region("peat", base="wool", scale=1.0)
    ch.region("lining", base="ticking", stripe=TICK_STRIPE, fade=0.25, scale=0.75)
    ch.region("lips", base="ticking", stripe=TICK_STRIPE, fade=0.35, scale=1.3)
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
    gear.add_gusset_stitches(ch, rig, sk)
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
                "before": 30, "note": "+X opens; the head lifts at least 40 degrees before the jaw passes 30. The cheek ruffs stay on Head; "
                                      "a dark maw wall blended Head to Jaw closes the sides of the open mouth"},
        "brow": {"bone": "Brow", "pitch": [-10, 30], "slits": [15, 22], "shut": 30, "roll": 8,
                 "note": "+X drops the brow bar and the fur lid under it over the eye domes: 0 open (rest), -10 worried (raised), "
                         "15-22 hooded to pale slits (the Lull, peering), 30 shut. The lid is skinned Head to Brow, so pitch only"},
        "ears": {"EarR": {"swivel": 40, "pin": {"pitch": -55, "yaw": 35}, "halfMast": {"splay": 25, "pitch": -30}},
                 "EarL": {"follows": "EarR", "delay": 0.15, "scale": 0.8},
                 "rest": {"EarR": {"back": 9, "out": 19}, "EarL": {"back": 27, "out": 19, "kink": 55}},
                 "note": "pitch about X (- lays the ear back); EarL is a real bone that copies EarR late, relative to its own rest (it is sculpted swept further back with its tip folded, so the two read as a V in profile)"},
        "belly": {"bone": "Belly", "spring": 0.03, "bounces": 2, "breathe": [1.0, 1.035], "period": 4.0,
                  "note": "squashes when a companion bounces on it; its offset sets the Bell's back limit"},
        "bell": {"bone": "Bell", "pendulumHz": 1.1, "restContact": 25, "forward": 70, "axis": [1, 0, 0],
                 "note": "a free pendulum; -X swings Old Agnes forward off the belly, the back limit is the belly contact; "
                         "clonk on contact (anchor agnes); locked while a mitt covers it"},
        "tail": {"bone": "Tail", "tip": "TailTip", "sweep": 15, "wag": 25, "tuck": -50, "lift": 35, "curl": 30,
                 "note": "a flat shingled brush that droops at rest; +X lifts; tucks into the rip when ashamed; TailTip curls (a real bone); "
                         "the brush is kinked about 6 degrees to his right (Tail 3, TailTip a further 6)"},
        "skirt": {"Skirt": {"lag": 12, "squatScaleY": 0.7, "note": "flares on jumps, balloons on falls, streams back on all fours"},
                  "SkirtFront": {"note": "hitched up in one mitt in the run and the Lull; swings ahead of the knees"},
                  "HoodPoint": {"bone": "HoodPoint", "parent": "Spine", "bob": 8,
                                "note": "the curl at the end of the hood's point (a fat cloth cone 16 cm at the root, 8 at the curl, lying on "
                                        "his back swung 20 degrees to his right): the cone is skinned to the cloth under it and never lifts "
                                        "off; only the 1.5-turn curl at rope-belt height is on HoodPoint. Bob it a few degrees about X "
                                        "with the stride, never swing it clear of the back"}},
        "shadow": "proxy",
        "shadowHead": {"bone": "ShadowHead", "lead": 0.3, "note": "the wolf shadow's head is driven 0.3 s ahead and turns to Stook first"},
        "glow": {"eyes": {"calm": "#AEBB58", "calmScale": 0.9, "hungry": "#D9E86E", "hungryScale": 1.0, "ashamed": "#8C9548",
                          "ashamedScale": 0.9, "lull": "#F2FFB0", "lullScale": 1.2, "baked": "#AEBB58",
                          "note": "three steps: calm (baked), hungry when the game wants the moon-lime to bite, the Lull brightest"},
                 "halo": {"calm": 0, "stress": 1, "lull": 1, "lullColour": "#F2FFB0", "baked": 0.35,
                          "note": "channel gains to set: 0 when calm (the default the game must set, as the ring is baked visible), "
                                  "1 at stress scale (the fallback cue when the eyes alone are too small) and in the Lull. "
                                  "The ring is baked at 35% of the eye colour, so gain 1 is the bible's 35% and 2.5 is full"}},
        "bells": {"agnes": "Bell", "knot": ["Dumpling", "Pudding", "Nettle", "Soot"], "front": ["Clover", "Burr", "Mallow"],
                  "rear": ["Teasel", "Bramble", "Hob"], "anchors": ["agnes", "bellsKnot", "bellsFront", "bellsRear"]},
        "sockets": {"MouthCarry": "Jaw", "Saddle": "Spine2", "Overhead": "Spine2 (abduction at most 130 from hanging, elbows out)"},
        "crown": 0.16, "armRadius": 0.1, "hand": 0.14, "foot": {"heel": 0.08, "toe": 0.11},
        "clearance": 2.6,
    }
