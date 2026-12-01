// goal churn per bot: switches per minute, goals that lasted < 2 s, and attack->retreat->attack within 20 s (re-attacking what just beat us)
import { DIFFICULTY, createMatch, tickMatch, type BotConfig } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 30), flags = (process.argv[3] ?? '').split(',').filter(Boolean);
const cfg = { ...DIFFICULTY.normal } as BotConfig & Record<string, unknown>;
for (const f of flags) cfg[f] = true;
let switches = 0, short = 0, minutes = 0, reattack = 0;
const pairs = new Map<string, number>();
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, map: process.env.MAP, bots: [cfg, cfg] }), w = m.world;
  const hist = m.bots.map(() => [] as { g: string; t: number }[]);
  while (w.winner === null && !w.stalled && w.tick < 24000) {
    tickMatch(m);
    if (w.tick % 10 !== 1) continue;
    m.bots.forEach((b, i) => {
      const h = hist[i], last = h.at(-1);
      if (!last || last.g !== b.goal) {
        if (last) { switches++; pairs.set(`${last.g}>${b.goal}`, (pairs.get(`${last.g}>${b.goal}`) ?? 0) + 1); if (w.tick / 20 - last.t < 2) short++; }
        h.push({ g: b.goal, t: w.tick / 20 });
        const k = h.length;
        if (k >= 3 && h[k - 1].g === 'attack' && h[k - 2].g === 'retreat' && h[k - 3].g === 'attack' && h[k - 1].t - h[k - 2].t < 20) reattack++;
      }
    });
  }
  minutes += (w.tick / 20 / 60) * 2;
}
const top = [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}:${v}`).join(' ');
console.log(`[${flags.join(',') || 'default'}] switches/min ${(switches / minutes).toFixed(1)}, goals <2s ${(100 * short / Math.max(switches, 1)).toFixed(0)}%, re-attack <20s after retreat ${reattack} | ${top}`);
