// replays one seed and prints goals, labels and positions every 5 s until it ends or stalls
import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: Number(process.argv[2]), map: process.env.MAP, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
while (w.winner === null && !w.stalled && w.tick < 1200 * 20) {
  tickMatch(m);
  if (w.tick % 100) continue;
  const row = [0, 1].map((side) => {
    const it = m.bots[side].intent;
    const sq = w.squads.filter((s) => s.alive && s.side === side);
    return `S${side} ${it.goal} r${it.ratio.toFixed(2)} ` + sq.map((s) => `${s.type.id.slice(0, 3)}:${it.squads[s.id] ?? '-'}@${s.cx.toFixed(0)},${s.cy.toFixed(0)}`).join(' ');
  });
  console.log(`${w.tick / 20}s\n  ${row.join('\n  ')}`);
}
console.log('end', w.winner, w.stalled, w.log.slice(-2));
