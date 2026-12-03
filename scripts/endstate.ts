// runs one seed to its end (or stall) and prints each side's economy, goal, labels, search state and where units are
// usage: MAP=bastion node scripts/endstate.ts <seed>
import { DIFFICULTY, buildView, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: Number(process.argv[2] ?? 1), map: process.env.MAP, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
while (w.winner === null && !w.stalled && w.tick < 24000) tickMatch(m);
console.log('t', w.tick / 20, 'winner', w.winner, w.log.slice(-4));
for (const sd of [0, 1] as const) {
  const v = buildView(w, sd), b = m.bots[sd];
  const labels = Object.values(b.intent.squads).reduce((a: Record<string, number>, l) => ((a[l] = (a[l] ?? 0) + 1), a), {});
  const us = w.units.filter((u) => u.alive && u.side === sd);
  const c = us.length ? `${(us.reduce((a, u) => a + u.x, 0) / us.length).toFixed(0)},${(us.reduce((a, u) => a + u.y, 0) / us.length).toFixed(0)}` : '-';
  console.log(`side ${sd}: pop ${v.pop}/${v.popCap} reserve ${JSON.stringify(v.reserve)} ships ${v.orbit.ships} goal ${b.goal} ratio ${b.intent.ratio.toFixed(2)} commit ${b.intent.commit.toFixed(2)} ` +
    `target ${JSON.stringify(b.intent.target)} search ${b.searching}#${b.searchIdx} mem ${b.memory.size} units ${us.length} @${c} ${JSON.stringify(labels)}`);
}
console.log('zones', w.zones.map((z, i) => `${i}:${z.owner}@${z.x},${z.y}`).join(' '));
