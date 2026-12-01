// share of ground-unit ticks spent inside a wall, per map (should be ~0)
import { DIFFICULTY, MAPS, createMatch, tickMatch, isBlocked } from '../packages/sim/src/index.ts';
for (const map of Object.keys(MAPS)) {
  let inside = 0, total = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = createMatch({ seed, map, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
    while (w.winner === null && !w.stalled && w.tick < 24000) {
      tickMatch(m);
      for (const u of w.units) if (u.alive && u.type.cls !== 'air') { total++; if (isBlocked(w.map, u.x, u.y)) inside++; }
    }
  }
  console.log(`${map}: ${(100 * inside / total).toFixed(3)}% of ground unit-ticks inside walls`);
}
