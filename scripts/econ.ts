// economy matches: result, length, squads deployed, zone timeline (who holds how many zones every 30 s)
import { DIFFICULTY, createMatch, tickMatch, TICK_HZ } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 6), map = process.env.MAP ?? 'bastion';
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, map, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const start = w.squads.length, line: string[] = [];
  while (w.winner === null && !w.stalled && w.tick < 1200 * TICK_HZ) {
    tickMatch(m);
    if (w.tick % (30 * TICK_HZ) === 0) line.push(`${w.tick / TICK_HZ}s:${[0, 1].map((s) => w.zones.filter((z) => z.owner === s).length).join('/')}`);
  }
  const landed = [0, 1].map((sd) => w.squads.slice(start).filter((s) => s.side === sd).length);
  console.log(`seed ${seed}: winner ${w.winner} stalled ${w.stalled} ${(w.tick / TICK_HZ).toFixed(0)}s landed ${landed} shipsLost ${w.shipsLost} reserve ${w.reserve.map((r) => Object.values(r).reduce((a, n) => a + n, 0))} orbit ${w.orbit.map((o) => o.ships)} | zones ${line.join(' ')}`);
}
