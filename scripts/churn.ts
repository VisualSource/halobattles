// per-squad intent label churn (scouts vs the rest) and how the APM budget is spent, over N mirror matches
import { DIFFICULTY, createMatch, tickMatch, buildView, type BotConfig, type Command } from '../packages/sim/src/index.ts';
const n = Number(process.argv[2] ?? 20), flags = (process.argv[3] ?? '').split(',').filter(Boolean);
const cfg = { ...DIFFICULTY.normal } as BotConfig & Record<string, unknown>;
for (const f of flags) cfg[f] = true;
const changes = { scout: 0, other: 0 }, time = { scout: 0, other: 0 };
const spend = new Map<string, number>();
let cmds = 0, secs = 0;
for (let seed = 1; seed <= n; seed++) {
  const m = createMatch({ seed, map: process.env.MAP, bots: [cfg, cfg] }), w = m.world;
  const last = new Map<number, string>();
  while (w.winner === null && !w.stalled && w.tick < 24000) {
    const extra: Command[] = [];
    for (const b of m.bots) if (b.shouldThink(w.tick)) {
      const out = b.think(buildView(w, b.side));
      for (const c of out) { cmds++; const lab = b.intent.squads[c.squads[0]] ?? '?'; spend.set(lab, (spend.get(lab) ?? 0) + 1); }
      extra.push(...out);
      for (const [id, lab] of Object.entries(b.intent.squads)) {
        const k = w.squads[Number(id)].type.role === 'scout' ? 'scout' : 'other';
        time[k] += 0.5;
        if (last.has(Number(id)) && last.get(Number(id)) !== lab) changes[k]++;
        last.set(Number(id), lab);
      }
    }
    // step without re-running bots (they already thought this tick)
    const save = m.bots.map((b) => b.shouldThink);
    m.bots.forEach((b) => (b.shouldThink = () => false));
    tickMatch(m, extra);
    m.bots.forEach((b, i) => (b.shouldThink = save[i]));
  }
  secs += w.tick / 20;
}
const per = (k: 'scout' | 'other') => (changes[k] / (time[k] / 60)).toFixed(1);
console.log(`[${flags.join(',') || 'default'}] label changes per squad-minute: scouts ${per('scout')}, others ${per('other')} | commands/bot-min ${(cmds / (secs / 60) / 2).toFixed(0)} | spend: ${[...spend].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(100 * v / cmds).toFixed(0)}%`).join(', ')}`);
