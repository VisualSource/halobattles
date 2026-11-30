# Changelog

Player-facing changes to Halo Battles. Each release is its own section, newest first; `Unreleased` collects changes until the next one. Versions follow [SemVer](https://semver.org): 0.x while in development, the middle number for new features, the last for fixes only.
## Unreleased

### Changed

- Unit info says how to use each unit, and what it's strong against, weak against and can't hit, in words rather than coloured chips. It also says what its weapon is good against (shields, armour or HP), and whether it scouts, can Raid, is anti-air or is a Dropship. Turrets show the same. Hover over a unit in the Stacks or Army window to see its info.
- Battles run twice as many steps a second, so fire, movement and countdowns keep finer time.
- The Battle AI fights smarter. An attacker gathers its whole army and goes in together instead of arriving a squad at a time. Squads give up chasing what they can't catch, don't rush straight back in after falling back, and a squad nearly wiped out pulls back to its friends for a while. Units fight to their strengths: the Rhino hangs back and fires from long range, anti-air vehicles stay with the army and shoot aircraft first, units that counter something go after it, and Ghosts and Jackrabbits raid buildings.
- Commanding a Battle has fuller RTS controls: control groups (Ctrl+1–9 to set, 1–9 to select, twice to move the camera there, or the new groups bar), Q for your whole army, double-click for every squad of a unit on screen, S to stop, Shift to queue orders one after another, right-click a pad to take it, and right-click the minimap to move there. Settings has a new Controls section listing them all.
- Battles fought by the AI play at a difficulty: a Bot's Battles at the Bot's difficulty, your own on Auto at Hard, and neutral garrisons at Normal. Easier AI reacts more slowly, replans less often and sometimes goes after its second choice, and Easy doesn't focus fire, kite, gather its forces or use unit behaviours.
- Battle AI armies are mixed to fit the enemy they expect, such as bringing anti-air when they've seen aircraft. An army that loses half its strength pulls back and regroups before going in again, and a defender that has lost its Landing Zones to a much bigger army falls back to defend its Command Post.
- The Command Post now counts as a building against every unit: the Rhino counters it, and most units are weak against it.
- High ground counts for more in Battles: a unit sees and shoots a cell further for each level it stands above its target, up to two. Ridges, peaks and thick forest block the line of sight, so you can't see or fire through them, and the fog shows it. Aircraft see and fire over everything.
- Units follow a rock-paper-scissors triangle, as in Halo Wars 2: infantry beats aircraft, aircraft beats vehicles, and vehicles beat infantry. Marines and Grunts now hold their own against aircraft.
- Some units counter a Unit Class: they hit it with twice the damage dice. ODSTs, Elites, Scorpions and Wraiths counter vehicles; the Wolverine and AA Wraith counter aircraft; the Jackrabbit counters infantry; the Rhino counters buildings. Unit info lists what a unit counters.
- Rebalanced units: Hornets and Banshees cost 4 Command Points and hit harder; ODSTs, Elites, the AA Wraith and the Banshee are tougher; Forerunner garrisons' Sentinels and Prometheans are retuned. The Jackrabbit's grenade launcher is now explosive, and it is as tough as a Ghost and costs the same. The Rhino is now an artillery vehicle with a long range and a blind spot up close.
- In Battles, a squad's soldiers fire one after another instead of all at once, so fire comes as a steady stream. Squads also stick with the target they picked until it dies or gets away, instead of switching to whatever looks better.
- The Covenant Starting Kit has 2 Spectres instead of 2 Ghosts, a match for the UNSC's Warthogs: Ghosts fold against vehicles, so Covenant attacks lost far more often than UNSC ones. The Spectre's shield is a little lower (9, from 10) and it now has upkeep like other light vehicles.
- The Command Post has a shield: no hit damages it until the attacker holds at least half the Landing Zones. The Battle window shows whether it's up and how many more zones it takes, and a blocked hit shows as a pale blue ripple. Retake enough zones and the shield comes back up.
- The Command Post is hidden from the attacker until one of its units sees it, and stays marked where it was last seen. Move it in your Planet's defence layout: drag it onto any building site, swapping with a building there. Bots and neutral garrisons hide theirs on a different site each Battle. Battles last up to 4 minutes, up from 3, to leave time to find it.
- The Battle AI takes the Landing Zones first to bring the shield down, sending a scout or two to find the Command Post, then goes for it. Its fast units stay with its army instead of racing ahead. A defender pulls its guards together at the point under attack instead of meeting the attack one squad at a time.
- Battles can be won on the ground. The attacker wins by holding every Landing Zone for 30 seconds, and when the time runs out the side holding more Landing Zones wins; a tie goes to the defender. Before, the defender always won when time ran out. The Battle window shows the score beside the Landing Zones, and a countdown while the attacker holds them all.
- The Battle AI sends one squad to take a build pad, instead of several walking to the same one.
- A defending Battle AI that is behind on Landing Zones no longer sits by a Command Post nobody is attacking: it goes out to take zones back. It also notices when vehicles shell its Command Post from long range, and comes back to defend it.
- An attacking Battle AI keeps its vehicles with its infantry while it takes the Landing Zones, and looks for the Command Post only once the shield is down. The Battle AI sends a group only where it could win, counting what its units are strong and weak against: Marines don't walk into Spectres without their Warthogs. After a group is beaten back somewhere, it returns there in greater strength.
- Squads you command fight back: one with nothing left to do goes after an enemy it can see and hurt, then returns to where you put it. Hold and Stop keep it where it is.
- Armies travel faster: every Lane takes 40% less time, and a hop between two of your (or your Teammates') Planets takes half that again. Routes prefer your own territory when it's faster, and arrival times show it.

### Fixed

- In AI-run Battles, squads no longer stop just short of a build pad or Landing Zone and wait there for the rest of the Battle.
- Leaving a Battle window open while the game's tab was in the background no longer builds up memory: its fire effects aren't drawn while you can't see them.
- The game no longer fails to start with "Something went wrong" when the browser won't store its content; it loads it each time instead.

## 0.7.0 - 2026-11-05

### Added

- Moving Techs: pay to move a held Tech to another of your Labs with Move… in the Planet window. It travels the Lanes as a Courier, a small hollow diamond you can re-route or call back from its window. It doesn't count while it's on the way, and it's lost if it reaches an enemy's Planet.
- Truces: click another player in the Players list to offer them a Truce, or to answer or end one. While it holds, your Armies and theirs pass through each other's Planets with no Battle. An offer lapses after a minute, and arriving at one of their Planets ends the Truce.

### Changed

- A new Warthog model in the 3D Battle view, with its fenders in your colour. Every Warthog variant uses it.
- A new Banshee model in the 3D Battle view, with its wings in your colour.
- A new Scorpion model in the 3D Battle view, with the top plates over its treads in your colour.
- The Ghost now has a model in the 3D Battle view, with its wing tips in your colour.
- The Hornet now has a model in the 3D Battle view, with a ring around each engine in your colour.
- Units now show their picture on build cards, in the queue, in Stacks and Armies, and in the Battle lists. So far that's the Warthog, Scorpion, Banshee, Ghost and Hornet; other units keep their letters.

## 0.6.0 - 2026-11-04

### Added

- Defence layout: the Layout button beside Stacks in a Planet's window shows the Battlefield you'd defend it on. Drag your buildings between building sites, in the base or spread over your side of the map, and your Stacks to where they start the Battle, near the Command Post or your buildings. It applies to every Battle there until you change it.

### Changed

- Battles: switch between Auto and You command in the Battle window, until the fighting starts; the Army window no longer has the switch.
- Battles: build pad turrets by right-clicking a pad you hold on the map, in place of the Battle window's list of pads.
- Battles: pads hide in the fog unless they're yours, and a pad your side holds sees a little way round itself.
- Battles: a pad whose turret was destroyed can't be built on again for 20 s.
- Battlefields are remixed from hand-drawn layouts (two lanes, three lanes, a ring round a hill, river crossings, a ridge pass and a ruined city), each turned to the defender's edge, nudged and dressed in the Planet's terrain, so the lanes, Landing Zones, pads and building sites are where a map maker put them.

### Fixed

- The Battle window's squad list shows how worn down turrets, buildings and the Command Post are, not only whether they're still standing.

## 0.5.0 - 2026-11-03

### Added

- Raids: drag a Stack of raiders (scouts, infiltrators and shock troops, up to 10 Command Points) onto a Planet's raid slot to send it after the buildings there. Nobody else sees a Raid coming. The raiders have 100 s to destroy every building, then head home; the Planet never changes hands, but what they destroy stays destroyed. A Raid that finds no buildings turns back, and tells you so.
- The UNSC M121 Jackrabbit, a light scout vehicle built at the Vehicle Depot.
- Command your own Battles: pick Command in the new Settings screen (the gear on the main menu, in the lobby and in the game), or for one Army in its window. Click or drag to select squads, right-click to move or attack, A to Attack-move, H to Hold. A Battle you command opens when it starts. If you disconnect, the AI takes over that Battle.
- A Settings screen, for choices that carry over between Matches.
- Reinforcements: research the Pelican (UNSC) or Phantom (Covenant) Dropship, and an Army with one that reaches a Battle your side or a Teammate is fighting flies its troops in, up to 12 Command Points a Dropship, at a Landing Zone your side holds. When you command, drag it from the In orbit list onto a Landing Zone; otherwise it goes in after 20 s. Each Dropship lands once a Battle.
- Anti-air: the UNSC M9 Wolverine, the Covenant AA Wraith, and AA Turrets can shoot down Dropships. A damaged Dropship lands fewer troops, and one shot down loses everything aboard.

### Changed

- New scouts: the Jackrabbit replaces the Warthog as the UNSC's scout, and the Revenant, now with real stats, replaces the Ghost as the Covenant's. ODSTs, Elites, Jackal Snipers and Spectres can raid.
- The Warthog now needs the Hog Wild Tech, after Motor Pool. The Summoning Foundry has its own Tech, which Ghost and Wraith Fabrication need.

- Battles are won differently: the attacker wins by destroying the defender's Command Post, a new structure on every Battlefield. Wiping out the defence isn't enough; the Command Post still has to fall before time runs out. A defender that Retreats abandons it, and it blows up.
- An enemy Planet with no units and no buildings is taken on arrival, with no Battle.
- Battlefields have shape: open fields, rivers with fords, ridges and valleys, and ruined cities, with landmarks such as crash sites, trench lines, Forerunner ruins and bridges.
- The defender fights from a base, a UNSC firebase, a Covenant outpost or a garrison's outpost, holding its Command Post and buildings, far from where the attacker lands.
- The attacker lands at a Landing Zone and holds it; the others start held by nobody, for either side to take. Holding Control Points no longer wins a Battle; they're now Landing Zones.
- A defender's scout comes home to fight once the enemy is found, instead of roaming the map while its base is attacked.
- In Battles, a squad picks off enemies that fire back before buildings.
- In Battles, units fight in smaller squads: infantry in fours, vehicles and aircraft in pairs. 10 Marines take the field as three squads instead of one.

### Fixed

## 0.4.0 - 2026-11-02

### Added

- Join a full lobby to watch the Match, or switch between a Seat and watching. Beaten players can stay and watch the rest, and Bots play on while someone watches.
- Teams: the Host can turn them on in the lobby, and each player picks a Team. Teammates share vision, pass through each other's Planets, and win together.
- 8 player colours, so no two players on a big map share one.
- An Armies tab beside your Planets lists every Army on the move and every Stack with units in it; click one to select it, double-click to jump there.
- Rally Points: set one in a Planet's Stacks to send every unit trained there straight on to another of your Planets.
- The main menu shows the game's version: click it to read this changelog.
- Planets come in more looks: terrestrial, desert, ice, lava, barren, and gas giants with or without rings, each in colours of its own.
- Servers can keep a log of each Match, to look back at what Bots and Battles did.

### Changed

- The lobby fits the screen: the Seats list and Match Settings scroll inside their own cards, and the page no longer scrolls.
- Your Faction sits under Match Settings in the lobby, and is hidden while you're watching.
- The lobby's Teams setting is a switch.
- Hover a Stack's Rally badge to see what it means: newly trained units are placed there.
- The Stacks above a Planet stand out from the Planet and its glow.

### Fixed

- The Forerunner no longer show up as a Faction to play or give a Bot: they only guard neutral Planets.
- An Easy Bot no longer sends lone Grunts into your Planet one after another, keeping it Locked.
- Bots gather their units for one target at a time, instead of passing them from Planet to Planet.
- A Bot that takes your last Capital now wins the Match; it used to end as abandoned.
- Clicking a Planet selects it even with an Army right next to it.

## 0.3.0 - 2026-11-01

### Added

- The tech tree: see every Tech, what it needs and what it leads to.
- A building's info card opens on click.
- Units to build show the same detail as the building picker.
- New units: more Warthog models, an anti-air Wraith, the Rhino, Revenant and Spectre, and the Forerunner's Sentinels and Prometheans.
- Unit variants: a unit can come in more than one version.
- A new map: War Amp.

### Changed

- A balance pass over the Forerunner units.
- Command Points have their own icon.
- The music fades in.

## 0.2.0 - 2026-10-31

### Added

- A building's info card: what it does, what it costs and its Upkeep.
- Focus fire in Battles.
- Battle AI Task Forces: squads move, gather and fight together.
- A setup phase at the start of a Battle, while the defender takes build pads and builds turrets.
- A soundtrack.
- A Tech you can't research yet tells you what it needs.

### Changed

- Battlefields are built around their Control Points, with lanes between them and build pads where they're useful.
- Battles start sooner.
- Each Research field's hand is topped up.
- A tidier unit production list.

### Fixed

- Battle squads react to pad turrets and shoot back at them.

## 0.1.0 - 2026-10-30

The first tracked release.

### Added

- **The galaxy map:** Planets joined by Lanes. Order Armies by dragging Stacks between Planets, see what's in your Vision, and remember Planets as you last saw them.
- **Battles:** real-time tactical Battles on generated Battlefields, with Control Points, build pads, turrets and Retreat.
- **The economy:** Credits, Materials and Alloys paid at each Payday, Stockpile caps, Sprawl, the Exchange, and buildings and units to queue.
- **Research:** Labs and their Tech Slots, and three Research fields (Military, Industry and Logistics), each with its own Project and hand of cards. Techs unlock units and buildings or give effects, and a Tech in a lost Lab can be recovered.
- **Bots:** Easy, Normal and Hard Bots take a Seat and play the galaxy map, attacking, defending, building and researching.
- **The lobby:** pick the map, your Faction (UNSC or Covenant) and the starting resources, share an invite link, and add or remove Bots.
- **Winning:** hold the map's share of Planets for long enough, or be the last player standing.
- Notifications when a Tech finishes or a Research field sits idle.
- A threat level for your own Planets and Armies.
