// small hand-set fight: side 0 squads given one order against side 1 squads parked ~120 m away (no bots).
// usage: node scripts/skirmish.ts warthog:2 marine:2 attack   (order: attack | attackMove | move)
import { MAPS, TICK_HZ, createWorld, step } from '../packages/sim/src/index.ts';
const [a, b, order = 'attack'] = process.argv.slice(2);
const spec = (s: string) => s.split(',').map((p) => { const [type, n] = p.split(':'); return { type, squads: Number(n ?? 1) }; });
const w = createWorld({ map: MAPS.open(), seed: 1, jitter: 0, armies: [spec(a), spec(b)] });
for (const s of w.squads) if (s.side === 1) for (const u of s.units) { u.x -= 60; } // bring defenders to ~120 m
step(w, [{ side: 1, squads: w.squads.filter((s) => s.side === 1).map((s) => s.id), kind: 'hold' }]);
const mine = w.squads.filter((s) => s.side === 0).map((s) => s.id), target = w.squads.find((s) => s.side === 1)!;
step(w, [{ side: 0, squads: mine, kind: order as 'attack', target: target.id, x: target.cx, y: target.cy }]);
let firstShot = -1, closest = Infinity;
while (w.winner === null && w.tick < 90 * TICK_HZ) {
  step(w);
  if (firstShot < 0 && w.damageDealt[0] > 0) firstShot = w.tick / TICK_HZ;
  for (const u of w.units) if (u.alive && u.side === 0) for (const e of w.units) if (e.alive && e.side === 1) closest = Math.min(closest, Math.hypot(u.x - e.x, u.y - e.y));
}
const alive = [0, 1].map((sd) => w.units.filter((u) => u.alive && u.side === sd).length), hp = [0, 1].map((sd) => w.units.filter((u) => u.side === sd).reduce((x, u) => x + u.type.hp, 0));
console.log(`${a} ${order} vs ${b}: winner ${w.winner} at ${(w.tick / TICK_HZ).toFixed(1)}s | first hit by attackers ${firstShot.toFixed(1)}s | closest ${closest.toFixed(1)}m | alive ${alive} | dmg dealt ${w.damageDealt.map(Math.round)} of hp ${hp}`);
