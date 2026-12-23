# RTS Testbed — Design

A standalone testbed for **Empire at War–style ground skirmish** combat and AI. Goal: AI-vs-AI (and human-vs-AI) battles that *feel fair from a player's perspective*. Nothing is shared with `halobattles` at runtime; only the `.glb` models were copied in.

## Fairness rules (hard)

1. **Same commands.** Bots issue the exact `Command`s a human can (squad orders). They never touch world state.
2. **Same fog.** Bots receive a `SideView` built from their side's fog of war. Enemy squads are remembered by last-seen position and fade out.
3. **Human limits on bot orders.** APM token bucket + reaction delay (command executes `reaction` ms after the bot decided):

   | Difficulty | APM | Reaction |
   |---|---|---|
   | easy | 60 | 600 ms |
   | normal | 120 | 350 ms |
   | hard | 200 | 250 ms |

4. **Micro lives in the sim.** Auto-targeting (counter-aware), focus fire, kiting, min-range back-off and group formations are sim behaviours every side gets. Bots cannot out-micro a human with moves the human can't make.
5. **Same rules, symmetric start.** Mirrored maps, same army, damage resolved simultaneously at end of tick (no side-0-shoots-first bias).

## Simulation

- TypeScript, package `sim` is pure (no Node / DOM). Authoritative server runs it; renderers only draw.
- 20 Hz fixed tick, deterministic: seeded RNG, no `Math.random`, stable iteration order. Determinism is for replays/batch on the same Node version, not cross-machine lockstep.
- Continuous positions on a walkability grid (4 m cells). Ground movement: straight at the goal when the way is clear, else a flow field per destination cell (cached, shared) with look-ahead to cut corners; plus separation steering, squad cohesion, and turn rate + acceleration for vehicles and aircraft. Air flies direct. No elevation yet.
- Spatial hash for neighbour/target queries. Fog = per-side visibility grid from sight radii.
- Design scale ~60 units/side; must stay sane at 500/side.

## Combat

- Halo Wars triangle by **class**: infantry > air > vehicle > infantry (×1.5 / ×0.6).
- **Role** (line, scout, artillery, antiVehicle, antiAir) overrides damage vs a class and gives resistance vs the class it counters.
- Deterministic damage: `dps × cooldown × mult × resist`. No dice.
- Instant hits after a wind-up (reset by moving) + cooldown. Artillery and tank shells are projectiles with splash.

## Orders

Squads (EaW companies) are the unit of command: `move`, `attackMove`, `attack` (squad), `hold`, `retreat`, `stance` (aggressive / defensive / holdFire). A command to several squads spreads them into a role-based formation (artillery at the back, AA in the middle) — for humans and bots alike.

## AI (Commander)

Three layers: **Commander** (utility-ish goal choice: advance, gather, hold, attack, retreat, plus scouting) → **squad** state in the sim → **unit** micro in the sim.

The core fix for trickling / snowballing is the **engagement check**: the army only commits when gathered and its Lanchester power estimate (dps × hp, counter-weighted, from fog memory) beats the enemy by the commit ratio. Patience lowers the commit ratio over time so mirrors don't stare at each other forever. In contact it retreats below the retreat ratio. Stragglers join the army instead of walking into the fight.

### Scouts

Scouts are never folded into the army. In priority order:
1. **Evade** anything within 30 m that isn't a weaker group of scouts. This order is issued before any other.
2. **Hunt** enemy scouts when 1.5× stronger. Even scout fights get broken off, because they only trade both sides' scouts away.
3. **Rest** behind their own army when below 50 % hp.
4. **Watch** the enemy main body from 38 m once it's been seen in the last 10 s: outside every weapon's range, inside the scout's 42 m sight.
5. Otherwise follow mirrored scouting waypoints.

Evading scouts bend their escape toward their own army, so hunters get dragged into its guns.

The army supports its scouts in two ways:
- **Enemy scouts aren't the enemy army.** They don't stop an advance, set the hold position or count as contact, unless scouts are all the enemy has left. Units still shoot them in range.
- **Hold on a standoff line.** A holding army closes to about 55 m from the enemy army's centre, past line weapons and inside artillery range, instead of freezing where it first saw them.

Result over 30 seeds: main armies first fire at 23 s (was 44 s), 97 of 240 scouts survive, and a match takes about 103 s. The split over 200 seeds is 103/97.

### Attack = push + cover

When the Commander attacks with artillery, it splits the army into two groups:
- **Push:** everything except artillery. It attack-moves at its own group speed, no longer slowed to artillery's speed.
- **Cover:** artillery attack-moves to a firing spot 48 m behind the push target and shells from there. The push and the watching scouts provide its vision.

**Bombard, then push.** For up to 10 s (two volleys), while no enemy army unit is within 35 m of the push, the push waits on the standoff line.

A/B switches in `BotConfig` (`noArtilleryCover`, `noBombard`) and `scripts/ab.ts` measure each tactic (normal bots, 200 seeds, sides swapped):

| Tactic | 1 artillery squad (default army) | 3 artillery squads |
|---|---|---|
| Cover vs no cover | 49 % | **61 %** |
| Bombard + cover vs cover only | 48 % | 55 % |

In the default army the effect is within noise; artillery is about 9 % of its value. Artillery fires from about 52 m and never has an enemy inside its minimum range.

### Task groups: pin and flank

When an attack starts with at least 6 push squads and nothing within 35 m, the Commander splits off a **flank group**: the fastest third of the push squads (in the default army, hornets plus two vehicle squads).
- **Flank group:** uses plain moves to reach a staging point 70 m to the side of the enemy, picking the side with more room once per attack. It attack-moves in when it's staged, after 30 s, or when it's pressed itself.
- **Main group (the "anvil"):** holds the standoff line (`pin`) while artillery shells, and fights normally if pressed. A pressed main group does **not** call the flank in early. That early recall was the first version and gave only 58 % against a non-flanking bot; letting the flank keep going gave 75 %.
- **While the flank is out**, it's left out of the army's centre and spread, so the gather check doesn't call it back. It rejoins the army's orders when the attack ends.

**Who flanks:** squads are ranked by speed first, with counter value against the enemy's remaining roster breaking ties (for example between two types of the same speed). Picking by counters first chose slow infantry; that bot lost 20/80 to the speed-first one and stopped beating non-flankers.

**Easy bots don't flank** (`noFlank`).

**Guard (reacting to flanks):** an enemy army squad counts as a flank when it's within 80 m of our army and either more than 35 m off the line to their main body or behind us. It also counts when it's more than 40 m away from their main body (a group splitting off). The guard is the squads that best counter that threat, added until they're 1.3× stronger than it, using at most a third of the main body. Guards post 25 m out on the threatened side and stay assigned while the threat lasts. **Measured effect: none (49–52 %).** In practice:
- the guard fires about 7 s after an enemy flank forms, which is about when the flank hits;
- flanks are mostly unseen until they're close, which is fair fog;
- the flankers are hornets at 10 m/s, faster than anything that can come to meet them.

It stays in as readable behaviour, but don't count on it until there's flank vision (scouts on the wings) or threat-aware routing.

`flankWhy` records why each flank went in. Over 40 mirror seeds every flank went in as `flank pressed` after about 8 s, often because it met the enemy's flank group, since both sides pick the roomier side.

**Flank staging:** 40 m past the outermost enemy squad this side has seen, 10 m short of their line. A side only counts if that point is at least 12 m inside the map; no valid side means no flank. A fixed 70 m swing used to get clamped to the map edge.

### Danger-aware routing (`ai/threat.ts`), opt-in

- **Threat map:** per side, each grid cell gets the dps of every *remembered* enemy squad that could reach it (weapon range + 8 m), faded by how old the sighting is. It never uses more than that side has seen.
- **Safe path:** A* where a step costs distance × (1 + threat / 20). It returns waypoints about 24 m apart. Air-only groups ignore walls. Ties are broken mirror-symmetrically (nearer the centre line first).
- **Used by:** flank groups when `threatRoute` is set. They pick the side with the cheaper route and follow it one waypoint at a time with move orders (APM like a human), replanning every 5 s.

**Measured: it doesn't help on open maps,** so it's off by default. Results are full bot vs variant, 200 seeds, sides swapped:

| Flank setup vs no flanking | Open | Large (400×240) |
|---|---|---|
| **Form at attack, straight route (default)** | **76 %** | 45–47 % |
| Form at attack, safe route | 67 % | 48 % |
| Form while holding (`holdFlank`), straight route | 70 % | 43 % |
| Form while holding, safe route | 58 % | 52 % |

On open ground there's nothing to hide behind, so "safe" just means "longer". A flank wins by hitting quickly from an angle while the enemy is engaged, so arriving later throws that away. Forming flanks while holding sounded better (a real pin and flank), but in practice the flank stood exposed beside the enemy. On the large map no flank setup helps yet, because the swing is too long. **Re-test `threatRoute` on the chokepoint and lanes maps,** where real alternative routes exist.

### Goal memory (from EaW's AI): a bonus for continuing, a penalty after failing

Measuring first showed that the Commander's main goal rarely flip-flopped (1.9 switches per minute; the hysteresis already covered it). The churn was in **scouts**: their label changed 17.8 times per squad-minute, and scout orders used about half of each bot's action budget. Changes (`noGoalMemory` turns them all off):

**Bonus for continuing:**
- ~~Scouts keep evading 10 m past the trigger radius, running to the spot already chosen.~~ **Removed:** after the RNG fix it measured 42/58 against no goal memory on the open map. A scout fleeing to a stale spot watches less, and the army loses its vision. It was also the only part that calmed scouts.
- Hunting starts at 1.5× strength but continues down to 1.1×.
- A watch spot is kept unless the ideal one moved more than 12 m.
- A retreat holds until no enemy army has been within contact range + 20 m for 4 s. Without this, the failure penalty below caused a retreat ↔ hold loop: 25 % of goals lasted under 2 s.

**Penalty after failing:**
- A hunt that costs the scout 15 % hp bans hunting for that scout for 20 s.
- An attack that ends in retreat adds 0.3 to the commit ratio, fading over 30 s.

| Measured (normal mirror) | Before | With evade hold | Final |
|---|---|---|---|
| Goals lasting < 2 s | 7 % | 4 % | **2 %** |
| Re-attack < 20 s after a retreat (30 matches) | 1 | 0 | 0 |
| Scout label changes per squad-minute | 17.8 | 14.0 | 18.5 |
| Commands per bot-minute | 92 | 76 | 95 |
| Win rate vs `noGoalMemory` (paired) | — | 42 % open | 51 / 50 / 49 / 48 % (open / large / choke / lanes) |

Final verdict: steadier top-level goals at no cost. Calmer scouts cost win rate: they're better twitchy and watching.

Two more mirror bugs turned up along the way:
- **Flow-field tie-breaks** used scan order and now use the same centre-line rule as A\*.
- **Points exactly on the map's centre line.** A cell grid can't mirror them: x = w/2 resolved to the same column for both sides. Scout midpoints now sit 2 m on their own side, and the search grid has no centre column.

### Maps: chokepoints and lanes

- **`choke`** (320×200 m): a 32 m wall down the middle with two 20 m gaps, near the top and bottom.
- **`lanes`** (400×200 m): three lanes split by two long walls between the base areas, each with a 32 m crossing in the middle.

Run either with `MAP=choke` or `MAP=lanes` (server, `batch.ts`, `ab.ts`, `mirror.ts`).

Fixes the wall maps forced:
- **Walls are solid.** A unit inside a blocked cell may only walk toward the nearest open cell (it used to move freely there), and spawn slots snap to open ground. Measured: 0 % of ground unit-ticks inside walls on all maps.
- **The watchdog measures the front, by walking distance.** It takes the closest opposing pair once a second and measures the ground distance between them. Straight-line distance between army centres flagged slow pursuits around walls as stalls: centres lag behind a chase because resting scouts and covering artillery hang back.
- **When winning (ratio ≥ 1.5), wounded scouts join the attack.** Resting forever left artillery-only armies unable to catch fast survivors.

**Tried and reverted:**
- **"One squad, one route"** (units follow their squad's flow direction when theirs points elsewhere). It raised squads split > 30 m from 0.2 % to 2.9 % on `choke`, so splitting is rare without it.
- **"Arrived and nobody's here → forget nearby sightings."** It never fired, because the bombard pause holds the army on the standoff line, 55 m short of the target.

**Was a known issue:** about 0.75 % of `choke` matches stalled because the Commander thought in straight lines. Fixed below.

### Walking distances in the Commander (`straightLines` switches them off)

The bot builds a walking-distance field from its army centre each think. That's public map knowledge, the same as a player looking at the map. It uses it for **movement** questions:
- **Spread / gathered:** squads on opposite sides of a wall are not together.
- **Gather point:** the squad the others reach soonest, never a centre inside a wall.
- **Stragglers.**
- **The hold line,** only when the tuned straight point sits in or across a wall: more than 1.5× its straight distance + 10 m on foot. Then it walks the real path toward the enemy and stops at 55 m straight-line distance.

**Contact stays straight-line on purpose:** weapons and sight ignore walls in this sim, so an enemy 30 m away across a wall really can shoot you.

What it took. Each step was found by measuring; the switch's win rate shown is at the time:

| Step | Problem found | Walking vs straight |
|---|---|---|
| First version | lanes: nearly every mirror stalled. 72 m formations straddled two lanes, so walking spread never said "gathered" and the army re-formed forever | 35–44 % |
| **Formations stay on the target's side of walls** (sim, applies to humans too): a slot more than 2× its straight distance away on foot goes to the target point instead | lanes stalls gone | 43–47 % |
| **Keep the straight hold line unless blocked:** tracing every time put the line a few metres inside enemy reach (4 m cells, 8-direction zig-zag) | the whole remaining loss | 49–51 % |
| **An attack never drops back to "gather"** (goal memory; stragglers get `join` orders instead). A 1.5× spread tolerance came first and wasn't enough | funnelling through a gap stretches the army into a column; it stopped to regroup every 3–8 s with no contact. `choke` churn 17 % → 9 % goals under 2 s (straight: 10 %) | 50–51 % |
| **Re-attacking within 10 s keeps the same attack:** the bombard wait doesn't restart | a contact flicker at the 50 m edge restarted the 10 s "bombard, then push" each time, so the push never went in | — |

Net result: neutral win rate (it's about not looking stupid at walls), and **0 stalls in 1,600 mirror matches across all four maps**. The last two fixes, not walking distances themselves, ended the `choke` stalls. On `open` and `lanes` walking plays identically to straight lines (150/150 paired).

Mirrors after this round, 400 seeds each:

| Map | Result |
|---|---|
| open | 197/203 |
| large | 197/203 |
| lanes | 209/191 |
| choke | 185/215 (46 %, about 1.5σ; float drift means `choke` can't run the exact-draw test, so watch it) |



### Phase 2 start: capture zones and reinforcements (economy maps only)

Decided 2026-12-01: zones give **reinforcements**; capture is **EaW-style**. Maps without zones keep the old elimination-only game, unchanged and still tested.

- **Zones** (`MapDef.zones`, mirrored like rocks). Each side's home zone starts owned; the rest start neutral.
  - Capture: **only infantry captures** (EaW; decided 2026-12-01). One side's infantry, with no enemy unit present, swings the zone at 1/`ZONE_CAPTURE_S` (8 s) per second, so neutral to owned takes 4 s and enemy to owned takes 8 s.
  - Ground units of both sides present block it (vehicles included, aircraft not). Otherwise it drifts back to its owner.
  - Ownership and progress are fogged (*changed 2026-12-22*; they were public): a side sees a zone's state while it has sight of the zone's middle, or owns it or did last it knew (you hear when yours is being taken); otherwise its state as last seen (`World.known`). The same goes for the bot's view, a player's snapshot, the enemy's field cap (it counts zones: hidden) and enemy landings (shown only where seen). Zone change lines are kept out of players' logs. Measured: planets 23 % → 38 % attacker, Firebase 57 % → 60 % (60 games each), as the defender bot no longer knows where the landing is.
- **Economy** (public rules in `data.ts`; *replaced 2026-12-03 by Deployment below*):
  - Income: 8 credits/s for a home zone, 4 for others. Starting credits: 600.
  - Capacity: 8 squads per home zone, 3 per other zone.
  - Economy maps start with `STARTER_ARMY` (6 squads).
- **`reinforce` command** {typeId, zone}. It's a trust boundary, so the sim validates every condition: an owned zone, enough credits, capacity left, and no enemy within 30 m (EaW rule). Drops spread around the zone.
- **A side is out** with no units **and** no zones.
- **Watchdog progress** also counts a zone changing hands, and a side closing on its nearest unowned zone. Before that, an army marching on zones across a 480 m map counted as a stall.

**Bot:**
- **Production:** buys the type with the best counter value against its estimate of the enemy, minus 1.2× that type's share of its own army. At most 2 scout and 2 artillery squads. It saves up for its pick rather than settling for something cheaper, makes one call at a time, and calls in at the owned zone nearest its army. It keeps producing with no units on the field.
- **Expansion:** up to 2 infantry **capture teams** (`noCaptureTeams` turns them off) take free zones near no remembered enemy army, other than the zone the army is heading for. Teams are sticky, aren't split off mid-fight, and always leave the army at least 2 infantry squads. An army with infantry advances zone by zone; one without heads for the enemy (it can't take zones). An attack with nothing in sight targets enemy zones. Production keeps at least 2 infantry squads, because a side can't win without taking zones.
  - Measured: capture teams vs none, **90 %** (54/6 on `bastion`). Bastion mirror, 100 seeds: 53/46, 1 draw at the 20 min cap (an even war of attrition: zones swapping 4–5 each, both sides rebuilding to 14–20 squads), 0 stalls. Matches average about 7.5 min, since infantry walked at 4 m/s then (7.5 since 2026-12-18) where warthogs drove at 12.
- **Enemy estimate:** the enemy's starting roster, plus what it could have spent (its start credits plus income from zones it publicly holds), minus every kill in our kill feed. Purchases are spread over the mix of enemy types seen in the last 60 s (the starting roster until we've seen any), and the total is capped by the enemy's capacity. Our own unspent credits count toward our strength the same way. Measured: the estimated enemy squad count tracks the real one closely, for example 8.1 estimated vs 7 real.

**Why the bot gives up on its estimate sometimes.** With reinforcements hidden, the two sides' strength ratios are no longer reciprocal. Two identical armies each rated themselves 0.37–0.87, and with no one attacking, matches stalled. Three player-like rules break that:
- **A maxed army attacks** (at full capacity, waiting can't make it bigger) and doesn't retreat on paper odds.
- **Patience lowers the commit ratio down to 0.8.** It used to stop at 1.0.
- **A stand-off longer than 30 s becomes a probe.** It attacks for 20 s whatever the ratio, and only the real fight decides whether it pulls back.

**Estimate bugs fixed on the way:**
- Kills were subtracted from the starting roster only, clamped at 0, so every kill of a reinforcement was lost and estimates only grew.
- Purchases were spread over the *starting* mix forever, so both bots massed rocket infantry against vehicles nobody was building (11 of 12 buys were rockets).
- Unspent credits made the bot feel weaker by the second while it saved for a pick.
- The production diversity penalty went from 1.2 to 2.

**Bugs found on the way:**
- An army attacked the *average* of its remembered enemy groups, which can be empty ground. It now goes for the nearest group.
- A search point counted as reached only when the army *centre* got within 20 m. A 27-squad formation's ranks stand behind the point, so it never did. Now any squad reaching it counts.
- The army searched the map even though enemy zones were known. It now goes for those zones.
- Drop positions came from the global squad count; they're now per side, so they stay mirrored.

**Measured after this round:**

| Check | Result |
|---|---|
| `bastion` mirror (100 seeds) | 52/48, 0 stalls, about 5 min per match |
| open / lanes / large / choke mirrors (200 seeds each) | 100/100, 103/97, 103/97, 90/109; 1 stall on choke |
| Flank vs no flank (open) | 82 % |
| Goal memory vs none (open) | 50 % |
| Jitter-free `bastion` | fights for the full 20 min without a winner (a perfect mirror with an economy cycles), no stall |

**A/Bs on `bastion`** (paired, 60 matches each):

| Full bot vs… | Result |
|---|---|
| no goal memory | **73 %** |
| no flanking | 50 % |
| direct routes (default here is safe, since the fortress blocks the line between bases) | 48 % |
| no zone defence | 48 % |

Goal memory matters most on the economy map. Flanking and routing are neutral here; flanking was 69–82 % on the elimination maps.

**Zone defence** (`noDefend` turns it off): a zone of ours is raided when there are enemies in it, or when its public capture progress is swinging the enemy's way (EaW's "base under attack"). The bot sends counter-picked squads, nearest first, until they're 1.3× the raiders (2 fast squads if the raiders can't be seen), using at most half the main body. Assignments are sticky. It's active in about 6.5 % of thinks and **win-rate neutral**, like the flank guard; it stays in because it makes the bot visibly react to raids.

**Map `bastion`** (480×400 m, original): a central fortress splits the field into a north lane and a south lane, and a river with two fords per side cuts off a deep southern site. Each side has 5 base sites: home, north expansion, deep south, and two contested forward sites beside the fortress. **Not included yet:** teleporters, garrisons, elevation.

### Viewers

- **2D (`:5173`):** zones (owner fill, capture-progress arc, HQ), credits and squads/capacity per side, and fog **All / Side 0 / Side 1** (`F`). A side's view hides enemies it can't see, so you watch exactly what that side's bot knows.
- **3D (`client-three`, `:5174`):** three.js with map controls (`?focus=x,y,dist` or `?focus=army0,dist` to open on a spot or an army); `.glb` models scaled to their unit's in-sim size, facing the way they move. Team rings dim as health drops, and air flies at 12 m. Walls are boxes 8 m high. Zones are discs with capture arcs. Shots are lines, shells are dots, and the same fog switch applies. Artillery and anti-air have no models, so they use placeholder shapes. The ground is flat.
- **Protocol:** init carries the zones; each snapshot carries zone states, economy per side, and both fog grids as base64 bitsets (about 2 KB per side on `bastion`).

### RNG: seed parity skewed every A/B (fixed)

mulberry32 on raw consecutive seeds gave correlated first outputs, so spawn jitter tracked seed parity: side 1 won 61 % of odd seeds and side 0 won 59 % of even ones. Overall mirror totals hid this because it averages out, but `ab.ts` swapped sides by parity, so **identical bots scored 40/60** and every earlier A/B number carried up to ±10 points of bias. Fixes:
- seeds are hashed (murmur3 fmix32) before seeding;
- `ab.ts` plays every seed both ways round, so side bias cancels by construction. Identical bots now score exactly 50 %.

Earlier tables in this doc were measured before the fix; the re-measured numbers are in "Measured after the RNG fix".

### Measured after the RNG fix (paired `ab.ts`, 400 matches each)

| Full bot vs… | Open | Large | Choke | Lanes |
|---|---|---|---|---|
| no flanking | **75 %** | **70 %** | **69 %** | **74 %** |
| other route mode | 67 % vs always-safe | 67 % vs always-safe | **74 %** vs always-direct | 64 % vs always-safe |
| no goal memory (final) | 51 % | 50 % | 49 % | 48 % |
| no guard | 50 % | | | |
| mirror (200 seeds) | 99/101 | 99/101 | 97/103 | 102/98 |

There were 0 stalls in the 800 mirror matches. Route mode is chosen by `terrainForcesRoutes`: safe routes when the straight line between the bases is blocked (only `choke` here), direct otherwise. A per-route "worth it" rule (dodge half the danger for ≤ 1.5× the length) lost on 3 of 4 maps. The terrain rule fits 4 maps; re-check it on new ones.

Jitter-free mirrors on `choke` and `lanes` drift by about 0.1 mm of float noise around tick 1000–1300 and then snowball into a winner, so the exact-draw test covers only `open` and `large`.

### Sandbox (testing by hand)

The **Sandbox** button in the 3D panel restarts the current map **empty**, with **both bots off** and **no win condition**.
- Pick a side and a unit type in the spawn bar, then left-click the ground to drop a squad. Spawning is free and stays armed for repeated clicks; right-click or Esc stops it.
- Select and command either side. Mixed selections are split per side, and right-clicking a unit of the other side attacks it.
- Everyone sees everything; F still switches the fog view.
- Everything else is live and unchanged: combat, counters, capture zones, lockdown and pathing.
- Implementation: `World.sandbox` skips the win check. `spawnSquad` validates its input (the server is a trust boundary) and works only in sandbox. The server lets any connection command both sides while sandbox is on.
- Checks: a unit test, plus `scripts/sandboxcheck.ts` end to end (on its own port).

### Softer counters (2026-12-01)

Player feedback: counters were too aggressive. Several were wipeouts, with the loser dealing 0–3 %. The causes, found with `scripts/triangle.ts` (cost-equal duels for every counter matchup, with overrides for tuning):
- **Automatic kiting.** Any range edge became a perfect counter: Scorpions kept marines at 26 m and took 0 damage. **Removed**; a player can still kite by hand.
- **Scorpions couldn't hit air at all.** Now `hitsAir`, at the normal vehicle-vs-air penalty.
- **Uneven strength per credit (hp × dps per 300 cr):** the Scorpion was at 10,400 vs a marine's 4,320. In a fight, strength compounds, so on top of the multipliers counters became wipeouts. Line units are now about 6,000: marine hp 60 → 80, Scorpion cost 300 → 400, hornet hp 240 → 280.
- **Scorpion shells one-shot marines and splashed the clump.** Same dps, but smaller, more frequent shells: cooldown 2.5 → 1.5 s, splash 3 → 1.5 m.
- **Gentler multipliers:**
  - class triangle ×1.5 / ×0.6 → **×1.25 / ×0.8**;
  - anti-vehicle ×3 / ×0.3 vs infantry, taking 15 % from vehicles → **×2 / ×0.35, taking 60 %**;
  - anti-air ×3 / ×0.3 vs ground, taking 50 % from air → **×1.8 / ×0.6, taking 70 %**.

Shrinking the multipliers alone flipped the triangle (Scorpions beat hornets and rockets). Unit stats mattered more, so stats and multipliers were changed together.

| Matchup (cost-equal) | Before: winner keeps / loser dealt | After |
|---|---|---|
| marine > hornet | 54 / 46 | 34 / 66 |
| hornet > Scorpion | 100 / 0 | 39 / 61 |
| Scorpion > marine | 100 / 0 | 83 / 17 |
| rocket > Scorpion | 49 / 51 | 42 / 58 |
| marine > rocket | 52 / 48 | 59 / 41 |
| AA > hornet | 89 / 11 | 67 / 33 |
| rocket > warthog | 97 / 3 | 85 / 15 |
| warthog > marine | 86 / 14 | 64 / 36 |

Every counter still points the right way; the triangle tests pass. Mirrors after the change: open 50/50, choke 48/52, `bastion` 105/95 (200 seeds), 0 stalls.

**Same round:**
- **Held zones keep their area in view:** 40 m for the owner, with nobody there (`ZONE_SIGHT`).
- **The watchdog counts infantry capture progress.** A full enemy-to-own swing takes 16 s.
- **An army heading for a zone it doesn't own sends its infantry straight to the centre.** Formations had left the infantry at the edge with the vehicles in the middle, so the capture crawled.
- **Readability:** rocket troopers carry a visible launcher in 3D and an "R" in 2D, and hovering over a unit shows its name and what it beats or loses to.

### Longer fights, closer ranges (2026-12-02)

Compared against published stats: halowars2.com/units.html and eaw.heavengames.com/units. Fights there take far longer. Same-unit time to kill (hp ÷ dps) in HW2: Hornet 32 s, Warthog 54 s, Scorpion 70 s; ours was 10–26 s. Ranges are also closer together: infantry reach ≈ 0.75–0.8 of a tank's (HW2 marine 40 vs Scorpion 50; EaW troopers 140–150 vs tanks 175–200), against our 0.54.
- **Health ×3 on every unit.** The triangle doesn't change, because all units scale together.
- **Ranges set by HW2's ratios:** marine 14 → 20, rocket 22 → 24, warthog 16 → 22, hornet 16 → 20.
- **Squads no longer auto-retreat at 25 % hp.** Retreat is an order from the player or the Commander, never a unit's own decision.

Cost-equal duels (`scripts/ttk.ts`), fight length from first hit to last, before → after: marine > hornet 34 → 48 s, hornet > Scorpion 37 → 91 s, Scorpion > marine 21 → 29 s, AA > hornet 25 → 55 s, warthog > marine 17 → 47 s, marine vs marine 36 → 73 s, Scorpion vs Scorpion 55 → 124 s. Every counter still wins.

| Map | Side 0 / side 1 wins | Stalls | Average match |
|---|---|---|---|
| open | 13 / 17 (30) | 0 | 92 → 145 s |
| choke | 15 / 15 (30) | 0 | 127 → 182 s |
| lanes | 16 / 14 (30) | 0 | 132 → 179 s |
| bastion | 10 / 10 (20) | 0 | 437 → 453 s |

**Warthog as HW2's anti-infantry vehicle (same day).** Player report: one warthog squad lost to one marine squad every time. It did: per squad the warthogs (1,080 hp, 22.5 dps vs marines, 300 cr) were weaker than the marines (1,200 hp, 32 dps vs warthogs, 500 cr), and won only per credit. In HW2 a warthog costs more than a marine squad (250 vs 150) and beats it. Now hp 900, dps 18, cost 300 each (squad 600). That keeps hp × dps per credit at about the other line units' level (`scripts/onevone.ts` traces any squad-vs-squad fight).
- Squad vs squad: warthog beats marine (keeps ~2/3), rocket and Scorpion beat warthog.
- Cost-equal: warthog > marine, 54 % left, 46 s.
- Batches: open 15/15 (164 s), choke 14/16 (189 s), lanes 17/13 (203 s), bastion 11/9 (463 s), 0 stalls.
- **Artillery reach (same day):** range 60 → **120**, min 15 → **25**. HW2's Kodiak reaches 40–200 (4× its tank), EaW's SPMA-T 220–500 (2.5×, min ≈ tank range); 120 is 4.6× the Scorpion's 26 (the player's pick), and a min of about tank range keeps it vulnerable up close. Its firing spot behind a push, `ARTY_COVER`, is now 0.8 × its range (it was a fixed 48). `scripts/arty.ts`: 16.9 shots per gun per match (was 3.2 before this day's changes), fires from 97 m. It exposed two bot bugs:
  - **An artillery-only army can't finish anything.** Scouts kept scouting while the artillery wandered alone (stall, large seed 33). When the army is nothing but artillery, the scouts now join it as escort.
  - **Search started only when the army *centre* reached the target.** Artillery covering from 96 m back held the centre short forever (stall, lanes seed 19). It now starts when any squad gets there, like the search waypoints already did.
  - Earlier search start then exposed an old **mirror bug in `searchPoints`**: the 30 m ring used absolute +x first, so side 1 searched the un-mirrored way (a jump in `scripts/mirror.ts`, not drift). The x steps now flip with the map half.
  - Batches after all of it, 0 stalls: open 23/17, lanes 25/15, large 19/21 (40 each), choke 77/83 (160), bastion 7/13 (20).
- The opening-mirror test now runs 1,200 ticks instead of 1,500. The mirror error starts at float rounding (3e-14 at tick 1) and grows about 10× per 50–100 ticks of fighting. Longer scout fights made it pass 5 cm at about tick 1,300 on lanes. A real asymmetry jumps instead of growing.

### Playing a side (human controls)

**Server** (`packages/server`):
- Each connection is a spectator or controls a side (`join` {side}). The last one to join a side takes it over. While a human holds a side, its bot doesn't think; it resumes when they leave or disconnect.
- Human commands (`command` {cmd}) are **forced to the sender's own side**, applied on the next tick with no reaction delay (a person's is real), and validated by the sim exactly like a bot's.
- **Each connection gets only what its role may see.** A player's snapshot has no enemy units outside their side's fog, no enemy squad orders, enemy credits or fog, and no bot intents at all (their own bot is off, and the enemy's plans are private). That's the same information a bot gets. Spectators see everything.
- `difficulty` {side, level} switches a bot side between easy, normal and hard mid-match.

**3D client** (the playing view):
- **Play as:** Spectate / Side 0 / Side 1, plus a difficulty picker per bot side.
- **Selection:** left-click a squad, drag a box, Shift adds, Esc clears.
- **Orders:** right-click ground to move, right-click an enemy to attack that squad; A then left-click to attack-move.
- **Lockdown under group orders** (*2026-12-23*): a group move or attack-move leaves locked-down artillery in place, as the bot already did; ordered on its own, artillery packs up and goes.
- **Hotkeys:** H hold, R ability (one key for every unit: artillery locks down or packs up, the rest fire theirs at the cursor; *changed 2026-12-23*, was G ability, R retreat, D deploy). No retreat key: a player just moves units away; retreat stays a bot order.
- **Buy bar:** calls in at your owned zone nearest the camera's focus, greyed out when you can't afford it or are at capacity.
- **Feedback:** order pings on the ground, and selected squads get white rings.
- **Camera:** W/S/arrows pan (A and D are orders while playing), Q/E rotate, wheel zooms, middle-drag pans.
- **Fog:** a player always sees their own side's fog.
- **Not yet:** control groups, stance buttons, a minimap, hotkeys for buying.

**Checks:**
- A unit test: a player's snapshot hides unseen enemies, enemy credits and enemy fog.
- `scripts/playcheck.ts`: an end-to-end scripted player over the real WebSocket. Run it on its own port (`PORT=8790` for both the server and the script). Don't point it at a game you're playing.
- The mouse and keyboard controls haven't been exercised by a person yet.

### Artillery lockdown (decided 2026-12-01)

Artillery (`deployTime: 3`) must **deploy** (lock down) before it can fire and can't move while deployed, so a player can pick its targets without it wandering off.
- **`deploy` command** {deploy: true | false}. Deploying takes 3 s and stops the squad where it stands; packing up takes 3 s.
- **Attack orders on a deployed squad only pick its target.** It never moves.
- **Any move, attack-move or retreat order packs it up first**, then it moves. There's no extra click, but the 3 s still apply.
- **While mobile it can't fire,** and its squad doesn't chase targets (it would walk into the enemy unable to shoot).
- **While deployed or switching it can't move:** no kiting, no backing off from its 15 m minimum range, and nothing can push it. That's the counterplay: get close and it's stuck.
- **The 1 s wind-up still applies** after deploying.
- **Bot:** deploys any artillery squad with a real, visible, hittable target in range (the side's vision, so the army and scouts spot for it). While targets stay in range, it drops that squad from group move orders, so formation drift doesn't pack it up. Deploying "in anticipation" of a remembered enemy fired no extra shots and left deployed artillery stranded out of range in end-games, so it was removed.
- **Viewers:** the 2D label shows ▼ when deployed and … while deploying or packing. In 3D, the placeholder barrel lies flat when mobile and is raised when deployed.

**Measured (normal mirror, open, 30 seeds):** about 2.9 shots per gun per match (10.8 before lockdown). Artillery is mobile 70 % of the time, deployed and firing about 20 %, and switching about 13 %. Bot artillery is much weaker now (a placement game it plays simply); `deployTime` is the knob. Mirrors stay fair: open 100/100 (200 seeds), choke 51/49, bastion 24/26, 0 stalls.

**Test change:** the "jitter-free mirror ends in an exact draw" test became "stays mirrored within 5 cm for the first 1500 ticks" on all four maps. Since lockdown, float noise on `open` snowballs into a winner after about tick 2200 (the loose check confirmed no logic asymmetry before that), so the exact draw was too brittle. Every real asymmetry found so far broke the mirror within the first minute.

### Mirror fairness (the exact-draw test)

`scripts/mirror.ts` runs a match with zero spawn jitter and reports the first tick where side 1 stops being side 0's exact reflection. It compares positions, hp, targets, cooldowns, wind-ups, squad orders and engage targets. The tests require such a match to end in an **exact draw** on both maps. It found four asymmetries that win rates only hinted at:
- **Flank side ties went to "sign +1".** Because the armies face opposite ways, that's opposite map sides. Ties now go toward +y. This one caused a 133/67 split.
- **Cell lookups on exact cell edges.** A point at x = 264 mirrors into the wrong column. `colOf` now rounds edges toward the map centre, and `nearestOpen` breaks ties toward the centre line.
- **A\* tie-breaks** followed scan order. Ties now go toward the centre line, then the lower row.
- **One-pass squad update.** Side 0's attack orders read side 1's squad centres from the previous tick. Squad updates now run in two passes.

**Search mode:** a 30 m ring around the spot where the enemy was expected first, then the map grid nearest-first. A fixed corner-first sweep walked an army away from an enemy hiding 27 m off.

**Earlier search notes:** an army that reaches its target (usually the enemy spawn) without finding anyone sweeps 6 map points. Search mode stays on until something is seen; without that, it flip-flopped at the 20 m edge and stalled an end-game.

Measured (normal bots, sides swapped):

| Matchup | Result |
|---|---|
| Flank vs no flank | **79 %** (157/43) |
| Speed-first vs counter-first flank picking | 80 % |
| Guard vs no guard | 49–52 % (no effect) |
| Normal vs easy (easy doesn't flank) | 78/22 |
| Mirror, 600 seeds each | open 289/311, large 321/279 (exact-draw test passes on both), 0 stalls in 1,200 |
| Mirror, 400 seeds | 201/199 before the anvil change, 104/96 after it; 0 stalls |

### Battle reports and a bot that doesn't give up (2026-12-02)

**Battle report** (`src/report.ts`). A `Recorder` watches a match from outside (read-only, so determinism is untouched) and writes a `BattleReport`:
- each bot's goal changes, with its ratio estimate next to the true ratio ("misjudged" when they differ by 1.5×);
- buys, losses, value lost, damage dealt and taken by unit type (the sim now keeps `dealtBy` / `takenBy` per type);
- time per goal, time parked at the HQ, zone timeline, the worst 10 s windows;
- back-and-forth orders (a squad sent A → B → A within 30 s, A and B at least 20 m apart);
- the full command log (seed + map + commands = exact replay), and the player's rating.

The live server saves one per finished match to `reports/` (git-ignored) and sends its summary to the viewers. The 3D view shows it with Fair / Cheesy / Dumb and a note; the rating goes back into the file (only the last report, by id, so a client never names a file). `node scripts/report.ts <seed> [map]` does the same for a bot-vs-bot match; `scripts/reportcheck.ts` checks the live path.

**Player report: a losing side gives up (retreats to its HQ and stands there).** Bastion seed 1: side 0 retreated at ratio 0.5 and stayed in "retreat" for 4 minutes while its army bled out. Two changes:
- **Fights are judged locally too.** In contact the bot retreats only if both its whole-army estimate *and* the local fight (enemy army seen in the last 10 s within 80 m of the contact) say it's losing. Before, a side that fell behind overall ran from every fight, even ones it was winning.
- **Last stand.** In contact within 60 m of its own HQ it fights; retreating there leads nowhere.
- *Tried and dropped:* **pick-offs** (attacking an isolated enemy group it clearly beats, while not attacking the whole army). They lost 36 % on lanes and 41 % on choke, because the "isolated" group was usually next to army it couldn't see. Limited to groups at zones, they changed nothing on bastion.

| A/B vs the old bot (each seed both ways round) | New bot wins |
|---|---|
| bastion (30 seeds) | 60 % |
| large | 57 % |
| choke | 54 % |
| open | 52 % |
| lanes | 50 % |

Seed 1 now: the losing side fights for 11:37 instead of 7:21, and spends 0:50 in retreat instead of about 4 min.

**Player report: marines walk back and forth between two zones** (Bastion seed 1). A capture team couldn't take the zone the army was heading for. The army heads for the *nearest* untaken zone, and two zones at almost equal distance swapped places every few seconds as it moved, kicking the team off its zone each time. Zones that already have a team are now skipped when the army picks. The report's back-and-forth count for that match dropped from 216 to 47; capture flips went from 87 to 7.

**Mobile artillery backs off from enemies inside its minimum range** (sim micro, same for everyone). It used to skip target picking while mobile, so it walked into enemies and never had a target far enough away to deploy for. Two last artillery squads stood on each other forever (open seed 23).

**Seen in reports, not fixed yet:**
- Both bots buy mostly rocket troopers (about 20 of 35 buys) against mostly infantry.
- The enemy estimate runs pessimistic (thinks 0.2 when it's 0.6).
- Both sides "gather" for the first 1.5–2 minutes on bastion.

### Deployment: unit cap, reserve and drop ships (decided 2026-12-03, replaces credits)

EaW-style: you bring an army to the battle, and the cap decides how much of it can be on the field. **Credits and buying are gone** (maybe reused later for fortifications). This replaces the economy part of "Phase 2 start" above; zones and capture are unchanged.

- **Cap:** population per squad (`UnitType.pop`): marine 3, rocket 3, warthog 4, hornet 4, wolverine 4, artillery 6, scorpion 7. The HQ gives 40 and each other owned zone +10 (`POP`). There are no upgrades. A damaged squad counts in full until it's wiped out. Cap is reserved when a deployment is ordered. If cap drops below what's on the field, nothing leaves, but nothing more can come down.
- **Starting army** (free to bring, public before battle). It fills the HQ cap in list order; the rest waits in the **reserve**.
- **Reserve landing** (`land` command {typeId, x, y}). It lands inside an owned zone's radius, with no enemy within 30 m when ordered. It takes `LAND_S` (5 s); both sides see a marker, and it can't be hurt. Ground units come down by a ship that sinks in and rises out; air units fly down. It finishes even if enemies arrive meanwhile.
- **Orbit** (extras moved in from the galaxy map). A mirrored per-map schedule (`DEFAULT_ARRIVALS`: at 2:30, 2 ships plus a scorpion, marine and rocket) puts units and **drop ships** in orbit. These stay hidden from the enemy until seen.
  - Each ship makes one delivery (`drop` command {cargo, x, y}). A ship holds up to `DROP_CAP` (7) population of ground units, enough for one scorpion, and still needs free field cap. Air in orbit can never come down.
  - A ship enters from its side's own map edge behind the HQ (`dropEntry`) and flies straight to the point, under fog. Only anti-air can hit it while it crosses (240 hp; one AA squad right under the path leaves it at a third, two bring it down). A ship shot down loses its cargo.
  - If the zone is lost or contested by the time the ship arrives, it turns back to orbit unused, and its cap is released.
- **Out:** a side is out with nothing on the field (no landings or ships under way either) and no way to deploy: no zone, or no reserve and no usable orbit delivery. There is no recall to the pool.

**Bot** (same rules): it lands from the reserve when cap frees up, picking counters, at the owned zone nearest its army that has no enemy close. When the reserve is empty it fills one drop ship, best counters first. It only sends it if no enemy anti-air was seen within the last 30 s near the straight path. The enemy estimate is their whole starting roster (field + reserve), plus types seen beyond it, minus kills. Our own reserve counts toward our strength.
- **Fix found on the way:** at cap, "maxed" made the bot attack. Since the starting army fills the HQ cap, both armies marched at each other from second 0 and nobody ever took a zone. Now an army is only maxed once no neutral zones are left, because expanding raises the cap.
- Measured (bastion, 20 seeds): 10/10 split, 0 stalls, zones 3/3 by 1:00. Each side lands 6–7 squads (its whole reserve plus both ships), and no drop ship has been shot down yet, because bots fly from their own edge to their own zones. The jitter-free bastion mirror now diverges at tick 147: a marine stepping exactly onto a grid-cell edge (x = 72.0). They re-sync the next tick; it's a tie artifact, not bot asymmetry.

**UI:** the 3D Reserves bar replaces the buy bar.
- Reserve: click a type, then left-click inside an owned zone.
- Orbit: click "Drop ship", add cargo up to 7, Send, then left-click the point.
- The bar shows free cap and greys out anything that won't fit. Landings are rings with the ship sinking and rising; ships in flight are boxes. The 2D view draws both, and both panels show pop/cap.

### Regrouping without the shuffle, and a mop-up reveal (2026-12-18)

Battle reports showed about 129 back-and-forth orders per `bastion` match, 77 of them while "gathering": squads marched 30-50 m sideways and back for the first minute. Two causes, both fixed:
- **The gather point was re-picked every think** (the squad nearest the moving centre). It's now kept until the army is gathered (`noGatherHold` switches that off).
- **Short group moves spun the formation.** It faced along centre -> target, which points anywhere when the two nearly coincide. Moves under 20 m (`SHORT_MOVE`) now keep facing the enemy's side. This is in the sim, so a player's short moves keep their line-up too.

| 20 matches per map | Before | After |
|---|---|---|
| `bastion` back-and-forth orders, gathering | 1,534 | 25 |
| `bastion` back-and-forth orders, all (per match) | 129 | 65 |

What's left is mostly scouts evading and watching. Win rate vs `noGatherHold` on `bastion`: 57/63 (neutral; 120 matches).

**Tried and dropped: not counting capture teams in the "gathered" check**, so the army wouldn't wait for them (it still gathers for about 70 of the first 90 s on `bastion`). It looked livelier and lost 41/77; also waiting for the teams before going near the enemy lost 36/83. Staying concentrated until the zones are taken is simply strong on this map. A livelier opening needs a map or rule reason to leave home, not a bot tweak.

**Mop-up reveal:** a side with under 20 % of all its squads left (`LAST_STAND`) and nothing it can still bring down shows through the enemy's fog. Before, about 1 % of matches on `large` and `choke` ended with one or two leftover squads (usually artillery, sight 22 m) walking past each other and searching empty corners until the watchdog called a stall. Both sides and humans get the same rule; the sandbox doesn't have it. Stalls: 6 in 600 before, 0 in 900 after (`open`, `large`, `choke`). *Changed 2026-12-23:* the remnant is no longer lit up in the enemy's fog (a player saw it through the fog, and artillery shelled it from 120 m). Now it's only located (`exposed`): bots get it in their view to hunt it, players get a map ping every 3 s, and both must see it to shoot. Bot artillery locks down only for enemies in sight. Stalls: 2 in 450 (both `choke`: two lone artillery, whose 22 m sight is inside their 25 m minimum range, so neither can ever hit the other; maps with a headquarters end at the time limit instead).

### Movement weight, health bars and deaths (2026-12-18)

Mechanics first; bot work is parked until the units feel right.

- **Every vehicle and aircraft is one unit** (Halo Wars: `unit count="1"` for every UNSC vehicle); the warthog first, the rest on 2026-12-18. Each carries about its old pair's totals at twice the unit cost, and the same population.
  - Straight doubling nearly halved the counter margins: one big unit keeps its whole firepower until it dies, a pair lost half on the way. So hornet 1,440 hp (not 1,680), Scorpion 2,600 hp and 36 dps (not 3,120 and 40), anti-air 1,560 hp (not 1,680).
  - Measured: every counter wins 24/24 duels, both ways round; 600/593 over 1,200 open-map mirror matches, 0 stalls.
- **Flow fields, smoothed.** Units already followed flow fields, but a field only stores 8 directions, so on open ground they walked due east for 100 m and then turned 45 degrees. Now: straight at the goal if the line is clear, else steer at the furthest field cell (up to `LOOK_AHEAD`) reachable in a straight line. A marine's 177 m diagonal went from 135 degrees of turning to 0. Cost is unchanged (about 7 ms/tick at 504 units a side).
- **Weight.** Vehicles and aircraft have `turn` (deg/s) and `accel`: they drive where the hull points, slow down for turns, pivot for about-turns and brake into their goal. Infantry still turns at once.
- **Health bars** (3D): one per squad, as in Halo Wars, green and red below 38 % (its `hpbars.xml` value). Frame = team, white = selected; health just lost drains in white.
- **Deaths** (3D): infantry fall over, vehicles explode into a smoking wreck, aircraft drop. The snapshot carries a death event, so a unit that only walked into the fog doesn't "die".
- **Formation slots** reject points across a wall more strictly (1.5x the straight distance, was 2x). On `lanes` a slot in the next lane plus the permanent gather point left both armies waiting forever.

### Shooting (2026-12-18)

- **Turrets** (`turret`, deg/s): warthog 360, anti-air 180, Scorpion 60. The hull stays put while the gun turns. Scorpions now fire while driving. Every gun waits until it points within 8 degrees of its target (16 on the move).
- **Two guns on the Scorpion** (`coax`): the cannon goes for vehicles first, the machine gun (35 % of the dps) for infantry. Each picks its own target.
- **Misses** (`accuracy` 0.6): the listed `dps` is what a unit does standing still at full range. Up close it hits up to 1.5x as often, on the move half as often. A missed shot lands 2-5 m away; a missed shell still splashes there. Artillery doesn't roll: its slow shells miss moving targets anyway.
- **Luck** comes from one random stream per side with the same seed, so `scripts/mirror.ts` still matches exactly.
- **Models:** the viewer turns the node named `turret`. `scripts/splitturret.ts` cuts it out of a one-mesh .glb.
- Measured: every counter keeps its winner, 101/99 over 200 mirror matches, 0 stalls. Flanking bots win 60 % against bots that don't flank (69 % in a smaller sample before), perhaps because turrets answer a flank faster.

### Running infantry over (2026-12-18)

Warthogs and Scorpions (`ram` 160 damage, two thirds of a marine) hurt enemy infantry they drive into at 70 % of top speed or more, as in Halo Wars. The man is thrown aside and can't act for 1.2 s; he can't be hit again until he is up. Each man costs the vehicle 15 % of its speed, so a dense crowd stops it. Below that speed units shove each other as before.

- It takes a **move** order through the enemy: on attack-move a vehicle stops at gun range. Bots give no such orders, so bot matches barely changed. Teaching them is bot work, left for later.
- Equal-cost tests, 8 seeds: warthogs driven back and forth through marines keep 77 % health, against 53 % standing and shooting. Scorpions do better shooting (92 % against 66 %). Rocket marines still beat both.

### Leash and aggro (2026-12-19)

Two numbers per unit type replace the 12 m every squad used. `aggro` is how far beyond its gun range a squad goes after an enemy by itself. `leash` is how far from its post an idle squad chases before walking back. They keep Halo Wars' order, scaled to our ranges: infantry chase, tanks hold the line.

| | Aggro | Leash |
|---|---|---|
| Marine | 12 | 40 |
| Rocket Marine | 8 | 25 |
| Warthog | 6 | 25 |
| Hornet | 8 | 30 |
| Scorpion | 4 | 12 |
| Anti-Air | 4 | 18 |
| Artillery | 4 | 0 |

- The post is where the squad was last sent, or where it stood when its attack target died (it used to walk back to its old post).
- An idle squad ignores enemies it couldn't shoot from within its leash, so there is no 2.5 s recall timer as in Halo Wars. It still shoots at anything in range on the way back.
- The leash is for idle squads only. Attack-move uses aggro alone, so tanks stay on course where marines break off to chase. A direct attack order has no limit.
- A squad also gives up when nobody on its side can see the runner any more.

### Abilities (2026-12-19)

One per unit type, on one key: **G** uses it at the cursor, for every selected squad that has it ready. In reach, the squad uses it and carries on with its order. Out of reach, it walks up first. The yellow line under the health bar fills while it recharges.

| Unit | Ability | Recharge | Reach | Does |
|---|---|---|---|---|
| Marine | Grenades | 20 s | 25 | 2 men throw, 150 damage each, splash 3.5 |
| Warthog | Ram | 10 s | 35 | Sprints at 1.5x speed for 2.5 s, through the spot and 10 m on; running men over doesn't slow it |
| Scorpion | Canister shell | 30 s | 32 | One shell, 240 damage, splash 6 |
| Anti-Air | Missile barrage | 30 s | 34 | 8 missiles scattered over 6 m, 90 damage each, splash 3.5 |
| Artillery | Deploy (D, as before) | | | |

Rocket Marines and Hornets have none; Halo Wars gives neither its Hornet nor any rocket squad a button of its own.

- Recharge times are Halo Wars'. Damage is flat, half at the edge of the splash. Blasts hit ground units only and knock infantry down for 1.2 s. They are aimed at a spot, so a moving enemy can get out of the way.
- **Bots** use them through the same command, only on enemies they see and can reach: rams when 3 men stand in the lane and the army is within 40 m, canister when at least two full hits' worth of damage is there. `noAbilities` switches it off for A/B runs.
- **Strength:** on mirrored armies a bot with only one ability beats a bot without 80-95 % of the time. That is worth about one squad: a single extra marine squad wins 90 %.
- Matches on open ground are shorter: about 136 s, from about 165 s. Nearly all of that comes from rams, because warthogs now fight instead of only scouting.
- Scouts first rammed the enemy army on their own at the opening and matches fell to 110 s, hence the 40 m rule.

### Cover (2026-12-19)

Every map has rings of sandbags, 4 or 5 per half, mirrored. One infantry squad fits in each. Nothing is blocked: anyone can walk or drive through.

- **In:** right-click the ring (`garrison` order). The nearest selected infantry squad goes in, the rest stay put, and the men spread round the edge facing out. Passing or stopping there does nothing. With an enemy on the ground inside, the squad stands there and fights for it first.
- **Out:** right-click the ring again (`leave` order), then give orders as usual. In cover a squad ignores move, attack, hold and retreat, and abilities out of reach, so a stray order can't pull it out (player's request; the first version went in and out on any move order).
- **Squad mode, as in Halo Wars:** in cover the squad is swapped onto another set of stats (`COVERED` in `data.ts`), so nothing else in the sim needs to know the numbers.

| | In cover | Halo Wars |
|---|---|---|
| Reach (and sight) | x1.3 | x2.4 |
| Damage dealt | x1.25 | x2 |
| Taken from direct fire | x0.5 | x0.125 from small arms |
| Taken from artillery and abilities | in full | a quarter to a half |
| Being run over | no | no |

- A squad in cover never chases; it shoots what it can reach.
- **What beats it** (20 fights each): marines in cover beat an equal squad 20/20 (10/20 in the open), but only 1/20 when the attackers open with grenades: the men stand within one blast. Two marine squads or one Scorpion clear it 20/20. Rocket Marines in cover beat a Scorpion that only shoots, and lose to one that uses its canister shell.
- **Bots:** squads with something to shoot stay in cover while the rest of the army moves on, and leave when nothing is in reach or the army retreats; others take a free spot within 18 m if an enemy is in reach of it and not closer to it. `noCover` turns this off for A/B runs.
- **In bot matches it is a small thing:** about 3 squads use cover per match on open, choke and lanes, 1 on large and bastion. Bots with and without it are level (152-168 over four maps, too close to call). 264 matches: no stalls, sides even (138-126). Making bots fight *from* cover is later bot work.
- **Fairness bug found on the way (from "Running infantry over"):** whether a warthog was ramming was read while units were being moved one by one, so in the tick it slowed below ramming speed it shoved side 1's men but not side 0's. It is now decided once, before anyone moves.

### Veterancy (2026-12-19)

Squads get stronger as they do damage, at Halo Wars 2's strength. Yellow chevrons over the health bar show the level; the enemy's are visible too.

| Level | Damage | Armour (damage taken) | XP needed, x the squad's own cost |
|---|---|---|---|
| 1 | x1.15 | x1.13 (88 %) | 0.5 |
| 2 | x1.44 | x1.36 (74 %) | 1.5 |
| 3 | x1.94 | x1.71 (58 %) | 3 |

- **XP is the cost of the health a squad really takes off the enemy**, not the last shot as in Halo Wars, so nobody's kill is stolen. Overkill counts for nothing. Drop ships give none.
- The bonus applies to everything: guns, abilities and running men over. A squad keeps its level as it loses men.
- **XP prices are half of Halo Wars' 1 / 3 / 6.** At full price under 2 % of most unit types got past level 1, because our matches last about 2 minutes. At a third, open matches fell from 126 to 108 s.
- **No runaway.** The side that has lost less when a quarter of both armies is gone wins 71 % on open (68 % without veterancy, 120 matches each) and 72 % on choke (73 %). Match length barely changes (126 -> 120 s on open).
- Reached on open, levels 0 / 1 / 2 / 3: marines 63/35/2/0 %, Scorpions 6/73/21/0 %, Rocket Marines 10/51/31/8 %, Anti-Air 7/55/37/2 %. Marines rarely rise because they die first.
- Bots don't know about levels: they neither save their veterans nor hunt the enemy's. Their strength estimate ignores them on both sides.
- One of 240 choke matches stalled (seed 573): three units a side had walked past each other and were searching. Played on, it cleared after 8 s and ended at 279 s.

### Rock blocks sight and fire (2026-12-19)

Until now rock only stopped movement: units saw and shot straight through walls.

- **Blocked:** what a ground unit or a held zone sees, and every straight shot between ground units, the Scorpion's shells and canister included.
- **Water** stops walking only. Bastion's river used to be stored as rock.
- **Not blocked:** artillery, grenades and the missile barrage arc over rock. Aircraft fly above the walls: they see over them, can be seen behind them, and shoot and are shot across them.
- **Same from both ends.** `sightLine` (`flow.ts`) works on whole cells with whole numbers, so nobody can shoot someone who can't shoot back, and a mirrored map stays fair.
- **No running round walls** at something only a friend can see: a squad picks a fight only with what it has a clear line to. An ordered attack does walk round.
- **Not done:** a blast still reaches through a thin wall, and bots don't yet know that a wall protects them.

### Sound and shake (2026-12-19, 3D viewer only)

`packages/client-three/src/audio.ts`. Every sound is **made in code** (filtered noise plus a falling tone), as placeholders until there are recordings.

- **What sounds:** each gun by type, shell launches, blasts (a tank shell's is smaller), vehicles and aircraft blowing up, and a two-tone radio reply to your own orders (rising for attacks, deeper for vehicles).
- **The sim's only part:** shots carry the shooter's unit id, so the viewer knows which gun it was. A player's snapshot still leaves out shots they can't see.
- **Where:** quieter with distance from the camera, panned by place on screen. At most the 3 loudest of each sound per snapshot and 64 at once.
- **Shake:** blasts wider than 3 m shake the view, less when off-centre or zoomed out. Only the drawing moves, never the camera controls. Off when the system asks for reduced motion.
- **Volume** slider in the panel, remembered. Browsers stay silent until the first click or key press.

### Buildings (2026-12-20)

Step 3 of [BATTLES.md](BATTLES.md). A map lists its buildings ([MAPS.md](MAPS.md)); Firebase's defender has all four.

- **Units that never move.** A building is a one-unit squad of a type in `data.ts` `BUILDINGS` (role `building`, vehicle armour, no gun). So targeting, damage, health bars, fog and kill counts work for them unchanged. They take no orders, don't count toward population, the army or the mop-up reveal, don't hold or block zones, and can't be placed in the sandbox.
- **Their ground is blocked** (map value 3): nobody walks there, but sight and shots pass over. The ground stays blocked after the building falls, so flow fields never change mid-battle.
- **Headquarters:** a side that has one loses when it falls, and only then; losing its army doesn't end it. A side without one loses by elimination as before.
- **Time limit:** a battle with a headquarters ends at 10 minutes (`TIME_LIMIT`). More zones wins; a tie goes to the side with the headquarters. If both have one (skirmish), longer zone-holding wins (`zoneTicks`, zone-ticks summed per side), then more damage dealt; a draw only if both are even (*changed 2026-12-22*: about 30 % of skirmishes were draws). Skirmish, 60 games: 36/24/0 (side 0 / side 1 / draws), was 23/19/18. Maps without one keep the old rules.
- **Garrisons** (step 4, as in EaW: `Starting_Spawned_Units`, `Spawned_Squadron_Delay_Seconds` 25): the barracks keeps 2 marine squads out, the depot 1 Warthog. They come out at the start, from the side facing the enemy's spawn; each lost one is replaced 25 s later, until the building falls or its reserve runs out (barracks 4, depot 2). EaW's ground buildings never run out (`Reserve_Spawned_Units` -1; only some carriers' fighters have a count); ours do, so wiping out a garrison is worth something. They're free: outside the cap and the battle report's landings. The owner (bot or player) commands them like any squad.
- **Not done:** Air pads come with aircraft garrisons. The 3D viewer draws plain blocks. (Bots and buildings: step 7, below.)
- **First numbers** (Firebase, equal armies, bots, 60 matches): the attacker won 8 (7 by the headquarters, 1 on time), down from 24 % before. The defender won 45 by wiping out the attack and 7 on time. 7 matches were flagged as stalled on the way: a winning attacker that doesn't know where the headquarters is. Average 5 minutes.
- **With garrisons** (same 60 matches): the attacker won 1 (on time); the defender won 57 by wiping out the attack and 2 on time; no stalls. Free defenders on top of an equal army are too much for an attacker bot that ignores buildings.
- **Assault armies** (`ASSAULT_ARMY`, used by default when only one side has a headquarters): a real assault brings a big force against a skeleton garrison, the galaxy map's cap. Attacker 17 squads (more than its cap: the rest waits in reserve), defender 6. Firebase, 60 matches, garrisons with reserves: the **attacker won 78 %** (41 by the headquarters, 6 on time); the defender 12 on time and 1 by wiping out the attack. 12 matches were flagged as stalled on the way (bots don't look for the headquarters); average 8 minutes. Turrets (step 5) should bring this down toward 40-55 %.

### Turrets and pads (2026-12-20)

Step 5 of [BATTLES.md](BATTLES.md).

- **Turrets** are buildings with a gun (`data.ts` `BUILDINGS`): machine gun (anti-infantry), cannon (anti-vehicle), anti-air, each 3000 health and 30-36 m range, 400 to build. Their damage against each class is set on the type (`vs`), in place of the class tables. The **emplacement** is a heavier gun (5000 health, 40 m) that only comes with its pad.
- **Power:** a side's turrets fire only while one of its generators stands. A side that started without a generator (an attacker) needs none.
- **Pads** (map `pads`): infantry capture them within 10 m, exactly as zones (same code). A held pad sees 20 m around it for its holder (rock blocks it, as for zones); a turret on it sees on its own. A turret on a pad has to be destroyed before the pad can be taken; an emplacement's pad is `capturable`: taking the pad takes the gun, which goes quiet while the pad is neutral.
- **Base turrets vs pad turrets** (*changed 2026-12-23*, EaW): a turret a map places is a **base turret**, a building (map `buildings`), standing from the start and gone for good once destroyed. Pads start **empty**: hold one, then build on it, and build again after it falls. An emplacement stays a capturable pad but is never rebuilt (its pad takes no builds). Generated maps: turret slots are base turrets; empty pads are neutral in a skirmish (capture first) and held by the defender on planets. Firebase's three gate turrets are base turrets. Turrets never gain veterancy. Cost (30 games each, normal bots): planets 87 % attacker with neutral pads, **63 %** with defender-held ones (was about 50 %); Firebase **83 %** (was 67 %); skirmish unchanged (18/12). *Open:* defender balance.
- **Building:** the side holding a pad builds a turret on it (400) or switches the one there to another kind (200, keeps its damage). It goes up 12 s later (`PAD.buildS`; 10, then 20, now 12, *changed 2026-12-22*: HW and EaW turrets take a while, where you can see them; at 12 s planets are 45 % attacker, 15 s 55 %, Firebase 67 %), and only if the pad is still theirs: lost meanwhile, the money is gone. When a pad's turret falls, the pad takes no build order for 30 s (`PAD.rebuildS`, EaW), and a refit under way goes with it. Measured (60 games each): planets 38 % → 52 % attacker with the cooldown alone, 65 % with the 20 s build too; Firebase 60 % → 73 %. Bot defenders leaned on rebuilding at once. The plate is always blocked ground, so building never changes the flow fields.
- **Spending limit:** each side has a budget for the battle (`BUDGET`: attacker 1500, defender 3000, 2000 each in a skirmish; unlimited in the sandbox). Turrets are all it buys for now. Who holds a pad is fogged like a zone (*changed 2026-12-22*; was public): the enemy's and neutral pads show as last seen, with their turret and rebuild wait; what the enemy builds and its budget never show.
- **3D viewer:** pads are grey plates with a ring in the holder's colour; left-click your own pad for its build buttons (with the countdown to the turret, or to when the pad takes an order again); a turret going up is a wireframe scaffold rising with the build. The panel shows your budget. The 2D viewer shows turrets but not pads.
- **Numbers** (Firebase, assault armies, bots, 60 matches; the defender starts with a cannon, a machine gun and an anti-air turret at its gates and an emplacement over the north field): the **attacker still wins 78 %** (42 by the headquarters, 5 on time), as before turrets. Most matches the attacker kills the turrets on the way (the machine gun in 51, the emplacement in 24). 8 flagged as stalled on the way; average 8 minutes. Tuning waits for step 7: bots that defend and attack buildings will move this more than any turret number.

### Neutral buildings (2026-12-21)

Step 6 of [BATTLES.md](BATTLES.md). A neutral building stands on a pad (map `pads`, `kind`): it is captured like any pad, can't be destroyed or built on, and works for whoever holds it (`data.ts` `SITES`).

- **Sensor tower:** its holder sees everything within 70 m, over rock too (a held zone sees 40 m, blocked by rock).
- **Repair station:** mends its holder's units within 20 m by 3 % of their health a second (a marine in 33 s from nothing); not buildings, and fighting doesn't stop it.
- **Firebase** has one of each in the middle ground: the sensor at 300, 180, the repair station by the south field.
- **Not done:** the 3D viewer draws a plain mast and a shed; neither shows its range.

### Bots and buildings (2026-12-21)

Step 7 of [BATTLES.md](BATTLES.md). What a bot knows: all its own buildings, the enemy's while in sight, every pad (who holds it and whether a turret stands, as a player sees), and its own budget. The enemy headquarters' position comes from the map.

- **Attack:** once no enemy army is in sight or remembered, the army goes for the enemy headquarters, before their zones: it falling ends the match, zones only count at the time limit. Capture teams still take zones. While an enemy headquarters stands the army never sweeps the map for enemies.
- **Defend:** a building of ours with enemies at it, or losing health (artillery out of sight), counts as a raid, exactly like a zone being taken: a detachment picked to counter the raiders goes there.
- **Pads:** capture teams go for pads after zones: neutral ones, and enemy ones with no turret or with one that comes with the pad. The budget goes on a turret on a held empty pad (the one nearest the enemy first), the kind that best counters their army; one at a time, and not while all our generators are down.
- **Kill feed fix:** a destroyed building no longer counts as enemy army lost (each turret killed made the bot think their army smaller).
- **Numbers** (Firebase, assault armies, bots, 60 matches): the **attacker wins 55 %**, all by the headquarters (78 % before). The defender wins 24 by wiping out the attacker, 3 on time. 2 flagged stalls (8 before), average 5.5 minutes (8 before). The emplacement changed hands or fell in every match.
- **Not done:** bots don't switch a turret to another kind, don't count enemy turrets in their odds, and don't raid production buildings on purpose (only what lies on the way). Turrets they build to counter what they've seen, not what's coming.

### Generated maps (2026-12-21)

Step 8 of [BATTLES.md](BATTLES.md), first version: [gen.ts](../packages/sim/src/gen.ts), layouts in [layouts.json](../packages/sim/src/maps/layouts.json). A planet's map comes from its seed (`planet:<seed>`, `stronghold:<seed>`, `skirmish:<seed>`; the first two optionally `:<defence 0-2>`); the same seed is always the same map, about 40 ms to make.

- **Layout:** the seed picks one (4 assault: Valley, Crossing, Switchback, Fork; 2 stronghold, 768 m long: Gauntlet, Terraces; 3 skirmish: Ridge, Bridges, Lanes), flipped top to bottom or not. The landing is always on the left, because drop ships come in from the attacker's own edge (quarter turns were dropped 2026-12-22: they stood the map on end with the landing at the bottom).
- **Carve:** all rock, then the rooms (circles with wobbly edges, or a drawn `poly`) and corridors (swelling and pinching) are opened. 7 in 10 corridors bend: their middle is pushed sideways up to a quarter of their length, and the choke slot sits on the bend.
- **Water** (added 2026-12-22): straits, water channels through the rock between two rooms within 60 m of each other that no corridor joins, at the theme's water chance × 1.5. Ground can't cross, but sight and fire can, so artillery and long guns shoot over them. Loose blobs (see Clutter) are water ponds at the theme's water chance, and bigger. Water chance: jungle 0.5, temperate 0.35, snow 0.2, desert 0.05; 79 of 180 maps get some.
- **Skirmish** (added 2026-12-21): a skirmish layout is its left half; rooms exactly on the middle line are shared. Everything (ground, clutter, the fill) is made for the left half and mirrored with the sides swapped, so the map is exactly fair (a test checks it). Both sides get a base, so the match is even armies and budgets, won by a headquarters. Only zones may stand on the middle line, at most one of them; turrets stay near each side's own base. Only flipped top to bottom, so 2 variants per layout. Per side: 2 zones, 2 turrets, 1 empty pad, 1 neutral building.
- **Cover:** two sandbag rings just outside each contested zone's edge (as EaW does), on the first clear spots from its flanks round to its front and back.
- **Base:** the defender's home zone in the middle of the base room, the headquarters behind it, barracks and depot to the sides, the generator at the back.
- **Slots:** room middles, the mouths where corridors meet rooms, corridor middles (chokes). Each knows its depth: walking distance from the base, 0 there and 1 at the landing.
- **Fill**, by wave function collapse over the slots: each slot keeps the things it may still hold (zone, defender zone, turret, emplacement, empty pad, neutral building, nothing), and the one with the fewest left is decided first, ties by the seed. Rules: turrets on mouths near the base (depth < 0.5) or on chokes (< 0.65); zones only in room middles (in corridors they clipped the walls and sat where nobody expects one), in the middle depths, 70 m apart, spread over both halves either side of the line from home to home (a zone goes on the half with fewer, on the line only while they're even; a skirmish zone off the middle line counts twice; a map still lopsided by more than one rolls again; added 2026-12-22, when 51 in 100 skirmish maps had every zone on one side), with the whole circle (+2 m) on open ground, and placed in a first pass before anything else (a neutral building took the last room a zone could have, and a 4-room layout failed 85 % of its tries); pads and turrets 40 m apart; nothing within 20 m of anything else. Counts by defence level `d`: 3 zones, `1 + d` turrets, `d` emplacements, a defender zone at 2, 2 empty pads, 1 neutral building (2 at level 2).
- **Start zones** (assault only, added 2026-12-22): the attacker has no fixed landing. The landing room's zone and the neutral zones on its half (depth ≥ 0.55) with no defender turret within 70 m are start zones; each match picks one by its seed (sim.ts `startAt`), so the defender doesn't know where the landing comes: its map (`World.maps[1]`, its bot's view and a defender player's init) has the start zones unpicked, the spawn in the landing room, and zones are fogged. 94 of 100 maps have 2 or 3 to pick from. Strongholds keep a fixed landing.
- **Clutter:** loose rock in the rooms, more in a jungle, less in a desert; never near what was placed, in a corridor's middle, or cutting ground off.
- **Checks:** the map loader's (everything on open ground and reachable), the base has two routes in (a layout rule), and the attacker's walk to its first zone is 50-260 m. A failed try rolls again from the next seed; 0 of 200 failed. About 60 ms a map.
- **Themes:** temperate, snow, desert, jungle. The 3D viewer colours ground and rock by it.
- **Numbers** (assault armies, bots, one battle per planet):

  | | Attacker wins |
  |---|---|
  | Planets, defence 0 (40) | 72 % |
  | **Planets, defence 1, the default (60)** | **43 %**; 42 % once zones had to fit |
  | Planets, defence 1 with 2 turrets per level (40) | 35 % |
  | Stronghold, defence 1 (20) | 35 % |
  | **Stronghold, defence 2, the default (20)** | **0 %** (kept: a stronghold should need a far bigger army) |
  | Planets with cover spots (60) | 43 % |
  | **Planets after zones moved into rooms (60)** | 27 %; 35 % with the defender zone only at level 2; **45 %** also with one turret fewer per level (now the default) |
  | Stronghold, same change (20) | 5 % |
  | Skirmish after zones moved into rooms (60) | side 0 19, side 1 15, 26 draws |
  | **Skirmish (60)** | **side 0 23, side 1 22, 15 draws** (11 of them both sides spent with even zones); 1 stall flag, 7.5 minutes |

  The first layouts were too tight (45k m² open against Firebase's 164k) and the attacker won 22 %; rooms 40 % bigger and corridors 12 m wider moved that only to 25 %. The defence level is what matters.
- **Turret kinds by spot** (*2026-12-22*; were random): anti-air for the turret nearest the base when there are two or more (air goes for it), cannons on chokes (vehicles come through), machine guns at room mouths (against the infantry that captures).
- **Props** (3D viewer only, *2026-12-22*): trees along the rock walls, shrubs and boulders there and a few low ones in the open, by theme (jungle dense trees, snow capped pines, desert rocks and dry shrubs, no trees), never on zones, pads, cover or by buildings; placed from the map id, so every viewer sees the same. The sim never sees them.
- **Not done:** bridges or fords over water; the 2D viewer ignores themes and props.

### Bursts and impact (2026-12-21)

- **Bursts** (EaW): a type with `burst: { n, gap }` fires n shots gap s apart; the next burst starts `cooldown` s after this one began, and each shot does 1/n of the damage, so dps is unchanged. Rocket Marines 2 rockets 0.3 s apart, Hornets 3 at 0.15 s (cooldown 0.5 -> 1.5 s), Anti-Air 4 missiles 0.1 s apart (0.15 let two of them under its path miss a drop ship by 10 %), the cannon turret 2 shells 0.25 s apart.
- **Shells knock men down** (Halo Wars' ThrowUnits, until now only ability blasts): artillery, Scorpion, cannon turret and emplacement shells (`throws`) throw infantry within 60 % of the blast; they lie down 1.2 s, as when run over.
- **Damage you can see** (EaW, 3D viewer): vehicles, aircraft and buildings smoke below 2/3 health and burn below 1/3.
- **Found on the way:** 0.05 s ticks don't add up exactly, so a reload can end a tick late. The 0.3 s machine guns (warthog, gun turret) really fire every 0.35 s, 14 % under their listed dps; artillery and the emplacement lose 1-2 %, the rest nothing. *Fixed 2026-12-22*: the countdown takes a hair of slack (1e-6 s), so every gun fires on its listed cooldown to the tick (a test checks the warthog). The Hornet's old 0.5 s cooldown ran at 0.55, so in bursts it now does its listed dps, about 10 % more than before.
- **Numbers:** every counter still points the same way (marines keep 34 % against Hornets, was 44 %; Scorpions keep 69 % against marines, was 66 %; the rest within 4 points). Firebase: attacker 57 % (was 55 %), no stalls. Planets: 40 % (was 45 %).

### What Halo Wars and Empire at War have that we don't

**Halo Wars is the lead reference for how units fight**: its numbers and a suggested build order are in [HALO-WARS.md](HALO-WARS.md). How EaW's engine uses its data (unit conversions, firing, the AI loop): [EAW-ENGINE.md](EAW-ENGINE.md).

From the game files: EaW: Forces of Corruption `config.meg` XML, and the Halo Wars: Definitive Edition data published at github.com/HaloMods/HaloWarsData (branch `PC_UWP`). Ordered by how much we think each adds to the feel; none of these is decided.

| Missing | What the games do |
|---|---|
| ~~Bursts~~ | Done 2026-12-21, see "Bursts and impact" |
| ~~Impact~~ | Done 2026-12-21, see "Bursts and impact" |
| **Harder counters** | Wanted in HW2's style, not EaW's (x5 / x0.33). HW2's damage table isn't published (its files are protected); HW1's is in [HALO-WARS.md](HALO-WARS.md) |

## Match end

Elimination, or a side's headquarters falling, or the time limit (see Buildings). With a headquarters standing, two **spent** sides (nothing on the field, nothing to bring down, no garrison left to come out) are judged at once as at the time limit: 25 of 60 skirmish matches used to wait minutes for it with nobody left. A **watchdog** flags *stalled* after 60 s game time with no damage and no closing of the gap between armies. Batch runs end the match as `stalled` (a test failure, logged with each Commander's goal). Live matches only log it. The watchdog never forces an attack.

## Judging success

Mostly by watching (2D debug view, speed controls, AI-intent overlay), backed by numbers: mirror win rate ≈ 50 %, zero stalls, each counter wins its matchup in 1-v-1 tests.

## Fairness lessons from step 2 (each one was a measured bias or stall)

- **Phased tick.** Every unit aims, fires and picks a velocity from one snapshot, then all units move. In-place updates gave whichever side moved second the first shot.
- **Mirrored line-ups.** A group formation's lateral axis always points to +y, so both sides' line-ups mirror the way the map does. Before this, side 0's marines faced side 1's hornets in every match.
- **Symmetric scout routes**, indexed per side rather than by global squad id.
- **Group speed.** Squads ordered together move at the slowest one's speed until they reach their slots. Without it the army trickled in by speed class, and whoever attacked first lost.
- **Target hysteresis.** A current target stays valid 2 m past max range. Otherwise units flicker at the range edge and never finish a wind-up.
- **Kiting** only with a range edge of at least 1.6×. Smaller edges let a faster unit run from its own counter forever.
- **Strength estimate.** A bot knows the enemy's starting roster (EaW shows it before battle) minus its own kill feed. Both sides' estimates are health-blind, so the two commanders' ratios are reciprocal and one of them can commit. Health-aware, fog-only estimates made both sides think they were losing, and they stared at each other.
- **Commit hysteresis.** Once attacking, a bot stays committed until its ratio falls below the retreat ratio. Without it, an attack lasted one think.
- **Spawn and walls.** Spawns stay inside the map, and a unit inside a blocked cell may walk out. Units stuck off-map were the main end-game stall.

Baseline (normal vs normal, open field, 100 seeds): 53/47, 0 stalls, about 94 s per match. 504 units per side runs at about 4.6 ms per tick (11× real time).

## Lessons from other projects (read 2026-11-30)

**[EaW Browser Edition](https://github.com/Glenn332/Empire-At-War-Browser-Edition)** is a plain-JS reimplementation that runs EaW's original AI goals and Lua plans. Worth borrowing:
- **Threat grid plus zone-graph A\* with a threat cost.** Routes avoid danger, each goal has a threat tolerance, and a flank can take a safe route while the pin takes the direct one. This is the missing piece for our flanks and guards.
- **Goal × target desire scoring, spread over ticks.** Running goals get a bonus (no flip-flopping) and failed ones get penalties.
- **Picking units for a plan:** by counter match against the enemy *at the target*, with no type over half the group.
- **Target stickiness by time to kill**, plus a per-cell "last seen" grid that drives scouting.
- **Population cap from held reinforcement points**, and capture that is blocked by any enemy and decays back. This is input for phase 2.
- **Formation speed matching** (we have it) and destination spots limited by route length.

**What to avoid from it:**
- Its AI reads every enemy unit regardless of fog, so its threat grids and force sums are omniscient.
- Difficulty is stat buffs (damage, health, income), cash drops when losing, and map reveals.
- Its goal loop has a wall-clock deadline (`performance.now()`), which breaks determinism. Budget by ticks only.

**[browserrts.com](https://browserrts.com/)** (TA/SupCom-like; tech not published):
- Weapon layers (surface, air, naval) as hit filters. We have `hitsAir` and `hitsGround`.
- A radar-blip tier: you know something is there but not what. A fair middle ground between fog and vision.
- Line formations sort longer-range units behind shorter-range ones.
- Each difficulty is labelled honestly: "Expert = honest ceiling, no cheating", while "Supreme" gets an economy bonus.

## Running

```
pnpm install
pnpm dev          # server ws://localhost:8787 + 2D view http://localhost:5173
pnpm test         # sim tests: counter duels, determinism, 60-match side-bias guard
node scripts/batch.ts 100   # mirror batch: win split, stalls, avg length
node scripts/mirror.ts      # first tick where the two sides stop being exact mirrors (MAP=large for the big map)
node scripts/ab.ts 200 "threatRoute" "-"   # A/B two bot configs (flags from BotConfig)
node scripts/bench.ts       # ~500/side perf
node scripts/report.ts 1 bastion   # battle report of one bot match (also saved to reports/)
```

Viewer keys: Space pauses, I toggles the intent overlay. Matches auto-restart with the next seed 5 s after they end.

## Packages

`sim` (pure core) · `server` (Node + WebSocket, default map `bastion`, `MAP=` to change) · `client-2d` (canvas view, :5173) · `client-three` (three.js view, :5174) · `scripts/` (batch, A/B, mirror, probes).

## Build order

1. Docs + models ✔
2. `sim` + 2D view + one bot, mirror on open field ✔ — **stop and watch**
3. `cli` batch runner + match report + watchdog reporting ✔ (scripts/batch.ts, ab.ts, mirror.ts, watchdog in the sim)
4. three.js renderer ✔ (client-three)
5. Human controls ✔ (3D view; see "Playing a side")
6. Chokepoint and lanes maps ✔ (+ large, + bastion with the economy)

**Later:** phase 2 economy (capture points, income, reinforcement points, pop cap) — its own grilling session. Then build pads, elevation/cover, UNSC vs Covenant, space.

**Later: bot personalities tuned against a human** (after human controls). Plan:
1. **Personality = seeded variation of `BotConfig`** (commit/retreat ratios, patience, flank timing and side, scout aggression), fixed per match, so replays stay deterministic but the bot isn't the same opponent every game.
2. **Self-play first** (`ab.ts`) to find a pool of personalities that are each within a few % of `normal`: different styles, equal strength.
3. **Then tune against the human, across matches only:** record seed + command log + result + a quick "felt fair / cheesy / dumb" rating after each game, and keep or vary personalities by result and rating (a simple bandit or evolutionary search; no neural nets needed at these sample sizes).
4. **Fairness:** bots only ever adjust parameters between matches. Mid-match they still get only their own `SideView`, like a human who learns an opponent's habits.

## Playing: against the bot, and PvP testing

One server runs one match; that is enough for testing (no rooms).

- **Setup screen** (*added 2026-12-22*): every new match (server start, a map change, "Back to setup", 5 s after a battle ends) waits in setup, nothing moving, until someone presses Start (`begin`). The screen holds the map list and map-id field (a map name, or `planet|stronghold|skirmish:<seed>[:<defence 0-2>]`, Enter), Next seed, sandbox, side and bot difficulty; an EaW-style overview of the map (zones by owner, pads and their turret kind, buildings by name, the forces your side knows of); and each side's forces (the starting army is public, the reserve and budget your own). A defender's overview doesn't show where the attacker lands. The overview exists only here: during a battle the 3D view and its panel take over, opening on your army.
- **Forces editor** (*added 2026-12-22*): on the setup screen each side has a table of squads per unit type: **Field** (starts on the field; over the cap the rest waits in reserve, as before), **Reserve** (waits from the start) and **Orbit** (one wave arriving at a set second with a set number of drop ships; ground units only, drop ships can't carry air). Apply rebuilds the match with them; Map default goes back. Edits stay across map changes until reset. In PvP each player edits only their own side and doesn't see the other's reserve or orbit (only its public starting army). The server checks every edit (`parseForces`: known unit types, whole counts 0-40, the wave within the battle, 0-8 ships). An orbit wave now belongs to one side (`Arrival.side`); the default wave still comes to both at 150 s.
- **Against the bot:** pick a side on the setup screen; the bot keeps the other. Pause and speed stay free.
- **PvP** (*added 2026-12-22*): two browsers, one on each side. While both sides are human: speed is locked at 1×, the sandbox is off, nobody can take a side that's held, and start, pause or restart goes ahead only when the other player asks for the same thing (the status bar shows the waiting request). Spectators watch but can't steer. A player who leaves gets their bot back, and the locks lift.
- **Over a network:** the server listens on all interfaces already; the client needs `pnpm --filter @rts/client-three dev --host`, then open `http://<host ip>:5174`. Over the internet, use Tailscale or a tunnel: there's no login, so don't expose it raw.
- **Planned, in order:** replays (seed plus everyone's commands, played back with fog off, so you can see what the bot did); a `LAG=ms` server switch to feel 100–150 ms of ping; retaking your side after a drop.
