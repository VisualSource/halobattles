# Battles, buildings and maps: the plan

Agreed 2026-12-19. Nothing here is built unless its step says **Done**. How units fight follows Halo Wars ([HALO-WARS.md](HALO-WARS.md)). How a battle is laid out, won and lost follows Empire at War's land battles.

## Match types

One set of rules; only the map and the starting forces differ.

| | Attacker | Defender |
|---|---|---|
| **Planet assault** (the main one) | Starts **holding one capture zone** and lands there, as in EaW, not at the map edge. Takes more zones to field more units | Headquarters, the planet's buildings, turrets |
| **Skirmish** (what we have now) | Two equal sides on a mirrored map | |
| **Stronghold** (homeworlds) | As in an assault | The same rules on a **more linear map with many more defensive points**, so the attacker has to break one line after another |

- **The attacker wins** an assault or stronghold by destroying the headquarters.
- **The defender wins** by beating the attack: nothing left on the field and nothing left to land.
- **At the time limit** (10 minutes, to be tuned), whoever holds more zones wins, and a tie goes to the defender.
- **In a skirmish**, each side has a headquarters and loses when it falls.

## Buildings

- **Production buildings stand on the map.** Each does something during the battle that stops when it's destroyed:
  - **Barracks, vehicle depot, air pad:** send out free defenders now and then, as EaW's garrisons do. These don't count toward the cap.
  - **Generator:** powers the base's turrets (and shields, if we add them).
- **They can only be destroyed, never captured.** The main game already keeps a destroyed building destroyed, even if the defender wins. So a force too weak to take a planet can still hurt it.
- **Emplacements and some turrets can be captured**, as can zones and pads.
- **Neutral buildings**, a few per map, go to whoever takes them: a sensor tower, a repair station.
- **Pads:** hold the ground and build a turret there. A basic one converts to anti-infantry, anti-vehicle or anti-air, as in HW2.
- **Paying:** each battle has a **most you may spend**, per side. In the full game the money comes from the galaxy, which keeps moving during a battle, so the limit stops one battle from draining it. The testbed has no galaxy: there, the limit is simply the budget.

## Generated maps

There will be 100+ planets, too many to draw a map for each. So a planet's map is built from its seed: the same planet always gets the same ground. Hand-made **layouts** decide how a map plays; the seed only chooses among options a layout already allows. This is how XCOM 2 builds its maps ([WFC and XCOM 2 map generation.md](WFC%20and%20XCOM%202%20map%20generation.md)). The main game tried wave function collapse over small tiles for the whole map and dropped it: the maps "didn't read as a made map".

1. **Layout**, hand-made, about ten to start. A JSON graph, not a picture: **rooms** (open areas: circles or polygons), **corridors** (a line between two rooms, with a width) and **roles** (defender base, attacker landing, chokepoint). Traced from HW2 and EaW maps to start.
2. **Carve:** everything is rock, then the rooms and corridors are opened. Seeded noise adds rock clutter and cover inside the rooms; a piece that would close a route is dropped.
3. **Slots** come from the graph: room middles, room edges facing a corridor, corridor middles and mouths (the natural chokes). Each has tags: walking distance from the base, choke, dead end, crossroads.
4. **Fill** the slots by wave function collapse over the slot graph, not a grid: each slot can be empty, a zone, a turret, an emplacement, a building site or a neutral building, and rules narrow it (turrets near the base or on a choke facing the attacker; no two zones side by side; building sites only in base rooms; the attacker lands on the zone furthest from the base). The planet sets the counts: how many turrets and zones, and a **defence level** that raises them for strongholds.
5. **Checks:** both sides can reach each other, the attacker's walk to the first zone is within a band, and there are at least two routes to the base. A map that fails is rolled again from the next seed.

**Variety:** the seed picks the layout, a flip or rotation (8 of each layout), the clutter and the fill. More variety means more layouts, not a smarter solver: XCOM 2 drew complaints about repeats with about 950 hand-made pieces.

**Themes:** snow, temperate, jungle, desert, and so on. The planet sets it. A theme changes the look (ground and rock colours, props) and the clutter (how dense, which shapes: dunes in a desert, thick growth in a jungle), never the layout or the rules, so a layout plays alike everywhere.

**Symmetry:** assault and stronghold layouts don't need it. A skirmish layout is marked as mirrored, and only its left half is used.

The layout, carving, zones and checks come first, then turrets, emplacements and building sites go into slots once those exist (steps 3 to 5).

## Build order

| | Step |
|---|---|
| 1 | Rock blocks sight and direct fire. **Done 2026-12-19**, see "Rock blocks sight and fire" in [DESIGN.md](DESIGN.md) |
| 2 | Maps as JSON, so every entry can carry its own data, and one hand-made assault map (`firebase`): attacker on a zone, defender at a base. **Done 2026-12-19**, see [MAPS.md](MAPS.md) |
| 3 | Buildings with health that block the way: headquarters, barracks, depot, generator. Winning by the headquarters, and the time limit. **Done 2026-12-20**, see "Buildings" in [DESIGN.md](DESIGN.md) |
| 4 | What buildings do: free defenders, and power for turrets. **Free defenders done 2026-12-20** (see "Buildings" in [DESIGN.md](DESIGN.md)); power comes with turrets in step 5 |
| 5 | Turrets and emplacements: pads, capture, the spending limit. **Done 2026-12-20** (power from generators included), see "Turrets and pads" in [DESIGN.md](DESIGN.md) |
| 6 | Neutral buildings. **Done 2026-12-21**: sensor tower and repair station, see "Neutral buildings" in [DESIGN.md](DESIGN.md) |
| 7 | Bots: attack buildings, defend them, build on pads. **Done 2026-12-21**: the attacker wins 55 % on Firebase, see "Bots and buildings" in [DESIGN.md](DESIGN.md) |
| 8 | The map generator: layouts, carving, filling the slots, themes. Then stronghold maps. **First version done 2026-12-21**: 3 assault layouts, 1 stronghold, 2 skirmish (mirrored), 4 themes; see "Generated maps" in [DESIGN.md](DESIGN.md) |

Hand-made maps come before the generator, so that we know what a good map needs before making them by machine.

**Balance:** assaults aren't mirrored, so the mirror tests can't judge them. The main game's target applies: the attacker wins 40-55 % over many seeds.

First numbers on `firebase`, before any buildings (bots, 120 matches each, about 4 minutes a match, no stalls):

| | Attacker wins |
|---|---|
| Equal armies | 24 % |
| Equal armies, the works yard starts neutral | 33 % |
| **Attacker brings 3 more squads** (marine, rocket, scorpion) | **43 %** |
| Both | 79 % |

Not tuned yet: the headquarters, the time limit and turrets will all move these.

## Later

- **Wave defence** as its own mode, like HW2's Terminus Firefight.
- **High ground.**
