// one side's flank: where it is, where it's heading, the route, and where the enemy is
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: Number(process.argv[2] ?? 3), bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world, b = m.bots[0];
const f = (p: { x: number; y: number }) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`;
while (w.winner === null && w.tick < 70 * 20) {
  tickMatch(m);
  if (w.tick % 40 !== 1) continue;
  const fl = w.squads.filter((s) => b.flank.includes(s.id) && s.alive);
  const en = w.units.filter((u) => u.alive && u.side === 1 && u.type.role !== 'scout');
  const ec = { x: en.reduce((a, u) => a + u.x, 0) / en.length, y: en.reduce((a, u) => a + u.y, 0) / en.length };
  const fc = fl.length ? { x: fl.reduce((a, s) => a + s.cx, 0) / fl.length, y: fl.reduce((a, s) => a + s.cy, 0) / fl.length } : null;
  console.log(`${(w.tick / 20).toFixed(0).padStart(3)}s ${b.goal.padEnd(7)} flank ${fl.map((s) => s.type.id.slice(0, 3)).join('+') || '-'} @${fc ? f(fc) : '-'} staged=${b.flankStaged} go=${b.flankGo} why=${b.flankWhy} route=[${b.flankPath.map(f).join(' ')}] enemyArmy@${f(ec)}`);
}
