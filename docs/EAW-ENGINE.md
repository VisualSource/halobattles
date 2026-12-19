# How Empire at War's engine reads its data (2026-12-18)

A key for reading the XML and Lua in an EaW: Forces of Corruption install. Two sources:

- **Engine**: [EaW Browser Edition](https://github.com/Glenn332/Empire-At-War-Browser-Edition), commit 114c168, a fan rewrite. "The engine" below means this one. Its `progression.md` marks what matches the original and what is its own guess ("Ours:"); those are flagged here too.
- **Data**: the XML and compiled Lua from our own copy (`corruption\Data`).

The engine is **GPL v3**: take ideas and numbers from it, don't copy its code into the game. Its files are in `public/js/game/`.

## Units

### Converting the numbers

Logic runs at 30 frames a second, and several tags are per frame. Land speed also gets `Object_Max_Speed_Multiplier_Land` = **1.56**, so the raw XML is misleading on its own.

| Tag | Real value | AT-ST |
|---|---|---|
| `Max_Speed` | x 30 x 1.56 = units/s | 1.2 -> 56 |
| `Max_Rate_Of_Turn` | x 30 x 1.56 = deg/s | 7.5 -> 351 |
| `OverrideAcceleration` (infantry teams) | x 30 x 30 x 1.56 = units/s² | none: full speed at once |
| projectile `Max_Speed` | x 30 = units/s (no 1.56) | 11 -> 330 |
| `Turret_Rotate_Speed` | radians/s | 3 -> 172 deg/s |
| ranges, `*_Seconds` | as written | 240 |

Distances don't map to our metres directly. Compare **seconds to cross your own range**: trooper 3.7, AT-ST 4.3, T4B 6.1, T2B 1.9. Ours: marine 5.0, scorpion 5.2, warthog 1.8. Already close.

Two traps: a type with `Variant_Of_Existing_Type` inherits every missing tag from its parent (most projectiles), and a *company* is what you buy (4 AT-STs, 9 troopers) while stats are per body.

### Firing

1. `Projectile_Fire_Pulse_Count` shots, `Pulse_Delay` apart. The next burst starts `Recharge_Seconds` after the **start** of the last one, so dps = damage x pulses / recharge.
2. The turret turns first, and the gun only fires within 0.12 rad (7 deg) of the target. Past `Turret_Rotate_Extent_Degrees` a standing unit turns its hull too; a moving one waits.
3. **Aim error**: the aim point moves by up to +-(`Targeting_Fire_Inaccuracy` x distance / max range) on each axis. The value is picked by target category. PLEX rockets are +-35 vs infantry and +-4 vs vehicles at full range.
4. The shot is a real object that hits the first enemy in its path, so a miss can still hit the neighbour.
5. Damage = `Projectile_Damage` x `Damage_To_Armor_Mod[damage type, armour]` x bonuses. Blast damage is added for the others in `Blast_Area_Range`.
6. **`Diminishing_Firepower`**: a hit landing right after another on the same target does 60 %, 70 % after 0.3 s, 90 % after 0.9 s, full after 1 s. Piling everything on one target wastes damage.

Seconds for one body to kill one, every shot hitting, rule 6 left out (shooter on the left):

| | Trooper | PLEX | AT-ST | T2B | T4B | AT-AT |
|---|---|---|---|---|---|---|
| Stormtrooper | 15 | 12 | 182 | 125 | 333 | 1000 |
| PLEX | 30 | 23 | 20 | 12 | 25 | 83 |
| AT-ST | 7 | 5 | 40 | 25 | 83 | 400 |
| T2B | 3 | 2 | 18 | 10 | 45 | 214 |
| T4B | 8 | 6 | 17 | 7 | 9 | 38 |

Counters in EaW are 10-20x, not 2x, and inaccuracy widens them further.

### Choosing a target

Order: (1) anything at or under 33 % health, (2) lowest weight in the type's `Targeting_Priority_Set` (an excluded category is never picked, only ordered), (3) one the gun can hit now, (4) nearest.

It reconsiders every 1-1.5 s, and keeps the current target if that is a first-priority one or will die within `Targeting_Stickiness_Time_Threshold` (5 s) at the damage it is taking. A player's target is never swapped.

### How far a unit strays

| Order | Rule |
|---|---|
| Idle, shot at | Answers if the attacker is within weapon range + `Idle_Chase_Range` (infantry 50, tanks 0) + `Autonomous_Move_Extension_Vs_Attacker` (types that track damage), then walks back |
| Attack-move | The whole group takes a foe one squad finds within range + `Attack_Move_Response_Range` (150). A **leash point keeps moving along the route** at the slowest member's speed; more than 150 from it (further if that foe hit them), the group drops the chase and marches on, unless everyone is already in range |
| Guard | Engages within `Guard_Chase_Range` (200) of the post, gives up at twice that |

### Moving

- **No flow fields.** A\* over rectangles of like ground, one route per group. Ours shares a field per goal, which suits crowds better; nothing to change.
- **Groups** move at the slowest member's speed along a shared route. Members behind speed up, those ahead slow to 40 % at least, and rows get narrower where the gap does.
- **Infantry teams** are one invisible box with soldiers in slots. The box slows for stragglers.
- **Collisions** are predicted 2 s ahead (`LandPredictionTimeInterval`): follow, slow down, go round, or ask an idle friend to step aside at 45 degrees. Nobody pushes; ours does (separation).
- **Crushing**: a unit with `SQUASH` in `LandBehavior` kills an enemy with `Is_Squashable` on touch while moving. `Is_Supercrusher` (AT-AT) also kills light vehicles. No damage roll.

### Map points

A point takes 5-10 s (`Capture_Point_Transition_Time_Seconds`), any enemy in the radius blocks it, and a half-done capture runs back down. Field cap = the faction's base capacity + `Additional_Population_Capacity` of held points. Reinforcements land near a point you hold, after 3 s (`Skirmish_Reinforcement_Delay_Frames` 90).

## Bots

Five layers, each in its own files. The engine runs the original data and Lua through its own version of the decision loop.

| Layer | Files | Answers |
|---|---|---|
| Templates | `BASIC*TEMPLATES`, `AI_TEMPLATES*` | Which kinds of goal are on now, and each category's budget share |
| Goals | `LANDGOALS`, `AI_GOALS*_LAND` | What can be wanted, about what kind of target, how much danger is acceptable |
| Equations | `BASICLANDEQUATIONS`, `AI_EQUATIONS*_LAND*` | How much it is wanted, as a number per target |
| Plans | `DATA\SCRIPTS\AI\*.LUA` | Which units it needs and what they do |
| Free store | `BUSYTACTICALFREESTORE.LUA` | What units with no plan do: heal, garrison, kite, attack nearby, guard |

### The loop

1. **Sweep**: score every (goal, target) pair, at most 20 pairs a frame shared by all bots. Targets are map zones, units, buildings, build pads and reinforcement points.
2. **Filter**: drop pairs scoring 0 or less, pairs whose route is too dangerous (`Reachability`: Low 1000, Medium 3000, High 5000 combat power), and pairs no plan can staff.
3. **Select**, category by category in budget order. Running goals get a bonus of up to 1.6. A category can add a set number of goals per pass (`GoalSetExtensionSize`, 2 if not given); the best is tried first, the rest are drawn at random **weighted by score**, so the bot isn't fully predictable.
4. **Run** the plan. If it fails to start, that goal and target lose 15 points for 20 s.

### Perceptions: what an equation can see

- Everything is summed from `AI_Combat_Power` (trooper 7, AT-ST 70, AT-AT 600), **not** dps or health.
- `EnemyForce` at a place = power spread over each unit's weapon range, on a grid of 60-unit cells (15 x 4), summed over the zone: "who can shoot here". `EnemyUnitConcentration` = power of units standing there.
- No suffix = divided by both armies' total (0-1). `NBTD` = divided by that side's total. `Unnormalized` = raw power.
- `TimeLastSeen` per cell drives scouting.
- **Fog is ignored** for enemy power in this engine: it counts units the bot can't see.

### One goal from start to end: `Clear_Infantry`

1. **Goal** (`LANDGOALS`): about a zone; `High_Threat` allowed; category `Tactical_Targeted`.
2. **Equation**: `100 x (share of all enemy infantry in that zone) - 5 x (share of enemy vehicles there)`. Half their infantry in one zone scores 50.
3. **Plan** (`CLEARINFANTRY.LUA`): `Infantry | Vehicle | Air = 1,5` and `LandHero = 0,2`, i.e. one to five companies and up to two heroes.
4. **Staffing**: one unit at a time, by nearness, tech and how well it counters what is *at the target*. No type over half the group while another will do. If the group can't reach `MinContrastScale`, there is no attack.
5. **Action**: attack-move there, then at each arrival go for the nearest infantry or deadliest enemy, until none is left.

Counters come from the plan library (`PGAICOMMANDS.LUA`), which pairs enemy types with `AntiInfantry`, `AntiVehicle`, `AntiAir` and so on. We haven't read its weights.

### Difficulty

`DIFFICULTYADJUSTMENTS.XML` changes stats more than thinking:

| | Income | Damage | Health | Needed force | Pause between passes |
|---|---|---|---|---|---|
| Easy | 0.5 | 0.6 | 0.4 | 0.67 | 15 s |
| Normal | 1 | 1 | 1 | 1 | 0 |
| Hard | 1.2 | **1.8** | 0.75 | 1.15 | 0 |

## What it means for our sim

Halo Wars leads where the two differ: see [HALO-WARS.md](HALO-WARS.md).

| EaW | Ours | |
|---|---|---|
| Turrets, bursts, aim error | Hull aims, single shots, always hits | Take: the biggest gap in how a fight looks |
| Moving leash on attack-move | `ENGAGE_PAD` only | Take: stops armies being pulled apart |
| Crushing | None | Take: cheap, and gives vehicles a reason to move |
| Nearly dead first, keep a target about to die | Score plus a small bonus for the current target | Try |
| `Diminishing_Firepower` | None | Try if focus fire decides every fight |
| 10-20x counters | 2x / 0.35x | Keep ours: softened on purpose (DESIGN, "Softer counters") |
| A\* with group routes | Flow fields | Keep ours |
| Goals x targets, staffed by counters | Commander with task groups | Later, once units feel right |
| Sees through fog, stat-buff difficulty | Plays by the rules | Avoid |
