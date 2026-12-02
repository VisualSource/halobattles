// artillery usefulness over N mirror matches: shots fired, lifespan, distance to nearest enemy when firing
import { DIFFICULTY, createMatch, tickMatch, TICK_HZ } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 30);
let aliveTicks = 0, closeTicks = 0, shots = 0, deaths = 0, units = 0, life = 0, fireDist = 0, len = 0, firstFire = 0;
const wins = [0, 0];
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
  const arty = w.units.filter((u) => u.type.role === 'artillery');
  const died = new Map<number, number>();
  let ff = -1;
  while (w.winner === null && !w.stalled && w.tick < 1200 * TICK_HZ) {
    const cd = arty.map((u) => u.cooldown);
    tickMatch(m);
    if (ff < 0 && w.units.some((u) => u.alive && u.type.role !== 'scout' && u.target >= 0 && w.units[u.target].type.role !== 'scout')) ff = w.tick / TICK_HZ;
    arty.forEach((u, i) => {
      if (!u.alive && !died.has(u.id)) died.set(u.id, w.tick / TICK_HZ);
      const foes = w.units.filter((e) => e.alive && e.side !== u.side).map((e) => Math.hypot(e.x - u.x, e.y - u.y));
      if (u.alive && foes.length && u.cooldown > cd[i] + 0.1) { shots++; fireDist += Math.min(...foes); }
      if (u.alive && foes.length) { aliveTicks++; if (Math.min(...foes) < u.type.minRange) closeTicks++; }
    });
  }
  if (w.winner === 0 || w.winner === 1) wins[w.winner]++;
  len += w.tick / TICK_HZ; firstFire += ff;
  for (const u of arty) { units++; if (died.has(u.id)) { deaths++; life += died.get(u.id)!; } }
}
console.log(`artillery ${units}: shots/unit ${(shots / units).toFixed(1)}, nearest enemy when firing ${(fireDist / Math.max(shots, 1)).toFixed(0)}m, enemy inside min range ${(100 * closeTicks / Math.max(aliveTicks, 1)).toFixed(1)}% of the time, died ${deaths} (avg at ${(life / Math.max(deaths, 1)).toFixed(0)}s) | armies engage ${(firstFire / n).toFixed(0)}s | match ${(len / n).toFixed(0)}s | wins ${wins}`);
