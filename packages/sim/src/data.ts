import type { ArmySpec, Role, Side, UnitClass, UnitType, Zone } from './types.ts';

export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;
export const STALL_SECONDS = 60;
export const ENGAGE_PAD = 12; // squads engage enemies within range + this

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
  fireOnMove: false, splash: 0, projectileSpeed: 0, radius: 0.6, deployTime: 0,
};

// Starting stats: each counter wins its cost-equal duel (test/sim.test.ts). Tune further by watching.
// Health x3 and ranges bunched after HW2's ratios (2026-12-02): fights last 30-80 s, infantry range ~0.8x tank.
export const UNIT_TYPES: UnitType[] = [
  { ...base, id: 'marine', name: 'Marine', cls: 'infantry', role: 'line', model: 'marine', hp: 240, speed: 4, sight: 24, range: 20, dps: 8, cooldown: 0.8, hitsAir: true, squadSize: 5, cost: 100 },
  { ...base, id: 'rocket', name: 'Rocket Marine', cls: 'infantry', role: 'antiVehicle', model: 'marine', hp: 240, speed: 3.6, sight: 28, range: 24, dps: 12, cooldown: 2, windup: 0.5, hitsAir: true, squadSize: 3, cost: 120 },
  { ...base, id: 'warthog', name: 'Warthog', cls: 'vehicle', role: 'scout', model: 'warthog', hp: 900, speed: 12, radius: 1.6, sight: 42, range: 22, dps: 18, cooldown: 0.3, windup: 0, hitsAir: true, fireOnMove: true, squadSize: 2, cost: 300 },
  { ...base, id: 'scorpion', name: 'Scorpion', cls: 'vehicle', role: 'line', model: 'scorpion', hp: 1560, speed: 5, radius: 2.2, sight: 30, range: 26, dps: 20, cooldown: 1.5, windup: 0.3, splash: 1.5, projectileSpeed: 60, hitsAir: true, squadSize: 2, cost: 400 }, // hitsAir: bad at it (vehicle vs air), not helpless
  { ...base, id: 'artillery', name: 'Artillery', cls: 'vehicle', role: 'artillery', model: '', hp: 660, speed: 3.5, radius: 2, sight: 22, range: 120, minRange: 25, dps: 12, cooldown: 5, windup: 1, splash: 6, projectileSpeed: 30, squadSize: 2, cost: 300, deployTime: 3 },
  { ...base, id: 'hornet', name: 'Hornet', cls: 'air', role: 'line', model: 'hornet', hp: 840, speed: 10, radius: 1.8, sight: 34, range: 20, dps: 15, cooldown: 0.5, windup: 0, hitsAir: true, fireOnMove: true, squadSize: 2, cost: 250 },
  { ...base, id: 'wolverine', name: 'Anti-Air', cls: 'vehicle', role: 'antiAir', model: '', hp: 840, speed: 5, radius: 2, sight: 30, range: 32, dps: 10, cooldown: 1.5, hitsAir: true, squadSize: 2, cost: 250 },
];

export const UNIT_BY_ID = new Map(UNIT_TYPES.map((t) => [t.id, t]));

export const DEFAULT_ARMY: ArmySpec[] = [
  { type: 'marine', squads: 4 },
  { type: 'rocket', squads: 2 },
  { type: 'warthog', squads: 2 },
  { type: 'scorpion', squads: 2 },
  { type: 'artillery', squads: 1 },
  { type: 'hornet', squads: 2 },
  { type: 'wolverine', squads: 1 },
];

// ---------- economy (only on maps with zones). Public rules: both sides and their bots know them ----------

export const ZONE_CAPTURE_S = 8; // seconds of uncontested presence to swing a zone fully (neutral -> owned takes half)
export const START_CREDITS = 600;
export const INCOME = { home: 8, zone: 4 }; // credits per second per owned zone
export const POP = { home: 8, zone: 3 }; // reinforcement capacity in squads per owned zone
export const REINFORCE_CLEAR_R = 30;
export const ZONE_SIGHT = 40; // m a held zone reveals for its owner, with nobody there // can't call in at a zone with an enemy unit this close (EaW rule)

/** Smaller start on economy maps: the rest is bought with zone income. */
export const STARTER_ARMY: ArmySpec[] = [
  { type: 'marine', squads: 2 },
  { type: 'rocket', squads: 1 },
  { type: 'warthog', squads: 1 },
  { type: 'scorpion', squads: 1 },
  { type: 'hornet', squads: 1 },
];

export const squadCost = (t: UnitType) => t.cost * t.squadSize;

export function income(zones: Zone[], side: Side): number {
  let n = 0;
  for (const z of zones) if (z.owner === side) n += z.home !== undefined ? INCOME.home : INCOME.zone;
  return n;
}

export function popCap(zones: Zone[], side: Side): number {
  let n = 0;
  for (const z of zones) if (z.owner === side) n += z.home !== undefined ? POP.home : POP.zone;
  return n;
}
