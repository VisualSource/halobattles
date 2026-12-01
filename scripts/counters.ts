// cost-equal duels for tuning counters: winner and % hp left. usage: node scripts/counters.ts [resist dps hp]
import { MAPS, ROLE_RESIST, UNIT_BY_ID, createWorld, step } from '../packages/sim/src/index.ts';
const [resist, dps, hp] = process.argv.slice(2).map(Number);
const r = UNIT_BY_ID.get('rocket')!;
if (resist) ROLE_RESIST.antiVehicle!.vehicle = resist;
if (dps) r.dps = dps;
if (hp) r.hp = hp;
function duel(a: string, b: string, budget = 3000) {
  const sq = (id: string) => Math.max(1, Math.round(budget / (UNIT_BY_ID.get(id)!.cost * UNIT_BY_ID.get(id)!.squadSize)));
  const w = createWorld({ map: MAPS.open(), seed: 1, armies: [[{ type: a, squads: sq(a) }], [{ type: b, squads: sq(b) }]] });
  const ids = (s: number) => w.squads.filter((q) => q.side === s).map((q) => q.id), [s0, s1] = w.map.spawns;
  while (w.winner === null && w.tick < 6000) step(w, w.tick % 200 === 0 ? [{ side: 0, squads: ids(0), kind: 'attackMove', x: s1.x, y: s1.y }, { side: 1, squads: ids(1), kind: 'attackMove', x: s0.x, y: s0.y }] : []);
  let left = 0, max = 0; for (const u of w.units) if (u.side === w.winner) { left += u.hp; max += u.type.hp; }
  const lost = (sd: number) => w.units.filter((u) => u.side === sd).reduce((x, u) => x + (u.type.hp - u.hp), 0) / w.units.filter((u) => u.side === sd).reduce((x, u) => x + u.type.hp, 0);
  return `${w.winner === 0 ? a : w.winner === 1 ? b : 'none'} ${(100 * left / Math.max(max, 1)).toFixed(0)}% left (loser dealt ${(100 * lost(w.winner === 0 ? 0 : 1)).toFixed(0)}% of winner hp)`;
}
console.log(`resist ${ROLE_RESIST.antiVehicle!.vehicle} dps ${r.dps} hp ${r.hp}: rocket>scorpion? ${duel('rocket', 'scorpion')} | rocket>warthog? ${duel('rocket', 'warthog')} | marine>rocket? ${duel('marine', 'rocket')}`);
