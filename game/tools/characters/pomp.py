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
  _pomp_cloth   the cape with its floor train and curl, the standing collar, rosettes and chain
  _pomp_props   the ladle and napkin (props), the Dwindle Seal and its chain, the hidden neck"""

from sculpt import Character
from characters._pomp_common import make_rig
from characters._pomp_body import add_body
from characters._pomp_head import add_head
from characters._pomp_cloth import add_cape, add_collar, add_chain
from characters._pomp_props import add_ladle, add_napkin, add_neck_tube, add_seal


def build():
    rig = make_rig()
    ch = Character("pomp", rig)
    ch.region("coat", base="wool", scale=0.8)
    ch.region("lapels", base="velvet")
    ch.region("trousers", base="wool", scale=1.2)
    ch.region("cape", base="wool", overlay="threadbare", worn="#4A4840", under="#1A1414", grime="#2A241C", amount=0.8)
    ch.region("lining", base="velvet")
    add_body(ch, rig, None)
    add_head(ch, rig)
    add_neck_tube(ch)
    add_cape(ch, rig)
    add_collar(ch, rig)
    add_chain(ch)
    add_seal(ch, rig)
    add_ladle(ch, rig)
    add_napkin(ch, rig)
    ch.info = {"title": "Pomp", "castShadow": False}
    return ch
