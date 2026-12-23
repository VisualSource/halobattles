import type { ArmySpec, Role, Side, UnitClass, UnitType, Zone } from './types.ts';

export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;
export const STALL_SECONDS = 60;
export const LAST_STAND = 0.2; // a side with under this share of its squads left (and nothing to land) is revealed to the enemy
export const AIM_TOL = { still: 8, moving: 16 }; // deg off target a gun may still fire (Halo Wars' values)
/** Running infantry over: needs this share of top speed (Halo Wars: 25 of a warthog's 40), each man hit costs the vehicle some speed. */
export const RAM = { minSpeed: 0.7, slow: 0.85, downS: 1.2, throwSpeed: 6 };

/** Halo Wars triangle: infantry > air > vehicle > infantry. [attacker][target] */
export const CLASS_MULT: Record<UnitClass, Record<UnitClass, number>> = {
  infantry: { infantry: 1, vehicle: 0.8, air: 1.25 },
  vehicle: { infantry: 1.25, vehicle: 1, air: 0.8 },
  air: { infantry: 0.8, vehicle: 1.25, air: 1 },
};

/** Role damage overrides vs a target class. */
export const ROLE_MULT: Partial<Record<Role, Partial<Record<UnitClass, number>>>> = {
  antiVehicle: { vehicle: 2, infantry: 0.35 },
  antiAir: { air: 1.8, infantry: 0.6, vehicle: 0.6 },
  artillery: { infantry: 1.6, vehicle: 1.2 },
};

/** Counter units shrug off the class they counter. [targetRole][attackerClass] */
export const ROLE_RESIST: Partial<Record<Role, Partial<Record<UnitClass, number>>>> = {
  antiVehicle: { vehicle: 0.6 },
  antiAir: { air: 0.7 },
};

const base = {
  minRange: 0, cooldown: 1, windup: 0.2, hitsGround: true, hitsAir: false,
  fireOnMove: false, splash: 0, projectileSpeed: 0, accuracy: 0.6, turret: 0, ram: 0, aggro: 4, leash: 0, radius: 0.6, deployTime: 0, turn: 0, accel: 0,
};

// Starting stats: each counter wins its cost-equal duel (test/sim.test.ts). Tune further by watching.
// turn/accel: turn rates follow Halo Wars' order (objects.xml TurnRate: warthog 450, wolverine 180, scorpion/hornet 120),
// accel reaches full speed in about a second. turret: Halo Wars' warthog 360, scorpion 60.
// Vehicles and aircraft are single units, as in Halo Wars; each carries about what its old pair had in total. A bit less
// health for hornet, scorpion and anti-air: one big unit keeps its whole firepower until it dies, a pair lost half on the way.
// aggro/leash keep Halo Wars' order (its leashes: marine 55, hornet 45, warthog and hunter 35, wolverine 25, scorpion 20),
// scaled to our shorter ranges and lower speeds: infantry chase, tanks hold the line.
// Speeds keep HW2's ratios with the warthog (21 there) as the yardstick: grunt 13, hunter 9.5, locust 11, reaver 16. HW2's
// scorpion speed isn't published, so ours sits between its grizzly (10) and wraith (15). See docs/HALO-WARS.md.
// Health x3 and ranges bunched after HW2's ratios (2026-12-02): fights last 30-80 s, infantry range ~0.8x tank.
// Abilities follow Halo Wars: recharge times as there, canister outranges the cannon, barrage scatters over the ground.
export const UNIT_TYPES: UnitType[] = [
  { ...base, id: 'marine', name: 'Marine', cls: 'infantry', role: 'line', model: 'marine', hp: 240, speed: 7.5, sight: 24, range: 20, aggro: 12, leash: 40, dps: 8, cooldown: 0.8, hitsAir: true, ability: { name: 'Grenades', cooldown: 20, range: 25, shot: { n: 2, scatter: 1, damage: 150, splash: 3.5, speed: 18 } }, squadSize: 5, cost: 100, pop: 3 },
  { ...base, burst: { n: 2, gap: 0.3 }, id: 'rocket', name: 'Rocket Marine', cls: 'infantry', role: 'antiVehicle', model: 'marine', hp: 240, speed: 5.5, sight: 28, range: 24, aggro: 8, leash: 25, dps: 12, cooldown: 2, windup: 0.5, hitsAir: true, squadSize: 3, cost: 120, pop: 3 },
  { ...base, id: 'warthog', name: 'Warthog', cls: 'vehicle', role: 'scout', model: 'warthog', hp: 1800, speed: 12, turn: 200, accel: 12, radius: 1.6, sight: 42, range: 22, aggro: 6, leash: 25, dps: 36, cooldown: 0.3, windup: 0, hitsAir: true, fireOnMove: true, turret: 360, ram: 160, ability: { name: 'Ram', cooldown: 10, range: 35, dash: { speed: 1.5, s: 2.5, past: 10 } }, squadSize: 1, cost: 600, pop: 4 },
  { ...base, throws: true, id: 'scorpion', name: 'Scorpion', cls: 'vehicle', role: 'line', model: 'scorpion', hp: 2600, speed: 6.5, turn: 90, accel: 6.5, radius: 2.2, sight: 30, range: 26, leash: 12, dps: 36, cooldown: 1.5, windup: 0.3, splash: 1.5, projectileSpeed: 60, hitsAir: true, fireOnMove: true, turret: 60, ram: 160, prefers: 'vehicle', coax: { share: 0.35, cooldown: 0.3, prefers: 'infantry' }, ability: { name: 'Canister shell', cooldown: 30, range: 32, shot: { n: 1, scatter: 0, damage: 240, splash: 6, speed: 45 } }, squadSize: 1, cost: 800, pop: 7 }, // hitsAir: bad at it (vehicle vs air), not helpless
  { ...base, throws: true, id: 'artillery', name: 'Artillery', cls: 'vehicle', role: 'artillery', model: 'kodiak', hp: 1320, speed: 6, turn: 70, accel: 6, radius: 2, sight: 22, range: 120, minRange: 25, dps: 24, cooldown: 5, windup: 1, splash: 6, projectileSpeed: 30, accuracy: 1, squadSize: 1, cost: 600, pop: 6, deployTime: 3 },
  { ...base, burst: { n: 3, gap: 0.15 }, id: 'hornet', name: 'Hornet', cls: 'air', role: 'line', model: 'hornet', hp: 1440, speed: 10, turn: 150, accel: 10, radius: 1.8, sight: 34, range: 20, aggro: 8, leash: 30, dps: 30, cooldown: 1.5, windup: 0, hitsAir: true, fireOnMove: true, squadSize: 1, cost: 500, pop: 4 },
  { ...base, burst: { n: 4, gap: 0.1 }, id: 'wolverine', name: 'Anti-Air', cls: 'vehicle', role: 'antiAir', model: 'wolverine', hp: 1560, speed: 9, turn: 120, accel: 9, radius: 2, sight: 30, range: 32, leash: 18, dps: 20, cooldown: 1.5, hitsAir: true, turret: 180, ability: { name: 'Missile barrage', cooldown: 30, range: 34, shot: { n: 8, scatter: 6, damage: 90, splash: 3.5, speed: 26 } }, squadSize: 1, cost: 500, pop: 4 },
];

/** Buildings stand on the map from the start (EaW): no gun, no moving, no orders, never in the army. Square, 2 x radius wide; their
 * ground is blocked for walking (map.ts). Vehicle armour, so anti-vehicle weapons are the ones to bring. What each one does comes later. */
const building = { ...base, cls: 'vehicle', role: 'building', model: '', speed: 0, sight: 30, range: 0, dps: 0, hitsGround: false, squadSize: 1, pop: 0 } as const;
// Turrets (HW2's base turrets: one per pad, three kinds). They need power: a side's turrets fire only while one of its
// generators stands (a side that never had one needs none). The emplacement is a heavy gun that comes with its pad (not built).
const turret = { ...building, sight: 36, turret: 120, windup: 0, squadSize: 1, hitsGround: true } as const;

export const BUILDINGS: UnitType[] = [
  { ...building, id: 'hq', name: 'Headquarters', hp: 12000, radius: 10, cost: 2000 }, // falls: its side loses
  // EaW's barracks keeps 2 squads out and its factories 3-4 vehicles, each replaced 25 s after it's lost. EaW's ground buildings never
  // run out (Reserve_Spawned_Units -1; only some carriers' fighters do); ours do, so destroying a garrison is worth something
  { ...building, id: 'barracks', name: 'Barracks', hp: 5000, radius: 7, cost: 800, garrison: { type: 'marine', n: 2, every: 25, reserve: 4 } },
  { ...building, id: 'depot', name: 'Vehicle depot', hp: 5000, radius: 8, cost: 800, garrison: { type: 'warthog', n: 1, every: 25, reserve: 2 } },
  { ...building, id: 'generator', name: 'Generator', hp: 3000, radius: 5, cost: 600 },
  { ...turret, id: 'gun', name: 'Machine gun turret', hp: 3000, radius: 2.5, cost: 400, range: 30, dps: 32, cooldown: 0.3, prefers: 'infantry', vs: { infantry: 1.6, vehicle: 0.3, air: 0.3 } },
  { ...turret, burst: { n: 2, gap: 0.25 }, throws: true, id: 'cannon', name: 'Cannon turret', hp: 3000, radius: 2.5, cost: 400, range: 32, dps: 40, cooldown: 2, accuracy: 0.75, projectileSpeed: 60, splash: 1.5, turret: 80, prefers: 'vehicle', vs: { vehicle: 2, infantry: 0.35, air: 0.3 } },
  { ...turret, id: 'flak', name: 'Anti-air turret', hp: 3000, radius: 2.5, cost: 400, range: 36, dps: 36, cooldown: 1, hitsGround: false, hitsAir: true, prefers: 'air', vs: { air: 2 } },
  { ...turret, throws: true, id: 'emplacement', name: 'Gun emplacement', hp: 5000, radius: 2.5, cost: 800, range: 40, dps: 45, cooldown: 3, accuracy: 0.8, projectileSpeed: 50, splash: 3, turret: 60, prefers: 'vehicle', vs: { vehicle: 1.5, infantry: 1, air: 0.3 } },
];
export const TURRETS = ['gun', 'cannon', 'flak']; // what a pad can build
/** Neutral buildings on pads: a sensor tower shows its owner everything in r m, rock or not; a repair station mends its owner's
 * units within r m by `rate` of their health a second. */
export const SITES = { sensor: { name: 'Sensor tower', r: 70 }, repair: { name: 'Repair station', r: 20, rate: 0.03 } };
// capture radius; half its width; a new turret, switching one to another kind; s to build (HW, EaW: it goes up where you see it); s
// after a turret on it falls before another can be ordered (EaW); m a held pad sees
export const PAD = { r: 10, half: 2.5, cost: 400, change: 200, buildS: 12, rebuildS: 30, sight: 20 };
/** Most a side may spend in one battle (pads for now). The galaxy map will set it; the testbed's are a first guess. */
export const BUDGET = { attacker: 1500, defender: 3000, even: 2000 };

export const TIME_LIMIT = 600; // s; a battle with a headquarters ends here: more zones wins, a tie goes to the side with the headquarters

export const UNIT_BY_ID = new Map([...UNIT_TYPES, ...BUILDINGS].map((t) => [t.id, t]));

/** Veterancy per level 0-3, at Halo Wars 2's strength. `at`: XP needed, in multiples of the squad's own cost. Halo Wars' steps
 * (1/3/6: a marine squad is worth 5 and needs 5/15/30) at half price: our matches last 2 minutes, and at full price under 2 % passed level 1. XP goes by damage done, not by last shot: no kill stealing. */
export const VET = { at: [0, 0.5, 1.5, 3], damage: [1, 1.15, 1.44, 1.94], armour: [1, 1.13, 1.36, 1.71] };

/** Cover: an infantry squad in a spot stands round its edge (r - 0.8), sees, reaches and hits harder, and takes less from direct fire. Blasts
 * (artillery, abilities) go over the sandbags and do full damage. Halo Wars' bonuses are far bigger (range x2.4, damage
 * x2, small arms an eighth); ours stay soft like our counters. It stays in until told to
 * leave, so no aggro or leash. */
export const COVER = { r: 4, range: 1.3, dps: 1.25, taken: 0.5 };
export const COVERED = new Map(UNIT_TYPES.filter((t) => t.cls === 'infantry').map((t): [string, UnitType] =>
  [t.id, { ...t, range: t.range * COVER.range, sight: t.sight * COVER.range, dps: t.dps * COVER.dps, aggro: 0, leash: 0, covered: COVER.taken }]));

/** A planet assault as it usually goes: the galaxy map's cap leaves the defender a skeleton force, and the attacker comes with more
 * than the field holds (the rest waits in reserve). Starting guess, to be tuned against the 40-55 % target (BATTLES.md). */
export const ASSAULT_ARMY: { attacker: ArmySpec[]; defender: ArmySpec[] } = {
  attacker: [
    { type: 'marine', squads: 5 }, { type: 'rocket', squads: 3 }, { type: 'warthog', squads: 2 }, { type: 'scorpion', squads: 3 },
    { type: 'artillery', squads: 1 }, { type: 'hornet', squads: 2 }, { type: 'wolverine', squads: 1 },
  ],
  defender: [{ type: 'marine', squads: 2 }, { type: 'rocket', squads: 1 }, { type: 'warthog', squads: 1 }, { type: 'scorpion', squads: 1 }, { type: 'wolverine', squads: 1 }],
};

export const DEFAULT_ARMY: ArmySpec[] = [
  { type: 'marine', squads: 4 },
  { type: 'rocket', squads: 2 },
  { type: 'warthog', squads: 2 },
  { type: 'scorpion', squads: 2 },
  { type: 'artillery', squads: 1 },
  { type: 'hornet', squads: 2 },
  { type: 'wolverine', squads: 1 },
];

// ---------- zones and deployment (only on maps with zones). Public rules: both sides and their bots know them ----------
// EaW-style: you bring an army; only a capped amount of it is on the field, the rest waits in reserve and lands at zones
// you own. Extra units from the galaxy wait in orbit and need a drop ship each delivery (see DESIGN "Deployment").

export const ZONE_CAPTURE_S = 8; // seconds of uncontested presence to swing a zone fully (neutral -> owned takes half)
export const POP = { home: 40, zone: 10 }; // field cap in population (UnitType.pop per squad): HQ + each other owned zone
export const REINFORCE_CLEAR_R = 30; // can't land with an enemy unit this close to the landing point (EaW rule)
export const ZONE_SIGHT = 40; // m a held zone reveals for its owner, with nobody there
export const LAND_S = 5; // a landing takes this long from order to active units; nothing can touch it meanwhile
export const DROP_CAP = 7; // population one drop ship carries: one Scorpion, or two marine squads (ground units only)

/** A drop ship crossing the map: only anti-air can shoot it (combat.ts canHit), and its cargo dies with it. */
export const DROP_SHIP: UnitType = {
  ...base, id: 'dropship', name: 'Drop ship', cls: 'air', role: 'transport', model: 'pelican', hp: 240, speed: 16, radius: 3,
  sight: 0, range: 0, dps: 0, hitsGround: false, squadSize: 1, cost: 0, pop: 0,
};

/** When extra units reach orbit: the same schedule for both sides (a stand-in for the galaxy map sending them). */
export interface Arrival { at: number; ships: number; units: Record<string, number>; side?: Side } // at: s; units: squads per type; side: only that side's (none: both)
export const DEFAULT_ARRIVALS: Arrival[] = [{ at: 150, ships: 2, units: { scorpion: 1, marine: 1, rocket: 1 } }];

export function popCap(zones: Zone[], side: Side): number {
  let n = 0;
  for (const z of zones) if (z.owner === side) n += z.home !== undefined ? POP.home : POP.zone;
  return n;
}
