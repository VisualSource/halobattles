// economy matches: result, length, squads bought, zone timeline (who holds how many zones every 30 s)
import { DIFFICULTY, createMatch, tickMatch, TICK_HZ } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 6), map = process.env.MAP ?? 'bastion';
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, map, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const start = w.squads.length, line: string[] = [];
  while (w.winner === null && !w.stalled && w.tick < 1200 * TICK_HZ) {
    tickMatch(m);
    if (w.tick % (30 * TICK_HZ) === 0) line.push(`${w.tick / TICK_HZ}s:${[0, 1].map((s) => w.zones.filter((z) => z.owner === s).length).join('/')}`);
  }
  const bought = [0, 1].map((sd) => w.squads.slice(start).filter((s) => s.side === sd).length);
  console.log(`seed ${seed}: winner ${w.winner} stalled ${w.stalled} ${(w.tick / TICK_HZ).toFixed(0)}s bought ${bought} credits ${w.credits.map(Math.round)} | zones ${line.join(' ')}`);
}
