# The Unlit Fallows: how the game plays

This is the design of the game as it is built: the controls, what Stook can do, how the
Unburied notice him and fight him, and the first level, "The Last Field". The numbers here are
the game's own (`game/web/js/play/rules.js`, `frames.js`, `foes.js`, `weapons.js` and
`level.js`); when they change, this page changes with them. Frames are at 60 a second.

The game is mostly about sneaking. Stook, a scarecrow lamplighter with the valley's last flame
in his ribs, crosses a field full of the dead who were never buried, relighting the lamps as he
goes. He can fight, and a good or lucky player can come out of a fight alive, but the dead are
hard to put down with what he carries. The safest way past them is not to be there: keep to the
dark, cup the flame, and when one comes close, plant your staff and hang yourself on it as a
scarecrow until it shambles by.

## 1. Controls

The game is played on a landscape phone, held in both hands. On a computer the keyboard works
too, and the pause card lists both.

### Touch

| control | where | what it does |
|---|---|---|
| ◀ ▶ | bottom left, left thumb | hold to walk. Tap, let go and hold again within 0.3 s to run while held |
| **Attack** | bottom right, the big one | with the staff in hand, the next hit of the string. With the staff on his back, he draws it and jabs in one move. On the post, Strike a Light. Grabbed, shake free |
| **Jump** | left of Attack | jump. On the post, leap off |
| **Dodge** | above Attack | a hop away. With the staff in hand and a zombie coming for him, pressed while holding ◀ or ▶ toward it, it parries instead |
| **Hands** | between Jump and Dodge | what it does depends on where he is: hold to plant the staff and hide; tap at a dead lamp to light it; hold at the gate to lift the latch; tap at an empty post to climb it; tap at his own staff standing in the ground to pull it out (hold to climb it instead); on the post, tap to drop off. Its icon shows which |
| **Cup** | left of Hands | cup the flame in his mitt. A tap turns it on or off; held longer than 0.3 s, it lasts only while held |
| **Staff** | top of the arc | draw the staff or put it back on his back |
| **Run** | top right | a toggle |
| **❚❚** | top left | pause (so does Android's Back) |

What shows changes with the situation, so the thumbs never have to look:

- **Exploring:** everything above.
- **On the post:** the pad dims. Jump becomes Leap, Hands becomes Drop, and Attack becomes
  Strike a Light, with a ring that fills as the charge builds. Cup, Dodge and Staff hide.
- **Grabbed:** Attack and Dodge become Shake, with a ring of five pips. The rest dims.
- **Dead:** every control hides while the curtain falls.

A tap that comes while he cannot act yet (mid-swing, landing, getting up, the hit stop of a blow)
is kept for 8 frames and used as soon as it can be, a tap of Hands included. Holding Hands at the
gate with the staff drawn puts it on his back first, then lifts.

The phone buzzes on a hit landed (short), a hit taken (longer), a parry (two short) and when a
zombie starts hunting him (two short).

### Keyboard

| key | action |
|---|---|
| ← → or A D | walk |
| Shift (hold) or R (toggle) | run |
| C | cup the flame (hold; a tap toggles) |
| Space, W or ↑ | jump; leap off the post |
| J or X | attack; Strike a Light on the post; shake when grabbed |
| K or Z | dodge (toward an attacker with the staff drawn: parry) |
| L | parry |
| E | hands: hold to plant, tap to light, climb, pull or drop, hold to lift |
| F | draw or stow the staff |
| Esc or P | pause |

## 2. The flame is his health

There is no health bar. Stook's health is the candle flame in his ribcage, from 1 (full) to 0
(out). The flame shows it: it flickers more slowly and burns smaller as it weakens, and at a
quarter or less it gutters and the edges of the screen close in. A blow makes it flare for a
moment and settle smaller.

- **It comes back** only in two places: in a relit lamp's light (+0.5 a second) and hanging on
  the post (+0.03 a second, up to 0.6). Walking about does not heal him.
- **The last ember:** once per lamp he lights, a blow that would put the flame out leaves it at
  a sliver instead (0.05), with 1.5 s in which nothing can hurt him, a grip's squeeze included.
  Use it to run, or to shake free.
- **A weak flame is harder to see:** the light the dead see is his light × (0.6 + 0.4 × the
  flame).

## 3. Moving and being seen

| | speed | how bright (what the dead see) | footfall noise |
|---|---|---|---|
| walk | 1.37 m/s | 1.0 | heard within 3.5 m |
| sneak (flame cupped) | 0.71 m/s | 0.35 (standing still: 0.25) | 1.2 m |
| run | 3.40 m/s | 1.2 | 7 m |
| walk with the staff drawn | 1.20 m/s | 1.0 | 3.5 m |

- He jumps 1.2 m high. A landing is heard within 5 m (2.5 m cupped).
- Cupping wins over running, and drawing the staff, jumping, dodging, planting or being hit
  drops the cup. He cannot run or cup with the staff drawn.

### What the dead notice

- **Sight** is straight ahead only, in the way a zombie faces. How far it sees depends on his
  light and on how dark the place is: range = min(7, 1.5 + 4.5 × light × place), in metres. In
  the open a walking Stook is seen from 6 m, a running one from 6.9 m, a sneaking one from 3.1 m
  and a still, cupped one from 2.6 m. The 7 m cap means nothing sees him from off the screen.

  | place | darkness factor |
  |---|---|
  | open field | 1.0 |
  | under a hedgerow's shadow | 0.7 |
  | inside a relit lamp's light | 1.6 |
  | in a hedge's cover, cupped | × 0.5 |

- **Feel:** within 1 m behind, a zombie notices him whatever the light.
- **Face to face:** within 1.2 m in front of one that can see him, it is suspicious at once and
  hunting within half a second, however dark or cupped he is. Sneaking only works out of its face.
- **The meter:** while it can see him, each zombie's awareness fills, faster when he is close,
  bright and moving. Walking 4 m in front of one in the open, it is suspicious in under half a
  second and hunting in about 1.3 s. Sneaking 2 m away, it takes about 1.4 s to grow suspicious
  and nearly 5 s to hunt. Out of sight, after 1.5 s the meter drains (full to empty in about 8 s).
- **Hearing:** every sound adds to the meter of each zombie in its radius, more the nearer it is.
  Small sounds on their own cannot take a zombie past "searching"; loud ones (8 m or more) can,
  and they send it to look where the sound came from. The Gleaner hears 1.5 × as far.

  | sound | heard within |
  |---|---|
  | sneaking step | 1.2 m |
  | climbing an empty post | 1.5 m |
  | drawing or stowing the staff | 2 m |
  | pulling the staff out of the ground | 2.5 m |
  | the staff driven into the ground | 3 m |
  | walking step | 3.5 m |
  | a dodge, a swing that misses | 4 m |
  | a landing | 5 m (2.5 m cupped) |
  | a hunting zombie's groan (every 3 s), the gate's latch (every 0.5 s while lifted) | 6 m |
  | running step | 7 m |
  | a zombie knocked down (loud) | 8 m |
  | the staff landing a hit (loud) | 9 m |
  | Strike a Light (loud) | 14 m |

### How aware they are

A green eye drawn over a zombie's head says how aware it is. An aware one that is off the screen
but within 10 m shows a small green arrow at the screen's edge.

| state | when | what it does | its mark |
|---|---|---|---|
| unaware | meter under 0.3 | shambles its route, sways at the ends, looks round every 8–12 s | none |
| suspicious | 0.3 | stops, turns to what it noticed, cocks its head and sniffs, then edges toward it | a half-filled eye |
| searching | 0.65, or a loud sound | walks to where it last saw or heard him, looks round for 4 s, sniffs at posts near there | an eye with a "?" |
| hunting | 1.0 | chases him and attacks in reach; groans every 3 s | a filled eye with a jagged lash |
| lost | 4 s without seeing him or being within 2 m | searches where it last saw him for 6 s, then goes back to its route | the eye closing |
| blinded | by Strike a Light | staggers about, notices nothing, then comes back searching | a spiral |

A zombie's own eyes say the same thing: two violet pips that brighten as it grows aware.

**Lamps are safe.** The dead never step into a relit lamp's light (4 m round it), nor strike
into it: a hunter stops at the edge, groans and gives up after 6 s however near the edge he
stands, and it ignores him there until he leaves the light.
Lighting a lamp drives out any zombie inside its light and cuts their routes short at its edge.

## 4. Hiding: the scarecrow

Stook was a scarecrow for forty-one years, and the dead ignore scarecrows. He can become one
again anywhere on the field.

1. **Plant** (hold Hands for 0.2 s): he turns to face you, takes the staff off his back (or
   swings it up from his hands) and drives it into the ground behind his heels. 0.65 s from his
   back, 0.4 s from his hands. The thunk is heard within 3 m.
2. **Climb:** he reaches back over his head and hauls himself up the shaft (0.55 s).
3. **Hook:** he drops his coat collar onto the staff's iron hook and hangs there, arms out as if
   on a crossbar, head lolled, the flame pinched to a blue bead (0.25 s).

From the first press to hanging takes 1.45 s with the staff on his back and 1.2 s with it in
his hands. Moving during the plant or the climb stops it (the staff stays in his hands).
**While he plants and climbs, he is as easy to see as when he walks.**

On the post he is not seen and makes no sound. His flame heals to 0.6, and the Strike a Light
charge builds. There are three ways he can still be found:

- **They saw him do it.** A zombie that watched him plant or climb (with its meter at 0.6 or
  more, or while hunting him) walks up and drags him down. So hide out of sight: behind them, or
  further away than they can see.
- **They walk into him.** The staff stands just behind the path he walks on. A zombie walking
  that path (the Gleaner prowls it, and every searcher walks it) bumps into the staff and finds
  him. The ones that patrol further back walk past him with a sway of the head. The level's own
  posts stand deeper in the field, and nobody bumps those.
- **A sniff.** A searching zombie that ends up within 1.5 m of him sniffs for 1.5 s: one chance
  in four that it finds him.

Dragged down, he loses 0.10 of the flame and lands beside the post, and his staff is left
standing in the ground. Tap Hands at it to pull it out (0.4 s) before he can fight again.

**Getting down:**

| way | how | length | notes |
|---|---|---|---|
| Drop | Hands | 0.9 s (0.77 s if he planted from his hands: he pulls it into the guard) | slides down, pulls the staff out and puts it on his back. The pull is heard within 2.5 m |
| Leap | Jump | 0.55 s | kicks off the post, yanks the staff free in the air and lands 1.5 m away along the way you hold (or the way he faces) with the staff in his hands |
| Strike a Light | Attack | 1.1 s | the burst, then down with the staff in his hands |

**Strike a Light** is an escape, not a kill. Its charge starts at a quarter and is full after
6 s on the post. It reaches 2.5 + 3.5 × charge metres both ways. Every zombie it reaches is
blinded for 2 + 2 × charge seconds, staggers and takes 2 rot; those within 1.5 m are knocked
down. It costs 0.1 of the flame (never below 0.05), and everything within 14 m hears it.

**Empty posts** stand in the field: his own old post at the start, and one in the Dyke. Tap
Hands at one to climb it directly (0.7 s, no staff, no thunk, heard within 1.5 m). Dropping off
takes 0.5 s. The same rules about being seen apply. Decoy scarecrows stand about too: the dead
ignore them, which is the point.

## 5. Fighting

### The staff

His staff is the lamp-pole he used to carry, 1.8 m of crooked ash with a snuffer bell and an
iron hook at the top. It rides slung across his back, the foot behind his left hip and the tip
over his right shoulder. Tap Staff to draw it (0.55 s, heard within 2 m) or put it back (0.6 s).
Attack with the staff on his back draws and jabs in one move.

**The three-hit string** (Attack, Attack, Attack):

| hit | what | hits on frames | total | reach | rot |
|---|---|---|---|---|---|
| Jab | the bell end thrust straight out | 8–11 | 26 | 0.45–1.35 m | 1 |
| Sweep | the foot end swung round low to high | 9–13 | 30 | 0.30–1.45 m | 1 |
| Crook | the hook catches a neck or a knee and heaves | 14–18 | 43 | 0.40–1.30 m | 2, and a knockdown |

- The next hit can be pressed from the first frame of the current one's hit; it starts on frame
  15 of the Jab and 18 of the Sweep. Dodge cuts the Jab short from frame 12, the Sweep from 14
  and the Crook from 26.
- Each swing hits each zombie at most once. A swing that misses costs only its recovery, but
  it is heard within 4 m; a hit that lands is heard within 9 m, and that brings others.
- **Pin:** Attack next to a zombie lying down jabs it (1 rot) and makes it get up 0.6 s sooner.
- **Ambush:** the first hit on a zombie that has not noticed him (or is asleep) counts double and
  knocks it down.
- **Luck:** one landed hit in ten counts double (a Jab or Sweep that does also knocks down).
- **Hit stop:** a landed hit freezes him and the zombie for 3 frames (5 on the Crook), and the
  camera nudges along the blow. Everyone else keeps moving.
- **Poise:** after a flinch a zombie shrugs off further flinches and knockdowns for 0.75 s, and
  it does not flinch at all once its wind-up is armoured or while it recovers from its own
  attack. A string thrown into a free zombie flinches it once; the
  knockdowns come from its mistakes (see Openings).

### Defence

- **Dodge** (0.45 s): a hop of 1.6 m away from the way he faces, or the way you hold if that is
  away from the nearest attacker. Nothing can hurt him on frames 4–18. He can attack again from
  frame 22.
- **Parry** (Dodge while holding toward an attacker, staff drawn, or L): the staff swings
  crosswise, rising from his right hip to over his left shoulder (from the side a bar across his
  front), and catches an attack that lands on frames 2–9. The attacker staggers for 1.2 s and
  his next hit within that time counts double. A parried grab or Glean trips the zombie flat. The
  Thresher's overhead cannot be parried. A parry that catches nothing leaves him open until it
  ends (0.45 s).
- There is no block and no stamina.

### Openings

A zombie is open, and his hits knock it down, when:
- it is staggered by a parry (1.2 s), or shaken off after a grab (0.8 s);
- it stumbles over its own feet in its wind-up (about one attack in twelve, 0.8 s);
- the Thresher has just swung its overhead and missed;
- the Gleaner has just snatched an ember and is gnawing its fist;
- it is still recovering from an attack (no flinch then, but a knockdown lands).

Knocked down, a zombie lies for 2.5 s (the Gleaner 2 s), then gets up, and nothing interrupts
the getting up.

### Getting hurt

- **A light hit:** he staggers back for 0.3 s and cannot be hurt again for 0.6 s.
- **Knocked down** (1.8 s): he falls face down or on his side and gets up; from frame 48 a Dodge
  rolls him out instead.
- **Grabbed** (only the Laid-Out's grab and the drag off a post): five presses of Attack or
  Dodge, each within half a second of the last, shake him free and stagger the zombie. He loses
  0.10 of the flame on the grab and 0.08 every half second it holds him; after 2.5 s he is thrown
  (another 0.15) and knocked down.
- **Death:** when the flame goes out his bones fold into a heap of sticks and straw with the hat
  on top. The curtain closes: "The light goes out."
- **Relight:** at the last lamp he lit (or at the start), that lamp's flame leaps into the
  heap's chest and he puts himself back together ("The lamp takes him back."). The flame is full
  again. Every zombie that was not laid to rest goes back to where it started, unaware and
  whole. A gate he opened stays open. About 4 s pass from the death to having control again.

## 6. Weapons

Weapons are data: each has tags, each zombie has tags, and a rule decides any special outcome.

| weapon | what | against the Unburied |
|---|---|---|
| **Lamp-pole** (the staff) | the weapon he starts with: blunt, long, hooked | ordinary rot damage. They are hard to kill with it |
| **Lych-irons** | a cold-iron shoe on the staff's foot, a cap with a ring of hobnails | **any hit that lands lays one to rest**: the moves are the same, but cold iron in the wood is enough |

The irons are the late-game weapon. In the first level they are only a teaser: an iron shoe
behind bars on the lych-gate's post at the far end. To play with them now, open the game with
`?screen=play&weapon=irons`. The level format can place weapons to pick up, but the first level
has none.

## 7. The Unburied

The valley's dead who were never buried: they walk the fields where they fell. Three kinds
stand in for the full cast of enemies to come. Each has mismatched violet eye pips (the right
one bigger) and a jaw that drops too far once the head has tipped back.

| | **Laid-Out** (common) | **Thresher** (heavy) | **Gleaner** (fast) |
|---|---|---|---|
| looks | tall, stiff and narrow, a grey laying-out nightshirt to the shins, a slipped jaw-strap, a penny over each eye | short, wide and barrel-chested, a sack-cloth smock, one fist bound in harness leather | doubled over, prowling on long arms, an umber apron with empty pockets and a headscarf over one eye |
| speed (patrol / chase) | 0.55 / 1.60 m/s | 0.45 / 1.30 m/s | 0.80 / 2.60 m/s |
| walks | the far path | the far path (or stands guard) | **the near path, so it bumps a planted staff** |
| senses | sight ×1, hearing ×1 | sight ×0.8 | sight ×0.6, hearing ×1.5 |
| rot (staff damage to lay it to rest) | 20 | 32 | 12 |
| flinches | yes | never | yes |
| the Crook | knocks it down | staggers it (a knockdown only when it is open) | knocks it down |
| climbs a fence in | 2 s | 2.5 s | 0.8 s |

Their attacks (the wind-up is the warning; after the "armour" frame a hit no longer stops it):

| attack | wind-up | armoured from | reach | flame lost | notes |
|---|---|---|---|---|---|
| Laid-Out **Swipe** | 0.55 s, the arm rises and the jaw drops | frame 18 | 1.1 m | 0.25 | |
| Laid-Out **Grab** | 0.8 s, both arms out, leaning in | frame 30 | 1.3 m, lunging 0.5 m | 0.10 and more while held | only after he has dodged twice in a row, from 1.1–1.3 m away; a parry trips it |
| Thresher **Overhead** | 0.9 s, both fists up behind its head | at once | 1.2 m | 0.45, and knocks him down | cannot be parried; a miss leaves it open |
| Thresher **Shove** | 0.45 s | at once | 1.0 m | 0.15, and pushes him 1.6 m | close in |
| Gleaner **Rake** | 0.4 s crouch | frame 12 | 1.0 m | 0.12, twice | |
| Gleaner **Glean** | 0.5 s from 1.8–2.6 m away: it drops low, draws its arm back and scuttles in | frame 20 | 1.0 m | 0.20 (it snatches an ember) | if it lands, it hops back and gnaws its fist: the opening. A parry trips it |

- At most two attack him at once, one from each side; the others hold back 2.5 m.
- A zombie hunting him attacks the moment he comes within reach while it is free, so running
  past one costs a dodge or a hit. Bodies do not block: they pass through each other along the
  path.
- A long fight is loud, and loud fights bring the next one in.

**Why they are hard to kill.** With the staff, a Laid-Out takes about twenty hits' worth of rot,
and the knockdowns that let him pin it only come from its openings. Beating one alone takes a
good player 15–20 s of parrying (or 40–50 s of dodging and punishing) and usually costs no more
than a hit or two. Two at once usually kill him. The Thresher takes the better part of a
minute. The Gleaner falls fastest but hits fastest. "Laid to rest" is the only real kill; with
the Lych-irons it takes one hit. Killing is possible, but the game rewards not needing to.

## 8. Lamps

The field's street lamps are dark iron with cold wicks. Tap Hands within 0.8 m of a dead lamp:
he dips the staff's wick in his own flame, reaches up and lights the lamp, then snuffs the wick
with the bell (1.6 s). "Lamp lit" shows for 2 s.

A relit lamp is:
- a **checkpoint**: he relights there after a death;
- a **safe zone**: the dead do not enter its 4 m of light, and it heals him (+0.5 a second);
- **the last ember**, back again.

Warm orange belongs to the lamps he has relit and to nothing else on the field, so the trail of
lit lamps behind him is easy to see.

## 9. The first level: "The Last Field"

The field runs 52 m from left to right, toward the village. Walking straight through takes
under a minute; played carefully it takes four to five minutes. He starts at the left end,
facing right.

```
-26              -19              -10              -2               4                16   26
The Post         Furrows          The Dyke         Lamp B           Threshing Floor  Lych Path
own post,        hedge, decoy,    fence, empty     then the         sleeper, decoy,  decoy, Gleaner,
Lamp A           Z1 patrols       post, Z2         stile (4)        Thresher, gate   Lamp C (end)
```

| stretch | what is there | what it teaches |
|---|---|---|
| **The Post** (−26 to −19) | his own empty post (−24) and Lamp A (−21.5), dead | moving; lighting a lamp |
| **Furrows** (−19 to −10) | a painted sign, a low hedge (cover while cupped), a decoy scarecrow (−14), and a tall hedgerow behind that makes this the dark stretch. Z1, a Laid-Out, patrols −17 to −10 on the far path, waiting 3 s at each end | cup and sneak; watch which way it faces; plant and hide where it will pass and let it walk by |
| **The Dyke** (−10 to −2) | a fence at −9 to jump (the dead climb it slowly) and an empty post at −5. Z2, a Laid-Out, patrols −8 to 0 | jumping; a free place to hide (climb, no plant) |
| **Mid lamp** (−2 to 4) | Lamp B at 1. Lit, it pushes Z2's patrol back out of its light. A stile at 4 | checkpoints; a lamp changes a patrol |
| **The Threshing Floor** (4 to 16) | a pen of wattle hurdles with straw on the floor. Z3, a Laid-Out, sleeps in the straw at 5.5 and wakes to noise. Z4, a Thresher, stands guard at 12.5 facing the way he comes and looks back over the gate for 4 s every 10 s. A decoy at 9. The gate at 15 must be lifted: hold Hands for 2.5 s, and the latch clanks every half second | the fight a careful player survives: the gate cannot be lifted unseen. Parry the shove or dodge the overhead and Crook it while it is open, then lift; or hide near the gate and blind it with Strike a Light. A long fight wakes the sleeper |
| **The Lych Path** (16 to 26) | Z5, a Gleaner, prowls 17 to 23 on the near path, so a staff planted in its way gets bumped. A decoy at 19. Lamp C at 25, and the lych-gate beyond it with an iron shoe behind bars | run: he is faster than it. It attacks as he passes, so dodge through its rake or glean (or take the hit). Lighting Lamp C ends the level |

At most three of the dead are on the screen at once. Lighting Lamp C brings up the end card,
"The lamp is lit.", with **Again** (the level from the start) and **Title**. Once it is lit there
is no pause card: Back, Esc and ❚❚ bring the end card up at once.

## 10. Camera and screen

- The camera looks at the field from the side, at about 64 px per metre on a phone (about 12 m
  of the path across the screen), and never zooms.
- It leads 1.8 m ahead of the way he faces (not while he hangs on the post), so on a phone he
  stands about a third of the way in and a zombie 6 m ahead (as far as one sees) is drawn left
  of the right thumb's buttons, not behind them. With a zombie hunting
  him within 7 m, it shifts 35% toward it, keeping Stook in the middle 60% of the screen. It
  stops 6 m short of the field's ends.
- On a death it holds on the heap; the relight cuts to the lamp behind the curtain.
- **Pause** ("The night holds still"): Resume, Back to the last lamp, Controls (both tables of
  section 1) and Leave the field. Nothing moves under it. Android's Back opens it and closes it;
  leaving the app (or hiding the browser tab) opens it, and it is up on return.

## 11. How it plays, measured

The game's tests play the level with scripted players on fixed seeds of luck:

- A careful player (sneak, hide on the staff or the empty posts, light every lamp, fight only at
  the gate with parries) finishes on every seed tried, usually without a hit, in about 4–5
  minutes.
- A reckless player (walk on, attack everything) dies before the gate on every seed, around the
  stile.
- One Laid-Out, fought with a person's reaction time: won every time, losing at most two hits.
  Two Laid-Outs at once killed him nine times in ten.
- Passing Z1 by hiding works every time; planting in front of a zombie that is watching fails.
- With the Lych-irons, one hit lays a Laid-Out to rest.
