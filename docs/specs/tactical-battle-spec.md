# Halo Battles: tactical Battle spec

How a Battle plays out on a 2D top-down Battlefield. It replaces the round-based resolver described in earlier versions of the [game-design spec](game-design-spec.md#battles). Terms follow [GLOSSARY.md](../../GLOSSARY.md). Decisions: [ADR 0004](../adr/0004-real-time-battle-sim.md) (real-time sim) and [ADR 0005](../adr/0005-ai-as-controller.md) (AI as a Controller).

Everything about a Battle **before it starts** (who fights, Locking, waiting Armies) and **after it ends** (capture, Retreat, survivors) stays as written in the game-design spec. This spec covers what happens between those two points.

Every number below is Ruleset or content data. The values given are base-Mod defaults and **first-pass numbers meant to be tuned in playtests**.

## Overview

- A Battle is a **real-time, server-authoritative simulation** on a square-grid **Battlefield** generated for its Planet. The two sides watch it live in the Battle window, which can go full-screen.
- Each Unit Slot fights as one or more **Squad** tokens. Squads move, take cover, hold high ground and fight over **Landing Zones**, and the attacker goes for the defender's **Command Post**. It is not a fight to the death.
- Both sides are run by **Controllers**. In v1 every Controller is the AI, and the only order a player gives is **Retreat**. The AI issues the same orders a player will later, so player control can be added without changing the sim.
- **Fog of war:** a side sees enemy units only within its Sight.
- The damage model is unchanged: Shield → Armor → HP layers, Weapon Types, the To-hit roll, Damage rolls and tiers ([ADR 0003](../adr/0003-dice-damage.md)). Position and terrain change **who can hit whom and how easily**, never how damage is worked out.

## Battlefield

### Size and seed

- The default size is **64 × 48 cells**. A Planet can set its own `battlefield.width` and `battlefield.height`.
- A Battlefield is generated from **the Match seed + the Planet id**, and the **defending Faction**, whose base it holds (a neutral garrison's base when nobody owns the Planet). The ground is the same for the whole Match, so players can learn it; whoever defends shows their own base on it. Each is generated on the Planet's first Battle with that defender, and cached for the Match.
- The client never generates terrain. `BattleStarted` carries the finished grid (see [On the wire](#on-the-wire)).

### Generation

Generation follows [Red Blob Games: terrain from noise](https://www.redblobgames.com/maps/terrain-from-noise/):

1. **Elevation** and **moisture** are two independent noise fields. Each is a sum of octaves, with frequency doubling and amplitude scaled by `persistence` per octave.
2. Each field is **ranked**: a cell's value becomes its rank as a share of the map's cells. A preset's thresholds are therefore shares of the map, so `upTo: 0.12` on the lowest band makes 12% of cells water.
3. Elevation is cut into **bands**, lowest first. The base presets use `water`, `lowland`, `highland` and `peak`, and each band sets its height level.
4. Moisture splits each band into Terrains, driest first. For example, lowland comes out as rough, open or forest.
5. A **Terrain Preset** supplies the noise parameters, the bands, and the Terrains in each. A desert Planet comes out mostly sand and rough; an ice Planet turns its lakes into ice you can walk on. A Planet names its preset in `battlefield.terrainPreset`; otherwise the Ruleset's `battlefield.terrainPreset` applies.
6. **Archetype and layout:** a [Battlefield Archetype](#archetypes-and-fixtures) is picked by the preset's `archetypes` weights or forced by the Planet's `battlefield.archetype`, along with the **defender's edge**. Then a hand-drawn [layout](#layouts) is picked among those tagged for that Archetype and preset (or the one the Planet names), turned so its base sits on the defender's edge, and remixed.
7. **Shaped to the layout,** before the bands: the noise is levelled under its lanes and round its pads, sites and Landing Zones, then its own water, rock and high ground are set (see [Layouts](#layouts)).
8. **The base:** a base [fixture](#archetypes-and-fixtures) for the defending Faction (its own, else a neutral one; a plain Command Post with sites round it if none fits) is stamped at the layout's base slot. It holds the **Command Post**, the **building sites**, the defender's **unit starts**, and any pads it marks. A **feature** fixture goes in each of the layout's feature slots, unless that's on the base.
9. **Connectivity:** the largest region the Ruleset's `pathClass` (Infantry) can walk is the main region. Any edge's deployment strip that doesn't touch it, and the Command Post, gets the fewest blocked cells along a path cleared to the preset's `clear` Terrain. That's a ford through a lake, or a pass through peaks.
10. **Landing Zones** (Control Points in the code) are the layout's, each on the nearest ground of the main region; those it marks are where an attacker can land. Every cell within `battlefield.pointArea` (3) of one becomes `clear` Terrain, level with it, and over a band from 1.5 cells inside that edge to 1.5 outside it, about a third of the cells become the preset's `pointCover` Terrain (`rough` in the base presets), so guards inside the capture radius have cover.
11. **Lanes, pads and sites:** the layout's lanes are painted along their curves, anything on them a ground Unit Class can't cross cleared to `clear` Terrain (a fixture keeps what it was drawn with). Pads are the base's and features' that every ground Unit Class can reach, then the layout's; sites the base's, then the layout's. Each of the layout's goes on the nearest free cell within 6 of its point: reachable, off the lanes and the cells touching them, off the Landing Zones' ground, and 3 cells from other pads and sites.
12. Each stage draws from its own PCG stream: 1 elevation, 2 moisture, 7 point cover, 8 archetype and edge, 9 base, 10 features, 14 the layout's pick and flip, 15 its nudges (3, 6, 11, 12 and 13 were stages since retired, and aren't reused). A new stage takes the next number.
13. Deployment and buildings are placed per Battle (see [Deployment](#deployment)).

### Terrain

Terrains are content (`terrains` kind). Each one has:

- `cover`: a To-hit modifier for attacks **against** a unit standing in it (forest −2, rough −1, open 0);
- `movement`: a cost per Unit Class. A Unit Class missing from it can't enter.
- a placeholder `colour` for the client.

Base-Mod Terrains:

| Terrain | Cover | Infantry | Vehicle | Aircraft | Structure |
|---|---|---|---|---|---|
| Water | 0 | impassable | impassable | 1 | – |
| Open | 0 | 1 | 1 | 1 | – |
| Forest | −2 | 1.5 | impassable | 1 | – |
| Rough | −1 | 2 | 1.5 | 1 | – |
| Peak | 0 | impassable | impassable | 1 | – |
| Ice | 0 | 1.5 | 2 | 1 | – |
| Snow | 0 | 1.5 | 1.5 | 1 | – |
| Sand | 0 | 1.5 | 1 | 1 | – |

- **Aircraft** (a Unit Class with `air: true`) move over every Terrain at cost 1. They get neither cover nor the high-ground bonus, and they give neither to an attacker or take either from one.
- Structures never move.

### Height

- A cell's **height level** comes from its elevation band: in the base presets, `water` and `lowland` are 0, `highland` 1 and `peak` 2. Water and peak cells hold no ground units.
- **High ground:** a ground attacker on a higher level than its ground target gets **+2** on the To-hit roll.
- **Range and Sight:** a ground unit gets **+1 cell of range and Sight per height level above its ground target**, at most +2 (`heightReach`, `heightLevels`).
- **Line of sight:** a line between two ground cells is blocked by a cell on it higher than both ends, or by Terrain that obscures more than `sightObscured` (2) in all: a forest cell obscures 1, a peak 3, so more than 2 forest cells or one peak block it. A side can't see or fire past it; the test runs only for pairs already within Sight or range. A line to or from an aircraft is never blocked. A pad's own sight round itself ignores it.

## Squads

- A **Squad** is a Unit Slot, or part of one, in battle: one unit type, a count, and **each member's own Shield, Armor and HP**. It sits in one cell, whatever its count.
- **Squad size:** a Unit Slot deploys as squads of at most its Unit Class's `squadSize` members (base Mod: infantry 4, vehicles, aircraft and artillery 2; structures and a class without one, a single squad). 10 Marines fight as squads of 4, 4 and 2. Every squad of a slot keeps the slot's place, so the survivors go back to it together.
- Squads never split or merge mid-Battle.
- Each armed or unarmed building is a stationary combatant in one cell, whatever its size; bigger footprints can come with building sites (see [Later](#later)). Unarmed buildings are now targets (see [Buildings](#buildings)).
- **Occupancy:** one ground Squad or building per cell. An Aircraft Squad can share a cell with one ground Squad, but not with another Aircraft Squad. Squads can't pass through each other; pathfinding routes around them.

### Deployment

- **Defender:** in its base, as its owner's [defence layout](#defence-layout) places it. A building the layout places takes its site; the rest take their own slot's site (Building Slot *n*, site *n*) if it's free, else the first free one, and past the sites stand by the Command Post. Stack *n* deploys round the start the layout gives it, else round the base's unit start *n*; past the base's starts, round the [Command Post](#the-command-post).
- **Attacker:** lands at one of the Landing Zones in the farther half from the base, which the Battle seed picks, and holds it from the start. It Retreats off the map edge nearest it. A player choosing where to land is for later (#92, #57).
- **Formations:** a Stack deploys in the shape of its 3 × 5 slot grid. The front row faces the enemy, and empty slots leave gaps. An attacking Army's slots are laid out the same way, 15 slots per formation, in slot order. A slot that lands on a blocked cell moves to the nearest free passable cell (breadth-first, ties to the lowest cell index).

## Time and movement

- **Start delay:** when an Army arrives, the Planet Locks and both sides deploy at once, but the fighting waits `battle.startDelay` (15 s). That gives players time to open the Battle and see the layout. The window counts down meanwhile. A Battle decided on arrival (one side has nothing that can fight) ends at once.
- **Setup phase** (#68): the sim runs through the start delay, at its usual rate, as a setup phase for the defender. Its first ticks (`Setup`, the delay's worth) are setup; the fighting starts after them.
  - Only the defender moves, and only if its side can build a pad turret at all: a neutral garrison always can; a player once they hold a Tech that unlocks one of their Faction's. It's there to take pads: its AI sends a squad only to a pad it can walk to, take, and walk back from to a held point before the fighting starts, valuing a pad at 5 against 2 for holding a point. One squad goes for each pad, in setup and after: at 5, a pad shared three ways still beat guarding, and a whole base walked to one (#115). Roles and sentry beats wait for the fighting. A defender that can't build waits on its points, as before the setup phase existed.
  - The attacker only watches. A Retreat ordered in setup counts its countdown from the first fighting tick.
  - Nothing fires; points can't change hands; no side wins or loses.
  - Captures and turret builds take their usual times (`captureSeconds`, `padBuildSeconds`), so a turret started in setup finishes early in the fight.
  - The 3-minute time cap counts fighting time only. On the wire, `tick` counts from the start of setup; the client takes `startDelay`'s worth off for the Battle clock.
  - Measured: letting every defender move in setup cost it 6–10 points of Starting Kit Battles even with no turret to buy, as its squads were caught off their points and its scout's one run was spent before the attacker moved. Limited to defenders that can build, setup leaves those Battles where they were.
- The sim **steps at 10 Hz** (100 ms), the Ruleset's `battle.ticksPerSecond` (#116). Every duration in seconds is converted to whole ticks, rounded to the nearest one.
- **Lockstep:** each 5 Hz match tick runs the sim steps that are due (2 at 10 Hz) for every Battle, each Battle in its own goroutine, all joined before the tick returns, then handles the results in Battle id order. That's safe because Battles share no state and make no Nakama calls. It needs no clocks, so pause and the Lab's speed (a multiple of real time) work unchanged. Views still go out once per match tick; if they look rough in 3D, raising the match tick rate is a separate change.
- **The rate travels with the Battle:** match logs record it (`rate`), and a log from before has none and replays at 5. Each `BattleView` carries it (`tick_rate`), and the client works out the Battle clock from it.
- Within a tick, the order is fixed:
  1. apply orders;
  2. move;
  3. fire;
  4. remove the dead;
  5. update Control Points;
  6. check the end conditions.

  Squads act in id order inside each step. Damage dealt in a tick is applied as it happens, so a Squad killed earlier in the fire step doesn't fire.
- **Movement:** a Squad gains `speed` cells' worth of movement points per second. Entering a cell costs the Terrain `cost` for its Unit Class, ×1.5 on a diagonal (8-way movement). It moves when it has enough points saved.
- **Pathfinding:** A* over the cost grid, with an octile-distance heuristic. A diagonal step can't cut past a blocked corner. A squad whose next cell is occupied waits; after 1 s it finds a way round the squads in its way. If it's already within 3 cells of its goal, it stops there instead.
- **Distance** for range and Sight is the straight-line distance between cell centres.

## Combat

### Stats

The `combat` block loses `initiative` and gains:

| Field | Meaning |
|---|---|
| `speed` | cells per second; 0 for Structures |
| `range` | the farthest a unit can fire, in cells |
| `minRange` | optional; the closest it can fire (artillery) |
| `fireInterval` | seconds between volleys |
| `sight` | Sight radius in cells |

The Ruleset's `classDefaults` holds the default value of each field per Unit Class, and a unit or building sets only the fields where it differs from them:

| Unit Class | `speed` | `range` | `fireInterval` | `sight` |
|---|---|---|---|---|
| Infantry | 1.5 | 5 | 1.5 s | 8 |
| Vehicle | 2.5 | 7 | 2 s | 9 |
| Aircraft | 4 | 6 | 1.5 s | 11 |
| Structure | 0 | 8 | 2 s | 10 |

### Firing

- **Each member fires on its own turn** (#117): once every `fireInterval`, at its own point in it, spread evenly by its place in the squad's line-up (the dead go from the front), and squads are offset by id. So a squad's fire comes as a steady stream, not all at once; damage per second is as it was. A member fires when its turn comes, its squad has a target, and that target is visible to its side and in range; a turn with no target is lost, not saved.
- **Target lock:** a squad keeps the target it picked (below) while it can hit it: until it dies or leaves range or Sight. An Attack or Hold order clears the lock; a Move doesn't, so a squad keeps firing at its target on the move. An ordered target (a player's Attack, a Task Force's one target) comes before the lock.
- **Target:** the Controller's `attack` target if it has one, then its locked target. Otherwise the Squad picks a visible enemy in range that it can target (tier not `none`): the best tier first, then one its side has fired on in the last 3 s (**focus fire**, so squads finish targets together), then the fewest members left, then the nearest, then the lowest id. This applies to every side, players included. In the Starting Kit balance test it moved attacker wins from 49% / 50% to 43% / 46%. In the big three-Stack case (#40) it moved them from 64% / 54% to 59% / 50%.
- **A volley** is the members of one squad firing in one tick, each making its own attack against the target Squad; the client draws it as a tracer. Each attack is the usual To-hit roll and, on a hit, the Damage roll, with Advantage or Disadvantage from the tier.
- **To-hit modifiers**, added to each d20 roll (after Advantage or Disadvantage picks it) and then compared with `toHit`:
  - +2 for high ground ([Height](#height));
  - the target cell's Terrain `cover`.

  Neither applies when the attacker or the target is an Aircraft.
- **Where damage lands:** each hit goes to the target Squad's **front member**, the living member with the lowest index. It goes through the layers as in ADR 0003, and damage left over after that member dies is wasted. The next hit lands on the new front member. The Squad's count falls as members die.
- A Squad under a `retreat` order never fires.

## Sight and fog of war

- Each unit has a `sight` radius, plus its height bonus. A **side sees the union** of its Squads' and buildings' Sight.
- **Always visible to both sides:** the terrain, and every Landing Zone with its owner and capture progress.
- **The Command Post** (#124): the defender always sees its own; the attacker sees it only in Sight, as a building, and the Battle window keeps drawing it where it was last seen. Its health shows only while it's in view.
- **Visible only within Sight:** enemy Squads.
- **Muzzle flash:** a Squad that fires is seen by the side it fired on for 3 s after each volley, wherever it stands. A turret that outranges the Sight of what it shoots still gives itself away, and the side being hit always knows its shooter.
- **Buildings:** the defender always sees its own. An attacker sees an enemy building once it comes into Sight, and the client keeps a **last-seen marker** for it after that.
- **The server filters each side's data** (see [On the wire](#on-the-wire)). Hidden enemies are never sent, so fog can't be cheated.
- Line of sight is not modelled: Sight is a plain radius.

## Objectives

### The Command Post

- Every Battlefield has a **Command Post**, the defender's, neutral garrisons included: an objective structure that exists only for the Battle and takes no Building Slot. It never fires.
- **Its stats** are the Ruleset's `battle.commandPost` (base Mod, first pass: Structure class, 0 Shield, 60 Armor, 150 HP), with no Tech Boosts.
- **Where:** the main-region cell nearest the middle of the map that holds no Landing Zone, pad, start or building site. #99's archetypes will place it on the defender's ground instead.

### Landing Zones

Landing Zones are what the code calls Control Points. Holding them powers the Command Post's shield, lands reinforcements, and can win the Battle (see [Winning](#winning)).

- A Battlefield has its layout's Landing Zones, each layout its own number (3 or 4 in the base Mod), in the main region; the layout marks those an attacker can land at, on its far side from the base.
- **Nobody holds them** when the Battle starts, except the one the attacker lands at. The defender takes them like anyone else.
- **Capture:** a point changes hands after one side has a ground Squad within **2 cells** of it, and the other side has none, for **5 s** in a row. If the lone side leaves or the other side arrives, progress resets.
- **Aircraft** neither capture nor contest a point, and nor do buildings: only ground Squads hold ground.
- **Contested:** when both sides are in range, nothing changes.

### Winning

- **Attacker wins** by:
  - **destroying the Command Post**. Wiping out the defence leaves it standing to be destroyed, and the time cap still runs;
  - **holding every Landing Zone** for `battle.zoneHoldSeconds` (30 s) in a row; losing one starts the count again;
  - holding **more Landing Zones than the defender at the time cap**.

  A defender that Retreats abandons the Battle: once its Retreat is over, its Command Post blows up and the attacker wins. An empty Planet, enemy or neutral, with no units and no buildings, is captured with no Battle at all.
- **Why ground wins** (#115, from [the battle-structure research](../research/rts-battle-structure-eaw-halo-wars-2.md)): neither Empire at War nor Halo Wars 2 hands the timer to the defender. The attacker lands holding one zone, so a defender that takes none loses at the cap. A Raid is unchanged.
  - **The defender's AI** values taking a zone at 2 while it holds fewer than the attacker (otherwise 1.2). At 3, as much as holding one, it measured 62% / 61% / 52% / 54%, but its squads left an enemy in plain view alone for the zones. The attacker's AI is unchanged.
  - **Measured**, attacker wins over 100 seeds, both sides at Hard (UNSC attacks, Covenant attacks, then the same with three Stacks a side):

    | | UNSC | Covenant | Big: UNSC | Big: Covenant |
    |---|---|---|---|---|
    | Before: the cap to the defender | 47% | 54% | 28% | 37% |
    | The cap scored by zones | 58% | 68% | 39% | 43% |
    | + all zones held 30 s wins | 70% | 75% | 46% | 47% |
    | + the defender retakes when behind | 64% | 60% | 50% | 53% |

    | + the defender leaves a quiet Command Post, and knows when it's shelled (below) | 47% | 57% | 36% | 43% |

  - **A defender behind on zones doesn't guard a quiet Command Post:** while it holds fewer zones than the attacker and has seen no enemy within 12 cells of the Command Post lately, it has no goal to hold it, so its squads go for zones and pads. Standing by the Command Post brings no shield back up, and loses at the cap. Seen in the Lab on seed 1: its last Spectre sat by the Command Post for three minutes while one Marine held a zone.
  - **Threat to the Command Post** counts enemies seen within 12 cells of it (6 for any other goal): a vehicle shells it from 7, and its guards never counted that as a threat.
  - **Falling back to the Command Post** (step 5b) lasts 30 s past the last sighting of twice the defender's numbers, where it had lasted until the defender held a zone again.

    Before those three, as first built, 16–25% of Battles ended on zones and 5–17% at the cap; a 60 s hold measured within 2 points of 30 s, and a 3 min cap 57–62% (both with the retake at 3). As built now, 5–12% end on zones and 7–14% at the cap, and fights last 131–143 s. Covenant attacks sit 2 points over the 40–55% target and big UNSC attacks 4 under, left for the balance pass.
- **Defender wins** by:
  - the **time cap, 4 min** of fighting, counted after the start delay, if it holds as many Landing Zones as the attacker or more;
  - **elimination**: the attacker has no Squads left;
  - the attacker **Retreating** ([Retreat](#retreat-in-battle)).
- **Mutual wipe-out**, or both sides finishing a Retreat on the same tick: the defender keeps the Planet, as before.
- An attacker win captures the Planet; a defender win sends the attacker into Retreat. A beaten defender's surviving units, whether escaped or still on the field, Retreat too, unless they're a neutral garrison, which loses them. All of this follows the game-design spec's [Ending](game-design-spec.md#ending) rules.

### Buildings

- Buildings are a **secondary objective**. A building destroyed in Battle is **destroyed for real**: its Building Slot is freed, there's no refund, and anything queued in it is cancelled. That stays true even if the defender wins.
- Destroying buildings has no effect on the win conditions.
- A building with no `combat` block gets the Ruleset's `battle.structure` (Unit Class Structure, 0/20/30), so it can be hit. It never fires and doesn't count for elimination.

## Build pads

Spots on the Battlefield where a side that holds one can build a turret, as on Empire at War's ground maps.

- **Placement:** where the layout draws them, and the base's and features' own (see [Generation](#generation)): never on a lane or the cells touching one, so a turret never narrows it; on ground every ground Unit Class can reach; at least 3 cells from other pads and sites.
- **Owners at the start:** every pad starts with no owner. The defender takes them in the setup phase (see [Time and movement](#time-and-movement)).
- **Capture:** like a Control Point, using the same radius and time: one side's ground squads alone near it for `captureSeconds` take it. A pad with a turret on it can't be captured; the enemy has to destroy the turret first. A pad being built on can be captured, which cancels the build without a refund.
- **Building:** the side holding an empty pad can build one turret on it. A turret is a Building with `padTurret: true` and a `combat` block, of the side's own Faction. It costs that Building's `cost`, paid at once from the player's Resources, the same pool as the galaxy. It's built after `battle.padBuildSeconds` (10 s), and it exists only for this Battle. The base Mod's pad turrets are the Turret and the Plasma Turret.
- **Who decides:** a player builds with the Battle window's button; the Battle AI never spends a player's money, but a galaxy Bot buys for its own side (see the Bot spec). A **neutral garrison** has no economy, so it gets `battle.neutralFunds` (400 Credits, 100 Materials and 40 Alloys, two turrets' worth) for the Battle, and its AI builds turrets on the pads it holds, the cheapest it can afford first.
- **Winning:** a defender's pad turrets count against its elimination, like its armed buildings. An attacker's don't: an attacker with only turrets left has lost.
- **Cooldown:** a pad whose turret is destroyed can be taken at once, but can't be built on again for `battle.padCooldown` (20 s).
- **After the Battle:** pad turrets are gone, whoever won. They aren't Planet buildings.
- **Fog:** a side sees a pad's owner, capture, turret and build as they are only for its own pads and those in its Sight; others as it last saw them, which at the start is unowned. A side that loses one of its pads out of Sight learns it has, but not what's built on it after. A pad's cell is always shown, as part of the map. The Battle AI plans from the same picture.
- **On the wire:** each pad in `BattleView`, as the side sees it: its cell, owner, capture progress, any turret's squad id, and any build under way with the tick it finishes. The command is `BattleBuildTurret {planet, pad, building}`.

## Retreat in Battle

- **Either side** can Retreat. A **neutral** garrison never does. A defender with no other Planet to Retreat to can't, and its button is disabled.
- Pressing **Retreat** starts a countdown of `battle.retreatCountdown` (10 s) of fighting. Ordered during the start delay, it counts from the first tick. The side keeps fighting meanwhile, and pressing again calls it off.
- When the countdown ends, every squad on that side that can move turns for its **exit**:
  - the attacker's exit is its own edge;
  - each defending squad's exit is the map edge nearest to it.

  A Retreating squad holds fire, doesn't count for Control Points, and takes no more orders. Enemies keep firing at it.
- A squad that reaches its exit's deployment strip (`deployDepth` cells in from the edge) **leaves the field**. When every squad of the side that could move has left or died, the Battle ends and **the other side wins**. Both sides finishing on the same tick goes to the defender.
- Units that escape return to full layers and become a Retreating Army under the game-design spec's [Retreat](game-design-spec.md#retreat) rules.
  - **Attacker Retreats:** the defender keeps the Planet.
  - **Defender Retreats:** the attacker captures the Planet. Its buildings left standing are destroyed as on capture, and the escaped units Retreat to the defender's nearest friendly Planet.
- Buildings can't Retreat; they stay behind.
- In v1 the AI never Retreats on its own.
- The order is logged with its tick in the Battle's input log.

## Controllers

- Each side has one **Controller**. Each tick it receives that side's **filtered view** of the Battle (the same data its client would get) and returns **orders**:
  - `move(squad, cell, pace?)`: an optional pace caps its speed on this move, so squads can keep together; it doesn't apply to a Retreat
  - `attack(squad, target)`
  - `hold(squad)`: stay put and fire at anything in range
  - `retreat(side)`
- The sim only carries out orders. It never decides anything for a side beyond automatic target picking when no `attack` order is set.
- **v1 Controllers:**
  - the **AI Controller** runs both sides, and the neutral garrison;
  - a player's input is merged on top of their side's AI. The player's `retreat` overrides every AI order for that side.
- Later, player control means a Controller that forwards the player's orders, with the AI filling in for any Squad the player hasn't ordered.
- Player orders arrive as commands and are validated like any other command: the Battle exists, the player is one of its sides, the Squad is theirs. They apply on the next sim tick.

## AI

The AI Controller has a Commander and a planner per Squad ([ADR 0005](../adr/0005-ai-as-controller.md)), with Task Forces between them ([ADR 0007](../adr/0007-battle-ai-task-forces.md)).

### Commander (side level)

- It scores **goals** with a utility formula and assigns one goal to each Squad. Each goal's score depends on:
  - the goal's value;
  - distance;
  - the enemy strength the side can see near it;
  - the Squads already assigned to it, so all Squads don't pile onto one point. A Task Force's goal (below) loses nothing for them until it has at least 2 Squads and at least 1.5 × its `mass` weight × the threat seen there in members (with no threat seen, any 2 Squads will do); then it spreads out like any other.
- **Threatened points:** holding a point is worth 1 + 3 × (threat seen there ÷ the side's strength) times more, so guards leave a quiet point for one under attack. At 2, Task Force attackers won 59% of Starting Kit Battles; at 3, 51%.
- **Matchups:** a kill or raid goal's score is scaled by the squad's tier against the target: ×1.15 for Advantage, ×0.9 for Disadvantage. Kept mild: at ×1.5 and ×0.6 the attacker, free to pick its fights while the defender is tied to its points, won 75% of Starting Kit Battles.
- Caution's threat penalty applies to every goal except holding a point: a threatened point is the one to hold.
- An **armed building** the side has seen adds threat to goals within its reach, counted like a 5-member squad. A turret outranges infantry, so its threat goes as far as it can shoot.
- Threat counts enemy squads the side has **seen lately**, not only those in view: each is remembered where it was last seen for 10 s, or until that spot is back in Sight without it. Without this, a squad that sighted the enemy, turned away, and lost sight of it turned straight back, over and over.
- A squad's current goal scores a quarter more (**stickiness**), so near-ties don't flip it back and forth.
- **Guard posts:** a guard settled on its point moves to the best ground within capture radius of it, so it still holds the point. Where there's cover there, it picks among covered cells only. Then it prefers high ground, then more cover by its `cover` weight, then the side facing the attacker's edge. It moves only if the post is clearly better than where it stands. Leaving cover for open high ground cost the defender: Covenant attacks on UNSC rose from 53% to 62% wins.
- Any positive `cover` weight makes a side want cover and covered posts. A cutoff of 1 had left the Covenant (0.9) out in the open while UNSC attackers took covered, high firing positions.
- **Arriving:** a squad has reached a Landing Zone or pad only within the capture radius, where it counts; one stopped further out by a crowd is sent on (#109).
- **Sentry beats:** a guard settled on its point walks a short beat every 8 s, but only while its side knows of no enemy: to a covered cell within 2 cells of the point, or else a spot that far out each way. It pauses there 3 s, then returns. Staying inside the capture radius keeps the point contested. Walking out to 4 cells and to nearby pads got guards caught away from their points: attacker wins rose from 54% to 59%. This version costs about 2 points.
- **Under fire:** a squad an armed building fired on in the last 3 s breaks off its plan for it. If it can hurt the building, it goes after it (stopping to fire once in range) until the building is dead or out of sight. If it can't hurt it, it moves to the nearest cell outside the building's reach. Enemy squads that fire on it are left to the Commander, which sees them by their muzzle flash: breaking off for every shooter won Starting Kit attackers 70% of Battles instead of 50%.
- **Leash:** a squad guarding a point goes after the enemy it can see and hurt, best matchup first and then nearest, that comes within 6 cells × its aggression weight of the point, moving to a firing position and stopping to fire. It goes back to the point once that enemy dies or leaves the leash. Its goal stays "defend" throughout. Armed buildings count as enemies here, and a shooter it can hurt comes first, out to the leash plus its own range: a Warthog (range 7) firing on a guard from just off its leash isn't left unanswered. At 8 cells, guards left their points open often enough to tip balance toward the attacker. Without answering shooters past the leash, Task Force attackers won 71% / 75% of Starting Kit Battles and 86–88% of big ones.
- **The Command Post:** the attacker values assaulting it at 4, more than any other goal. The defender values holding it at 3, scaled up by the threat near it as a point's defence is, except in setup, where it's 1, so pads come first. A Landing Zone is worth 1.2 to take, 1 to the defender to hold and 0.6 to the attacker. First-pass numbers, untuned (#95). Threat raises only the defender's defend goals: an attacker holding a Landing Zone under fire isn't worth more for it, or it stands there and dies.
- **Targets:** when a squad or a Task Force picks what to fire on, an armed enemy comes before an unarmed one (a building, the Command Post), unless it's the force's own job: an assault's Command Post, a raid's building.
- **Urgency:** the attacker's caution falls as the time cap nears: × (1 − fighting time ÷ time cap), so a stalled attack pushes rather than sitting out the clock on the points it holds. A Bot attack that took one point and sat on it till the cap, short of the two it needed, was what showed this.
- **Goals:**
  - `capturePoint(p)`
  - `defendPoint(p)`
  - `raidBuilding(b)`: only buildings the side has seen
  - `killSquad(s)`: only Squads in view
  - `scout(area)`: the fallback when no enemy has been seen
- It only knows what its side's filtered view shows.

### Task Forces

- A Squad the Commander gives a capture, kill or raid goal joins that goal's **Task Force**. A Task Force has at most 4 Squads; a goal with more gets more Task Forces. A Squad stays in the Task Force it was in, and new ones fill free places in id order, so a Task Force going in is never pulled back to gather.
- **Gathering:** a new Task Force first meets at a **stage** 8 cells from its goal, toward where its Squads are. Each further Task Force on the goal stages on a bearing turned about 51° from the last, alternating sides, so a big force comes in from more than one side. The stage is the nearest cell to that point every member can stand on.
- **Going in:** the Task Forces on a goal go in together once all have gathered, or once one has waited 20 s. A member counts as gathered within 3 cells of the stage, or once it has got as near as it can. One stopped by a fight on the way is sent on to the stage after it.
- No gathering for a Task Force already within 11 cells of its goal, after a moving target (kill), or for the defender while its Command Post is under fire.
- **Moving together:** once going, every Move a member's plan sends carries the Task Force's **pace**, its slowest member's speed, so faster units don't arrive alone.
- **One target:** once a second, each Task Force names a target among the enemies in contact with it: ones that fired on a member in the last 3 s, or that a member that can hurt them has within its range + 2 cells. It picks one that fired on a member first, then the one it already has, then the one most of its members can hurt, then the fewest members left, then the nearest. Each member gets an `attack` order on it and fires on it whenever it's in range, while it goes on with its plan. With the sim's focus fire, a Task Force finishes one squad at a time. Measured with three Stacks a side, attacker wins went from 64% / 60% to 61% / 57%; with Starting Kits they were unchanged at 53% / 51%.
- **Roles by Unit Class:** each Unit Class has a `taskForceRole`, which defaults to `follow`:
  - `lead` (base Vehicles) goes in first, at the force's pace;
  - `follow` (base Infantry) keeps 3 cells further from the goal than the nearest leader while the leaders get nearer, and comes on once they reach the goal or have got no nearer for 2 s (fighting, or stuck);
  - `hunt` (base Aircraft) fires on its own target, an enemy in contact that it fights at a better tier than any of the force's other members, if there is one. Otherwise it uses the force's target.
- **Not breaking off:** a member doesn't leave its plan to fight the target. Every way of doing so that was tried (anything in Sight, anything nearly in range, only shooters) won Starting Kit attackers 72–84% of Battles: they took firing positions with high ground and cover that guards, tied to their points, couldn't answer. With guards answering shooters off the leash, letting only the leaders break off still won big Battles 77–82%.
- **Staffing (#115, after Empire at War's land AI):** a Task Force goal (capture, kill, raid, assault) is taken only if the side's squads free to go could beat what's there.
  - Strength is Command Points per living member (1 a member for a unit with none; an armed building counts 5). What's there is the enemies seen near the goal, and its target if that's armed.
  - A squad's strength against them is its own times its `tierFit` against each (Counter 3, Advantage 2, Normal 1, Disadvantage 0.5), averaged by their strength. Four Marines (4) against two Spectres (6) bring 2; two Marines and two Warthogs bring 7.
  - The goal is taken if that adds up to at least 1.1 times theirs (`minContrast`). A force gathers for 1.5 times (`margin`), counted the same way, before others spread to other goals. Each time a force on that goal regrouped in the last 60 s adds 0.1 to both, so it comes back bigger. These are EaW's defaults (`MinContrastScale`, `MaxContrastScale`, `PerFailureContrastAdjust`).
  - A squad already on a goal sees it through, as EaW keeps a running plan: re-checking flipped squads between a point and a fight every second.
  - If no Task Force goal can be staffed, none is ruled out: a Battle has no reinforcements to wait for, and holding back loses at the time cap.
  - Replaced a rule that had a squad at Disadvantage against a shooter fall back to a friend in its force that wasn't: with staffing it made no difference beyond noise, on seed 1 or over 100 seeds.
- **Measured (#115)** with staffing, and the attacker scouting only once the shield is down and only once: Starting Kit attackers win 64% / 63%, and with three Stacks a side, 67% / 71%, up from 47% / 57% and 36% / 43%. Above the 40–55% target: the attacker keeps its forces together now, and the defence hasn't been retuned to match. Staffing the attacker alone measured the same.
- **Measured** with roles and guards answering: Starting Kit attackers win 51% / 51%, and with three Stacks a side, 52% / 55%.
- A member under fire still answers as it would alone (see **Under fire** above). Scouts, skirmishers and guards on their points aren't in Task Forces.
- **Measured:** with gathering but no threatened-point value, Starting Kit attackers won 71% / 73%; without gathering, 60% / 57%. Retakes that gathered while the hold timer ran cost the defender about 10 points.

### Roles

On top of the usual goals, the Commander gives some squads a job:

- **Scouts** (the defender only, once it has at least 2 mobile squads): about 20% × its `scout` weight of them, at least 1 and at most 3, roam to the part of the map the side has looked at least lately. Blocks are 8 × 8 cells; the pick leans toward the attacker's edge and away from the side's own points. A scout keeps its waypoint until it gets there. A defender with fewer than 3 mobile squads, such as a small neutral garrison, scouts **once**: after its scout has fallen back, every squad stays for the points. Units tagged `scout` go first, then small squads (1–2 units), then the fastest; units tagged `skirmisher` only if nothing else fits.
- **Skirmishers:** a handful of squads a side can spare beyond one per point for the defender (held or to win back) and two per point for the attacker: 10% × its `aggression` weight of its mobile squads, but never fewer than 1 or more than 5. With the scouts' 20%, a 3-squad side gets 1 scout and no skirmisher; a 10-squad side, 2 scouts and 1 skirmisher. They find and delay the enemy for the main force; they aren't the main force. If the force shrinks and there are too many, the newest go back to the usual goals. Each patrols a round of the Control Points and the halfway marks between them. Units tagged `skirmisher` go first, then the fastest.
- **Contact:** a scout that meets the enemy falls back. So does a skirmisher, unless the nearest enemy in its Sight is one it doesn't have Disadvantage against and doesn't outnumber it 1.5 to 1; that one it hunts. Falling back goes to the nearest point the side holds, or else the nearest friendly squad. Once there the squad rests for 20 s as an ordinary squad before it can take a role again.
- A unit's `roles` hint is content (see [Content additions](#content-additions)). The base Warthog and Ghost are scouts; the Hornet and Banshee are skirmishers.
- **Measured** with three Stacks a side: scouts spot the attacker sooner (2.6 s instead of 3.3 s) at a cost of 2–3 points of the defender's win rate. That's down from 7 points before scouts fell back, when they fought and died alone. With Starting Kits, a two-squad defender's single scouting run moved attacker wins from 59% / 51% to 54% / 53%; letting it keep scouting made them 63% / 59%, as the points went unguarded.

### Squad planner (GOAP)

- Each Squad plans with **Goal-Oriented Action Planning**: the cheapest steps from its facts now to the facts its goal wants, searched over the few states the facts make.
- **Facts:**
  - `atGoal`: within capture radius of its point, or close to any other goal
  - `inRange`: its target can be hit from where it stands
  - `inCover`: on a Terrain with cover
  - `nearFriendly`: another of its side's squads within 3 cells
  - `atStandoff`: in range of its target, and further from it than the target's own range
- **What a goal wants:**
  - capture and scout: `atGoal`;
  - defend: `atGoal`, and `inCover` too when the Faction's `cover` weight is above 0 and there's cover by the point;
  - kill and raid: `inRange`, `atStandoff` too against a target it kites (below), and `nearFriendly` too when the squad is under half strength and the Faction's `caution` weight is 1 or more.
- **Actions**, each with a cost in seconds of walking, or a flat cost scaled by a weight:
  - `goTo` the goal;
  - `approach`: a firing position in range of the target, trading the walk against high ground and cover by the `cover` weight (this covers the spec's `takeHighGround`);
  - `takeCover`: the nearest covered cell within 3;
  - `regroup`: to the nearest friendly squad;
  - `keepDistance`: against a target it kites, a firing position further from the target than the target's range, chosen like `approach`.
- **Kiting:** a squad kites an armed enemy that can hurt it, that's slower, and that's shorter-ranged: in the base Mod, vehicles and aircraft against infantry. It fires from beyond the enemy's range. When the enemy comes within its own range, a squad fighting it (a guard on its leash, or one answering fire) moves back out to such a cell rather than standing. With no room to back off, it holds and fires where it is. Kiting changes only where a squad fights from, never whether: the leash and **Under fire** rules still decide that. Measured over 100 seeds, a 3-Warthog squad against 10 Grunts kept 2.59 Warthogs on average when attacking (2.38 before) and 2.71 when defending (2.14). Win rates barely moved. With Task Forces, Starting Kit attackers won 54% / 44%, and with three Stacks a side, 53% / 51%.
- **Budget:** plans are at most 4 actions deep.
- **When it replans:** a Control Point changes hands, it loses a member, or otherwise once a second, staggered by Squad id. A replan whose next step hasn't changed keeps the destination it already sent, since every new destination costs a path.
- **Code and data:** goals, actions and facts are Go code. Their **weights** are content: a Faction's optional `ai` block of `aggression`, `caution`, `cover`, `raid`, `scout` and `mass` (how much strength over the threat a Task Force wants), each defaulting to 1. The base Covenant lean keener (aggression 1.05, caution 0.9, cover 0.9); the UNSC lean careful (aggression 0.95, caution 1.1, cover 1.25). Keep them close to 1: aggression especially is a strong lever, and at 1.4 the Covenant won 80% of their attacks. The planner looks up weights **per Squad** even though v1 only has Faction weights, so per-unit weights can be added later (see [Later](#later)). A neutral garrison plays the defaults.
- **Determinism:** ties between equal plan costs or equal goal scores go to the earlier goal or the action declared first, and squads are planned in id order. Any randomness comes from the Battle RNG.

### Movement among other squads

- Long routes are A* over the terrain alone. Other squads are handled locally: a blocked squad waits; after 1 s it re-routes, or swaps places with an idle friendly; within 3 cells of its goal it stops.
- **Soft obstacles:** the re-route counts a cell another squad stands on as extra cost on top of its Terrain, not as a wall: +4 for a friendly, +8 for an enemy, which won't make way. So A* weighs going round a crowd against waiting for a gap, and a squad in a one-cell gap doesn't cut the map in two.
- If jams show up in play, the next step is grid steering (sidestep into a free neighbouring cell that's no further from the goal). After that would come flow fields for the few shared destinations (points and exits), or a cooperative reservation table. Continuous-space avoidance (RVO/ORCA) doesn't fit a one-squad-per-cell grid.

## Determinism and the input log

- A Battle is a pure function of **(Battlefield, forces, seed, player orders by tick)**. The AI is part of that function.
- The server keeps each Battle's **input log** (forces, seed, and every player order with its tick) until the Match ends. A test or debug tool can re-simulate any Battle from it exactly.
- There's no replay UI in v1.

## On the wire

- **`BattleView`**, in each side's View: the Battle as that side sees it. That's the sim tick, the attacker's edge, the side's own squads plus the enemies in its Sight, every Landing Zone, and the Command Post, which both sides always see. Each squad carries its id, side, unit, cell, count, starting count, its front member's layers, and whether it's the Command Post.
  - It's diffed and upserted in `ViewDelta` like any other entity, so it changes every tick while anything moves. Fog is enforced where the server builds it, in the sim's `Snapshot(side)`.
  - **The Battlefield** goes only in `ViewFull` and `BattleStarted`: width, height, the Terrain id table, then one Terrain index and one height level per cell. Deltas leave it out, and the client keeps it.
- **`BattleStarted`**: the two sides, the Planet, the start time and the Battlefield.
- **`BattleTick`**: one tick's volleys, `{actor, target, shots, hits, kills, shieldDmg, armorDmg, hpDmg}`. It's sent to a side only on ticks with fire that side may know about: fire at its own squads, or by or at squads it can see. Its muzzle flash makes every shooter visible to the side it hits, so `actor` is 0 only for fire between Squads a side can't see, and that fire isn't sent at all.
- **Commands:** `BattleRetreat {planet}` and `BattleCancelRetreat {planet}`. A Battle is keyed by its Planet on the wire, as the other Battle messages are.
- A side that reconnects gets the Battle's current filtered state in its `ViewFull`. It doesn't get a replay.
- Other players with Vision see only the Locked flag and `BattleEnded`, as before.

## Watching

![A Battle in full screen: the Battlefield with Control Points A–C and four build pads, and the side column with points, pads, both sides' squads and the latest fire](images/battle-full-screen.png)

- The Battle window shows the Battlefield above each side's squads and the latest fire. A button (or Esc to leave) makes it **full-screen**: the map fills the screen and the rest moves to a side column. The galaxy keeps running underneath.
- It's rendered with **three.js and an orthographic top-down camera**, with no new dependency:
  - the terrain is one data texture on a plane, in placeholder Terrain colours, lighter per height level, with a faint checker so cells read;
  - fog of war is a second mask texture, cleared within your squads' Sight, which the client works out from content the same way the server does;
  - squads are tokens in the side's colour: circles for ground units, triangles for flyers, squares for buildings, each with a count badge;
  - Control Points are rings in the holder's colour, with an arc for capture progress in the taker's;
  - volleys are drawn as tracers from shooters you can see, with a flash where hits land, bigger on a kill.
- The client **interpolates** Squad positions between ticks, unless the player prefers reduced motion.
- The camera **pans by drag and zooms with the wheel** inside the map bounds, from the whole map down to a fifth of it, and never rotates.
- The window's **Retreat** button stays in place. It's disabled when Retreat isn't allowed, and while the countdown runs it shows the time left and "Cancel".
- Players who aren't sides see only "Battle in progress", as before.

## Performance

- **Budget:** ≤ 2 ms per Battle step on the server for 45 Squads a side plus 12 buildings, enforced by a Go benchmark test.
- **Work done only on change:**
  - paths are recomputed when blocked or when the goal changes;
  - a squad's next destination is re-sent only when its plan's next step changes, or once a second while chasing a moving target;
  - GOAP replans only on events or the staggered fallback.
- **Work done every tick** (cheap at this size, the first to revisit): Sight (`see()` checks every pair of squads), target picking (each firing squad scans every squad), and Control Point presence (every point against every squad).
- **Measured:** about 0.16 ms a step and about 8 KB allocated, for 45 squads a side plus 12 buildings (at 10 Hz, #116). A* uses a typed binary heap and pooled working memory, so a path call allocates only its result.

### Performance ideas, not needed yet

Each one waits until a profile or real play shows the cost. Rough order: cheapest and likeliest first.

- **Server, per tick:**
  - **A spatial grid for squads** (buckets of, say, 8 × 8 cells), so Sight, target picking and point presence look only at nearby squads instead of all of them. Worth it once Battles grow well past 45 squads a side.
  - **Sight only on change:** recompute a side's visibility only when one of its squads or an enemy changes cell. Most ticks most squads don't move.
  - **Flow fields** for the shared destinations (each Control Point and each exit edge, per Unit Class): one Dijkstra pass per Battle, after which any squad heading there follows it with no A*. Chasing a moving target still uses A*.
  - **Fewer allocations in the AI planner:** reuse its open list and best-cost table between squads, as A* does.
  - **Native pathfinding** (Rust or C), last: see [Later](#later).
- **Wire:**
  - `BattleView` is upserted whole in `ViewDelta` about 5 times a second, roughly 2 KB in a big fight. If bandwidth matters, send squad-level diffs (moved, hurt, gone) instead.
- **Client:**
  - The fog mask is rebuilt from every own squad's Sight on each update. Rebuild it only when an own squad changes cell.
  - Squad tokens allocate a small vector per frame for the curved movement. Reuse one.
  - Count badges are DOM elements (about 100 at most). If that ever shows in profiles, draw them into the scene instead.
- **Saving Matches:** a running Battle's sim isn't plain data (see the `shortcut:` on `game.Battle`). To save one, store its input log (forces, seed, player orders by tick) and re-simulate.

## Pacing

- Two evenly matched forces should fight for about **1–3 minutes**.
- The two Starting Kits should stay roughly even, with a lean to the defender allowed: either one attacking wins 40–55% of the time, on a range of seeded Battlefields, each side playing its Faction's AI weights. A heavy lean to the defender is as much a problem as one to the attacker.
- A Go test checks both over 100 seeds per matchup. When last tuned (Battlefield layout, #64): about 77 s per Battle; UNSC attacking wins 54%, Covenant attacking 54%. Three Stacks a side, still skipped under #40: 50% / 54%.
- **During v4 (#115) it stays skipped** until the last step; see [Done when](#done-when).
- **During v3 (#95) the test is skipped**, since the AI and the rules are changing; `HALO_BALANCE=1` runs it to measure. After the Command Post (#98), Starting Kit attackers win 69% / 63%. Balance is tuned once every v3 sub-issue is in.
- The test covers **big Battles** too (three Starting Kit Stacks a side), skipped under #40 until the map generation rework (#64) settles; the current figures are in the line above. They were 73% / 67% before roles, the paused hold timer, guard posts, and cover for any positive weight, and 64% / 54% before focus fire.
- Mirror matches with neutral weights showed the attacker winning about 60% before two AI fixes: caution no longer makes defenders abandon threatened points, and the defender hurries to retake a point while the hold timer runs.

## Ruleset additions

These are replaced: the Initiative die, the Round duration and the Round cap.

| Field | Default |
|---|---|
| `battlefield.width` × `battlefield.height` | 64 × 48 |
| `battlefield.terrainPreset` | `base:temperate` |
| `battlefield.pathClass` | `base:infantry` |
| `battlefield.deployDepth` | 4 cells |
| `battlefield.pointArea` | 3 cells |
| `battle.startDelay` | 15 s |
| `battle.timeCap` | 240 s |
| `battle.zoneHoldSeconds` | 30 s |
| `battle.raidTime` | 100 s |
| `battle.raidCap` | 10 Command Points |
| `battle.captureRadius` | 2 cells |
| `battle.captureSeconds` | 5 |
| `battle.commandPost` | Structure class, 0 Shield, 60 Armor, 150 HP |
| `battle.highGroundToHit` | +2 |
| `battle.heightReach` | +1 cell of range and Sight per level above the target |
| `battle.heightLevels` | 2 |
| `battle.sightObscured` | 2 |
| `battle.structure` | Unit Class Structure, 0/20/30 |
| `battle.classDefaults` | see [Stats](#stats) |
| `battle.retreatCountdown` | 10 s |
| `battle.startReach` | 8 cells |
| `battle.padBuildSeconds` | 10 s |
| `battle.neutralFunds` | 400 Credits, 100 Materials, 40 Alloys |

## Content additions

- **`terrains`** kind: `cover`, `colour`, and `movement` (a cost per Unit Class).
- **`terrainPresets`** kind:
  - `noise`: frequency, octaves and persistence;
  - `pointCover`: an optional Terrain scattered round each Landing Zone's clear ground as cover;
  - `archetypes`: optional weights for `open`, `river`, `ridge` and `ruins` (none: an open field);
  - `bands`: each with `upTo`, `height`, and its `terrains` by moisture `upTo`;
  - `clear`: the Terrain and height used to cut a path.

  The base Mod ships `base:temperate`, `base:desert` and `base:ice`.
- **Planet** (in a map): an optional `battlefield {terrainPreset, archetype, width, height}`.
- **`fixtures`** kind (#99): a hand-made piece of Battlefield as ASCII art, with `kind` `base` or `feature`, an optional `faction` (a base's), `archetypes`, `weight`, `rotate`, `mirror`, a `key` from characters to a `terrain` (or `clear` or `cover`) and an optional `height`, `markers` (`commandPost`, `site`, `unitStart`, `pad`, `cover`), and the `map` rows. A base has exactly one `commandPost`. The base Mod ships a UNSC firebase, a Covenant outpost and a neutral outpost, plus a crash site, trench line, Forerunner ruin and bridge.
- **Faction:** an optional `ai` weight block.
- **Building:** an optional `padTurret` flag: it can be built on a build pad in Battle (it needs a `combat` block).
- **Unit Class:** an optional `squadSize`, the most members one of its squads has (see [Squads](#squads)); none means one squad per Unit Slot.
- **Unit Class:** an optional `taskForceRole`, `lead`, `follow` or `hunt`: its part in a Battle AI Task Force (see [Task Forces](#task-forces)). The base Vehicles lead and Aircraft hunt.
- **Unit:** an optional `roles` list, `scout` and/or `skirmisher`: hints for which units the Battle AI picks for those jobs first.
- **`combat` block:** see [Stats](#stats).

## Tactical Battles v3

Planned (#95), not built. Each part below is its own issue. As each one lands it replaces the matching section above, and this section shrinks. Research: [procedural RTS map generation](../research/procedural-rts-map-generation.md), [RTS bots that are fun to fight](../research/rts-bot-ai-fun.md).

Why: Battles have 2–6 tokens a side on a 64×48 grid, the maps read as haphazard, and three Control Points don't feel like a military objective. Before changing any of that, we need a way to see what the AI is thinking.

### The Battle Lab

Built (#97). A dev and design tool, never shipped to players.

- **Where:** a `/lab` route in the game client, present only in dev builds. It reuses the client's sign-in, socket and Battlefield drawing.
- **How it runs:** a `battle_lab` Nakama match type that is registered only when the server starts with `HALO_DEV=1`. The page creates one, then sends it setup and control messages. The match loop steps the sim at the chosen speed and sends back the state and the AI's decision trace. The same logic is testable from Go.
- **Setup:** the Terrain Preset or archetype, the seed, and each side's units, Faction and AI weights.
- **Running:** pause, step, speed, and restart on the same seed.
- **Viewing:**
  - fog for both sides, the attacker only, or the defender only;
  - each Task Force's goal, route and target drawn on the map;
  - a decision log that can be filtered by squad.
- **Replays:** load a Battle from a match log (`HALO_MATCH_LOG`) and replay it.
- **Command:** either side, or both, can be put under your command instead of the AI. This is the test bed for [Command](#command). Until #92 there are no controls to give orders, so a commanded side's squads hold and fire.
- **The AI's reasons:** each Commander pass, a side's AI records every goal it listed (its worth, the threat seen near it, the strength it needs), the goal each squad took with its score broken into factors (worth, distance, others on it, matchup, threat, already on it), and its Task Forces.
- **Mockup first:** an HTML mockup of the page is agreed before the page is built.

### The Command Post (built, #98)

Now in [Objectives](#objectives). As planned:

- Every Battlefield has a **Command Post** on the defender's side, neutral garrisons included. It's an objective structure that exists only for the Battle and takes no Building Slot. The defender's buildings form a base around it.
- **The attacker wins** by destroying the Command Post, and only that; a defender that Retreats blows its own.
- **The defender wins** at the time cap, by eliminating the attacker, or when the attacker Retreats.
- **The hold timer is dropped.**
- Control Points become **Landing Zones**. The side that holds one can land [reinforcements](#reinforcements) there. Build pads stay as they are.

### Archetypes and fixtures

Built (#99): now in [Generation](#generation), [Deployment](#deployment) and [Landing Zones](#landing-zones). As planned:

Battlefields get structure from authored content. Noise only dresses the space in between.

- **Archetypes** set a Battlefield's shape. Each Terrain Preset gives weights for the ones it can use. The first four:
  - an open field;
  - a river with 2–3 crossings;
  - a ridge line or a valley;
  - ruins: a city grid of blocks and streets.
- **Fixtures** are hand-authored pieces stamped into open space. Examples: a firebase, a bridge, a crash site, a Forerunner structure, a trench line. Each is a JSONC file in the Mod, drawn as ASCII art:
  - a key maps each character to a Terrain or a height;
  - markers place cover, pads and building sites;
  - it says which archetypes and presets can use it, and whether it may be rotated or mirrored.
- Generation stamps a weighted few fixtures, each stage in a new PCG stream (8 and up). The existing streams keep their numbers, so seeds keep their maps where nothing else changed.
- **Later:** an editor page for fixtures; a [3D drawing](#later) of the Battlefield (#93), with the 2D view kept as the overview.

### Raids

**Raid** is a galaxy order alongside Attack (#66). Built.

- **Raiders:** a unit with one of the Ruleset's `battle.raidRoles` (`scout`, `infiltration` and `shock` in the base Mod) can raid. A Stack can raid only if every unit in it can, and its Command Points are at most the Ruleset's `battle.raidCap` (10). In the base Mod:
  - UNSC: the ODST (`infiltration`) and a new M121 Jackrabbit, a light scout vehicle from the Vehicle Depot (`scout`). The Warthog loses `scout`.
  - Covenant: the Elite and the Jackal Sniper (`infiltration`), the Spectre (`shock`), and the Revenant (`scout`). The Ghost loses `scout`.
- **Ordering:** while a Stack that can raid is dragged on the galaxy map, each Planet it could raid shows a **raid slot** left of its name: "raid" and an empty Stack oval, lit like a Stack pile when the drag is over it. Dropping the Stack there orders a Raid. Any Planet that isn't yours or a Teammate's can be raided. A Raid can be re-ordered like any Army and stays a Raid; dropped on a Planet's ordinary target it becomes an Attack. The slot gets an HTML mockup first.
- **Hidden:** a raiding Army is seen only by its owner and spectators, all the way to its target, even past Planets the defender can see. The defender learns of it when the Battle starts.
- **Arrival:** at a Planet with no buildings, there's no Battle; the raiders Retreat home, and their owner is told why. The raid slot doesn't show on a Planet you can see has no buildings.
- **The Battle:** the same Battlefield, Landing Zone and setup phase as an Attack.
  - **The goal** is destroying the Planet's buildings within `battle.raidTime` (100 s) of fighting; the raiders need time to find them.
  - **The ends:** the raiders win by destroying every building. The defender wins by wiping them out, or when the time is up; the raiders may also Retreat, as now.
  - **The Command Post** stands, but isn't a raid target, and destroying it decides nothing.
  - **The defender can't Retreat:** there's nothing to save by leaving.
- **Afterwards:** buildings destroyed are gone from the Planet, whoever won, and the Planet never changes hands. The surviving raiders go home as an ordinary, visible Retreating Army.
- **The AI:** raiders get no assault or Landing Zone goals, and their raid goals are worth what an assault is (4 × the Raid weight). The defender gets a defend goal on each of its buildings, worth more under threat, besides holding the Command Post. Bots don't order Raids yet.
- **Shown:** the Battle panel shows "Raid", the time left, and the buildings left and destroyed, a count public to both sides; the report says how many were destroyed. A Raid's marker is dimmed for its owner. The Lab's setup has a Raid option.
- **Later** (#101): a Tech and a detector building that spot Raids coming to your Planets within a number of hops of it, larger Raids easier to spot; and taking Techs by raiding a Lab.

### Command

A player can command their side of a Battle instead of the AI (#92). The AI then serves only as the **Auto-resolve**. Built.

- **Choosing:**
  - Each player sets a default, **Command** or **Auto** (the default), in a new full-screen **Settings** dialog (the house Base UI `Dialog`, as the faction picker) opened from a gear in the play screen's header, the main menu's bottom-right corner, and the header on the lobby and results screens (an icon only, there); later settings go there too. It's kept in the browser and sent to the server on joining a Match and on each change, so it carries over between Matches. A change affects only Battles that start after it.
  - The Battle window has the same switch, Auto or You command, for your side of that Battle: yours to change during its setup, starting from the default.
  - A Battle you defend uses your default. Bots always auto-resolve; Teammates and spectators watch.
- **The choice is fixed when the fighting starts.** Change it in the Battle window during setup; after that, on Auto you watch and can't take over. If you're commanding and you disconnect, the AI takes over for the rest of that Battle, and reconnecting doesn't hand it back. A replay records each change and its tick.
- **When a Battle you command starts,** its window opens on its own, with a toast.
- **Controls,** RTS-style:
  - **Selecting:** click a squad, drag a box, Shift to add or take away, Esc to clear. Only your own mobile squads: not buildings or turrets.
  - **Orders:** right-click the ground to **Move**, an enemy to **Attack** it; **A** then a click to **Attack-move** (move, stopping to fight what it meets); **H** to **Hold**. Several squads sent to one spot keep their shape round it.
  - **Shown:** selected squads draw a line to where they're going, red to an attack target, and a marker flashes where you clicked.
  - **The selection strip** in the Battle window lists what's selected (unit, count, health), with Hold and Attack-move buttons, so it all works without the keyboard.
  - **Setup:** a commanding defender can move squads, and take pads by moving onto them. The attacker's orders wait for the fighting, as now.
  - Retreat and pad turrets work as now. Guard and scout are for later; control groups came with [RTS controls](#rts-controls-step-6).
- **Squads you haven't ordered** hold their position and fire at whatever comes in range.
- **Wire:** one `BattleOrder` op (planet, kind, squads, cell, target). The server checks the squads are yours and the Battle is yours to command; orders go into the Battle's log, so replays stay exact.
- **The Lab** uses the same controls, so "You command" there works, and is where they're tried first.
- **Mockup first:** an HTML mockup of the Settings window, the Army window's toggle, and a commanded Battle (drag box, selection, order lines, selection strip) is agreed before they're built.

### Reinforcements

Late game: an Army can join a Battle already running (#57). Built.

- **The Dropship:** a UNSC **Pelican** or a Covenant **Phantom**, unlocked by a Rare Tech (Pelican Dropship after Air Wing, trained at the Air Pad; Phantom Dropship after Banshee Flight, trained at the Summit). It has a `carry` capacity in Command Points (12 each for now), and combat stats, because anti-air can shoot it down, but it never fires.
- **Who lands:** an Army with a Dropship ending its move at a Planet Locked by a Battle in which its owner or a Teammate is a side. One only passing through waits, as now, and keeps its order. Battles stay one player against one: anyone else waits, as now, and so does an Army with no Dropship. What fits in the Dropships lands; the rest waits in orbit.
- **Raids:** only the defender can reinforce one; raiders can't.
- **Only at a Landing Zone** the side holds. A side holding none keeps its reinforcements in orbit until it takes one.
- **Once a Battle:** each Dropship lands troops once per Battle. After it flies out it waits in orbit, and can't land again until the next Battle; units it couldn't carry wait with it. (This feeds picking which units to land, #102.)
- **The flight:** the Dropship enters the field at the corner opposite the Landing Zone and flies there, over everything; it drops its units round the Landing Zone and flies back out the way it came. Both sides see it, as a squad in flight.
- **Where:** a commanding player sees their Dropships in orbit as a list in the Battle window, and drags one onto a Landing Zone they hold to send it. Otherwise the AI sends it once it has waited `battle.landingDelay` (20 s) in orbit, so a commander has that long to choose: the attacker to the Landing Zone it holds nearest the Command Post, the defender to the one nearest its own.
- **In the sim:** a landing is a logged input that adds the Dropship and, on touchdown, its squads; the AI takes new squads into its plans as it thinks. Each squad records the player who owns it.
- **Anti-air** (#100): only units and buildings with the `aa` role can fire on a Dropship: the UNSC M9 Wolverine, the Covenant AA Wraith, and the AA Turret and AA Plasma Turret, Planet buildings that can also go on build pads. Each fires on a Dropship in reach before anything else, even an ordered target. This is automatic: nobody orders it, the AI doesn't chase Dropships, and a Landing Zone's holder gets no protection for now.
  - The Dropship takes normal damage, on the way in and on the way out.
  - At touchdown it loses the same share of each kind of troop as it has lost of its total Shield, Armor and HP, rounded to the nearest unit. A Pelican that has taken half of its 60 lands half its troops.
  - Shot down before touchdown, everything aboard is lost. Shot down on the way out, only the ship is.
- **Afterwards:** survivors go back to their own owners. A Teammate's Retreat home, as they can't stop on another player's Planet. The Dropship rejoins its owner's survivors, or goes home alone if none are left.
- **Cost:** none for now, neither Resources nor Command Points. The Dropship's carry capacity is the only limit. Add a cost later if playtests show it's needed.
- **Shown:** a Reinforcements line in the Battle window (for example "Pelican · 8 units · landing at LZ B"), the list of Dropships in orbit to drag from when you command, and a note in the Army window that it will land in the Battle. A small mockup is agreed first.
- **Bots** don't build or use Dropships yet.
- **Later:**
  - an orbit panel in the Battle window: pick units waiting in orbit and place them at a Landing Zone, and a Dropship flies them there (#102);

### Defence layout

A Planet's owner lays out its defence ahead of time, as on Empire at War's ground maps (#91). Built.

- **Where:** a **Layout** button next to **Stacks** in the Planet window, on your own Planets, opens the Layout window, built like the Battle window. It shows the Battlefield you'd defend the Planet on (the Match's, with your Faction's base) with no fog: the base, the Command Post, its building sites, your Stacks' starts, and the Landing Zones and pads for context.
- **Who:** only the owner. Teammates can't, and Bots keep the default.
- **Buildings** go only on building sites: the base's, and the rest the generator spreads over the defender's side of the map. Drag one onto another site; onto a taken one, the two swap. A building the layout doesn't place, a new one included, takes a free site (see [Deployment](#deployment)).
- **Stacks:** drag a Stack's start anywhere within `battle.startReach` (8) cells of the Command Post or a site with one of your buildings on it. It still deploys in its 3 × 5 shape round it, front row facing the attacker. A start that's out of reach by the next Battle (its building gone) falls back to the default.
- **When:** any time but while the Planet is Locked by a Battle. Changes apply to the next Battle there. **Reset to default** clears it.
- **Raids** use it too. Armies waiting at the Planet that join as defenders deploy round the Command Post, as before.
- **A capture** clears the Stacks' starts and keeps the sites the Building Slots stand on.
- **The Command Post** stays where the base puts it. Turrets and pads are unchanged.
- **Wire:** `RequestDefenceLayout {planet}` and `SetDefenceLayout {planet, sites, starts}` (the whole layout; empty resets it), each answered with a `DefenceLayout` to the sender: the Battlefield, its Command Post, sites, Landing Zones, attacker landings and pads, the reach, where each building and Stack starts, and the layout as set. The layout lives on the Planet in the game state and goes into the defender's `Force`, so replays stay exact.
- **The Lab:** a Defender layout toggle shows the same editor on the Lab's Battlefield, in place of the map; each change rebuilds the Battle on it, paused at the start, and Reset layout clears it. The setup sends the layout with the defender's side, and the Field message says where each building and Stack starts.

### 3D drawing

A 3D view of the Battlefield (#93), replacing the 2D one in the Battle window; the 2D drawing stays for the defence layout and as the overview. The sim stays a grid with heights: only the drawing changes. Prototyped in the Lab first, the working prototype standing as its mockup; built into the Battle window behind `VITE_USE_3D_BATTLE_VIEW=true` while it's tried out, the 2D view staying the default until then.

- **In the Lab:** a 2D / 3D switch on the map.
- **Keys:** the camera's keys work while the pointer is over the Battlefield, and there they're taken before the galaxy map's, so it doesn't pan too.
- **Tech:** plain three.js, already a dependency.
- **Camera:** RTS-style, a perspective camera tilted about 55°; pan by dragging or the arrow keys, zoom with the wheel, rotate with a middle-drag or Q/E; it stays over the map.
- **Terrain:** a height mesh, terraced: each height level a step with cliffs between, in the Terrain colours with a little noise; water is a flat see-through plane.
- **Cover:** placeholder dressing: instanced trees on forest, rocks on rough ground, low blocks for a fixture's cover cells.
- **Units:** placeholder shapes in the side's colour (capsules for infantry, boxes for vehicles, cones for aircraft, flying; blocks for buildings and the Command Post), each squad's living members, up to 4, set out in its cell; instanced. A unit with a `model` (a .glb in its Mod's assets, facing +z, a cell 1 unit wide) is drawn as that instead, facing where it's going, infantry too. A model is one body mesh coloured by vertex colours, plus an optional mesh whose material is named `trim`, which takes the side's colour; a second body mesh is left out, with a console warning. The base Mod's are low-poly placeholders from `tools/models/gen.mjs` (the Marine and Grunt) and a Warthog, Scorpion, Banshee, Ghost and Hornet made apart from them; variants inherit their parent's.
- **Movement:** each move glides over the time updates are arriving at (a running average, so a squad keeps moving cell to cell rather than stopping between, whatever the Lab's speed), and vehicles and aircraft turn to their new heading at up to 7 radians a second rather than snapping.
- **Effects and fog:** tracers and hit flashes as in 2D; fog darkens the ground from the same visibility; Landing Zones, pads, order lines and the selection drawn on the ground.
- **Overview:** a 2D minimap in a corner; clicking it moves the camera there.
- **Commanding:** the same controls: clicks go to the ground under the pointer, and the box select is on screen.
- **Budget:** 60 fps at 45 squads a side of up to 4 members, plus buildings.
- **Not watching** (the server side of #93; built): the Battle window tells the server which Battle you have open (`WatchBattle {planet}`, "" for none). Only that Battle's view carries squads' cells, orders and layers, pads, Landing Zones and the tick, and only its fire (`BattleTick`) is sent to you. Every other Battle you're a side of comes as a **summary** (`BattleView.summary`): its clock (from `started`), Retreat, the Raid score, Dropships and the commanded flag, and for the Battle report, every squad your side has seen, the dead too, at its last known count, with no cell or layers. The server keeps that report for each side from what it sees and the fire it could see, kills and all, and every view, open or not, carries each side's damage dealt from the same count, so the report is whole whichever Battles you opened. A summary changes only when a count does, not every tick. Bots read the game state, not the wire, so nothing changes for them.
- **Order of work:** terrain and camera; units and effects; fog and overlays; commanding; the minimap; the not-watching change. Each is checked in the Lab before the next.

### Layouts

Hand-drawn lane plans that each Battlefield remixes (#104), as Empire at War's and Halo Wars 2's maps are made by hand: a person decides where the routes, objectives and defences go, and the generator only varies them. Every Battlefield is remixed from one, so content needs at least one (loading fails without); replays regenerate theirs the same way.

- **Content:** a new kind, `layouts`, as JSON a map editor can edit. Every point is a share of the map's width and height (0 to 1), so a layout fits any size, and it's drawn with the attacker's edge at the top (y 0) and the defender's at the bottom (y 1):
  - `base`: the base fixture's slot;
  - `landingZones`: each with `at`, and `attacker: true` on those an attacker can land at; a layout sets its own number;
  - `lanes`: each a line through `points`, `width` cells wide (2 if left out);
  - `areas`: shapes (`points`) of `water`, `blocked` (cliff, rock), `high` (with its `height`) or `cover`;
  - `pads`, `sites` and `features` (slots for feature fixtures): points;
  - `archetypes`, `presets`, `weight` and `mirror`, as fixtures have.
- **The base Mod's six:** two lanes, three lanes, a ring round a hill, river crossings, a pass through a ridge, and a ruined city grid.
- **Remixing a layout:** it's turned (and flipped, if it allows) so its base sits on the defender's edge; each point is nudged by up to 2 cells, the same point by the same amount, so lanes stay joined; each lane follows a smooth curve through its points (Catmull-Rom, so bends are rounded, not corners), as a line of cells each sharing a side with the next; the ground is then molded to the lane, never the lane to the ground, and the lane painted on it; everything off the lanes and areas is the preset's noise terrain; each feature slot takes a feature fixture picked by weight. The terrain is molded to the plan before it's cut into bands: along each lane's route, and round each pad, site and Landing Zone, the elevation is set to the lowest band every ground Unit Class can cross, easing back to the noise over the next 6 cells, so lanes run on level ground and hills, peaks and lakes sit between them. Areas then set the elevation over that, so the preset decides their look: water is its lowest band (a lake, or ice), blocked its top band, high ground the band at that height, and cover its point cover.
- **Choosing one:** a Planet in a map can name one (`battlefield.layout`); otherwise the seed picks one by weight among those that suit the Planet's Archetype and preset. Archetypes are tags on layouts: a layout draws its own river or ridge.
- **The base:** the base fixture is stamped at the base slot; its own building sites and unit starts come first, then the layout's sites. Its pads, then the layout's.
- **In the Lab:** a Layout picker ("any" lets the seed pick); SHOW → Routes draws each lane as it winds.
- **Later:** a layout page in the editor.

### Route graph (dropped)

Tried for #104 and dropped for [layouts](#layouts): routes joining the base, Landing Zones and points of interest, laid over noise terrain, first filled round with Wave Function Collapse over 4 × 4 authored tiles, then winding over the noise. Both placed things in ways that didn't read as a made map.

### Order of work

1. ~~Squads by Unit Class~~ (#96): now in [Squads](#squads).
2. ~~The Battle Lab~~ (#97): built.
3. ~~The Command Post and Landing Zones~~ (#98): now in [Objectives](#objectives).
4. ~~Archetypes and fixtures~~ (#99): now in [Generation](#generation).
5. ~~Raids~~ (#66): built; see [Raids](#raids).
6. ~~Command~~ (#92): built; see [Command](#command).
7. ~~Reinforcements~~ (#57): built; see [Reinforcements](#reinforcements).
8. ~~3D drawing~~ (#93): built, behind a flag; see [3D drawing](#3d-drawing).

Related: ~~the defence layout~~ (#91), built; see [Defence layout](#defence-layout). Measured in the Lab: big Battles favouring the attacker (#40), and an AI that chooses to Retreat (#61).

## Tactical Battles v4

Planned (#115), not built. Each step below is its own sub-issue. As each one lands it replaces the matching section above, and this section shrinks. Research: [RTS bots that are fun to fight](../research/rts-bot-ai-fun.md).

Why: after the 2026-11-05 playtest (#107) the Battle AI still feels poor, frustrating and unfair. Large forces lost to small ones, squads didn't lock on to targets, fire came in lumps, and the controls felt loose. v4 moves the units toward Halo Wars 2's rock-paper-scissors, rebuilds the AI as one Hard AI that the lower difficulties limit, adds rules the 3D view now makes visible, and tightens the RTS controls.

### Done when

The playtest complaints become tests:

- **Size counts:** a force twice the size, of the same mix, wins at least 90% of Battles.
- **Counters work:** in the [duel matrix](#the-duel-matrix), every `counter`, and every triangle Advantage against Disadvantage, wins at least 80% at equal Command Points (built, #118).
- **Peers are even:** units of one peer group fight each other to 40–60% (built, #118).
- **Balance:** the Starting Kits stay at 40–55% attacker wins (see [Pacing](#pacing)).

The balance test stays skipped while v4 is built (`HALO_BALANCE=1` measures it), as it was for v3; balance is tuned once, after the last step.

### Counters (step 3)

Built (#118).

- **A fifth tier, `counter`:** Advantage on the To-hit roll, and the Damage roll's dice rolled twice and added (a Marine's 1d4 becomes 2d4), like a D&D critical. It reads plainly in a log ("rolled 2d4 = 6") and keeps [ADR 0003](../adr/0003-dice-damage.md)'s rule against multipliers. `advantage`, `normal`, `disadvantage` and `none` are unchanged.
- **The triangle:** each Unit Class sets its units' default tiers (`tiers` on the class), and a unit lists only the tiers where it differs. The loader lays a unit's own tiers over its class's, so everything after it (the sim, the Bot, unit info) sees them merged; a Unit Variant that sets one of its parent's to `null` falls back to the class's.

  | Unit Class | Advantage vs | Disadvantage vs |
  |---|---|---|
  | Infantry | Aircraft | Vehicle |
  | Vehicle | Infantry | Aircraft |
  | Aircraft | Vehicle | Infantry |

  Structure keeps its tiers. Basic infantry (Marines, Grunts) become strong against aircraft and normal against infantry.
- **The Artillery class goes.** Artillery is a profile, not a class: a Vehicle with a long `range`, a `minRange` and the `hangBack` [behaviour](#unit-behaviours-step-5a). `artillery.jsonc`, its class default and the `artillery` tier entries on the Hunters, Jackal Sniper, Locust and Wraith AA are removed. Loading fails on a tier for a Unit Class that doesn't exist.
- **Named counters:** everything not listed plays its class default.

  | `counter` vs | UNSC | Covenant | Forerunner |
  |---|---|---|---|
  | Vehicle | ODST, Scorpion | Elite, Hunters, Wraith | Enforcer, Retriever |
  | Aircraft | Wolverine, Warthog M12 Rocket | Wraith AA | — |
  | Infantry | Jackrabbit | Jackal Sniper | Promethean Knight |
  | Structure | Rhino | Locust | — |

  The Pelican and Phantom stay unarmed; the Warthog M12A and M12G1 keep Advantage against vehicles. Forerunners, a neutral garrison, have no anti-air counter. The Enforcer, like the Scorpion and Wraith, can't hit aircraft: as the only heavy vehicle that could, it beat every gunship.
- **The Rhino** becomes artillery: a Vehicle, range 12, `minRange` 4, `fireInterval` 4 s, 3d8, 4 CP, `counter` against Structure, normal against infantry and vehicles, none against aircraft; `hangBack` comes with step 5a. Splash damage waits for [Later](#later).
- **The roster is retuned** to the table with the duel matrix as the check, numbers first-pass: the Forerunner basics brought down to the Marine's level, the light vehicles and gunships evened out against each other's Weapon Types, gunships to 4 CP and 2d6, the Enforcer up to the Scorpion's, the Spectre given stats (the Covenant's chaingun Warthog), the Jackrabbit made the Ghost's peer (a scout at the Ghost's cost, its grenade launcher explosive and a counter to infantry). The rest of the placeholders (Hunters, Jackal Sniper, Locust, Goblin, the Warthog variants) wait for their own design, out of the matrix.

### The duel matrix

- **Peer groups:** a unit's `peerGroup` names the units it's the equal of across Factions (basic infantry: the Marine, Grunt, Promethean Soldier and Aggressor Sentinel). Only units with one are in the matrix, so a placeholder stays out until it's statted.
- **A Go test** fights every such unit against every other on open ground, 100 seeds, each duel fought once on each side (the attacker's squads move and fire first) and averaged. Each squad attack-moves on the nearest enemy; there's no AI. Peers fight in equal numbers and, where their tiers against each other match, should win 40–60%. The rest fight at 12 Command Points a side, and a `counter`, or a triangle Advantage against Disadvantage or worse, should win at least 80%. All of it comes from content, so a Mod states its own. `HALO_DUELS=1` prints every pair.
- **In the Lab** (built to its agreed mockup): a Duels tab beside Battle runs the matrix on the server, every pair, over 40, 100 or 200 seeds, a pair to a CPU, filling the table as pairs finish. Units go down and across, grouped by Unit Class; each cell is the row's win rate, coloured by whether it meets its target (a counter holding, peers even, a miss, or no target), and the table filters to checked pairs, misses or one Faction's rows. Picking a cell shows both sides, their tiers and the reverse matchup; Play opens that duel in the Battle tab at seed 0, paused, to step through.

### 3D rules (step 4)

Built (#119): height and line of sight are now in [Height](#height), and aircraft already moved over everything at cost 1 in their own layer (now held in code, whatever the Terrain table says). Rules the 3D view now shows the player, in this order:

1. **Air layer:** Aircraft path with every cell costing 1, over water and cliffs, and stand in their own layer: an aircraft can be above a ground squad, and neither blocks the other. Aircraft still don't share a cell with another aircraft.
2. **Height:** +1 cell of `range` and `sight` for each height level above the target, at most +2. This joins the +2 To-hit for high ground.
3. **Line of sight:** a straight line between two cells is blocked by any cell on it that's higher than both ends, by a fixture's blocked cells, or by more than 2 forest cells. Fog uses the same test, so a side can't see or fire past a ridge. It's checked only for pairs already within Sight or range, to stay in the step budget. Aircraft, as shooter or target, ignore it.

Facing and turn time for vehicles are left out: more micro, not more fun.

### The Hard AI (step 5)

The Battle AI is rebuilt as one **Hard** AI. Its fixes, the unit behaviours (#120), Commander tactics (#121) and the difficulty limits (#122) are built. Normal and Easy are the same AI with limits ([step 5c](#difficulty-step-5c)), the way Halo Wars 2 scales its tables down from Legendary; none has a stat bonus. Hard fixes:

- **Masses before going in:** the attacker commits together instead of sending 2 squads to the Command Post and the rest touring pads, then arriving a squad at a time (#109). Built as: the assault never loses score for squads already on it, so every squad without a scout or skirmisher role goes on it, in Task Forces that gather and go in together. Its score doesn't take the squad's tier against the Command Post either: the Command Post is the job.
- **Target lock** (built, see [Firing](#firing)).
- **No relentless chase:** it stops pursuing a target that's been out of its range for 6 s, and won't take that chase up again for 6 s.
- **No flip-flopping:** a squad that fell back won't take a Task Force goal (assault, capture, kill, raid) for 5 s.
- **Matchups count:** with real counters, the Commander's matchup scaling rises from ×1.15 / ×0.9 to ×1.5 (`counter` and `advantage`) / ×0.6. Against ×1.15 / ×0.9 it changed the Starting Kit balance by no more than noise.
- **The Command Post is a structure to every tier:** its Unit Class was never given its Mod's prefix, so tiers against Structure missed it. Fixed: the Rhino counters it, and most units fight it at Disadvantage. With that and all of the above, UNSC attacking Covenant wins 61% and Covenant attacking UNSC 41% (from 66% and 53%); the balance pass at the end of v4 takes it from there.

#### Unit behaviours (step 5a)

A unit's optional `behaviors` list, content, tells its squad planner how it fights. This replaces "Per-unit AI behaviour" in [Later](#later). Built (#120):

- **`hangBack`:** keeps behind its force's front and fires from its full range, never nearer than its `minRange`. The Rhino. Built as: it follows its Task Force's leaders as a follower does; its firing positions favour its full range; and it always keeps a standoff past its `minRange`, and past the target's reach while it can still hit it.
- **`escort`:** stays with the main force instead of leading, and fires on aircraft first. The Wolverine, Wraith AA and Warthog M12 Rocket. Built as: a follower in its Task Force, firing on the nearest aircraft it can hit before its force's target.
- **`seekCounter`:** in a fight, goes for the enemy it has `counter` against. The ODST, Elite and Hunters (vehicles); the Jackal Sniper and Promethean Knight (infantry). Built as: it fires on the nearest enemy it counters and can hit before its force's target, and the Commander scores a kill goal on one ×1.5 more.
- **`pullback`:** a squad below 30% of its members backs off to its nearest friendlies for 10 s, then rejoins. Every unit, without listing it. Once per squad, or it would never rejoin.
- **`raider`:** prefers raid goals on buildings. The Ghost and Jackrabbit. Built as: a raid goal is worth twice as much to it.

Kiting stays automatic. Scout, skirmisher and the `lead` / `follow` / `hunt` Task Force roles stay as they are.

#### Commander tactics (step 5b)

- **Mass, then commit** (above).
Built (#121):

- **Mixed Task Forces:** a force is made up from the counter table against the threat at its goal (anti-air when it has seen aircraft, anti-vehicle against vehicles) rather than in id order. Built as: new members are ranked by their tiers against the enemies seen lately near the goal (or all seen, if none are near), each by its members, and dealt round the forces the goal needs, so each gets some of the best rather than the first force taking them all.
- **Regroup:** a force that falls below half its strength falls back to the nearest held point, merges with any other force there, and goes in again together instead of trickling in. Built as: a held point counts only within 16 cells of the force; otherwise it gathers again at its stage distance from the goal. An attacker's held point is usually its Landing Zone across the map, and walking back there cost more than regrouping won: Covenant attacks fell from 40% to 29%, a fifth timing out. Forces on the same goal go in together, as when they first gather.
- **Defender falls back to the Command Post** once it has lost its points and is outnumbered 2 to 1, rather than dying spread over them. Built as: once the fighting has started, it holds no Control Point, and the enemies it has seen lately have twice its members, holding the Command Post is its only goal, and it drops scouting and skirmishing.
- With all three, UNSC attacking Covenant wins 58% and Covenant attacking UNSC 42% (from 61% and 41%; 57% and 42% after review fixes).
- Coming in from several bearings stays as it is; choke points stay in Later.

#### Difficulty (step 5c)

Built (#122). The limits are Ruleset data, a `battle` block on each `botDifficulties` entry (`reactSeconds`, `replanSeconds`, `noisePercent`, `secondBestPercent`, `tactics`, `behaviors`):

| | Hard | Normal | Easy |
|---|---|---|---|
| Reacts to a new sighting after | 0.2 s | 0.6 s | 1.2 s |
| Replans every | 1 s | 1.5 s | 2.5 s |
| Goal score noise | 0 | ±10% | ±25% |
| Takes the second-best goal within 20% of the best | never | 25% of the time | 50% |
| Focus fire, kiting, Task Force gathering | on | on | off |
| `pullback`, `seekCounter` | on | on | off |

- **Who plays what:** a Bot plays its own difficulty; a player's side on Auto plays Hard; a neutral garrison plays Normal. These are the Ruleset's `battle.autoDifficulty` and `battle.garrisonDifficulty`, and the Battle Lab plays its sides the same way. A side's limits travel with its AI weights, so a Battle's replay plays at the difficulty it was fought at.
- **Built as:** the reaction delay holds back an enemy newly in view from the Commander and its squads until it has been in view that long; out of view and back, it starts again. The noise is drawn per squad per goal each Commander pass, from the Battle's own seeded dice, so replays match. "Target" is the Commander's goal for a squad, which is where the AI picks what to go after. Without tactics, a Task Force goes straight in, there's no shared target (each squad's own target pick stays), and nothing kites except a `hangBack` unit.
- With both sides at Hard, as the Starting Kit test now plays them, UNSC attacking Covenant wins 61% and Covenant attacking UNSC 44%.
- The reaction delays follow the research's 0.2–0.4 s human floor; Easy's mistakes are meant to be plausible (slow, second-best), never the jarring kind.

### RTS controls (step 6)

Built on [Command](#command), to its agreed mockup (#123), except that the controls list lives in Settings' Controls section rather than the Battle window.

- **Control groups:** Ctrl+1–9 sets, 1–9 selects, a double tap moves the camera there. A groups bar over the selection strip has a fixed slot for each, showing its squads; a click selects it and a Ctrl-click sets it. Each squad in a group wears its number. A squad is in one group at most, and groups last for the Battle. Browsers keep Ctrl+1–9 for switching tabs, so the keys are for the game played full screen or as an installed app (Tauri, say); the Ctrl-click works anywhere.
- **Select all army:** `Q`, or the strip's Army button. In the 3D view, Q and E no longer turn the camera while you command; the middle button does.
- **Double-click** a squad to select every squad of that unit type on screen.
- **Stop:** `S`, or the strip's Stop button: the squads stay put and fire, dropping every order. It's the same order as Hold, since a squad you command never chases.
- **Queued orders:** Shift with an order adds it to the end of the squad's queue. The sim keeps each squad's queue and starts the next order once the one before is done (arrived, or its attack target dead); an order without Shift, or Hold, replaces the queue. Your own squads' queues go to you as waypoints (`BattleSquad.queue`), drawn as further legs of its order line, and the strip shows how many each has queued. Orders carry `queue` on the wire and in the Battle's log, so replays stay exact.
- **Right-click a pad** to take it: the order goes onto the pad's cell, wherever on the pad you click.
- **Right-click the minimap** to move there (the 3D view, which has one).
- **Orders stick:** a commanded squad keeps its order until it's done; the AI never overrides it. A side you command has no AI, so this held already.
- **Double-click** picks every squad of that unit on screen: in view of the camera, not the whole field.
- Right-click stays Move / Attack. Unit abilities are for later.

### Grouped forces and objectives (step 7)

From watching v4 Battles (#124): the attacker went straight for the Command Post as one group with its fast units far out in front; the defender scattered and was wiped out a squad at a time; a player's squads sent to one spot mostly stood idle by a visible enemy; and with the Command Post always visible and the only way to win, the rest of the map didn't matter.

- **Grouping:**
  - The attacker has no skirmishers: it attacks as one mass, and fast units stay in their Task Force at its pace. Skirmishers had been its fastest units patrolling between the points, ahead of everything else.
  - **The defender converges:** once it has sighted the attacker's main force, the guards of points the attacker isn't heading for go, as one Task Force, to the threatened point (or the Command Post, if nearer), and its skirmishers fall back too. Its defender skirmishers are dropped only if the measurements still show it losing squads piecemeal.
- **Squads you command:**
  - **Idle squads fight back:** one with no order left, not on Hold or Stop, goes after the nearest enemy it can see and hurt within its Sight, moving into range and firing, then returns to where it was put. Hold and Stop keep standing and firing at what's in range. A Move still ignores enemies on the way; an Attack-move fights along it.
  - **Group moves spread out:** squads ordered to one spot together each get their own cell around it, keeping their places relative to one another. Already built in step 6 ([`Formation`](#rts-controls-step-6)); what left back squads idle was the "never chases" rule, which fighting back replaces.
- **Landing Zones power the Command Post's shield:** the Command Post can be damaged only while the attacker holds at least half the Landing Zones, rounded up; otherwise its shield blocks every hit. The attacker starts holding the one it lands at. If the defender retakes enough, the shield comes back up. Shown on the Command Post as up or down, as a Battle window line such as "Shield up: take 1 more Landing Zone", and as a ripple on a blocked hit.
- **Two phases:** the attacker masses on Landing Zones, nearest and least defended first, until the shield is down, then on the Command Post, and goes back to the zones if it comes up again. The defender values holding zones more. This replaces step 5's "every squad goes on the assault".
- **The hidden Command Post:**
  - Hidden like a building: the attacker sees it only once it's in Sight, then as a last-seen marker, with its health only while in view. The defender always sees its own.
  - **Placed in the defence layout:** dragged to any building site, swapping with a building there, never onto a Landing Zone or pad. Left alone, it stays where generation puts it. Bots and neutral garrisons put theirs on a random building site on their side, from the Battle's seed.
  - **The attacker scouts for it:** once the shield is down, one or two fast squads roam the defender's side, avoiding fights, until the Command Post has been seen, then rejoin the main force, which works on the Landing Zones meanwhile. While the shield is up nobody scouts (#115): the fastest squads are the vehicles, and with them away the infantry met the defence's vehicles alone. A scout driven back isn't sent again: holding every Landing Zone wins without the Command Post.
  - The Lab can show it or hide it, so both can be measured; if hiding proves worse, it becomes a Ruleset setting.
- **The time cap** rose from 3 to 4 min: with the Command Post hidden, up to 30% of Battles ran out the clock.
- **Built as:**
  - The defender converges once at least 3 enemy members, and at least half of all it has seen lately, threaten one point it holds.
  - The defender values holding a Landing Zone at 3 (it was 1); at 1 and 2 its guards rarely held one long enough to matter.
  - The attacker sends one scout, or two, once the shield is down and while the Command Post is unfound, even when that's its only squad: a lone squad that never looked waited out the cap.
  - A shielded Command Post is no target a squad picks for itself; an order on it still fires, and its hits land as blocked (no damage), which the client draws as a pale blue ripple.
  - A Bot's or a neutral garrison's Command Post goes on site (Battle seed mod sites).
  - The Lab's "Command Post visible to the attacker" switch shows it all Battle.
- **Measured**, attacker wins over 100 seeds (Starting Kits, then three Stacks a side):

  | | UNSC attacks Covenant | Covenant attacks UNSC | Big: UNSC attacks | Big: Covenant attacks |
  |---|---|---|---|---|
  | Before step 7 | 61% | 44% | 44% | 20% |
  | No attacker skirmishers | 61% | 44% | 56% | 37% |
  | + converging | 63% | 43% | 56% | 33% |
  | + shield, two phases (visible) | 73% | 47% | 69% | 48% |
  | + hidden, 3 min cap | 48% | 21% | 36% | 22% |
  | + 4 min cap (as built) | 67% | 33% | 45% | 24% |

  Fights last 141–155 s. Taking the zones first had the attacker fight the defence in the open, away from its turrets (attackers wiped out fell from about 29% to 11%); hiding the Command Post took most of that back. The UNSC-against-Covenant lean was there before and is the end-of-v4 balance pass's.
- **The Covenant kit's Ghosts** (after step 7, from [the battle-structure research](../research/rts-battle-structure-eaw-halo-wars-2.md)): the Faction gap was the kits, not the Command Post. On open ground the UNSC kit beat the Covenant's 70%: the infantry halves were even, but 2 Warthogs beat 2 Ghosts 98%, since a Ghost fights vehicles at Disadvantage. A Faction-even Command Post layer mix (54/27/135) only took UNSC attacks from 67% to 58% and left Covenant ones where they were. The Covenant kit now has 2 Spectres, the Warthog's peer, with its Shield 10 → 9 (Warthog against Spectre 55% in the duel matrix, the kits 46% on open ground), and a test holds the kits within 40–60% of each other. Attacker wins: UNSC 47%, Covenant 54%; big Battles 28% and 37%, which leaves big Battles leaning hard to the defender, an attacker/defender question for the balance pass rather than a Faction one.
- **Known gaps:** a Raid's attacker still looks for buildings round the Command Post's real cell, and an attacker's Dropship picks the Landing Zone nearest the real one; both should go by what it has seen.

### Order of work

1. ~~Sim rate: 10 Hz, a goroutine per Battle~~ (#116): now in [Time and movement](#time-and-movement).
2. ~~Fire: staggered members, target lock~~ (#117): now in [Firing](#firing).
3. Counters: the `counter` tier, the triangle, dropping Artillery, the roster retune, the duel matrix (#118).
4. ~~3D rules: the air layer, height, then line of sight~~ (#119): now in [Height](#height).
5. The Hard AI: ~~5a unit behaviours and the Hard AI fixes~~ (#120), ~~5b Commander tactics~~ (#121), ~~5c the Normal and Easy limits~~ (#122).
6. ~~RTS controls~~ (#123).
7. Grouped forces, Landing Zones that matter, a hidden Command Post (#124): see [Grouped forces and objectives](#grouped-forces-and-objectives-step-7).

Then balance against [Done when](#done-when).

## Later

Not in v1, but kept in mind:

- **Player control** of Squads, beyond Retreat; and AI that chooses to Retreat.
- **Per-unit AI weights:** a unit's own `ai` weights layered on its Faction's. Its behaviours come in v4 ([Unit behaviours](#unit-behaviours-step-5a)).
- **Splash damage** for artillery, hitting more than one member or squad.
- **Unit vision needs a rework.** Seen commanding squads in the Lab (#92): four squads moved into an area together, and only about one of them fired. Likely causes to check: squads sent somewhere hold there and fire only at what's in their own range (short next to Sight), so those behind the front never get a shot; nothing in a group moves up to engage what its neighbours can see. To be scoped before balancing.
- **Capital-world variant:** a defender HQ the attacker must reach and hold or destroy.
- **Building sites:** fixed spots on each Planet's Battlefield, with the player choosing what goes where.
- **Richer contest rules** for Control Points.
- A **hex grid**, and hex styling of the square grid in the meantime.
- **Replay UI**, built on the input log.
- **Halo-style Shield regeneration** during Battles.
- **Choke points** for the defender: plot the attacker's likely approaches to each point with A*, find the narrowest stretch some 6–12 cells out, and have skirmishers or a reserve hold its far side on the best ground there, delaying the attacker where it bunches up. Held back because every way tried so far of pulling squads off the points cost the defender; revisit if big Battles look one-sided in play.
- **Native pathfinding** (Rust or C): only if profiling, after flow fields and parallel stepping, still shows pathing as the cost. Until then the gains come from doing less work, not faster work, and cgo in the Nakama plugin build adds a toolchain to every build.
