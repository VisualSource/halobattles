# How Halo Wars builds a land battle

Halo Wars is our lead reference for how units fight. **Where HW1 and HW2 differ, follow HW2**; HW1 fills in what HW2 doesn't publish. Empire at War ([EAW-ENGINE.md](EAW-ENGINE.md)) is second.

**Sources**
- **HW1:** the Definitive Edition data files (github.com/HaloMods/HaloWarsData, branch `PC_UWP`). This is data only: the engine's code isn't public, so how it applies a value is inferred from its name.
- **HW2:** file names from the installed Store copy, whose contents are copy-protected, and S1r L1am's [community guide](https://docs.google.com/spreadsheets/d/1KBQWsAfJ-FncPlhKTYMbQr866YooLmfMqj5NdK1rN5o/edit), which is hand-collected and partly blank. Also its [patch history](https://www.teamrespawn.net/blog/posts/halo-wars-2-patch-notes-history/).

Speeds are units per second and ranges are units, as written in the files.

## A unit is three parts

| Part | Holds |
|---|---|
| Object | Hit points, speed, turn rate, turrets, armour class |
| Squad | How many objects, cost, population, leash |
| Tactics file | Weapons, the actions that use them, and which target types each action may attack |

Rules are chosen by **squad mode** (`Normal`, `Cover`, `Lockdown`). A marine in cover is the same unit with another set of weapons, not a special case in code.

HW2 keeps this layout: one tactics file per unit, the same ability file names, and separate `_mp` versions of units, so multiplayer is tuned apart from the campaign.

## Units (HW1)

| | Count | HP each | Speed | Turn (deg/s) | Weapons |
|---|---|---|---|---|---|
| Marine | 4 | 720 | 10 | 540 | Rifle 11 dps, range 25 |
| Warthog | 1 | 2,369 | 40 | 450 | Machine gun 120 dps, range 45; always-on ram |
| Scorpion | 1 | 11,807 | 20 | 120 | Cannon 136 dps (one shot per 3 s, splash 8), range 65; machine gun 136 dps, range 60 |
| Cobra | 1 | 8,550 | 13 | | 172 dps, range 60; locked down 210 dps, range 120 |
| Hornet | 1 | 4,391 | 30 | | Machine gun 70 dps, range 40; rockets 70 dps, range 35 |

### Speed

HW2 narrowed the gap between unit types. Infantry keep up with tanks, and the Warthog family moves at about half its HW1 speed.

| Role | HW1 | HW2 | Ours before | Ours now |
|---|---|---|---|---|
| Line infantry | 10 (marine) | 13 (grunt) | 4 | 7.5 |
| Anti-vehicle infantry | | 9.5 (hunter) | 3.6 | 5.5 |
| Warthog | 40 | 21 (Flame Warthog) | 12 | 12 |
| Tank | 20 (scorpion) | 10 (grizzly), 15 (wraith) | 5 | 6.5 |
| Anti-air vehicle | | 16 (reaver) | 5 | 9 |
| Artillery | | 11 (locust) | 3.5 | 6 |

Ours are HW2's times 0.57, rounded, so the warthog stays at 12. HW2's marine and scorpion speeds aren't in the guide; the scorpion is our estimate. A marine now crosses its own range in 2.7 s (was 5.0); HW1's takes 2.5 s.

### Counters are hard

Seconds for one squad to kill another. HW1 figures are calculated with every shot hitting, no splash and no upgrades, so real fights run longer.

| Attacker → target | HW1 | Ours |
|---|---|---|
| Marines → marines | 41 | 30 |
| Marines → marines in cover | 327 | 60 |
| Marines → warthog | 45 | 56 |
| Marines → scorpion | 671 | 98 |
| Warthog → marines | 15 | 27 |
| Warthog → scorpion | 247 | 87 |
| Scorpion → marines | 8 | 24 |
| Scorpion → warthog | 6 | 45 |
| Scorpion → scorpion | 46 | 78 |

Even fights last a while; mismatches end fast or go nowhere. Ours are all close to each other, so the matchup matters less.

Damage multipliers, weapon type against armour:

| | Light | In cover | Medium | Heavy |
|---|---|---|---|---|
| Small arms | 1.6 | 0.2 | 1.2 | 0.4 |
| Anti-infantry | 4 | 1.7 | 0.4 | 0.2 |
| Armour-piercing | 0.8 | 0.2 | 3 | 3 |
| Explosive | 1.2 | 0.3 | 1.5 | 1.5 |
| Grenade | 0.8 | 0.4 | 2 | 1.2 |
| Fire | 3 | 2 | 0.4 | 0.2 |

## Shooting

- **Turrets** turn apart from the hull: warthog 360 deg/s, scorpion 60.
- **Several weapons at once**, each with its own target order. The scorpion's machine gun prefers infantry while its cannon prefers vehicles.
- **Misses:** base accuracy 0.1-0.3, with a maximum spread of 3-10. Moving halves accuracy and widens the spread 1.5x. Distance lowers it further.
- **Moving targets** count as further away (`MovingTargetRangeMultiplier` 0.8).
- **Firing reveals you** for 15 s within a radius of 8.
- **Target choice** adds bonuses for being attacked by the target and for being close.

## Holding together: leash and aggro

| | Chases up to | Notices enemies within |
|---|---|---|
| Marine | 55 | 35 |
| Warthog | 35 | 15 |
| Scorpion | 20 | 0 (only what it can already shoot) |

Squads are recalled after 2.5 s beyond the leash. Infantry chase; tanks hold the line.

## Cover

A cover spot is a building with 30,000 hp that holds one infantry squad. When a squad enters, a small script switches it to `Cover` mode and gives it sight; when it leaves, the script switches it back. In cover, a marine's range goes 25 → 60, its dps 11 → 22, and small arms do an eighth of the damage.

## Abilities

One button per unit, 10-30 s recharge:

| Unit | Ability |
|---|---|
| Warthog | Ram, 10 s |
| Marines | Grenade, 20 s: 280 damage, range 35; at most 2 men throw. Upgrades to rockets |
| Scorpion | Canister shell, 30 s: 2,000 damage, splash 12, range 80 |
| Wolverine | Missile barrage, 30 s |
| Cobra | Lockdown: can't move, double range |

The warthog also damages infantry just by driving into them (500 damage, x2 against light infantry, none against infantry in cover).

In HW2 many of these are researched first: marine grenades at tech level 1, scorpion canister and warthog gauss gun at level 3.

## Veterancy

| Level | HW1 damage dealt | HW1 damage taken | HW2 damage | HW2 armour |
|---|---|---|---|---|
| 1 | x1.15 | x0.87 | x1.15 | x1.13 |
| 2 | x1.25 | x0.80 | x1.44 | x1.36 |
| 3 | x1.35 | x0.74 | x1.94 | x1.71 |

HW2 nearly doubles a top veteran's damage, so keeping units alive is worth far more than in HW1. Its levels 1 / 2 / 3 cost a marine squad 5 / 15 / 30 XP and a scorpion 40 / 100 / 180; killing them gives 5 and 25.

## Bots (HW1)

Difficulty is mostly **how fast the bot reacts and how well it counters**:

| | Easy | Hard |
|---|---|---|
| Delay per action | 4-8 s | 0.5-1 s |
| Share of army built to counter yours | 0 | 1 |
| Re-checks what to counter every | 150 s | 15 s |

It also cheats: income 0.5x on easy to 1.33x at the top, damage taken 3x to 0.75x. We keep the reaction idea and skip the cheats.

## What HW2 refined

From the guide and patch history:
- **Hold position, queued moves and attack-move** were added after launch. We have hold and attack-move, not queued orders.
- **Ram speed matters:** ghosts got faster acceleration and turning "for ram effectiveness".
- **Slowing is a common effect:** sniper, cyclops and mine upgrades, and cryo weapons, all slow their target.
- **Artillery stands apart:** the Kodiak reaches 200, with a minimum of 40. The guide's only other ranges are flame and cryo infantry, both 40.
- **Veterancy is stronger** (above).

Not published, so step 2 onwards uses HW1's values and is then tuned by feel: accuracy, turret speed, leash and aggro.

## What it means for our sim

The agreed build order.

| | Step | Size |
|---|---|---|
| 1 | Faster units, in HW2's ratios | **Done 2026-12-18** |
| 2 | Turrets, two weapons on the Scorpion, misses that worsen on the move | **Done 2026-12-18**, see "Shooting" in [DESIGN.md](DESIGN.md) |
| 3 | Running infantry over | **Done 2026-12-18**, see "Running infantry over" in [DESIGN.md](DESIGN.md) |
| 4 | Leash and aggro per unit type | **Done 2026-12-19**, see "Leash and aggro" in [DESIGN.md](DESIGN.md) |
| 5 | One ability button per unit | **Done 2026-12-19**, see "Abilities" in [DESIGN.md](DESIGN.md) |
| 6 | Cover as a squad mode | **Done 2026-12-19**, see "Cover" in [DESIGN.md](DESIGN.md) |
| 7 | Veterancy, at HW2's strength | **Done 2026-12-19**, see "Veterancy" in [DESIGN.md](DESIGN.md) |

**Keep our softer counters for now.** Player feedback was that hard counters felt too aggressive (see "Softer counters" in [DESIGN.md](DESIGN.md)). Halo Wars can afford harder ones because its units are fast enough to leave a bad fight, and have cover and abilities to answer with. Revisit after steps 1-6.
