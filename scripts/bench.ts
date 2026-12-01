import { DEFAULT_ARMY, DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const big = DEFAULT_ARMY.map((a) => ({ ...a, squads: a.squads * 12 }));
const m = createMatch({ seed: 1, map: 'open', armies: [big, big], bots: [DIFFICULTY.normal, DIFFICULTY.normal] });
console.log('units per side', m.world.units.length / 2);
const t0 = performance.now(); let n = 0;
while (n < 600 && m.world.winner === null) { tickMatch(m); n++; }
const ms = (performance.now() - t0) / n;
console.log(`${n} ticks, ${ms.toFixed(2)} ms/tick (budget at 20 Hz realtime: 50 ms) -> ${(50 / ms).toFixed(1)}x realtime`);
