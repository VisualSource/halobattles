// A/B two normal-bot configs over N seeds x 2 (each seed played with A on each side).
// usage: node scripts/ab.ts <n> "<flagsA>" "<flagsB>"   flags: comma-separated BotConfig switches, '-' for none
//   e.g. node scripts/ab.ts 200 "-" "routeMode=direct"    (default routes are adaptive; routeMode=safe|direct forces one)      (env MAP=large, ARTY=<squads>)
import { DEFAULT_ARMY, DIFFICULTY, runMatch, type BotConfig } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 200);
const cfg = (flags: string): BotConfig => {
  const c: Record<string, unknown> = { ...DIFFICULTY.normal, name: flags };
  for (const f of flags.split(',').filter((f) => f && f !== '-')) {
    const [k, val] = f.split('=');
    if (!(k in { noArtilleryCover: 1, noBombard: 1, noFlank: 1, noGuard: 1, noDefend: 1, noCaptureTeams: 1, noGoalMemory: 1, straightLines: 1, holdFlank: 1, routeMode: 1, flankByCounter: 1, noLocalFights: 1, noLastStand: 1, noGatherHold: 1, noAbilities: 1, noCover: 1 })) throw new Error(`unknown flag ${k}`);
    c[k] = val ?? true;
  }
  return c as unknown as BotConfig;
};
const A = cfg(process.argv[3] ?? '-'), B = cfg(process.argv[4] ?? 'noFlank');
const army = DEFAULT_ARMY.map((a) => (a.type === 'artillery' ? { ...a, squads: Number(process.env.ARTY ?? a.squads) } : a));
// every seed is played both ways round, so side bias (or a skewed RNG) cancels by construction
let a = 0, b = 0, stalls = 0;
const from = Number(process.env.FROM ?? 1); // seed offset, for splitting a long A/B into parallel chunks
for (let seed = from; seed < from + n; seed++) {
  for (const swap of [false, true]) {
    const r = runMatch({ seed, map: process.env.MAP, armies: [army, army], bots: swap ? [B, A] : [A, B] });
    if (r.stalled) stalls++;
    else if (r.winner === 0 || r.winner === 1) (r.winner === 0) !== swap ? a++ : b++;
  }
}
console.log(`[${A.name}] ${a} vs [${B.name}] ${b} (stalls ${stalls}) -> A wins ${(100 * a / Math.max(a + b, 1)).toFixed(0)}%`);
