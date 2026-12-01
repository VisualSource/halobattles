import { DIFFICULTY, runMatch } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 40), wins = [0, 0], res: string[] = [];
let stalls = 0, draws = 0, secs = 0;
const from = Number(process.argv[3] ?? 1);
for (let seed = from; seed < from + n; seed++) {
  const r = runMatch({ seed, map: process.env.MAP, bots: [DIFFICULTY.normal, DIFFICULTY.normal] });
  if (r.stalled) stalls++; else if (r.winner === -1) draws++; else if (r.winner !== null) wins[r.winner]++;
  secs += r.seconds; res.push(r.stalled ? 'S' : String(r.winner));
}
console.log(`n=${n} side0=${wins[0]} side1=${wins[1]} draws=${draws} stalls=${stalls} avg=${(secs / n).toFixed(0)}s  ${res.join('')}`);
