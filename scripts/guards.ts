// when does the guard reaction fire, relative to the enemy flank going in?
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
let thinks = 0, guarding = 0, firstGuard: number[] = [], flankGo: number[] = [], noFlankSeen = 0;
for (let seed = 1; seed <= 30; seed++) {
  const m = createMatch({ seed, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const g = [-1, -1], f = [-1, -1];
  while (w.winner === null && !w.stalled && w.tick < 24000) {
    tickMatch(m);
    if (w.tick % 10 !== 1) continue;
    m.bots.forEach((b, i) => {
      thinks++;
      if (b.guard.length) { guarding++; if (g[i] < 0) g[i] = w.tick / 20; }
      const enemy = m.bots[1 - i];
      if (enemy.flank.length && f[i] < 0) f[i] = (enemy.flankSince) / 20;
    });
  }
  for (let i = 0; i < 2; i++) { if (f[i] < 0) { noFlankSeen++; continue; } flankGo.push(f[i]); firstGuard.push(g[i] < 0 ? NaN : g[i] - f[i]); }
}
const ok = firstGuard.filter((x) => !Number.isNaN(x));
console.log(`guard active ${(100 * guarding / thinks).toFixed(1)}% of thinks; enemy flanks ${flankGo.length}, guarded against ${ok.length}, guard reacts ${ok.length ? (ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1) : '-'}s after the flank forms (negative = guard fired before)`);
