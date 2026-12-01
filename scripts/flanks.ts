// how flanks play out: why each one went in, and how long after it formed
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const why = new Map<string, number[]>();
let formed = 0;
for (let seed = 1; seed <= 40; seed++) {
  const m = createMatch({ seed, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const st = m.bots.map(() => ({ since: -1, go: false }));
  while (w.winner === null && !w.stalled && w.tick < 24000) {
    tickMatch(m);
    m.bots.forEach((b, i) => {
      const s = st[i];
      if (b.flank.length && b.flankSince !== s.since) { s.since = b.flankSince; s.go = false; formed++; }
      if (b.flank.length && b.flankGo && !s.go) { s.go = true; why.set(b.flankWhy, [...(why.get(b.flankWhy) ?? []), (w.tick - b.flankSince) / 20]); }
    });
  }
}
console.log(`flanks formed ${formed}:`, [...why].map(([k, t]) => `${k} ${t.length} (avg ${(t.reduce((a, b) => a + b, 0) / t.length).toFixed(0)}s)`).join(', '));
