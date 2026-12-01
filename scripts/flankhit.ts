// when a flank is pressed, who pressed it (enemy intent label) and where was the flank vs its staging point
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const by = new Map<string, number>();
let n = 0, stageDist = 0, travelled = 0;
for (let seed = 1; seed <= 30; seed++) {
  const m = createMatch({ seed, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const seen = [-1, -1], start = new Map<number, { x: number; y: number }>();
  while (w.winner === null && !w.stalled && w.tick < 24000) {
    tickMatch(m);
    m.bots.forEach((b, i) => {
      if (!b.flank.length) return;
      const fl = w.squads.filter((s) => b.flank.includes(s.id) && s.alive);
      if (b.flankSince !== seen[i] && !b.flankGo) { seen[i] = b.flankSince; for (const s of fl) start.set(s.id, { x: s.cx, y: s.cy }); }
      if (b.flankGo && seen[i] === b.flankSince) {
        seen[i] = -2; n++;
        const en = m.bots[1 - i].intent.squads;
        const near = w.squads.filter((e) => e.alive && e.side !== i && e.type.role !== 'scout' && fl.some((s) => Math.hypot(s.cx - e.cx, s.cy - e.cy) < 40));
        for (const e of near) by.set(en[e.id] ?? '?', (by.get(en[e.id] ?? '?') ?? 0) + 1);
        for (const s of fl) { const a = start.get(s.id); if (a) travelled += Math.hypot(s.cx - a.x, s.cy - a.y) / fl.length; }
      }
    });
  }
}
console.log(`flanks pressed ${n}; avg distance travelled before contact ${(travelled / Math.max(n, 1)).toFixed(0)}m; pressing enemy squads by their label:`, Object.fromEntries(by));
