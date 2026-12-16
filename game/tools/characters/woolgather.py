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
    body.add_arms(ch, rig)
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
    ch.info = {"title": "Old Woolgather"}
    return ch
