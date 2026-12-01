// scout lifespan, scout kills, and when the main armies first fire, over N mirror matches
import { DIFFICULTY, createMatch, tickMatch, TICK_HZ } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 30);
let lives = 0, deaths = 0, survived = 0, total = 0, firstArmy = 0, len = 0;
const wins = [0, 0];
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const scouts = w.units.filter((u) => u.type.role === 'scout');
  const diedAt = new Map<number, number>();
  let armyFire = -1;
  while (w.winner === null && !w.stalled && w.tick < 1200 * TICK_HZ) {
    tickMatch(m);
    for (const u of scouts) if (!u.alive && !diedAt.has(u.id)) diedAt.set(u.id, w.tick / TICK_HZ);
    if (armyFire < 0 && w.units.some((u) => u.alive && u.type.role !== 'scout' && u.target >= 0 && w.units[u.target].type.role !== 'scout')) armyFire = w.tick / TICK_HZ;
  }
  if (w.winner === 0 || w.winner === 1) wins[w.winner]++;
  firstArmy += armyFire; len += w.tick / TICK_HZ;
  for (const u of scouts) { total++; if (diedAt.has(u.id)) { deaths++; lives += diedAt.get(u.id)!; } else survived++; }
}
console.log(`scouts ${total}: died ${deaths} (avg at ${(lives / Math.max(deaths, 1)).toFixed(0)}s), survived ${survived} | armies first fire at ${(firstArmy / n).toFixed(0)}s | match ${(len / n).toFixed(0)}s | wins ${wins}`);
