import { CLASS_MULT, ROLE_MULT, ROLE_RESIST } from './data.ts';
import type { UnitType } from './types.ts';

export function canHit(a: UnitType, b: UnitType): boolean {
  if (b.role === 'transport') return a.role === 'antiAir'; // drop ships: only AA can shoot them
  return b.cls === 'air' ? a.hitsAir : a.hitsGround;
}

/** Total damage multiplier of attacker a against target b. */
export function mult(a: UnitType, b: UnitType): number {
  const m = a.vs?.[b.cls] ?? ROLE_MULT[a.role]?.[b.cls] ?? CLASS_MULT[a.cls][b.cls];
  return m * (ROLE_RESIST[b.role]?.[a.cls] ?? 1) * (a.role === 'artillery' ? 1 : b.covered ?? 1);
}

/** Damage of one shot before misses: the main weapon's, or the second gun's. */
export function shotDamage(a: UnitType, b: UnitType, coax = false): number {
  const share = a.coax?.share ?? 0;
  return a.dps * (coax ? share * a.coax!.cooldown : ((1 - share) * a.cooldown) / (a.burst?.n ?? 1)) * mult(a, b);
}

/** Chance that a shot hits: `accuracy` at full range, up to 1.5x close up, halved on the move (Halo Wars halves it too). */
export function hitChance(a: UnitType, dist: number, moving: boolean): number {
  if (a.accuracy >= 1) return 1;
  return Math.min(1, a.accuracy * (1.5 - 0.5 * Math.min(1, dist / a.range)) * (moving ? 0.5 : 1));
}
