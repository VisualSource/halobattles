// Jitter-free mirror match: finds the first tick where side 1 stops being side 0's exact reflection (x -> width - x).
// Compares unit position/hp/target/cooldown/windup and squad orders every tick.  env MAP=large
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: 1, jitter: 0, map: process.env.MAP, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
const half = w.units.length / 2, sq = w.squads.length / 2, W = w.map.width, eps = 1e-4; // 400 - x is not exact in floating point
const mt = (t: number) => (t < 0 ? -1 : t < half ? t + half : t - half); // a unit id's mirror partner
const ms = (t: number) => (t < 0 ? -1 : t < sq ? t + sq : t - sq);
for (let t = 0; t < 6000 && w.winner === null; t++) {
  tickMatch(m);
  const bad: string[] = [];
  for (let i = 0; i < half; i++) {
    const a = w.units[i], b = w.units[i + half];
    if (Math.abs(a.x - (W - b.x)) > eps || Math.abs(a.y - b.y) > eps) bad.push(`unit ${i} ${a.type.id} pos ${a.x.toFixed(4)},${a.y.toFixed(4)} vs ${(W - b.x).toFixed(4)},${b.y.toFixed(4)}`);
    if (Math.abs(a.hp - b.hp) > eps || a.alive !== b.alive) bad.push(`unit ${i} ${a.type.id} hp ${a.hp} vs ${b.hp}`);
    if (mt(a.target) !== b.target) bad.push(`unit ${i} ${a.type.id} target ${a.target} vs mirror ${mt(b.target)}`);
    if (Math.abs(a.cooldown - b.cooldown) > eps || Math.abs(a.windup - b.windup) > eps) bad.push(`unit ${i} ${a.type.id} cd/windup ${a.cooldown.toFixed(3)}/${a.windup.toFixed(3)} vs ${b.cooldown.toFixed(3)}/${b.windup.toFixed(3)}`);
  }
  for (let i = 0; i < sq; i++) {
    const a = w.squads[i], b = w.squads[i + sq];
    if (a.order.kind !== b.order.kind || Math.abs(a.order.x - (W - b.order.x)) > eps || Math.abs(a.order.y - b.order.y) > eps || ms(a.order.target) !== b.order.target)
      bad.push(`squad ${i} ${a.type.id} order ${a.order.kind} ${a.order.x.toFixed(3)},${a.order.y.toFixed(3)} t${a.order.target} vs ${b.order.kind} ${(W - b.order.x).toFixed(3)},${b.order.y.toFixed(3)} t${ms(b.order.target)}`);
    if (a.engage !== -1 !== (b.engage !== -1) || (a.engage >= 0 && mt(a.engage) !== b.engage)) bad.push(`squad ${i} ${a.type.id} engage ${a.engage} vs mirror ${mt(b.engage)}`);
  }
  if (bad.length) {
    console.log(`diverged at tick ${w.tick} (goals ${m.bots[0].goal}/${m.bots[1].goal}):\n  ${bad.slice(0, 6).join('\n  ')}`);
    process.exit(0);
  }
}
console.log('stayed mirrored until', w.tick, 'winner', w.winner);
