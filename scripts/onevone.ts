// one squad vs one squad (sandbox-style, not cost-equal), with a per-second trace. usage: node scripts/onevone.ts warthog marine [kind]
import { MAPS, UNIT_BY_ID, CLASS_MULT, ROLE_MULT, createWorld, step } from '../packages/sim/src/index.ts';
const [a = 'warthog', b = 'marine', kind = 'attack'] = process.argv.slice(2);
const w = createWorld({ map: MAPS.open(), seed: 1, armies: [[{ type: a, squads: 1 }], [{ type: b, squads: 1 }]] });
const [A, B] = [w.squads[0], w.squads[1]];
for (const [s, t] of [[A, B], [B, A]]) { const k = s.type, m = CLASS_MULT[k.cls][t.type.cls] * (ROLE_MULT[k.role]?.[t.type.cls] ?? 1); console.log(`${k.id}: ${k.squadSize}x hp${k.hp} dps${k.dps} range${k.range} speed${k.speed} cost${k.cost * k.squadSize} -> x${m.toFixed(2)} vs ${t.type.id}`); }
while (w.winner === null && w.tick < 20 * 300) {
  step(w, w.tick % 40 === 0 ? [
    { side: 0, squads: [A.id], kind, target: B.id, x: B.cx, y: B.cy },
    { side: 1, squads: [B.id], kind: process.env.B ?? 'hold', target: A.id, x: A.cx, y: A.cy }] as any : []);
  if (w.tick % 20 === 0 && w.units.some((u) => u.hp < u.type.hp)) {
    const f = (s: typeof A) => s.units.filter((u) => u.alive).map((u) => u.hp.toFixed(0)).join('/');
    console.log(`${w.tick / 20}s d=${Math.hypot(A.cx - B.cx, A.cy - B.cy).toFixed(0)} ${a}[${f(A)}] ${A.state} | ${b}[${f(B)}] ${B.state}`);
  }
}
console.log('winner', w.winner === 0 ? a : w.winner === 1 ? b : 'none');
