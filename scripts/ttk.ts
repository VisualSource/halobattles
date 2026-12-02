// cost-equal duels: winner, % hp left, and how long the fight lasted (first hit to last). usage: node scripts/ttk.ts
import { MAPS, UNIT_BY_ID, createWorld, step } from '../packages/sim/src/index.ts';
const pairs = [['marine', 'hornet'], ['hornet', 'scorpion'], ['scorpion', 'marine'], ['rocket', 'scorpion'], ['marine', 'rocket'], ['wolverine', 'hornet'], ['marine', 'marine'], ['scorpion', 'scorpion'], ['warthog', 'marine']];
for (const [a, b] of pairs) {
  const sq = (id: string) => Math.max(1, Math.round(3000 / (UNIT_BY_ID.get(id)!.cost * UNIT_BY_ID.get(id)!.squadSize)));
  const w = createWorld({ map: MAPS.open(), seed: 1, armies: [[{ type: a, squads: sq(a) }], [{ type: b, squads: sq(b) }]] });
  const alive = (sd: number) => w.squads.filter((s) => s.side === sd && s.alive);
  const at = (sd: number) => { const ss = alive(sd); return { x: ss.reduce((t, s) => t + s.cx, 0) / ss.length, y: ss.reduce((t, s) => t + s.cy, 0) / ss.length }; };
  let first = -1;
  while (w.winner === null && w.tick < 20 * 600) {
    step(w, w.tick % 200 === 0 ? [{ side: 0, squads: alive(0).map((s) => s.id), kind: 'attackMove', ...at(1) }, { side: 1, squads: alive(1).map((s) => s.id), kind: 'attackMove', ...at(0) }] as any : []);
    if (first < 0 && w.units.some((u) => u.hp < u.type.hp)) first = w.tick;
  }
  let left = 0, max = 0; for (const u of w.units) if (u.side === w.winner) { left += Math.max(0, u.hp); max += u.type.hp; }
  console.log(`${a} v ${b}: ${w.winner === 0 ? a : w.winner === 1 ? b : 'none'} wins, ${(100 * left / Math.max(max, 1)).toFixed(0)}% left, fight ${((w.tick - first) / 20).toFixed(0)}s`);
}
