import { CLASS_MULT, ROLE_MULT, ROLE_RESIST } from './data.ts';
import type { UnitType } from './types.ts';

export function canHit(a: UnitType, b: UnitType): boolean {
  if (b.role === 'transport') return a.role === 'antiAir'; // drop ships: only AA can shoot them
  return b.cls === 'air' ? a.hitsAir : a.hitsGround;
}

/** Total damage multiplier of attacker a against target b. */
export function mult(a: UnitType, b: UnitType): number {
  const m = ROLE_MULT[a.role]?.[b.cls] ?? CLASS_MULT[a.cls][b.cls];
  return m * (ROLE_RESIST[b.role]?.[a.cls] ?? 1);
}

export function shotDamage(a: UnitType, b: UnitType): number {
  return a.dps * a.cooldown * mult(a, b);
}
