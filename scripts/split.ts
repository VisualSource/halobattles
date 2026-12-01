// how often squads are torn apart (a squad whose units are > 30 m from its centre), per map
import { DIFFICULTY, MAPS, createMatch, tickMatch } from '../packages/sim/src/index.ts';
for (const map of Object.keys(MAPS)) {
  let split = 0, total = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = createMatch({ seed, map, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
    while (w.winner === null && !w.stalled && w.tick < 24000) {
      tickMatch(m);
      if (w.tick % 20) continue;
      for (const s of w.squads) if (s.alive && s.type.cls !== 'air') { total++; if (s.units.some((u) => u.alive && Math.hypot(u.x - s.cx, u.y - s.cy) > 30)) split++; }
    }
  }
  console.log(`${map}: ${(100 * split / total).toFixed(2)}% of squad-seconds split`);
}
