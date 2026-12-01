import { DIFFICULTY, createMatch, tickMatch } from '../packages/sim/src/index.ts';
const m = createMatch({ seed: Number(process.argv[2] ?? 3), bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
const sq = w.squads.filter((s) => s.side === 0 && s.type.role === 'scout');
while (w.tick < 50 * 20 && sq.some((s) => s.alive)) {
  tickMatch(m);
  if (w.tick % 10) continue;
  for (const s of sq) {
    if (!s.alive) continue;
    const foes = w.units.filter((u) => u.alive && u.side === 1).map((u) => [Math.hypot(u.x - s.cx, u.y - s.cy), u] as const).filter(([d]) => d < 35).sort((a, b) => a[0] - b[0]);
    const label = m.bots[0].intent.squads[s.id] ?? '-';
    console.log(`${(w.tick / 20).toFixed(1)} sq${s.id} ${label}/${s.order.kind}/${s.state} hp ${s.hpFrac.toFixed(2)} pos ${s.cx.toFixed(0)},${s.cy.toFixed(0)} foes ${foes.slice(0, 4).map(([d, u]) => `${u.type.id}@${d.toFixed(0)}`).join(' ')}`);
  }
}
