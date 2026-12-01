// every 3 s: each side's goal, push-group x, artillery x and label, and the closest pair of opposing push units
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: Number(process.argv[2] ?? 3), bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
while (w.winner === null && w.tick < 90 * 20) {
  tickMatch(m);
  if (w.tick % 60) continue;
  const row = [0, 1].map((side) => {
    const sq = w.squads.filter((s) => s.alive && s.side === side);
    const push = sq.filter((s) => s.type.role !== 'scout' && s.type.role !== 'artillery'), arty = sq.filter((s) => s.type.role === 'artillery');
    const px = push.reduce((a, s) => a + s.cx * s.units.filter((u) => u.alive).length, 0) / push.reduce((a, s) => a + s.units.filter((u) => u.alive).length, 0);
    const it = m.bots[side].intent;
    return `S${side} ${it.goal.padEnd(7)} push ${px.toFixed(0).padStart(3)} arty ${arty.map((s) => `${it.squads[s.id]}@${s.cx.toFixed(0)}`).join(',') || '-'}`;
  });
  const alive = [0, 1].map((s) => w.units.filter((u) => u.alive && u.side === s).length);
  console.log(`${(w.tick / 20).toFixed(0).padStart(3)}s  ${row.join('  |  ')}  alive ${alive}`);
}
