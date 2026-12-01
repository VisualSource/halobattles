// every counter matchup, cost-equal: who wins, % hp the winner keeps, % of the winner's hp the loser dealt.
// overrides for tuning: ADV=1.5 DIS=0.6 AV=3 AVI=0.3 AVR=0.15 AA=3 AAG=0.3 AAR=0.5  (class adv/disadv, anti-vehicle
// vs vehicle / vs infantry / resist, anti-air vs air / vs ground / resist); STAT="unit.field=value,..." for unit stats
import { CLASS_MULT, MAPS, ROLE_MULT, ROLE_RESIST, UNIT_BY_ID, createWorld, step } from '../packages/sim/src/index.ts';
const e = (k: string) => (process.env[k] !== undefined ? Number(process.env[k]) : undefined);
const adv = e('ADV'), dis = e('DIS');
if (adv) { CLASS_MULT.infantry.air = adv; CLASS_MULT.vehicle.infantry = adv; CLASS_MULT.air.vehicle = adv; }
if (dis) { CLASS_MULT.infantry.vehicle = dis; CLASS_MULT.vehicle.air = dis; CLASS_MULT.air.infantry = dis; }
if (e('AV')) ROLE_MULT.antiVehicle!.vehicle = e('AV');
if (e('AVI')) ROLE_MULT.antiVehicle!.infantry = e('AVI');
if (e('AVR')) ROLE_RESIST.antiVehicle!.vehicle = e('AVR');
if (e('AA')) ROLE_MULT.antiAir!.air = e('AA');
if (e('AAG')) { ROLE_MULT.antiAir!.infantry = e('AAG'); ROLE_MULT.antiAir!.vehicle = e('AAG'); }
if (e('AAR')) ROLE_RESIST.antiAir!.air = e('AAR');
// unit stat overrides: STAT="marine.range=18,warthog.range=20"
for (const kv of (process.env.STAT ?? '').split(',').filter(Boolean)) {
  const [path, val] = kv.split('='), [id, field] = path.split('.');
  (UNIT_BY_ID.get(id) as unknown as Record<string, number>)[field] = Number(val);
}
function duel(a: string, b: string, budget = 3000): string {
  const sq = (id: string) => Math.max(1, Math.round(budget / (UNIT_BY_ID.get(id)!.cost * UNIT_BY_ID.get(id)!.squadSize)));
  const w = createWorld({ map: MAPS.open(), seed: 1, armies: [[{ type: a, squads: sq(a) }], [{ type: b, squads: sq(b) }]] });
  const ids = (s: number) => w.squads.filter((q) => q.side === s).map((q) => q.id), [s0, s1] = w.map.spawns;
  while (w.winner === null && w.tick < 6000) step(w, w.tick % 200 === 0 ? [{ side: 0, squads: ids(0), kind: 'attackMove', x: s1.x, y: s1.y }, { side: 1, squads: ids(1), kind: 'attackMove', x: s0.x, y: s0.y }] : []);
  const hp = (sd: number) => w.units.filter((u) => u.side === sd).reduce((x, u) => x + u.type.hp, 0), left = (sd: number) => w.units.filter((u) => u.side === sd).reduce((x, u) => x + u.hp, 0);
  if (w.winner !== 0 && w.winner !== 1) return `${a} vs ${b}: no winner`;
  const win = w.winner, lose = 1 - win;
  return `${(win === 0 ? a : b).padEnd(9)} beats ${(win === 0 ? b : a).padEnd(9)} keeps ${(100 * left(win) / hp(win)).toFixed(0).padStart(3)}% | loser dealt ${(100 * (hp(win) - left(win)) / hp(win)).toFixed(0).padStart(3)}%`;
}
for (const [a, b] of [['marine', 'hornet'], ['hornet', 'scorpion'], ['scorpion', 'marine'], ['rocket', 'scorpion'], ['marine', 'rocket'], ['wolverine', 'hornet'], ['rocket', 'warthog'], ['warthog', 'marine'], ['marine', 'wolverine']]) console.log(duel(a, b));
