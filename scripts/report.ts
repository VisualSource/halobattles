// battle report for one bot-vs-bot match. usage: node scripts/report.ts <seed> [map] [easy|normal|hard] [easy|normal|hard]
// prints the summary and writes reports/<map>-<seed>.json (seed + map + commands replay it exactly)
import { mkdirSync, writeFileSync } from 'node:fs';
import { DIFFICULTY, Recorder, createMatch, reportText, tickMatch } from '../packages/sim/src/index.ts';
const seed = Number(process.argv[2] ?? 1), map = process.argv[3] ?? 'bastion';
const lv = [process.argv[4] ?? 'normal', process.argv[5] ?? process.argv[4] ?? 'normal'] as (keyof typeof DIFFICULTY)[];
const m = createMatch({ seed, map, bots: [DIFFICULTY[lv[0]], DIFFICULTY[lv[1]]] }), w = m.world;
const rec = new Recorder(m, map, [lv[0], lv[1]]);
while (w.winner === null && !w.stalled && w.tick < 20 * 60 * 20) { tickMatch(m); rec.tick(); }
const r = rec.finish();
console.log(reportText(r));
mkdirSync('reports', { recursive: true });
writeFileSync(`reports/${map}-${seed}.json`, JSON.stringify(r));
