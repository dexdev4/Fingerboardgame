# The Unlit Fallows: character bible for the first three characters

Conventions used throughout:

- **Space.** Metres, Y up, the character faces +Z and his left is +X. "His right" (-X) is the side the camera sees when he travels screen-right, so story features sit on the right.
- **Rest and bind.** The skeleton's rest is the shared T-pose with identity rotations, so clips and retargeting are unchanged. Each mesh is sculpted and bound in its own A-pose, and the inverse bind matrices come from that pose: arms 45 degrees out from hanging for Stook (he lives in both the dangle and the scarecrow cross), 35 for Pomp, 14 for Woolgather. Bone lengths do not depend on the pose. Heights are given in the T-pose rest unless a play posture is named.
- **Shoulders.** Cloth that crosses a shoulder is weighted from Spine2 at the top to Arm over its lower 60%. A hidden rigid ball sits under the cloth at every shoulder, on the Arm bone and centred on the joint, so any gap shows ball, not air.
- **Tiers.** Every costume piece has a tier. **A**: silhouette and play-size reads; gets triangles and contrast. **B**: close-ups, cutscenes and menus; low-contrast colour or shallow sculpt. **C**: lore only, not in the mesh.
- **Read scales.** Design read scale is **64 px/m** (Stook's 1.76 m at about 16% of a 720-line render, 113 px). Stress scale is **53 px/m** (the same framing at 620 lines). Everything that must read in play is sized at 64 px/m: at least 5 cm (3 px) for shapes, 8 cm (5 px) for accent colour patches, 3 cm (2 px) for glow.
- **Props** (Stook's bo staff and its irons, Pomp's ladle) are separate rigid meshes attached to sockets, not skinned bones.
- **Ground.** Every character has a `uGroundY` uniform. Hem, train and tail vertices (tagged by region) are clamped to at least `uGroundY + 5 mm` and pushed back along local -Z by the clamp depth, so they fold instead of sinking.
- **Names.** The originality review's searches found no game, film, book or character using Stook, Pompiliu Ciorbă or Woolgather. The title still needs a trademark and store search (section 1).

## 1. The world in a paragraph

**Working title: The Unlit Fallows (replaces Hollow Harvest).** "Hollow Harvest" is already taken several times over, mostly by horror games: an itch.io folk-horror survival game, a folk-horror tabletop one-shot, an RPG demo, and "A Hollow Harvest" (2023), an RPG Maker horror game about a hungry farm village, which is very close to our premise. RuneScape also runs a recurring Halloween hub called "Harvest Hollow". On top of that, "Hollow" on a dark 2D side-scroller invites comparison with Hollow Knight, which is on the brief's no-go list. "The Unlit Fallows" names the world and the goal (relight it) in the bible's own words, and it uses neither "Hollow" nor "Harvest". The originality review found no game, film or book with that title. "Stook" is the fallback for a short logo. Before committing, run a USPTO and EUIPO search (classes 9, 28 and 41) and a Steam, itch.io, Google Play and App Store search. Keep "Wick" out of every title and marketing line. (Everything a player or a reader sees says The Unlit Fallows; only the models' internal extras key `hollowHarvest` and the `hh-` prefixes in the code keep the old name.)

The Fallows is a farming valley where the harvest failed and then failed again. As the fields emptied, the lamps went out one window at a time, and the things the valley calls the Afters (what comes after the birds) moved into the dark between them. Nobody here throws anything away: coats are let out with whatever cloth is to hand, jaws are tied back on with baling twine, and every repair is done by hand and a little crooked. Three of the valley's leftovers set out to relight it. One is a dead lamplighter who was hung up as a scarecrow and cannot eat. One is a castle cook who inherited half a vampire's curse and must not feed. One is a shepherd who became the wolf and must never go hungry. It is a story about a hungry valley told with good manners, and the frightening moments are the ones where the manners stop.

## 2. Style rules

1. **Stick, ball, bell.** Each character owns one primitive and one lean. Stook is a vertical stick with holes in it, hanging forward from the nape. Pomp is a shut round ball that leans back and trails a curled root. Woolgather is a sagging bell of cloth with a wolf's head thrust out of the top. A new character picks an unused primitive before any detail.
2. **Big head or small head, never a normal one.** Heads are 1/3.4 (Pomp), 1/5.5 (Stook) and 1/6.9 (Woolgather) of crown height. Hats, hands and feet are heavy and limbs are pinched. Nothing structural is under 2 cm thick and nothing sculpted is under 4 mm. Nothing that must read in play is under 5 cm, and no glow that must read is under 3 cm.
3. **Nothing fits.** Every garment is inherited, outgrown or made for someone else: too short (Stook), too long (Pomp), too tight (Woolgather). Fit is how the world tells backstory.
4. **Hand-made and crooked, with the story on the right.** Every long form has a 4-8 degree kink or lean. Left and right never match, and characters turn by rotating, never by mirroring. Scars, pockets, knots, bells and wilted corners go on the camera side (his right). Only the deliberately lesser features go on the left: the smaller eye, a notched ear.
5. **Eyes are the strongest contrast on the face.** They always come as a mismatched pair: the right one bigger, the left about 20% smaller and set lower, each with a pinprick pupil or pip. Stook's and Woolgather's are lights in dark holes or rings. Pomp's are pale glass in raw red lids, and they light only when he is thirsty. There are no skin eyelids: a blink is a light guttering, or a bone-driven brow or lid coming down. Every eye must show in pure profile, so pips sit no more than 1 cm behind the socket rim and domes stand proud.
6. **One hinge opens too far.** Every face is a fixed, worried, polite sculpt with one hidden hinge that opens 65-70 degrees, and the head always tips back before it does. There are no sculpted smiles and no stitched mouths, and light never pours out of a mouth or eye socket.
7. **Stitches mean repair.** They are fat (6 mm thread, 3 cm crosses or 6 x 20 mm dashes) and appear only on seams, patches and cracked bone. Never on a mouth and never as a face. They are painted (pattern or vertex colour) unless a table marks them tier A.
8. **A bold stripe, a bold curl, or none.** The valley's only stripe is Valley ticking (oatmeal with unequal slate-indigo stripes) at a 16 cm repeat. It is never black and white and never runs down a thin limb. Each character has one silhouette-scale curl, placed away from any known design: Stook's hat-brim scroll, Pomp's red-lined train curl (and his wilted collar scroll), and Woolgather's spiralled hood point. Small spirals (Stook's hat coil, Pomp's ladle finial, Woolgather's belly darn) are extras and never part of the outline.
9. **Three dark hues, a pale stack, one light.** Large dark areas are desaturated mid-darks separated by hue: moss-teal (Stook), warm charcoal (Pomp) and grey-umber (Woolgather). None is violet or blue, so all three part from a blue-purple night. No large surface is darker than #1B or lighter than #E6, and near-black is only for holes and lacquer. Pale shapes stack down the front edge of each figure. Only Stook puts near-white bone next to near-black holes with the hottest light; the supports' pale areas sit one value step lower.
10. **Materials say what is alive.** Matte body is the default. Gloss is for wet or polished things: eyes, noses, tongues, boot-polish hair, lacquer. Metal is always tarnished, with verdigris in the creases. Glow is for the one live thing in each character and is tied to game state: Stook's flame (health), Pomp's pupils and gem (thirst; dark at rest) and Woolgather's eyes (hunger and mood). Glow states change colour and size, never intensity above 1.0, because there is no bloom.
11. **Creepy is quiet, and always on.** Horror comes from stillness and absence: he does not breathe, the bells stop, the light goes out, the mouth opens too far. Each character's scare is the moment his usual noise stops. Each also carries one uncanny cue that never switches off: Stook never breathes, Pomp casts no shadow and has no reflection, and Woolgather's shadow is a wolf standing upright. No gore; red is beetroot; the worst things are implied.
12. **Never.** A pinstripe suit or bat bow tie; a smooth jawless ball skull or stitched grin; button eyes; a sack worn over a face; a pumpkin or carved-lantern head, or light pouring from a skull's eyes and mouth; a burning straw man; top hats, monocles, umbrellas, canes, or the silhouette of a scythe; black-and-white stripes; horned white masks; hooded figures with cone heads; ink outlines; a lantern carried lit while travelling.

## 3. The characters

### 3.1 Stook (hero)

- **Name:** Stook. A stook is a stand of sheaves left in a cut field. It is what the children called the scarecrow, and he has forgotten his own name. The candle in his chest is called the Hearth-end, because it holds the last hearth flame in the valley.
- **Role:** main character. The light, loose, fall-apart acrobat, and the one who carries the flame.
- **Pitch:** the valley's dead lamplighter, hung up as its scarecrow, who climbed down with the last hearth flame burning in his ribs to relight a country that has gone dark.
- **Personality:** Gentle, dutiful and still afraid of the dark, which is why he took the job of carrying the light. He never speaks: he clacks his jaw, chatters his teeth and tips his hat, to gravestones and to things that are trying to kill him. When he stands still his arms drift up into the scarecrow pose out of forty-one years of habit, and he is embarrassed every time. He thinks he was a failed scarecrow because the valley emptied on his watch, and he is only frightening when he is frightened.
- **Backstory:** In life he was the valley's lamplighter. When he died on his round, the valley followed its old rule (a straw man only frightens birds; to frighten what comes after the birds, the field needs a real one) and hung him on the last field instead of burying him: wired together, dressed in the scarecrow's coat, packed with straw, his own lamp-pole tied up his back for a post, and the last hearth flame set on a candle in his ribs so the dark would think somebody was home. For wages, one family a year sewed a patch on his coat; there are forty-one, and the last is a child's red mitten sewn on as a pocket. The forty-second never came, and the night the last window went dark he snapped the pole off at the ground, climbed down, and found he could not remember his own name.
- **His arc (the game's main one):** each district he relights sews one piece of the forty-second patch onto his right sleeve, and his name comes back letter by letter from lamp tags found along the way. The last piece of the patch carries the name. The team should know it now: Abel Glim. The player learns it only at the end.

#### Measurements

| Measure | Value (m) |
|---|---|
| Total height | 1.76 skull crown; 1.82 hat top; 1.90 tip of the slung bo staff (over his right shoulder). In the play slouch the crown drops to about 1.68 and the hat top to 1.74 |
| Hips bone / hip joints | 0.93 / 0.91; joints 0.15 apart |
| Spine chain | Spine 1.00, Spine1 1.10, Spine2 1.21, Neck 1.36, Head joint (0, 1.555, +0.05) at the skull base |
| Head | 0.32 tall (chin 1.44 to crown 1.76), 0.23 wide at the cheekbones, 0.27 deep; 5.5 heads tall |
| Neck | 0.20 long (0.195 up, 0.05 forward); four 4.5 cm beads with 5 mm gaps (18 + 1.5 = 19.5 cm) |
| Shoulder width | 0.40 joint to joint, at (±0.20, 1.32, -0.04), set back so the coat-hanger shoulders sit behind the chest. 0.48 over the padded coat; 0.54 across the yoke stubs |
| Upper arm / forearm / hand | 0.31 / 0.32 / 0.21. Span 0.40 + 2 x 0.84 = 2.08 (wider than he is tall). Hanging fingertips at 1.32 - 0.84 = 0.48, just below the knee |
| Thigh / shin | 0.41 / 0.41. Knee 0.50, ankle 0.09 |
| Foot | Boot 0.30 long x 0.12 wide x 0.16 tall; Foot to ToeBase 0.16 |
| Chest | Ribcage radii 0.125 (x) x 0.12 (y) x 0.095 (z), centred (0, 1.22, +0.02), spanning y 1.10 to 1.34; keel sternum at z +0.11 |
| Belly | None. 0.12 of bare lumbar spine (y 0.98 to 1.10) with daylight in front of it |
| Bone thickness | Fused forearm: one flattened bone 5.0 x 2.5 cm with a 4 mm groove where the two bones would part. Fused shin: 5.5 x 3.0 cm with a groove. Other shafts at least 4 cm; knobs 7-8 cm |
| Posture | Hung by the nape: Spine2 pitched 18 degrees forward, Neck 20 forward, Head 30 back (the face looks 8 degrees down, nearly level, and the head joint ends 0.21 in front of the spine). Shoulders hitched up 3 cm, knees soft 15. Arms hang 10 degrees behind vertical, trailing like empty sleeves, with the hands at the knees |

#### Head and face

- **Shape:** a real skull restyled from the repo's anatomical sculpt. Front-on it is a coffin lid: 0.19 at the temples, widest (0.23) at low-set cheekbones, 0.17 at the jaw angles, and a blunt square chin 0.07 wide. The crown leans 5 degrees to his right. In profile the cranium stretches back, a brow ledge at y 1.64 overhangs the sockets by 2 cm, and the mid-face is short and flat.
- **Sockets:** lined #0E0B0A, both slanted outer-corner-down 12 degrees (a permanent worried look), canted 22 degrees outward, with the outer orbital rim cut back 2 cm so the camera can see in from the side. The right is a 7.4 cm circle (top at y 1.62). The left is a 6.0 x 5.2 cm teardrop set 1.2 cm lower. They are 4.5 cm deep behind the pips.
- **Eyes (pips):** a small vertical teardrop flame floating no more than 1.0 cm behind each socket rim: 4.0 x 2.6 cm on the right and 3.2 x 2.1 cm on the left. Each is pale candle-gold #FFE9B8 with a pilot-blue root #6FD3FF over its lowest quarter. They flicker on their own. For fear, hiding or hurt they gutter down to a dull red coal (#7A2A18, scale 0.5); they never wink out cleanly. Being shaped like their own flames, they read from any side.
- **Nose:** one keyhole cavity 2.4 x 4.2 cm, round above and flared below, with a sliver of septum leaning right.
- **Mouth:** his own jaw, truly hinged, never a smile. An upper row of eight blocky teeth 1.4 x 1.8 cm with 4 mm grooves. The upper-right canine is missing, and the gap is plugged with a kernel of seed corn that a child put there; it is a colour tint (#D9982B), not a separate sculpt. A lower row of seven, with the two outer teeth taller so they overlap the upper edge. The closed mouth line is flat with down-turned corners. The mouth lining is black and nothing inside it ever glows.
- **Jaw:** his own, cracked at the left hinge. It is tied on with 6 mm twine through a drilled hole at each jaw angle, finished in a 3.5 cm bow under each cheekbone, and hangs 4 degrees open and 4 degrees askew. The hinge is at (0, 1.565, +0.10).
- **Ears and hair:** none. The straw and the hat frame the skull.
- **Damage and repairs (camera side):** a 3 cm chip knocked out of the right cheekbone, and a jagged crack from above the right socket over the crown, laced shut with five twine X-stitches (tier B, shallow sculpt). Soot staining (#8E8468) under the brow ledge, round the nose and on the upper teeth, where forty-one years of candle smoke rose through him.
- **Fixed expression:** an anxious man being polite. The hat brim is his eyebrows.
- **Jaw bone:** trembles at rest, chatters when he is scared, clacks shut on every heel strike and landing, and drops 70 degrees onto a black, silent mouth in Strike a Light. Any opening past 40 degrees needs the head at least 30 degrees back from the neck first, or the chin swings through the neck beads.

#### Costume and body, inner to outer

| # | Piece | Shape | Colour | Pattern | Slot | Bones | Tier |
|---|---|---|---|---|---|---|---|
| 1 | Bare bone | Every piece rigid and 1.6-2x real thickness. Neck: four 4.5 cm beads. Ribcage 0.25 x 0.24 x 0.19 with six rib hoops a side (2 cm thick, 2.2 cm gaps) and a keel sternum. Four lumbar beads 5 cm wide, overlapped 30%. A simplified pelvis 0.20 wide. Fused forearms and shins as measured. Knee knobs 8 cm, elbow knobs 7 cm. Hands: a block palm 8.5 cm wide, four 2 cm fingers with 2.4 cm ball knuckles, and a thumb. The right hand is curled in a C-hook round a 4.5 cm channel that fits the staff; the left is half-fanned. Thigh and upper-arm bones are hidden and not modelled | #DED4B8 (stain #8E8468) | none | body | Head, Jaw, Neck, Spine2 (ribs), Spine and Spine1 (lumbar), Hips, ForeArm, Hand, Leg | A |
| 2 | Sockets, nose, mouth lining, pips | As described under Head and face | #0E0B0A; pips #FFE9B8 with #6FD3FF roots | none | body; pips glow | Head, Jaw; EyeL, EyeR | A |
| 3 | The Hearth-end | A fat tallow candle stub 5 cm across and 5 cm tall in a rusty tin cup, wired to the back of the sternum: cup base at (0, 1.12, +0.055), wax top at 1.17. The flame is a teardrop 10 cm tall x 6 cm wide (y 1.17 to 1.27): a pilot-blue root over its lowest third under a near-white body. The top 1 cm of wax is glow so it looks lit from inside. In profile it shows through the rib gaps as bars of light | wax #E8DCAE (lit top #F5E6BE); cup #7A553A; flame #FFF3D6, root #6FD3FF | none | cup metal; flame and wax top glow; wax body | Spine2; flame on Flame | A |
| 4 | Straw | 28 clumps, about 110 spikes. Each clump is a fan of 3-5 tapered spikes (round cones of about 20 triangles, tips at least 5 mm) on a 3-4 cm base, 10-16 cm long. Placed where they break the outline: 3 from each sleeve bell, 2 from each boot top, 6 hanging from the back and sides of the hat band, 2 bristling from the lower and rear edges of each coat window and 1 from the back hole (framing the light, never across it), 4 in the neck ruff, and 3 in the nest. The nest itself is one noise-displaced lump filling the lower ribcage round the cup | #C9A44C (depths #86651F; scorched #4A3A22) | straw | body | Spine2 (nest, ruff, back-hole clump), CoatL and CoatR (window clumps), Arm, Foot, Hat | A |
| 5 | Sacking breeches | Cut-offs of plain oat sacking. A waist hoop 0.26 x 0.22 at y 0.98, standing 3 cm clear of the pelvis all round. Each leg is a baggy tube 0.16 across, slant-cut so no cloth crosses the knee fold: the front flap reaches y 0.46 over the kneecap, and the back is cut up to y 0.55. Ragged hem with a dark shadow band. The top 15 cm of each tube is weighted as a gradient from Hips (at the hoop) to UpLeg. A hidden rigid "bloomer" ball (r 0.085) sits on each UpLeg at the hip joint, inside the cloth, so the seat never opens to the sky. Valley ticking appears only as a 12 x 14 cm patch on the right knee flap, stripes horizontal | #A39066; patch #BFAF8A / #4E5A74 | burlap; patch ticking (new), planar | body | Hips (hoop), Hips to UpLeg (tubes) | A |
| 6 | Rope braces, belt and the staff's sling | Two braces of 2 cm baling rope run from the waist hoop over the collarbones and cross at the back; they are the only things that cross the open waist. The belt is knotted on the right hip with a 0.20 frayed tail. The bo staff's sling is two thinner hemp loops and no strap across the chest: the lower loop is tied into the belt behind his left hip and goes round the shaft 0.48 up from its foot; the slack upper loop comes out of the coat's back hole from where the braces cross and goes round the shaft 1.0 up, where the slung staff pivots | #A08C5F | rope | body | Braces weighted between Hips and Spine2; belt on Hips; the sling's lower loop from Hips (the knot) to Spine2 (the shaft), the upper loop on Spine2 | A |
| 7 | Hobnail boots | Cracked farm boots with bulbous toe caps, 3 cm soles, twine laces and a pale mud tide-line. The upper and the toe cap are on Foot. On the right boot the front of the sole has come away: that loose sole is on ToeBase, sculpted 5 degrees open, so it flaps open through the swing and slaps shut on heel strike, showing straw and three toe bones. No cloth touches the boots, so they can pop off with the feet | #2B211C (mud #4B3F30) | none | body; hobnails and eyelets metal (#6F6A5E) | Foot, ToeBase | A |
| 8 | The Wages Coat | A cropped chore coat cut for a broad man. The shell is 1 cm thick with 1.2 cm clearance over the ribs, and the shoulders are padded to 0.48 wide with their tops at y 1.40, over a hidden shoulder ball (r 0.06) on each Arm. The collar is turned up on the right only. One wooden toggle at the throat. Open 0.10 at the chest and 0.16 at the hem. Ragged zigzag hem at y 1.13 in front (the lowest rib hoop shows below it) and 1.07 behind. **Pecked windows:** a crow-pecked hole in the front quarter of each side, 10 x 13 cm, at x ±0.13, y 1.14 to 1.27, z +0.02 to +0.12, forward of the hanging arm, showing three ribs and the flame. A third hole, 9 x 9 cm, between the shoulder blades at (0, 1.24, -0.12) for three-quarter rear views. Sleeves are bell tubes with a 5.0 cm radius at the top flaring to 8.5 cm, slant-cut 2 cm above the elbow crease inside and 7 cm past the elbow point outside. About ten large patches show (patchwork cells 12-20 cm). The upper right sleeve carries the six piece-slots of the forty-second patch: 5 cm bands round the sleeve, hidden until earned (see Patchwork). Inside faces and the lining near the candle take the flame tint | upper #5E6E6A, lower #4A6A58 (blend at y 1.24 to 1.30) | patchwork (new) over wool | body | Spine2 (torso); front panels on CoatL and CoatR, with the top 6 cm graded back to Spine2; rear flap on CoatHem; sleeves Spine2 to Arm (lower 60% on Arm) | A |
| 9 | Yoke stubs | The scarecrow's crossbar, 4 cm square, still sewn in behind the shoulder blades. Its snapped, splintered ends poke 3 cm through holes in the coat shoulders: coat-hanger shoulders | #6B6257 | none (sculpted grain grooves) | body | Spine2 | A |
| 10 | Red mitten pocket | A child's wool mitten 8 x 11 cm sewn crookedly on the right breast's front quarter at about (-0.10, 1.27 to 1.38, +0.03 to +0.11), just above the right window and in front of the hanging sleeve, thumb sticking up and forward. Too small for either hand, so he keeps seed corn in it | #A63A2A | wool | body | CoatR | A |
| 11 | The Kind Face | The flour sack that covered his skull on the post, torn open and worn as a ragged collar 0.36 across, hiding the base of the neck. One child-painted eye survives on its right side, 6 cm across: a flaking oatmeal disc with a slate-indigo ring and a two-turn spiral iris, staring sideways at the camera. Never worn over the face | #9A8660 (eye #BFAF8A / #4E5A74) | burlap | body | Spine2 | B |
| 12 | Wrist ropes, jaw ties | A rope bracelet with a 6 cm frayed end on each wrist, where he was tied to the crossbar, and the twine bows at the jaw | #A08C5F | rope | body | ForeArm; Jaw | B |
| 13 | Harvest hat | A wide, flat, coiled-straw hat. The coil is one uneven spiral ridge with a 4 cm pitch and 6 mm high, so it survives hard decimation; the straw pattern and occlusion carry the rest. The brim is 0.50 across and the band is seated at y 1.67, 3 cm above the brow ledge. The crown is an oval 0.21 x 0.29 inside and 0.14 high inside, with the top at 1.82, leaving 5 cm of headroom over the skull. The front of the brim sags 3 cm and rolls under into a fat scroll (2.5 cm radius): his silhouette curl. A rotted half-moon bite at the back. A 4 cm Valley ticking band holding one crow feather (0.14 long, raking up and back on his right). Worn level, so the brim reads as eyebrows | #C9A44C; band #BFAF8A / #4E5A74; feather #14161C | straw; band ticking (new), wrapped round the crown | body; feather gloss | Hat | A |
| - | Cut (tier C) | Matchsticks in the hat band, the sculpted seed-corn tooth (now a tint), the forty-one separate patches (now about ten visible ones, with the rest as lore) | | | | | C |

#### Props and companions

- **The bo staff:** his lamplighter's pole, once tied up his back as the scarecrow post, snapped off at the ground the night he climbed down, and now re-cut into a fighting staff. It is three separate rigid props: the staff, the tether and the irons. Straight ash 1.825 long and 4.4 cm thick (radius 0.022), with one gentle hand-cut bend bowing away from his back through the middle. Two Valley ticking grip bands (planar, so the stripes ring the shaft): the rear one centred 0.62 from the foot, where the right hand's C-hook channel closes, and the front one at 1.10 for the left hand. The foot is a turned wooden ferrule cap. At the head the lamplighter's fittings are kept at full size: a tin snuffer bell 6 cm across the mouth, seated mouth-down on the very tip over an iron ferrule (coaxial, no bracket arm, so the top never reads as a gallows); below it a small open iron J-hook, its shank strapped along the back of the shaft and one curl of about 200 degrees rolling back and down, its throat 0.15 below the tip and open toward the ground (never a closed ring); then a wick clamp holding an unlit cream wick, which lights only while he lights a lamp, and one bent nail with the 0.20 frayed tether rope (a plain cut end, never a loop), which the game swings as a pendulum. The hook, snuffer, clamp and nail are metal (#6F6A5E, verdigris #4F7A6B); the wood is #6B6257 body.
  - **Slung:** across his back on the sling (costume row 6), carried by Spine2: the foot behind his left hip, the head over his right shoulder with the tip at about 1.90, 43 degrees from vertical seen from behind. A stabiliser turns it about the upper sling loop (1.0 up the shaft) so it follows only 40% of the chest's pitch, and a cone spring lets it wobble at most 5 degrees, so a pitched run never swings the foot into his legs or the tip into his hat. It is how he carries it everywhere he is not fighting or hiding, the way a bo staff rides on a hero's back.
  - **Drawn:** held at guard in both hands across his front, the rear grip low by his right hip and the head forward and a little up, so the snuffer leads. He reaches over his right shoulder to draw it and slides it back into the sling to stow it.
  - **Planted:** for the hide (Stand Post) he drives the foot 8 cm into the ground 15 cm behind him, climbs onto the post and hangs his collar on the J-hook, and he is just a scarecrow on a stick. Dropping down, he pulls the staff out and slings it; leaping or bursting off, he lands with it in his hands. Dragged down, he leaves it standing in the ground and has to pull it out before he can fight.
  - **The irons:** a cold-iron shoe (#3C4048) that slips over the ferrule cap on the foot: a 0.12 cap ringed with six hobnails. Hidden until earned; with it on, the foot end lays the Unburied to rest in one blow.
- **Seed corn** in the mitten pocket, thrown to draw crows and small creatures.
- **The crows:** not a pet. They are on first-name terms with him but keep a wary distance, and they never land on him. He feeds them anyway.

#### Palette

| Name | Hex | Where |
|---|---|---|
| Old bone | #DED4B8 | Skull, ribs, spine, forearms, shins, hands. The lightest large value in the cast |
| Smoked bone | #8E8468 | Soot stain, knob occlusion tint |
| Socket black | #0E0B0A | Sockets, nose, mouth, the flapping boot sole |
| Stubble straw | #C9A44C | Hat and all straw (depths #86651F; smoulder lerps toward #4A3A22) |
| Moss-teal coat | #5E6E6A / #4A6A58 | Coat: faded upper and moss lower |
| Patch tints | #A88A3C, #5C6144, #23252A, #9A8660 | Mustard, moss, funeral black and burlap patches |
| Oat sacking | #A39066 | Breeches |
| Valley ticking | #BFAF8A / #4E5A74 | Knee patch, hat band, the staff's grip bands, painted eye |
| Hemp | #A08C5F | Braces, belt, the staff's sling, wrist ropes, jaw ties, lacing |
| Weathered ash | #6B6257 | The bo staff, yoke stubs, toggle |
| Boot soot | #2B211C | Boots (mud #4B3F30) |
| Old tin | #6F6A5E | Metal: hobnails, the staff's fittings (candle cup rust #7A553A, verdigris #4F7A6B). The irons are colder, #3C4048 |
| Mitten red (accent 2) | #A63A2A | The mitten pocket only |
| Hearth-end (accent 1) | #FFF3D6 over #6FD3FF | Glow: flame body over its pilot-blue root, pips #FFE9B8, guttered coal #7A2A18. Bounce tint #F2DFB0 on nearby bone. No world light uses this pair, so it is his locator |

#### Extra bones (8)

| Bone | Parent | Moves | How |
|---|---|---|---|
| Jaw | Head (hinge at (0, 1.565, +0.10)) | Lower jaw, lower teeth, twine bows | Rests 4 degrees open. Chatters 3 degrees at about 12 Hz when scared, clacks on heel strikes and landings, and opens 70 degrees in Strike a Light, always after the head is at least 30 degrees back |
| EyeL | Head | Left pip | Translates up to 1.0 cm in the socket plane for gaze. Scale 0.4 for fear, 1.4 for surprise, a small flicker always. Colour comes from `uPipL` (lit to coal) |
| EyeR | Head | Right pip | Same, independent, so he can gutter one eye at a time (`uPipR`) |
| Hat | Head (pivot at the band centre, (0, 1.67, +0.04)) | Whole hat and its straw clumps | Pitch ±12 degrees as eyebrows. Lifts up to 8 cm on jumps and lands a beat late. The landing slam is a 4 cm drop plus 12 degrees of pitch, which brings the brim at the face to about 1.60, over the 1.62 socket tops. Counter-rotates so it stays still while the skull spins under it |
| Flame | Spine2 (pivot at the wick top, (0, 1.17, +0.055)) | The Hearth-end flame | Flickers at about 7 Hz, leans away from travel, stretches 1.6x when running (inside the cage, bars of light between the ribs). Uniform scale is health. Pinches to a pilot-blue bead (scale 0.25) in Stand Post and grows as the charge builds; 2.5x in Strike a Light |
| CoatHem | Spine2 (hinge along the rear hem) | Rear coat flap 0.30 x 0.10 | Flips up when falling and kicks on landings and turns, at most 45 degrees, so it clears the slung staff |
| CoatL | Spine2 (vertical hinge at the left side seam, x +0.15) | Left front panel | Swings open up to 70 degrees in Strike a Light; flaps 5-15 degrees in the run and jump |
| CoatR | Spine2 (vertical hinge at the right side seam, x -0.15) | Right front panel, with the mitten and the right window | Same. On the camera side, it is the panel that swings out and uncovers the lit cage |

#### Animation personality

- **Idle:** slouched as if still hooked by the nape and not breathing, so only the flame and the drifting pips move. Every 8 seconds or so his arms float up into the crossbar pose, one pip slides over to look, and he lowers them and smooths his collar.
- **Walk:** a stork walk. The chest glides level while high knees (hip flexion capped at 60 degrees) and heavy boots paddle underneath a beat late. The arms trail and swing only behind vertical, never forward, like empty sleeves on a washing line, which keeps the front window clear. The head pecks like a wading bird, the jaw clacks on each heel strike, and the right sole flaps through the swing and slaps shut.
- **Run:** pitched 35 degrees forward with the legs wheeling (hip flexion to 75 degrees; the bloomer balls fill the seat), one hand clapping the hat on and the other arm trailing. The flame is stretched behind in the cage, the coat panels flap, the slung staff rides steady across his back (the sling takes out most of the run's pitch), and he sheds chaff. The arms pump in the chest's frame and never snap from one pose to the next: no bone of an arm turns more than 15 degrees in a frame (8 about its own axis) in any clip or blend, except the few deliberate snaps (the jump's push, the hurt's jolt).
- **Jump:** folds like a deckchair, snaps to the full scarecrow cross at the apex with the hat floating 8 cm off the skull, and lands as a concertina: joints close from feet to skull, the jaw clacks, and the hat slams down over the sockets.
- **Hurt:** the skull pops 12 cm off the neck and spins once under a hat that stays still. The flame gutters to 30%, both pips drop to coals, straw puffs out, and he rattles back together. At zero he drops into a heap under the hat and relights at the last lamp.
- **Sneak:** knees bent and the body low, he cups the left mitten round the flame in his chest so only a sliver of light shows; slower, quieter, and harder to see.
- **Guard and the string:** drawn, the staff sits low across him in both hands. Jab (the foot end, quick), Sweep (a low arc at the shins) and Crook (the hook end overhead, slow and heavy, enough to knock a foe down). A parry turns the staff crosswise against the blow; a dodge is a quick hop away with the staff kept close.
- **Signature, Stand Post into Strike a Light:** he reaches over his shoulder for the staff, drives it into the ground behind him, climbs up and hangs his collar on its hook (1.45 s from the first reach to hanging still), then settles into the scarecrow hold: arms out about 86 degrees and nearly straight (elbows 8 degrees), wrists hanging 40 degrees, a 6-degree shrug, the head lolled forward and to the side, toes pointed down, and the whole body swaying ±1.5 degrees on a 6-second breath he does not take. Both pips gutter to coals and the flame pinches to a blue bead that slowly swells. On release the head snaps up and back and the jaw drops 70 degrees onto a black, silent mouth, with the pips still dark. Both coat panels fly open and white light bursts from the chest through the ribs, the windows and the open coat, throwing long rib-bar shadows across the ground ahead: a cage of light under a dark skull. Afterwards he pushes his jaw shut with the heel of his hand, and the pips relight one at a time. Getting down without the burst, he drops or leaps from the post and the staff comes back to the sling.
- **Hurt and death:** small hits are a flinch and a stagger with straw puffing out; a heavy one knocks him down on his side or front, never flat on his back. At zero he folds into a heap under his hat and the light goes out; the lamp takes him back and he relights there.

#### Abilities

1. **The Hearth-end.** The candle is his health bar and his light radius. He lights dead street lamps (checkpoints and safe zones) by dipping the staff's wick into his own chest; that is the only time the staff's tip is lit. Wind and rain threaten the flame, and holding a button cups a hand round it and slows him. Fire makes his straw smoulder: ember specks and smoke at the straw tips, and a lerp toward the scorched colour. He never burns.
2. **Stand Post and Strike a Light.** He plants the bo staff, climbs on and hangs from its hook, and he is a field scarecrow that sight-hunting enemies walk past, as long as none of them watched him climb up. Breaking the pose releases Strike a Light: a forward burst of white light that blinds and scatters light-hunting enemies and drives back shade creatures. It charges the longer he stood, shown by the size of the blue bead in his chest. It is a light, not a fear effect.
3. **The bo staff.** A three-hit string (Jab, Sweep, Crook) with about 1.3 m reach, a parry, a short dodge, and a pin on a foe that is down. The irons turn its foot end into a one-blow weapon against the Unburied. Later: a vault worth 1.5x a normal jump, the J-hook for ledges, rings and washing-line zip slides, and the snuffer, which puts out the Afters' corpse-violet ghost-fires.

#### Must not look like

- **Jack Skellington, including his scarecrow entrance:** Stook is 5.5 heads tall with a big coffin-lid skull, a tied-on hinged jaw with blocky teeth and no smile. He wears a cropped moss-teal coat, oat sacking breeches and a flat straw hat. No suit, tails, pinstripe, striped legs, tie or pumpkin. He never burns, and no light ever comes out of his eyes or mouth. He is rustic and anxious, never suave.
- **Ghost Rider and every flaming skull:** the head stays dark; the light lives only in the chest.
- **Fiddlesticks:** crows never land on him, and his payoff is a burst of light, not a fear cone. No ability is named in the fright or terrify family.
- **The Grim Reaper:** the staff ends in a snuffer bell with a small J-hook curling back and down, slung, its head rides over his shoulder and well clear of his hat, and he has no hood and no blade.
- **Sir Daniel Fortesque:** his own jaw (cracked, not replaced), both eyes, farm clothes, and no armour, sword or shield.
- **Sans:** the pips are vertical teardrop flames that gutter to coals, not round dots that vanish; no hoodie and no grin.
- **The Oz Scarecrow, Worzel Gummidge, Batman's Scarecrow, Pumpkin Jack:** no cone hat, painted cloth face, sack mask, noose, scythe or gourd.
- **Over the Garden Wall, Thresh:** the flame is a candle inside his own chest, never a carried lantern and never a captive soul, and the staff's tip is never lit while he travels.
- **Wick (2016):** the candle is the Hearth-end; "Wick" appears in no title or store copy.
- **Papyrus, Brook, Manny Calavera:** no scarf, afro, top hat or calaca styling; anatomical sockets and nose.

#### Build notes

- About 28.4k triangles: skull, jaw and teeth 5k; ribs, spine, pelvis, candle and nest 4.5k; coat, sleeves, sack collar and pocket 4.5k; breeches and ropes 2k; arms and hands 3k; legs and boots 3k; hat 2k; straw clumps 2.5k; the bo staff 1.4k, its sling 0.3k and the irons 0.2k (hidden until earned, so about 28.1k drawn). Cull bone triangles hidden under the coat and breeches.
- The glow slot casts no light. One `uFlame` uniform drives the flame's colour, the wax top and a bounce tint toward #F2DFB0 on every vertex within 0.30 m of the wick (rest-pose distance, squared falloff), so the sternum, the lowest rib hoop below the hem, the coat lining and the underside of the jaw catch the light even when the flame is hidden.
- Strike a Light's rib-bar shadows are a ground decal (an additive quad with a baked rib-bar gradient, projected forward from the chest), not a real-time light.
- **Acceptance test:** the flame or its lit cage shows at least one warm pixel in at least 80% of walk-cycle frames in pure profile at 64 px/m.
- The skull pop and the jump's opened joints need translation tracks on non-root bones.
- Shared clips need a per-character override on the right ToeBase: -20 degrees (plantarflexed) from toe-off to heel strike, 0 at foot-flat, and dorsiflexion clamped at 0, so that boot rolls on its toe tip.
- The paired-bone gaps are gone by default (fused bones). Keep the split version only for close-ups.

### 3.2 Pompiliu Ciorbă, Acting Count Dwindle, "Pomp" (support)

- **Name:** Pompiliu Ciorbă, Acting Count Dwindle. He insists on "Count", then at once "but Pomp, please". He is not a Dwindle by blood: he was the Dwindles' cook, and the suit made him the Acting Count.
- **Role:** support. Small and floaty; healer, utility and the party's last resort.
- **Pitch:** the castle cook, bitten in a hurry, drowning in a dead Count's Dracula suit that is patiently waiting for him to grow into it.
- **Personality:** He has the manners of a head waiter and is the most dangerous thing in the valley. He apologises before he hits anything and bows after, and waits at every threshold to be asked in. The suit takes in a notch every night, trying to make him fit, so he guards his roundness like a fortune: every waistcoat button he bursts is a small victory, and he keeps them in a mustard tin. His weight is his courage, never the joke; the jokes come from the suit, the manners and the soup.
- **Backstory:** He was the cook at Castle Dwindle. On the night of the last Harvest Supper the valley came up the hill with torches, and the last Count Dwindle, two metres of gaunt appetite with no heir and one minute left, turned to the nearest neck: the short round man carrying in the soup. The Count had to stoop so far that only one fang went in before the stake arrived, so Pompiliu inherited half a curse, an empty castle, sixteen disapproving portraits of the Counts who wore the suit before him, and the suit itself: whatever he wears to bed, he wakes buttoned into it. The dead keep the shape they died in unless they feed, and every feeding would make him a finger taller and a notch thinner until the suit fits and there is no cook left inside it, so he does not eat at all; he cooks beetroot soup for everyone else, files the second fang down each dusk with a nutmeg grater, and follows Stook because a skeleton is the one companion he is never hungry around.

#### Measurements

| Measure | Value (m) |
|---|---|
| Total height | 1.08 crown; 3.4 heads tall. The collar leans back and its top (1.06) stays below the crown. The ladle is carried under his chin: at rest its bowl tops out at about 0.73. At Full Height: crown about 1.75, erect collar about 1.8 |
| Hips bone / hip joints | 0.36 / 0.36; joints 0.22 apart |
| Spine chain | Spine 0.44, Spine1 0.55, Spine2 0.66, Neck 0.77, Head joint 0.80 |
| Head | 0.32 tall (chin fold 0.76 to crown 1.08), 0.40 wide at the jowls (0.32 at the temples), 0.36 deep |
| Neck | 0.03, not visible; the jowls rest on the wing collar. A hidden neck tube (r 0.10, 0.15 long) on Neck is tucked inside the head and slides out at Full Height |
| Shoulder width | 0.44 joint to joint, at (±0.22, 0.71, -0.04): outside the jowls and 0.13 above the belly surface. 0.50 over the coat. The cape yoke is 0.50 wide and sits behind z -0.10 |
| Upper arm / forearm / hand | 0.13 / 0.12 / 0.13 (the hand includes his own short fingers, 0.05). Span 0.44 + 2 x 0.38 = 1.20 |
| Thigh / shin | 0.15 / 0.14. Knee 0.21, ankle 0.07. The thighs live inside the belly; below the belly (0.20) there is only an accordion of trouser and a clog |
| Foot | Clog 0.19 long x 0.10 wide x 0.085 tall; Foot to ToeBase 0.10 |
| Belly | A round ball, deep rather than wide and widest at its middle: radii 0.26 (x) x 0.27 (y) x 0.33 (z), centred (0, 0.47, +0.07). It spans y 0.20 to 0.74, its front is at z +0.40, and its girth is 1.86. No separate chest: the top of the belly is a shelf at y 0.70 that reaches z +0.24 |
| Cape and collar | Cape cut for a 2.05 m man: 0.74 from the yoke to the floor, plus a 0.40 train ending in a red-lined curl 0.12 across. Collar: 0.34 slant height, leaning back 25 degrees, 0.46 wide at the base and flaring to 0.70 like a scallop shell, wrapping 140 degrees round the back of the head. Profile footprint about 1.15 long x 1.08 tall (measure it at the silhouette test) |
| Posture | Leaned back 8 degrees to counterweight the belly, chin up 10 (he looks up at everybody). Feet parallel, 5 degrees pigeon-toed. Arms rest 35 degrees out from hanging; the sleeve clears the belly and coat by 7 mm there and touches at 30. Hands held at the shelf like a waiter. His fingertips stop at least 0.2 short of meeting across the belly but reach his mouth (0.33 from the shoulder) with about 5 cm to spare. Arms stay in front of the body and at most 30 degrees above horizontal; the ladle's length supplies the overhead tap. Head yaw is limited to ±12 degrees and pitch to -5 (down) / +30 (up); bigger looks are whole-body turns plus the lid-brows |

#### Head and face

- **Shape:** a risen dumpling: a wide squashed ellipsoid with two heavy cheek bulges set lower than the eyes, sagging into jowls. No chin and no neck. The skin is uncooked-dough pale (#C6BFAD) with cold lilac-grey creases (#9A8A94). It is not green, and the cheeks are not rosy: the beet flush (#A6475C) is only on the nose tip, the ear tips and the eye rims.
- **Eyes:** two proud domes of gloss ivory (#EDE3C4), unlit while he is calm. The right is 8.6 cm across with its centre at y 0.94; the left is 7.2 cm with its centre at y 0.93. Both sit at x ±0.095, turned 28 degrees outward and standing 1.4 cm proud, so the near eye reads in pure profile. Each sits in a raw beet-pink lid rim 1 cm wide, like someone who has been up all night stirring; there are no dark rings and no bags. The pupils are 7 mm pinpricks set 1.8 cm above centre, fixed looking up. The pupils are tiny glow discs: black (#0B0A0E) at rest, and as thirst rises they turn thirst red (#E0343F) and widen up to 2.5x (`uThirst`).
- **Lid-brows:** each eye has a fleshy hood (a quarter-sphere shell 5 mm off the dome) with a boot-black brow painted along its top edge; the left brow is 6 mm higher because he paints them by touch. At rest they are lifted, inner ends raised 14 degrees: apologetic worry.
- **Nose:** a small upturned bat-snub pad 3.6 x 2.6 cm with two round nostril pits, flushed pink. The opposite of a beak.
- **Mouth:** a thin hand-wobbled line 0.20 wide at y 0.84, drooping at both ends into dimples; the lower lip pouts 8 mm. One real fang, the upper right canine, 5 cm long with a 2 cm base (#E6DDC4), always resting outside the lip over a dark lip shadow. On the other side, a flat filed stub 7 mm long.
- **Inside (hidden until the jaw passes 40 degrees):** one ring of 12 long pale teeth (cones at least 2.5 cm long) on the jaw rim round a black void (#2A0A12). Nothing else is shown.
- **Ears:** bat-leaf ears 8.5 cm long, cupped forward in front of the collar, with flushed tips. The left has a 1.5 cm notch where the Count's second fang missed.
- **Hair:** boot polish, not hair: a glossy black cap 4 mm thick with a razor widow's peak reaching to 1.5 cm above the brows, 1.2 cm off-centre toward his left, deep bays at the temples, sideburn points at the ear lobes, and one thumbprint smear on the forehead. He has no reflection, so everything on him sits slightly off-centre.
- **Fixed expression:** worried, looking up, with one long fang.
- **Jaw and lid bones:** the jaw gives speech (0-12 degrees) and the tureen-lid reveal (70 degrees, only after the head has risen 0.12 and tipped back 30). The two lid-brows give every expression the fixed face has: drowsy, a slow puppet blink, and a roll from worry to a flat glare.

#### Costume and body, inner to outer

| # | Piece | Shape | Colour | Pattern | Slot | Bones | Tier |
|---|---|---|---|---|---|---|---|
| 1 | Body | Head, ears and belly ball as measured. Skin shows only on the head, the ears and his own fingers | #C6BFAD (creases #9A8A94, flush #A6475C) | none | body | Head; jowls and lower lip on Jaw; belly on Spine to Spine2 with the front on Belly | A |
| 2 | Eyes, lid-brows, hair, fang, mouth | As described under Head and face. The fang, the stub and the ring of teeth are separate small pieces so decimation cannot eat them | eyes #EDE3C4; pupils glow from #0B0A0E; hair #0B0A0E; fang #E6DDC4; void #2A0A12 | none | eyes, hair and fang gloss; pupils glow; rest body | Head, LidBrow_L, LidBrow_R, Jaw | A |
| 3 | Wing collar, white tie, shirt front | A crisp wing collar under the jowls with its points turned down, and a plain white butterfly tie 10 x 5 cm (never bat-shaped). The starched shirt front shows only in the waistcoat's gape | #D0C9B8 | none | body | Spine2; shirt front on Belly | A |
| 4 | Trousers | A 1.1 m inseam on 0.29 of leg: each leg collapses into five stacked accordion folds (radius 8.5-9.5 cm) resting on the clog. The folds are weighted as a gradient from UpLeg to Leg to Foot, so they open by stretching when Full Height translates the joints apart | #3A3A38 | wool | body | UpLeg, Leg, Foot | A |
| 5 | Cook's clogs | The only clothes that are still his. Chunky wooden clogs in black gloss lacquer, so they read as evening shoes, worn through to pale wood at the toes and soles so every footfall shows on dark ground | lacquer #1B181C; worn #B59B72 | none | lacquer gloss; worn wood body | Foot, ToeBase | A |
| 6 | Waistcoat and trussing | A parchment evening waistcoat over the upper front of the belly, from the shelf (y 0.70) to a pointed hem at y 0.36. The top two brass dome buttons (3 cm) hold, with pull-creases radiating. Below them the fronts gape in a wedge, 2 cm at the chest to 14 cm at the equator, showing the white shirt, trussed shut like a Sunday roast with three X-crossings of 8 mm butcher's twine | #ADA387; twine #B49A6A | none; twine rope | body; buttons metal | Belly | A (buttons B) |
| 7 | Brâu | His own woven Transylvanian belt-sash, 7 cm wide, round the lower belly under the waistcoat point (centred at y 0.32), knotted on his right hip with two 10 cm fringed ends. Six raised cream lozenges 4 x 6 cm round the band | #A3122A (lozenges #D0C9B8) | none | body | Spine, front on Belly | A |
| 8 | Tailcoat | A warm-charcoal wool evening coat with velvet peak lapels. The fronts hang 0.30 apart like open shutters round the belly and will never meet. Upper sleeves are 4.5 cm in radius, with cuffs turned back three times to a 6.0 cm radius starting 3 cm below the elbow. The swallow-tails end at y 0.08, hidden under the cape. A folded dinner napkin with one neat round beet blot (no drips) peeks from the right breast pocket | coat #23211F; lapels #2E2B27; napkin #D0C9B8, blot #7A1F33 | wool; lapels velvet | body | Spine1, Spine2; Arm, ForeArm; tails on Hips | A (napkin B) |
| 9 | Hidden joint balls | A rigid ball under each shoulder (r 0.05) and each elbow (5 cm across), so cloth gaps show ball | as coat | none | body | Arm; ForeArm | hidden |
| 10 | Evening gloves | The Count's long ivory gloves. They were far too long, so he cut the fingers off for cooking and rolled the gauntlets back into fat cuffs at the wrist. His own short, plump dough fingers show, sculpted as three stiff separate fingers and a thumb. The right hand is closed round the ladle and the left is open. The right fingertips are stained beet pink | gloves #C9C1AC; fingers #C6BFAD, stain #7A1F33 | none | body | Hand | A |
| 11 | The Dwindle Seal | A tarnished brass ring 12 cm across made of twelve inward-pointing teeth closing on a domed cabochon 3 cm across. Deliberately not a star. It hangs on a short chain from his right lapel and rests against the upper right of the belly, centred at (-0.15, 0.58, +0.32) and facing about 50 degrees toward the camera side, so in profile it reads as a brass ring with a red point. The gem shows Restraint: dark garnet at full restraint, rising to thirst red | brass #9C7B34 (verdigris #4F7F6C); gem glow from #4A0E16 to #E0343F | none | metal; gem glow | Belly; chain graded from Spine2 to Belly | A |
| 12 | Opera cape | Cut for a 2.05 m man. A 12 mm double-sided sheet: a yoke 0.50 wide sliding down his back behind z -0.10, then back and side panels to the floor, kept behind the arms down to hip height, then a 0.40 train ending in a rolled curl that shows the red lining on the ground. The front edges are turned back 7 cm over the shoulders and down to the hem with the lining out, giving a red facing that outlines him in profile. Ragged zigzag hem whose lowest 0.30 is dust-faded. The top 0.35 m of the lining is tufted like a coffin lid (8 cm diamonds with real 3-4 mm dimples), and below that the tufting is painted as occlusion dots, because the cape is also his bed | outer #2B2A26 (dust #4A4840); lining #A3122A (creases #6E0C1F); facings #B8203A | outer wool with threadbare (new) toward the hem; lining velvet | body | Spine2 (yoke), CapeL, CapeR, Train | A |
| 13 | Scallop collar | One tall rounded collar, leaning back 25 degrees and flaring outward like a scallop shell: 0.46 wide at the base (y 0.76) and 0.70 at the top edge, with a slant height of 0.34. It wraps 140 degrees round the back of the head, so its top (1.06) sits below the crown and clearly behind the head. Three shallow scallops along the top edge. The inside is bright oxblood, and a 5 cm red facing rolls over the outer rim, so the collar reads as a red-edged fan from any side. His right top corner has wilted forward and rolled into a scroll | outside #2B2A26; inside and facing #B8203A | velvet | body | Collar | A |
| 14 | Cape chain | Two 3.5 cm brass rosettes at the collarbones with five chunky links between them, vanishing under the jowls | #9C7B34 | none | metal | Spine2 | B |
| - | Cut (tier C) | Spoon stays in the collar, hem debris, the tea-towel patch, the waistcoat pinstripe, the third hanging button, the sculpted mustard-tin bulge (the tin is lore and a rattle sound) | | | | | C |

#### Props and companions

- **The castle soup ladle:** tarnished silver, 0.50 long, carried bowl-up like a sceptre. The shaft is 2 cm across, the bowl is 0.11 across with a permanent beet-red glaze inside (gloss #7A1F33), and the base ends in a short one-and-a-half-turn spiral finial. It is gripped 5 cm above the finial, so nothing hangs below his fist. At rest the fist is at the shelf at about (-0.2, 0.62, +0.05), and the shaft slopes forward and out, so the bowl rides ahead of him with its top at least 3 cm under his chin (about 0.73): in profile no part of it crosses his face (held upright it stood level with his eyes and read as a lorgnette; tipped across his mouth it read as a pipe). When his fist comes up past his chin (jump, cheer, hurt, Full Height) he lowers it to his side. The grip is bound in a strip of Valley ticking so the silver never touches Woolgather when the ladle is passed to him. Rigid prop on the right-hand socket. Metal #8F9197. It never hooks anything; hooking belongs to Stook's staff.
- **The mustard tin of burst buttons:** lore and a rattle on every landing, not a sculpt.
- **The sixteen portraits** at the castle: not on the model. They are the dead Counts who wore the suit, not his ancestors, and he checks his dress against them from memory.

#### Palette

| Name | Hex | Where |
|---|---|---|
| Cape charcoal | #2B2A26 | Cape and collar outside (dust fade #4A4840). Warm, not violet, so he parts from the night |
| Coat soot | #23211F | Tailcoat (lapels #2E2B27) |
| Bright oxblood (accent 1) | #B8203A | Collar inside and facing, cape front facings, the train's curl |
| Oxblood | #A3122A | Cape lining, brâu (creases #6E0C1F) |
| Dough | #C6BFAD | Skin (creases #9A8A94) |
| Beet flush / beet stain | #A6475C / #7A1F33 | Nose tip, ear tips, eye rims; napkin blot, ladle glaze, fingertips |
| Gloss ivory | #EDE3C4 | Eyes (unlit) |
| Boot black | #0B0A0E | Polish hair and brows (gloss), pupils at rest |
| Linen white | #D0C9B8 | Wing collar, white tie, shirt front, napkin, brâu lozenges; gloves #C9C1AC |
| Tallow parchment | #ADA387 | Waistcoat: the big pale belly shape |
| Warm slate | #3A3A38 | Trouser folds |
| Clog wood | #B59B72 | Worn clog toes (lacquer #1B181C) |
| Tarnished brass / old silver | #9C7B34 / #8F9197 | Seal, buttons, chain (verdigris #4F7F6C); ladle |
| Thirst red (accent 2) | #E0343F | Glow: pupils and gem, dark at rest (#0B0A0E and #4A0E16), rising with thirst |

#### Extra bones (8)

| Bone | Parent | Moves | How |
|---|---|---|---|
| Jaw | Head (hinge at y 0.87, z -0.04) | Lower lip, jowl roll, ring of teeth | 0-12 degrees for speech. 70 for the feeding lunge, only after Head has translated up 0.12 and pitched back 30 |
| LidBrow_L | Head (pivot at the left dome's sphere centre, 3.9 cm behind the face plane) | Left hood and painted brow | Pitch to hood or blink; roll between worry and menace. Keeps a constant 5 mm off the dome |
| LidBrow_R | Head (pivot at the right dome's sphere centre, 5.9 cm behind the face plane) | Right hood and brow | Same, offset from the left for a lopsided puppet look |
| Belly | Spine | Belly front, waistcoat, shirt front, twine, brâu front, seal | Spring slosh at about 0.6 Hz that settles a beat late. Scale 0.72 (sucked in at Full Height) to 1.10 (landing squash), Y 0.9 in the Hurt. It is a leaf bone, so the scale does not propagate |
| Collar | Spine2 (pivot at its base, (0, 0.76, -0.12)) | Scallop collar | The wilted right scroll flops and he flicks it up. Claps 35 degrees forward to close over him in the Hurt. At Full Height it snaps erect and scales 1.4 along its height (a leaf bone) |
| CapeL | Spine2 (pivot at the left yoke corner) | Left half of the cape, yoke to floor | Spring lag. Yaws out 50-60 degrees on jumps to show the lining, flares in the glide, sweeps on turns |
| CapeR | Spine2 (pivot at the right yoke corner) | Right half of the cape | Same; on the camera side it is the panel that flashes the lining |
| Train | Hips (pivot at the back hem on the floor line) | The 0.40 train and its red curl | Lags and drags, curls tighter when he stops, streams in the glide, follows `uGroundY`. At platform edges it pitches down when the ground under its tip is more than 5 cm below `uGroundY` |

#### Animation personality

- **Idle:** rocks heel to heel with his hands at the shelf and the ladle sloped forward under his chin, the belly settling late. He dabs his mouth with the napkin from the pocket, glances at his pink fingertips and hides them, flicks the wilted collar scroll upright (it flops again), and forgets to blink for ten seconds.
- **Walk:** a quick, dainty shuffle: 0.16 m steps at 4.5 a second, feet parallel and slightly pigeon-toed, clogs going tok-tok-tok, the body dead level, the train hissing behind. He pauses at every threshold. Walking with the party (twice his pace) the suit carries him in the glide rather than the clogs going any faster.
- **Run:** his legs cannot do it, so after one two-footed kick the suit carries him. He floats bolt upright with no lean, clogs dangling toe-down 6 cm off the ground, cape panels flared to show the red lining and the train streaming, in sudden silence. He stops with a double tok and a belly overshoot, and the tin rattles.
- **Jump:** no crouch. He bobs up like a balloon while CapeL and CapeR yaw out into a bell that shows the lining. He hangs for half a second and parachutes down with one hand pressing his tie flat, and the train curl arrives late.
- **Hurt:** the turtle. His head sinks 4 cm, the belly squashes, the collar claps forward until only two pale eyes show over its red rim, and he rocks back 20 degrees on his heels and wobbles upright in three damped swings. He cannot be knocked over.
- **Signature, Full Height:** he tings the seal with the ladle, and the pupils and gem slide to red. The suit lifts him 0.55 until the cape at last hangs true with the train off the floor. The trouser bellows open, the belly sucks in, a neck slides out, the collar snaps erect and the brows roll to a flat glare. For one held beat a dark column about 1.8 m tall stands there. Then the head tips back like a tureen lid and he lunges 1.5 m. Afterwards he drops with a tok, hiccups, and looks at his clogs.

#### Abilities

1. **Ladle and soup.** A neat overhead tap with the bowl, long reach for his size, followed by a small bow. He lobs scalding beet soup in an arc that marks enemies. He scoops: keys out of wells, and projectiles out of the air, which he flings back as soup. He serves a ladle of soup to heal an ally; on Stook it runs straight out through the ribs and works anyway. He never hooks anything.
2. **The suit carries him.** He glides at the party's running pace and falls slowly under the cape, and Stook is light enough to hang from his ankles across a gap. He fits under 1.3 m openings. Rolled up in the cape like a cabbage roll, he is safe from dawn light and Woolgather can bowl him.
3. **Full Height.** A heavy single-target feeding lunge that heals him and scatters small enemies. It spends his Restraint, shown by the gem and his pupils. The price runs through the game: each feeding adds 1 cm of leg (as bone offsets, 0.52 to the thigh and 0.48 to the shin, never as scale) and shrinks the Belly bone by 1%. In play the drift is capped at +6 cm and -6%, so he stays clearly short and round (crown at most 1.14). The full Count appears only in the Full Height move and in an ending cutscene, and the ending can depend on how often players let him feed.

#### Must not look like

- **The Penguin of Batman Returns (the nearest risk):** a round, high ball, not a pear; lilac-grey creases, not green; raw pink lid rims, not dark rings or bags; one neat round blot on a napkin in a pocket, never drips or a stained chin; fingerless gloves with his own stiff fingers, not floppy flipper hands; a parallel-footed quick shuffle, not a toes-out waddle; a snub nose, not a beak; no top hat, monocle, umbrella or fur collar.
- **Count Duckula:** he is not of the vampire line (he was the cook), he does not live on a vegetable substitute (he fasts, and soup is what he cooks for others), and he has no butler or nanny.
- **The Mayor of Halloween Town:** the collar leans back and stays below the crown, the body is a ball, and the seal hangs off-centre from the right lapel with no ribbon on the belly.
- **Hotel Transylvania's Dracula:** the opposite build, and a cape that drags because it belongs to someone else.
- **Count von Count, Grandpa Munster:** no monocle, goatee, purple skin or counting gag; the suit visibly does not fit.
- **Count Orlok, Uncle Fester:** widow's peak, bat ears, a red-edged collar and a round body.
- **The Universal film medal:** the seal is a ring of teeth, not a starburst.

#### Build notes

- About 24k triangles: head 5.5k (the ring of teeth 0.4k); body, waistcoat, shirt and tie 4.5k; tailcoat, arms and gloves 3.5k; legs and clogs 2.5k; cape and collar 6k; seal, chain, ladle and small parts 2k.
- Cape and collar are 12 mm sheets. Decimate a mid-surface and offset both faces from it so both sides share topology, and colour each side by the sign of the rest normal against the mid-surface normal (not by position), so the dimples never flip a vertex to the wrong colour.
- Full Height uses translation tracks, not scale: Leg moves +0.285 along UpLeg's axis and Foot +0.266 along Leg's (0.15 and 0.14 x 1.9), and the root rises 0.55 (0.285 + 0.266 = 0.551). The neck tube slides out and Head translates up 0.12 before the jaw passes 30 degrees.
- The pupils and gem use `uThirst`. Keep emission at or below 1.0; there is no bloom.
- He casts no shadow (castShadow off) and is excluded from every reflection, puddle and mirror pass.
- He cannot share clips with the others: hips at 0.36 and arms that never hang straight need bespoke animation.

### 3.3 Old Woolgather (support)

- **Name:** Old Woolgather. The valley has forgotten his given name and so, mostly, has he. Pomp calls him "Mutton" when he thinks he is out of earshot.
- **Role:** support. The party's walking ledge, launch pad, battering ram and alarm bell.
- **Pitch:** a shepherd who woke up as the wolf and hung his lost flock's eleven bells on himself, so that nothing would ever again fail to hear him coming.
- **Personality:** Gentle, fastidious, permanently apologetic and permanently hungry: the largest thing in every room, trying to take up the least space. He apologises to doors he breaks and now and then says a shepherd's grace over a meal, or a fight. When he is anxious he counts his bells by name (Old Agnes, Dumpling, Pudding, Nettle, Soot, Clover, Burr, Mallow, Teasel, Bramble, Hob). When a bone is near, and Stook is made of them, he goes very still, stares, drools a little, then turns his back and counts the bells until it passes. The bells are a warning he wrote for everyone else, and he is gentle for exactly as long as you can hear them.
- **Backstory:** He kept twelve ewes on the hill fold above the Fallows, each with a name and a hand-folded brass bell he could tell apart in the dark. One lambing season he dragged a wolf off a ewe with his bare hands and took its bite in his right forearm; at the next full moon he woke in the fold with twelve collars, eleven bells and no sheep. He does not remember that night, so he hung the bells on himself, let his old frock out with whatever cloth he had, knitted mittens from the last of the fleece to cover his claws, and keeps himself fed, because a fed wolf is a polite wolf. He is looking for Thistle, the twelfth ewe, whose bell was never found.

#### Measurements

| Measure | Value (m) |
|---|---|
| Total height | 2.35 to the ear tips (the highest point); 2.06 crown; 1.93 hump top. In his posture: ears 2.29, crown 1.99, hump 1.96, so the hump always stays below the head. Reared on his toes for the Lull: crown about 2.17, ears about 2.40 |
| Hips bone / hip joints | 1.00 / 0.98; joints 0.36 apart |
| Spine chain | Spine 1.14, Spine1 1.34, Spine2 1.56, Neck (0, 1.82, +0.14), Head joint (0, 1.90, +0.26) |
| Head | 0.60 long from occiput to nose, 0.30 tall; cranium 0.28 wide x 0.26 tall. Eye centres at (±0.09, 1.97, +0.42); nose tip at (0, 1.84, +0.80). The head is 1/6.9 of his crown height: a small sad head on a huge body |
| Neck | 0.144 long (0.08 up, 0.12 forward), radius 0.14, buried in the fleece collar. The head is thrust forward of the chest |
| Shoulder width | 0.80 joint to joint at y 1.76, filled by a deltoid mass on each Shoulder bone; 1.04 over the sleeve stubs |
| Upper arm / forearm / hand | 0.46 / 0.46 / 0.28 (mitten). Span 0.80 + 2 x 1.20 = 3.20. Hanging 14 degrees out, the mittens reach 1.76 - 1.20 x cos 14 = 0.60, just above the knees |
| Thigh / shin | 0.45 / 0.41. Knee 0.53, ankle 0.12. Plantigrade, so shared cycles can retarget; the hock is only a sculpted tuft |
| Foot | Paw 0.36 long x 0.20 wide x 0.11 high; Foot to ToeBase 0.14 |
| Belly | Radii 0.38 (x) x 0.38 (y) x 0.42 (z), centred (0, 1.16, +0.12): front at z +0.54, bottom at y 0.78, girth 2.52. Deep rather than wide, so the arms clear it |
| Chest | Radii 0.32 x 0.28 x 0.28, centred (0, 1.56, +0.02). Rump at z -0.30 |
| Tail | 0.60 long, from (0, 0.98, -0.30), hanging 35 degrees below horizontal |
| Posture | Added by every clip: spine curled 9 degrees forward (3 per spine bone), neck 10 down, head 5 back up, so he peers from under his brow with the muzzle thrust forward. Arms 14 degrees out from hanging, elbows bent 15; knees soft; paws turned out 10; mitts clasped on the belly shelf under the bell |

#### Head and face

- **Shape:** a wolf's skull with sad soft parts. A domed cranium, then a clear 2.5 cm stop under the brow bar, then a straight nose bridge 0.36 long to the nose, sloping 14 degrees below horizontal in the bind and kinked 4 degrees to his right. The muzzle is 0.16 wide at the root and 0.11 at the nose. The droop lives only in the soft parts: the drip nose, the hanging upper lips and the dewlap rolls.
- **Nose:** an oversized drop-shaped wet nose, 8.5 cm wide x 7 cm tall, gloss #141217, overhanging the mouth by 3 cm like a drip about to fall.
- **Mouth closed:** an overbite and no chin. The lower jaw stops 4.5 cm short of the nose and melts into two stacked dewlap rolls. A portcullis of old-ivory upper teeth hangs outside the lower lip: six narrow cones a side, 1.5-4 cm long and 8 mm at the base, uneven, with one gap. The right upper canine is 5 cm and splays 15 degrees forward. It looks small and prim.
- **Mouth open:** the lip seam secretly runs another 0.22 back under the cheek ruffs to below the ear, and the jaw hinges there. At 65 degrees the whole head opens like a pedal bin: a maw of #2A0E14, a zigzag ridge of about ten lower teeth a side, and a slab tongue 0.30 long (#8E5560, gloss). The head always lifts at least 40 degrees before the jaw passes 30.
- **Eyes:** set forward like a wolf's, canted only 15 degrees outward. Each is a glowing dome standing 2 cm proud inside a 1 cm black lid ring (#0B0A0E), with a fixed 9 mm gloss-black pupil aimed slightly down and no whites. Right: a dome 8 cm across, set 1 cm higher: a full moon. Left: 6.4 cm, half covered by a drooping bald scarred lid (#6E6368): a waning crescent. The brow bar is notched over each eye's outer half, so in pure profile the near dome shows as a glowing crescent about 3.5 cm wide and 8 cm tall (about 2 x 5 px at 64 px/m). The glow is pale moon-lime #D9E86E.
- **Brow:** one curved bar of pale fur 0.30 wide and 5 cm thick across the top of both eyes, notched over each eye's outer half, with its outer ends trailing 6 cm tufts downward. Raised in the middle by default.
- **Cheeks:** mutton-chop ruffs, four flame tufts a side, 0.20 long, sweeping back and down over the jaw seam. The pun is intended.
- **Ears:** tall leaves 0.30 x 0.10 rising from the back corners of the cranium, upright at rest, swept back 15 degrees and splayed 10, mauve inside (#7D5C62). The left carries the flock's lug mark (two square notches, 2.5 cm, that he cut himself) and a kinked, flopped tip. Half-mast (splayed 25 degrees, pitched back 30) is an emotion only, never the rest pose.
- **Scruff:** four jagged spikes down the nape and the top of the hump, each a fan of three cones 12-20 cm long, pushed out through tears in the hood and raking back so they add no more than 3 cm of height, which keeps the outline behind the head below the crown. They break the robe's outline into a wolf's back.
- **Fixed expression:** mournful, worried, sorry in advance, on a skull that is unmistakably a wolf's.
- **Jaw, brow and ear bones:** the jaw mumbles and pants, and opens far too wide for the first time in an innocent idle yawn. The brow drops to hood the eyes into two pale slits. With the ears pinned and the brow down, the same sculpt reads as a predator without a vertex of the face changing.

#### Costume and body, inner to outer

| # | Piece | Shape | Colour | Pattern | Slot | Bones | Tier |
|---|---|---|---|---|---|---|---|
| 1 | Body and his own coat | Pear body on drumsticks. Upper arm thin (radius 6 cm); forearm a club (7 cm at the elbow, 11 cm at 70%, 8.5 cm at the wrist). Thigh radius 12 cm tapering to 7 cm; shin 5 cm with a hock tuft; paws with three fat toes. Fur is about 45 chunky sculpted cones: the four scruff spikes (12 cones), cheek ruffs, brow, three elbow spikes per arm, a throat tuft and thigh fringes. A tail of six overlapping lumps with a pale tip. Slate on head, neck, upper arms, thighs, back and tail; soot on the scruff, ear backs and tufts; frost on muzzle, jaw, chops, brow, throat, belly, forearms, shins, paws and tail tip | slate #3C4048; soot #1F2126; frost #A9A08A | fur | body | All body bones; tail on Tail; the left ear is rotated by the vertex shader (see EarR) | A |
| 2 | Shoulder masses | An ellipsoid deltoid and trapezius mass on each Shoulder bone, radii 0.14 x 0.12 x 0.14, centred at (±0.32, 1.74, 0), filling the gap between the chest and the shoulder joints under the capelet. A rigid ball (r 0.13) on each Arm at the joint | slate #3C4048 | fur | body | Shoulder; Arm | A |
| 3 | Eyes, nose, teeth, mouth | As described under Head and face. Upper teeth are separate cones; lower teeth are two grooved ridges | domes #D9E86E; lid rings #0B0A0E; teeth #CFC4A6; maw #2A0E14 | none | domes glow; nose, pupils and tongue gloss; rest body | Head, Jaw | A |
| 4 | The bite | A hairless crescent scar 0.12 long on the outside of the right forearm, closed with six X-stitches of dark yarn that he sewed himself: two sculpted hero stitches, the rest painted | #6E6368 (stitches #2B2E3A) | none | body | ForeArm (right) | B |
| 5 | The frock | His own shepherd's hooded frock of undyed frieze from his own flock, made when he was a man a third the size. A stiff shell 12-15 mm off the body, drum-tight over the belly, with four pull-wrinkle grooves fanning from each flank. The right shoulder seam has split and a fur tuft pokes out. One raised spiral darn on the belly front: a 1.2 cm cord at 3.5 cm pitch, three turns, 0.21 across (about 1.0 m of cord). Moth holes and wear are painted by the threadbare pattern; there are no through-holes. Inside faces are plain peat | #5F4C3E (worn #8C7A64, inside #35291F, darn #BFAF8A) | threadbare (new) over wool | body | Spine, Spine1, Spine2; belly front on Belly | A |
| 6 | Side gussets | A wedge of darker peat wool let into each side seam from the armpit (y 1.60) to the hem, 5 cm wide at the top and 12 cm at the hem, with painted pale cross-stitches. Each seam has split open 0.30 up from the hem, giving the legs a side slit | #35291F (stitches #BFAF8A) | wool | body | Spine1, Spine2 above the belt; Skirt below | B |
| 7 | Skirt | Belt to hem: a stiff bell 0.90 wide x 0.96 deep at the hem that the legs swing inside. An inverted V in front has its apex 25 cm under the belt (at y 0.67) and is 0.58 wide at the hem; the whole front of the skirt either side of it is one panel pair on SkirtFront. At the back, a notch 0.22 wide x 0.20 tall round the tail root opens into a rip that is 0.28 wide at the hem. Plus the two side slits. The hem has eleven ragged tongues 8-26 cm long, slanting from y 0.52 in front to 0.36 at the sides; the two rear corners hang longest, to y 0.14. The lowest 0.25 is grimed. A 10 cm band of Valley ticking lines the inside of the hem and flashes only when it flares. No cloth is weighted to the legs. Hem vertices are tagged for the ground clamp | #5F4C3E fading to #35291F; hem lining #BFAF8A / #4E5A74 | threadbare (new) over wool; lining ticking (new), planar | body | Skirt; the two front panels on SkirtFront | A |
| 8 | Burst sleeves | Wide sleeve stubs (radius 12 cm flaring to 14 cm) ending 4 cm above the elbow in a zigzag tear, standing clear of the thin upper arm. An 18 cm tatter hangs from the back of each. No cloth crosses the elbow | #5F4C3E | threadbare (new) over wool | body | Spine2 at the top to Arm over the lower 60% | A |
| 9 | Cowl and thrown-back hood | A cowl capelet over the shoulders to mid upper arm, ragged at the edge, weighted like the sleeves. The hood can no longer go up over his ears, so it is bunched into a hump on the upper back: centre (0, 1.76, -0.22), radii 0.30 x 0.17 x 0.22, top at 1.93. Four almond tears along its top, about 10 x 6 cm, with a scruff spike through each and Valley ticking showing in the tear lips. A saddle dip 0.30 long between spikes 2 and 3, where a rider sits. The hood's point hangs 0.45 down his back and twists into a 1.5-turn spiral 0.10 across: his silhouette curl. The hood never goes up in any clip | #4A3B31; lips #BFAF8A / #4E5A74 | wool; lips ticking (new) | body | Spine2 | A |
| 10 | Fleece collar | The cowl's sheepskin lining rolled out into a fat lumpy collar (a torus with tube radius 7 cm and ring radius 17 cm), lower in front. Wolf in sheep's clothing, worn openly, and a pale backdrop behind the dark head | #9E957E (crevices #7E7766) | wool | body | Spine2 | A |
| 11 | Sack patch | On the right hip: a grain-sack patch 26 x 30 cm, itself re-patched, one corner curling, with painted cross-stitches | #8F7B55 | burlap | body | Skirt | B |
| 12 | Tally rope | A rope belt (radius 2 cm) slung under the belly, at y 0.92 in front rising to 1.06 behind. Three mismatched ropes knotted end to end as he outgrew each: tan hemp, tarred black, and a braided bell-rope with a tassel. The knot sits on his right hip and carries a bell cluster. The hanging end counts good moons: seven fist knots, a chewed-through splice, three more (knots tier B) | #A38C5F (tarred #2A2622) | rope | body | Hips, front on Belly; hanging end on Skirt | A |
| 13 | The Mufflers | Chunky knitted mittens 0.28 x 0.20 x 0.11 in a loose C grip, tied at the wrist with yarn bows. Five dark claw tips (cones 3 cm long, 1.2 cm at the base) have poked through the end of each; they are never shown as a matched pair of blades. The left is plain oatmeal; the right has two charcoal bands from the black ewe's wool | #A59B84 (bands #3A3A40, claws #2A262B) | wool | body | Hand | A |
| 14 | Old Agnes's bell | The lead ewe's bell: a flat-sided riveted wether bell 15 cm tall with a 13 x 9 cm mouth and one big dent, on a 12 cm rope loop from the front of the collar at (0, 1.72, +0.30). It rests about 25 degrees forward against the belly. The clapper is a sheep's knucklebone on a wire | #A8853A (verdigris #4E9A88) | none | metal; clapper body | Bell | A |
| 15 | The ten flock bells | Folded trapezoid sheep bells with open mouths, each dented differently, never round jingle bells. All on the camera side, in three clusters: four (8, 7, 7 and 6 cm) on the belt knot at the right hip, three (7, 6 and 5 cm) on the right front hem tongue, and three (7, 6 and 5 cm) on the right rear hem tongue | #A8853A | none | metal | Hips (knot cluster); SkirtFront (front cluster); Skirt (rear cluster) | A |
| 16 | Thistle's collar | An empty leather sheep collar with a brass buckle and an empty bell ring, buckled round his right wrist above the mitten, on the same arm as the bite | #33261F | none | body; buckle metal | ForeArm (right) | A |
| 17 | Shadow proxy | Not drawn in colour: a 500-triangle upright wolf (straight back, ears erect, no robe) skinned to his rig, with colorWrite off and castShadow on. Its head is driven 0.3 s ahead of his and turns toward Stook before he does. Where real-time shadows are too costly, a projected decal of the same silhouette does the job | n/a | n/a | n/a | All body bones | A |
| - | Cut (tier C) | The altar-cloth shoulder patch and its gold border, belly through-holes, sleeve, tail and scattered hem bells, the striped gusset panels | | | | | C |

#### Props and companions

- **The eleven bells** are his only props, his sound and his tell. Each has its own pitch, and each is named after its ewe.
- **Nothing is held in the mitts by default.** Sockets instead: MouthCarry on the Jaw for fetched objects, Saddle on Spine2 for a rider on the hump, and Overhead between the mitts for held gates and crates (elbows out, at most 130 degrees of abduction from hanging).
- **Thistle** is the companion who is not there: wool tufts, hoofprints and one unfound bell run through the whole game as a collectible trail.

#### Palette

| Name | Hex | Where |
|---|---|---|
| Grey umber | #5F4C3E | Frock, skirt, sleeves: the dominant colour, at least 70% of his profile |
| Cowl brown / peat | #4A3B31 / #35291F | Hood and hump; gussets, insides, folds, grimed hem |
| Worn tan | #8C7A64 | Threadbare zones: belly front, shoulders, edges |
| Slate fur / soot fur | #3C4048 / #1F2126 | Main coat; scruff, ear backs, tufts |
| Frost fur | #A9A08A | Muzzle, chops, brow, belly, shins, paws, tail tip (a value step under Stook's bone) |
| Dirty fleece / oatmeal | #9E957E / #A59B84 | Collar roll; mittens |
| Valley ticking | #BFAF8A / #4E5A74 | Flashes only: hood tear lips, the inside of the hem |
| Hemp | #A38C5F | Tally rope, bell loop |
| Sackcloth | #8F7B55 | Hip patch |
| Maw, tongue, teeth | #2A0E14, #8E5560, #CFC4A6 | Mouth |
| Socket black / horn | #0B0A0E / #2A262B | Lid rings, nostrils; claws, pads (nose #141217 gloss) |
| Tarnished brass (accent 1) | #A8853A | Metal: the eleven bells and the buckle, verdigris #4E9A88 |
| Moon-lime (accent 2) | #D9E86E | Glow: eye domes. Calm #D9E86E; ashamed darker #8C9548 at scale 0.9; Lull #F2FFB0 at scale 1.2 with a halo ring. Never toward red |

#### Extra bones (8)

| Bone | Parent | Moves | How |
|---|---|---|---|
| Jaw | Head (hinge under the ear base, about (0, 1.90, +0.24)) | Lower jaw, lower teeth, tongue, front dewlap roll | Mumbles 3-5 degrees; pants 5-10 when running; 65 for the yawn, the howl and the Lull, always after at least 40 degrees of head lift. The cheek ruffs stay on Head and hide the seam |
| Brow | Head | The brow bar | Pitch from -10 degrees (worried) to +20 (hooding the eyes to slits); roll of 8 for a quizzical tilt |
| EarR | Head (pivot at the ear base) | Right ear | Swivels 40 degrees toward sounds and points at any party member who is off-screen. Pins back with at most 55 degrees of pitch combined with 35 degrees of outward yaw, so the tip lands beside the hump, not in it. Half-mast for sadness. The left ear is not a bone: the vertex shader rotates it about its own base by a uniform that copies EarR's angles 0.15 s late at 80% of the range |
| Belly | Spine (pivot (0, 1.16, +0.10)) | Belly dome, frock over it, belt front | A damped 3 cm spring that settles in two bounces; breathing scale 1.00-1.035 on a 4 s cycle; squashes when a companion bounces on it. Its offset sets the Bell's back limit |
| Tail | Hips (pivot (0, 0.98, -0.30)) | Tail | Droops by default. While he stares at bones it sweeps slowly, ±15 degrees, on its own. Tucks 50 degrees down into the rip when he is ashamed; lifts straight out behind in the Lull. Never more than ±25 degrees of wag. A curl, when wanted, is a vertex-shader bend along the tail driven by a uniform |
| Bell | Spine2 (pivot at the rope knot, (0, 1.72, +0.30)) | Old Agnes's bell and its loop | A free pendulum at about 1.1 Hz (a 0.20 m pendulum). The back limit is recomputed each frame as the contact angle against the belly from the Belly bone's offset (about +25 degrees at rest); forward to +70. The clonk fires on contact, so sound matches sight. Locked when a mitt covers it |
| Skirt | Hips | Skirt except the front panels, the rear bell cluster, the belt tail | Weights 0 at the belt to 1 at the hem; spring lag of 12 degrees; flares on jumps and balloons on falls; Y scale 0.7 in squats (a leaf bone); streams back along the rump on all fours |
| SkirtFront | Hips (pivot at the belt front) | The two front panels and the front bell cluster | Hitched up in one mitt in the run and the Lull; swings forward ahead of the knees; otherwise spring-follows Skirt |

#### Animation personality

- **Idle:** mitts clasped on the belly shelf to keep the bell quiet and a slow belly breath, his lips moving as he counts the bells and one ear flicking to each. When Stook passes close, he goes still and stares at Stook's shin, a thread of drool appears, the tail starts to sweep on its own, and then he turns his back and counts the bells until it passes.
- **Walk:** a heavy rolling waddle with the paws turned out, two of his steps to Stook's three at his own pace (0.9 m steps, about 1.15 a second; keeping up with Stook, whose pace is a third quicker, about 1.5 a second, still fewer than Stook's 1.7: his legs reach no further), the belly arriving a beat late, paws slapping down, and Old Agnes clonking softly on every second footfall.
- **Run:** he hitches the front of the frock up in one mitten like someone crossing a puddle and lopes pitched 30 degrees forward, ears pinned, tongue out, every bell clattering. At top speed the free hand starts knuckling the ground.
- **Jump:** a deep squat with the belly squashed onto thighs splayed no more than 30 degrees and the skirt shortened, a low heavy launch, the frock ballooning like a bell on the way down, and a flat-footed thud with every bell clashing once and the belly bouncing twice.
- **Hurt:** a yelp, ears flat, eyes dimmed to the ashamed colour, tail tucked into the rip and both mitts clapped over the bell. He skids half a metre back on his heels and mumbles an apology.
- **Signature, the Lull:** he gathers the hem in one fist and closes the other mitt over Old Agnes, and every bell and the music stop. The brow drops to two pale slits and the eyes go paler and larger. He rises onto his toes and the spine unrolls to a height the player has not seen (crown about 2.17), the head lifts, and only then does the mouth split back to the ears. He launches on all fours 4 m through whatever is in the way. Afterwards he shrinks back into the stoop, pats the bells awake and counts them, twice. The hood stays down.

#### Abilities

1. **The Toll.** One swat of Old Agnes and a howl that cracks into a bleat at the end. The ring stuns spectral enemies, shatters glass and ice, triggers bell-tuned doors, and briefly outlines hidden platforms in dark rooms like an echo. The cost is that he cannot sneak: stealth means holding the bells still, which occupies his hands.
2. **Beast of burden.** Stook rides in the saddle dip on his hump (about 1.95 m up) through briars and bog, or bounces off the braced belly for a double-height jump. His landing is a ground-pound that breaks cracked floors and trips heavy plates. He pushes carts, holds up portcullises (elbows out), and carries or throws both companions.
3. **The Lull.** A feral charge that smashes barricades nothing else can break. The hungrier he is, the longer it lasts and the less he listens, and he will chase the nearest moving thing, friends included, until someone rings his bell. Feeding him Pomp's soup keeps it short and safe.

#### Must not look like

- **Wayne of Hotel Transylvania:** no dog slapstick, no fetching or wagging gags and no head-counts of dependants; he counts bells, out of grief. A robe, not clothes; a long straight muzzle with an overbite and a drip nose; moon-lime eyes.
- **Death in Puss in Boots: The Last Wish:** the hood never goes up in any clip (hurt, rain, the Lull or a cutscene); no whistle or hum motif; the eyes never move toward red; the claws are knitted-over tips, never a matched pair of blades. He is fat, timid and unarmed.
- **Friar Tuck in Disney's Robin Hood, Redwall's abbey animals:** a shepherd's frock, not a habit; no "Brother", tonsure, cross, rosary, sandals or liturgical bell names; grace is an occasional beat, not a gag.
- **Quasimodo:** the hump stays below his crown, and the bells are a lost flock's, named like ewes.
- **The Wolfman of The Nightmare Before Christmas:** no shirt, tie or trousers and no plaid anywhere.
- **Disney's Beast, Ludo, Sulley:** no horns, mane, cape or bright fur; the teeth hang down from an overbite.
- **The storybook wolf in a nightgown, cartoon wolves in sheep costume, Kindred:** no bonnet, fleece suit, mask or lamb on screen; brown covers at least 70% of his profile; the sheep exist only as bells and an empty collar.
- **Christmas:** dented trapezoid sheep bells in clusters, never round jingle bells; no red-and-green pairing on him.

#### Build notes

- About 26.5k triangles: head, teeth and ears 6.5k; fleece collar, hump and scruff 3k; frock, gussets, skirt and sleeves 7.5k; arms, shoulder masses and mittens 3.5k; legs and paws 3k; tail 1k; eleven bells 1k; ropes and hero stitches 0.5k; shadow proxy 0.5k. Cull the fur hidden under the frock.
- No clip may cross the mitts in front of the belly below the shelf. Shared hands-on-hips or arms-crossed clips need a variant. Overhead holds stay within 130 degrees of abduction from hanging (the bind is at 14), with the elbows out.
- Prototype the brace, the squat, the run and the all-fours charge first. At 60-70 degrees of hip flexion the knees reach about z 0.39-0.42 at y 0.76-0.83, above the V's apex, so SkirtFront must swing the front panels ahead of them; the side slits and the 30-degree splay limit cover the squat.
- Keep the walking clonk low and soft, and nearly silent at rest, so the Toll and the Lull's silence keep their meaning.
- Levels need 2.6 m of clearance for him and about 4 m with Stook on the hump.

## 4. The trio together

**The three outlines in words**

- **Stook, a bent nail with a flag behind it.** A flat hat bar wider than the shoulders, its front lip rolled into a scroll. A big skull craned forward, the jaw the foremost point. A string of beads. Square coat-hanger shoulders with splintered stubs. A short teal box with a lit cage glowing in its front corner and a red mitten above it. A gap of sky with beads through it, a sacking hoop, two oat tubes, two pale sticks, two heavy boots. Across his back one thin line runs from behind his left hip to above his right shoulder, with a bell-shaped snuffer and a small hook at its top end, clear of the hat. He leans forward from the nape.
- **Pomp, a beetroot with its root curled.** A red-edged scallop fan behind a wide pale dumpling face. Under it one round ball that leads with the belly, a brass ring with a red point on its near side. Two short accordion legs in block clogs. A dark cape cone behind with a short train ending in a red curl on the ground. A ladle carried bowl-up before him like a lowered sceptre, under his chin. He leans back. His outline is the only one longer than it is tall.
- **Woolgather, a wolf's head on a bell.** Two tall ears, one kinked. A long straight muzzle thrust forward and down to a fat drip nose. Jagged scruff along the nape and over a low hump. A pale fleece roll with a bell on it. A deep pear belly, then a ragged bell of frock with brass clusters glinting on the near side. Thin pale shins on paddle paws, mittens hanging at the knees, and a straight tail out of the back. Everything on him hangs except the ears.
- Fill ratios and areas are measured from the black-silhouette test, not estimated. Targets: Stook's outline must still win the "which one is the hero?" test at 200 px.

**Relative heights**

| | Top of main mass | Highest point | Against the others |
|---|---|---|---|
| Pomp | 1.08 crown | 1.08 crown (collar 1.06; the ladle stays under his chin, bowl about 0.73) | His eyes (0.94) are level with Stook's hips (0.93) and Woolgather's rope belt (0.92 in front) |
| Stook | 1.76 crown (1.68 slouched) | 1.90 tip of the slung staff, over his right shoulder | His crown reaches Woolgather's shoulder joints (1.76) |
| Woolgather | 2.06 crown (1.99 in his posture) | 2.35 ear tips | Nearly twice Pomp's height; the only wide tall mass |

Crown heights run 1.08 : 1.76 : 2.06, or about 1 : 1.6 : 1.9.

**Colour separation**

- **Stook:** moss-teal, straw gold and near-white bone, with a white flame on a pilot-blue root. He is the only figure that puts near-white next to near-black, and the only one with a light no world light uses, so that light is the player locator.
- **Pomp:** warm charcoal, bright oxblood and cool dough, with no light at all until he is thirsty.
- **Woolgather:** grey-umber, slate fur and muted frost, with brass glints and moon-lime eyes.
- **Shared, so they belong to one valley:** Valley ticking on all three (Stook's knee patch, hat band and the staff's grip bands; Woolgather's tear lips and hem lining; the grip of Pomp's ladle), hemp rope and twine on all three, verdigris on every metal, fat pale repair stitches, mismatched eyes, and one hinge that opens too far.
- **World rules that protect the read:** warm orange in the world is reserved for lamps Stook has relit, so orange marks his trail instead of competing with him. Hazards are bile green and the Afters' ghost-fires corpse violet (#8F78C8), never white or pale blue. Background silhouettes behind the play lane stay lighter and hazier than Stook's darks (boots #2B211C, sockets). Run the silhouette test against a dead-wood background (trees, fences, lamp posts), since a stick figure full of holes can hide among them.

**At phone size** (64 px/m design scale; stress scale 53 px/m is about 0.83x these numbers)

- **Stook** is about 113 px to the crown. Skull 20 px; hat brim 32 px wide; right socket 4.7 px; right pip 2.6 px; flame 6.4 x 3.8 px inside a window of 6.4 x 8.3 px; fused forearm 3.2 px; mitten 5 x 7 px. Read: a gold bar with a curled lip, a pale skull with dark holes, a white-blue light in a cage, a teal box with a red spot, oat legs on pale sticks, dark boots.
- **Pomp** is about 69 px tall. That is about 10% of a 720-line screen, below the brief's 15% because the brief made him short, so he wins on contrast and placement instead. Face 26 px wide; eyes 5.5 and 4.6 px; fang 3.2 px; seal about 5 x 8 px; red facings 3.2 px wide. Read: a red-edged fan round a pale face, a dark ball, a red curl on the ground.
- **Woolgather** is about 132 px to the crown and 150 px to the ear tips. Head 38 px long; near eye crescent about 2 px of glow; Old Agnes 9.6 px; each bell cluster about 13 px. Read: two tall ears and a long muzzle up front, pale chops and a fleece roll with a brass bell, a brown bell of frock with brass glints, pale shins on paddle paws.
- At the stress scale, any glow that drops under 2 px gets its fallback: Stook's pips scale 1.2, and Woolgather's domes get a sculpted halo ring in the glow slot at 35% colour.
- Test all three as black silhouettes and at 200 px before detailing, at both scales.

**Formation and overlap**

- At rest, companions never overlap Stook's screen x-range: Pomp leads 1.2 m ahead in the camera-near lane, and Woolgather trails 1.5 m behind in the far lane, so Woolgather's pale fleece never sits behind Stook's pale skull and Pomp's collar never covers the Hearth-end.
- When an overlap cannot be avoided, the overlapping companion's shader drops a value step and loses its rim light (`uOverlapDim`), so the hero always stays on top.

**Group dynamics**

- Three hungers: Stook cannot eat (soup runs out through his ribs), Pomp must not feed, and Woolgather must never go hungry. Two of the three are fat on purpose, as a defence.
- Stook leads because he is the only one who is never hungry, and because he holds the light. Pomp finds him restful: no pulse. Woolgather finds him hard to be near: bones, and a tallow candle. He handles it by turning away and counting.
- Woolgather herds Pomp like a stray lamb, scruffs him by the collar and keeps treading on his train. Pomp wraps the ladle's grip before passing it, so the silver never touches the wolf.
- Each one's scare is his noise stopping: Stook's lights go out, Pomp's clogs leave the floor, Woolgather's bells go quiet.
- Each one is uncanny even at rest: Stook never breathes, Pomp casts no shadow and shows in no reflection, and Woolgather's shadow on a lit wall is an upright wolf with its ears erect, which turns its head toward Stook a beat before Woolgather does.
- Team moves: the coat-tail ferry (Stook hangs from the gliding Pomp), the cabbage roll (Woolgather bowls the rolled-up Pomp), the belly boing and hump ride (Stook on Woolgather), and soup for everyone.

## 5. New shader patterns (3 in total)

**Shared infrastructure (applies to every pattern):**

- Each vertex carries its rest-pose position `p` (3 floats) and a region id (1 byte). The id indexes a uniform table of at most 16 regions per character, each holding a base pattern, an optional overlay and their parameters. A fragment runs at most one base pattern plus one overlay.
- The threadbare wear weight `W` and the patch masks are baked into vertex-colour alpha.
- Every term is band-limited with `fwidth`: a stripe, weave, hatch or stitch fades to its mean colour once `fwidth(u)` exceeds half its width. Anything meant to read in play is designed at 12 mm or wider. Finer terms exist only for close-ups and fade out automatically.
- Cell noise is 3D jittered-grid Voronoi in rest space (a 2x2x2 search, jitter at most 0.5), so cells cut the surface without seams where the normal changes.
- Character uniforms that drive patterns and colour: `uFlame`, `uPipL`, `uPipR`, `uPatches` (Stook); `uThirst` (Pomp); `uMood`, the left-ear angles and the tail curl (Woolgather); `uGroundY` and `uOverlapDim` (all).

**1. Valley ticking** (the valley's one striped cloth)

- Coordinate `u`: planar (`u = dot(p - origin, dir)`, so stripes lie across `dir`) or wrapped (`u = angle around an axis x reference radius`, so stripes run along the axis). In wrapped mode the scale is snapped so `2 pi r_ref` is a whole number of repeats, and the seam is placed on the hidden side.
- Repeat of 160 mm x scale: a 60 mm dark band, 15 mm of ground, a 15 mm dark pinline, and 70 mm of ground. Never equal widths. The pinline fades to the mean below 2 px.
- Stripe edges wander up to 4 mm on 1D noise sampled along the stripe (period about 20 cm). Each repeat gets an 8% value jitter from a hash.
- Fade: low-frequency noise (period 25 cm) times a wear parameter fades the stripes up to 40% into the ground.
- Parameters: mode, origin or axis, direction, scale, ground colour (default #BFAF8A), stripe colour (default #4E5A74), wear. The contrast is set so it can never read as black and white under the blue rim light.
- Never wrapped down a thin limb. Used on Stook's right knee patch (planar), hat band (wrapped round the crown) and the staff's grip bands (planar along the shaft, so they ring it); Woolgather's hood tear lips and inner hem band (planar); the grip of Pomp's ladle (planar rings).

**2. Patchwork**

- 3D jittered-grid Voronoi cells 12-20 cm across in rest space.
- A density parameter sets the fraction of cells that are patches; the rest show the base cloth. A per-cell hash picks one of up to five flat tints and rotates a two-thread weave (8 mm pitch, 6% value, fading out under fwidth) by a random angle.
- Seam: a band 8 mm wide along each cell border, multiplied by 0.55.
- Stitches: 10 mm inside each border, pale dashes 6 x 20 mm every 30 mm, each rotated up to 15 degrees by a hash. They fade to a faint pale line at play size. About 10% of cells get a second seam ring offset 8 mm, as if half unpicked.
- **Earned slots:** a region can hold up to 8 pre-placed slots (bands or cells) that show the base cloth until a bit in `uPatches` reveals them. A revealed slot takes a brighter tint from a slot list and a thick pale cross-stitch border 2 cm wide.
- Parameters: cell size, density, tint list, base colour, stitch colour, slot list, and the vertex-alpha mask that limits it to chosen areas.
- Used on Stook's coat (density 0.6, about ten visible patches, tints mustard, moss, funeral black and burlap over the moss-teal), and on the six earned 5 cm bands of the forty-second patch round his right upper sleeve, revealed one per relit district (the last one, at the finale, carries his name).

**3. Threadbare** (a wear overlay on top of any base pattern)

- Inputs: the base colour, a worn colour, an under colour (what shows through holes), a grime colour, the baked wear weight `W` (hems, cuffs, elbows, the stretched belly), and height above `uGroundY`.
- Worn zones: `worn = smoothstep(0.45, 0.75, W + 0.35 x noise(p / 18 cm))`. The colour blends 80% toward the worn colour. Where `worn > 0.5`, two perpendicular thread sets show as an 8 mm cross-hatch at 10% value, fading under fwidth.
- Moth holes: 3D cellular noise with 7 cm cells. In cells whose hash is below `0.45 x W`, paint a round hole of radius 1.2-2.5 cm: a core of the under colour at 0.8 brightness with a paler frayed halo 8 mm wide. Holes are painted, not transparent.
- Grime: blend toward the grime colour over the lowest 0.25 m and by baked ambient occlusion.
- Used on Woolgather's frock, skirt and sleeves (primary), and on the hem of Pomp's cape.

## 6. The Unburied (enemies)

The valley's dead who were never buried. When the harvest failed there was nobody left to dig, so the dead were washed, laid out and left; when the lamps went out they got up and went back to the work they knew, in the clothes they died in. They are the first of the Afters Stook meets, and they stand in for the full enemy cast to come. They are slow, stubborn and very hard to put down: a fight with one is something a careful or lucky skeleton survives, not something he wins easily. Cold iron lays them to rest in one blow; nothing else in the first level does.

**What all of them share (the world rules that keep Stook the read):**

- Grave skin: mottled clay with lividity, never near-white, so they never put a pale shape against a black hole (that contrast is the hero's). Linen and cloth at value 0.65 or less.
- No warm orange anywhere on them (orange belongs to the lamps Stook relights). Mould is bile green (#8FA33A); eye pips are corpse violet (#8F78C8); never white or pale blue.
- A gaunt skull under the clay: brow, sunken cheeks, a rotted nose notch, the upper teeth and a dark palate. The lower jaw is a bowl on the Jaw bone with a ragged row of teeth, and it drops too far, but only after the head has tipped back at least 30 degrees: the same rule as Stook's jaw, so the gape always reads as a head thrown back, never a jaw falling off.
- Mismatched eye pips, the right one bigger. The pips say how aware it is: unaware #3d3560 at gain 0.25, suspicious #5d4f93 at 0.4, searching #7a68b4 at 0.6, hunting #8F78C8 at 0.8, and dimmed to 0.1 while blinded by Strike a Light.
- The shared 22-bone rig plus a Jaw and at most one cloth spring; three material slots (body, gloss, glow); within 7,500 triangles; a blob shadow.

| | **The Laid-Out** (common) | **The Thresher** (heavy) | **The Gleaner** (fast) |
|---|---|---|---|
| Who they were | the dead who were washed and laid out for a burial that never came, and got up in their laying-out clothes | a farmhand who threshed the valley's sheaves all his life and still swings at anything on the threshing floor | an old field-woman who gleaned what the reapers left, and still goes over the stubble bent double picking up what is left: now it is embers |
| Primitive | the plank: 1.85 m, stiff and upright, narrow and flat front to back | the wedge: 1.65 m, shoulders 0.62 wide over a barrel chest, tapering to short bowed legs | the arch: 1.70 m stood up, but doubled over at the hips at about 1.00, the very long arms used as forelegs |
| Costume | a linen laying-out nightshirt to the shins, the hem dirty and mouldy, the back torn into a long tail; a linen jaw-strap knotted on the crown that has slipped to the throat; a tarnished matte penny on each eye, the right one slid down the cheek; bare shins and long bare feet | a sack-cloth smock to the knees girt with a rope belt, sleeves rolled to the elbow over thick bare forearms and mallet fists, the right fist bound in harness leather, bile-green mould on the left knuckles; the left eye swollen half shut | a dark kirtle hitched to the knee, a gleaner's apron with two empty pockets sagging, sleeves pushed up over long bare forearms and long splayed hands, bare feet; a headscarf drawn down over the left eye and knotted at the nape |
| Extras | Jaw; ShroudHem (heavy cloth spring on the shroud's tail) | Jaw | Jaw; Scarf (light cloth spring on the scarf's tails) |
| Triangles | about 6.4k | about 7.3k | about 7.3k |
| Moves | shambles with stiff knees and dragging toes, rocking over each foot like a stood-up board; lurches when it hunts, pitched forward, arms reaching unevenly ahead and low | rolls from one bowed leg to the other, fists swinging off the hips; charges head down with the fists low and pumping | prowls on all fours, its hands planted like feet; scuttles low and fast when it hunts |
| Attacks | Swipe (an arm rises and the jaw drops); Grab (both arms out, leaning in) | Overhead (both fists up behind its head, slow and crushing); Shove (short, close in) | Rake (a crouch, then two quick claws); Glean (it drops low, draws an arm back and scuttles in to snatch an ember, then hops back and gnaws its fist) |

**Acting.** Every attack has a wind-up big enough to read at phone size, and that wind-up is the player's warning. Suspicious, a zombie stops, hunches toward the sound, cocks its head, then tips it back to sniff; searching, it takes a long look one way and then the other, shuffling round each time; at a post it leans in, head tipped up, and sniffs three times. On the floor (knocked down, asleep in the straw, collapsing when laid to rest) they lie on their back or side, and rising is natural: they sit up, draw the feet in and stand, never a stiff plank swung upright. Laid to rest, the head drops, the knees give, it sits down heavily, tips back and lies still (the Gleaner folds onto its belly), and its pips go out.

**Readability.** Checked beside Stook on the fallow stage at the 64 px/m design scale: the Laid-Out's grey shroud reads against the dark hedge, the Thresher's dark bulk against the bale and fence, and the Gleaner's crouch against the mist. Stook still wins the read: the gold hat and the pale skull are the only near-white over near-black in the scene, and the warm flame is his alone.

**Must not look like:** any existing film or game zombie or ghoul. No bandage-wrapped mummy, no exposed brains, no torn suits or office clothes, no glowing green eyes, no hooded reaper. They are farm and burial clothes from this valley only.

## 7. Combat and stealth, in the look

- **The flame is his health and his light.** As he is hurt the flame and the light inside him shrink (to 40% near zero) and its flicker slows, and below a quarter it gutters; each blow makes it flare for a moment. Cupped, the left mitt closes round it: the flame shrinks to a third and the light inside to 60%, so a sliver still shows in profile. Hanging on the post the light is almost gone.
- **Hiding is the character.** On the post he is a scarecrow and nothing else: the staff upright, the collar on the hook, arms out on an invisible crossbar, the flame pinched to a blue bead. The decoy scarecrows in the field are plain straw men on wooden crosses: a sacking smock, stuffed sleeves along the crossbar, a faceless head of bound straw under a topknot, an upturned tin pail or a tied rag. Never a flat brim like his, never a face, never a light, so a player can always tell Stook from a decoy while the dead cannot.
- **The staff's two ends.** The snuffer-bell head leads the Jab; the foot swings in the Sweep; the J-hook does the Crook. Drawn, the staff sits low across his front; slung, it rides across his back. A parry is always the staff turned crosswise.
- **Being hurt never makes him a victim pose.** A knockdown puts him on his side or front, never spread on his back. Death is a heap of sticks and straw with the hat on top and the light gone out; relighting is the lamp's flame leaping back into the heap's chest and the bones putting themselves back together.
- **Markers.** Danger and hazards are bile green; the dead's awareness is in their violet pips (and a small mark over their heads); warm orange is only ever a relit lamp.
- **The irons.** The late weapon is plain cold iron on the staff's foot: a hobnailed shoe, dark grey, no glow, no runes. In the first level it is only seen behind the bars of the lych-gate.

## 8. Future cast

1. **Snuffers** (enemy): tarnished brass snuffer cones on long crooked handles, with two pinhole eyes in each cone, that pogo-hop on the handle in threes and put out any light they can reach, including Stook. No hoods and no bodies under the cones.
2. **The Guisers** (townsfolk): children in masks woven from corn husk and straw, tied on with twine and slowly growing into their hair, who knock, hold out a sack and trade sweets for teeth.
3. **Mrs Marrow** (shopkeeper): the valley's bone-setter and sexton, a tiny woman under a huge coal-scuttle bonnet who sells Stook replacement bones by weight.
4. **Neeps** (hint-givers): hollow turnips left on gateposts that whisper gossip and turn to stare at whatever you would rather not look at. They are dark until Stook lights one.
5. **The Washing** (enemy): bedsheet ghosts that are only sheets, pegged to washing lines and furious about it; they slide along the line and wrap whoever zips past.
6. **Bobbers** (enemy): apple-headed things that float face up in rain barrels and the mill pond and bite at anything that leans over.
7. **The Sisters Selvedge** (boss trio): three seamstress witches joined by one tape measure and sharing one pair of shears, who want Stook's patches back.
8. **The Sixteen** (boss): the portraits of the dead Counts whose suit Pomp wears, sixteen gaunt frames on the castle stairs that step down one at a time to see how the suit is fitting.
9. **Thistle** (recurring mystery): a bell with no sheep under it, always two rooms ahead, leaving fresh hoofprints.
10. **The Corn Dolly** (boss): a barn-high figure plaited from the last sheaf of the last field, who wants all her straw back, including Stook's.
11. **Cinder** (guide): a hearth cat who is only two eyes and a tail tip in the dark until a lamp is lit, and then is just a cat, slightly singed.
12. **The Reeve** (final antagonist): the valley's tally-keeper, who wrote the scarecrow rule; a tall man built of notched tally sticks and ledgers, still counting what the Fallows owes the Afters.
