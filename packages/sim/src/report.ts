import { power } from './ai/commander.ts';
import { TICK_HZ, UNIT_BY_ID } from './data.ts';
import type { Match } from './match.ts';
import type { Command, Side } from './types.ts';

/**
 * Battle report: watches a match from outside (reads the world and the bots' intents after each tick, changes nothing)
 * and explains it afterwards: what each bot decided and why, what that looked like in truth, where value was lost,
 * and the habits that make a bot feel dumb (orders that go back and forth, an army parked at its HQ).
 */
export interface BattleReport {
  version: 1;
  seed: number;
  map: string;
  seconds: number;
  winner: Side | -1 | null;
  stalled: boolean;
  players: [string, string];
  sides: [SideReport, SideReport];
  /** goal changes of each bot: its ratio estimate next to the true ratio (both armies as they really were) */
  goals: { t: number; side: Side; goal: string; ratio: number; trueRatio: number; commit: number }[];
  zones: { t: number; zone: number; owner: Side | -1 }[];
  /** squads ordered A -> B -> A (within 5 m, A and B at least 20 m apart) inside 30 s: dithering */
  pingPong: { t: number; side: Side; squad: number; type: string; label: string; a: [number, number]; b: [number, number] }[];
  /** 10 s windows where a side lost the most value */
  worstLosses: { t: number; side: Side; value: number; types: Record<string, number> }[];
  commands: Command[]; // seed + map + this = exact replay
  rating?: { verdict: 'fair' | 'cheesy' | 'dumb'; note?: string; side?: Side | -1 };
}

export interface SideReport {
  deployed: Record<string, number>; // squads brought down during the battle (reserve landings, drop ships) by type
  shipsLost: number; // drop ships shot down with their cargo
  lost: Record<string, number>; // units lost by type
  valueLost: number;
  dealtBy: Record<string, number>; // damage aimed by our unit type (overkill included)
  takenBy: Record<string, number>; // damage taken by our unit type
  goalSeconds: Record<string, number>; // time spent per goal (bots)
  idleAtHomeSeconds: number; // army within 60 m of our HQ, not fighting, not attacking
  zonesHeldEnd: number;
  pingPongs: number;
}

const HOME_R = 60;
const PING_WINDOW = 30 * TICK_HZ;
const PING_MIN = 20; // only swings this long count (a gather point hopping a few metres is noise, not dithering)

export class Recorder {
  private m: Match;
  private map: string;
  private players: [string, string];
  private goals: BattleReport['goals'] = [];
  private zones: BattleReport['zones'] = [];
  private pingPong: BattleReport['pingPong'] = [];
  private lastGoal: [string, string] = ['', ''];
  private owners: (Side | -1)[];
  private seenSquads: number;
  private deployed: [Record<string, number>, Record<string, number>] = [{}, {}];
  private orders = new Map<number, { x: number; y: number; t: number }[]>(); // per squad: last distinct order targets
  private alive: boolean[];
  private lossBuckets = new Map<number, { side: Side; value: number; types: Record<string, number> }>();
  private goalTicks: [Record<string, number>, Record<string, number>] = [{}, {}];
  private homeTicks: [number, number] = [0, 0];

  constructor(m: Match, map: string, players: [string, string]) {
    this.m = m; this.map = map; this.players = players;
    const w = m.world;
    this.owners = w.zones.map((z) => z.owner);
    this.seenSquads = w.squads.length;
    this.alive = w.units.map((u) => u.alive);
  }

  /** Call after every tickMatch. */
  tick(): void {
    const w = this.m.world, t = w.tick / TICK_HZ;
    // purchases: squads created after the start
    for (; this.seenSquads < w.squads.length; this.seenSquads++) {
      const s = w.squads[this.seenSquads];
      if (s.from >= 0) continue; // a building's free garrison: nobody brought it
      this.deployed[s.side][s.type.id] = (this.deployed[s.side][s.type.id] ?? 0) + 1;
    }
    // deaths, bucketed per 10 s per side by value
    for (let i = 0; i < w.units.length; i++) {
      const u = w.units[i];
      if (this.alive[i] === undefined) this.alive[i] = u.alive;
      if (this.alive[i] && !u.alive) {
        const k = Math.floor(t / 10) * 2 + u.side, b = this.lossBuckets.get(k) ?? { side: u.side, value: 0, types: {} };
        b.value += u.type.cost; b.types[u.type.id] = (b.types[u.type.id] ?? 0) + 1;
        this.lossBuckets.set(k, b);
      }
      this.alive[i] = u.alive;
    }
    // zones
    w.zones.forEach((z, i) => { if (z.owner !== this.owners[i]) { this.zones.push({ t, zone: i, owner: z.owner }); this.owners[i] = z.owner; } });
    // bots: goal changes (with the truth next to the estimate), time per goal, idling at home
    for (const side of [0, 1] as Side[]) {
      const own = w.squads.filter((s) => s.alive && s.side === side);
      if (!own.length) continue;
      const cx = own.reduce((a, s) => a + s.cx, 0) / own.length, cy = own.reduce((a, s) => a + s.cy, 0) / own.length, home = w.map.spawns[side];
      const fighting = own.some((s) => s.engage >= 0);
      if (Math.hypot(cx - home.x, cy - home.y) < HOME_R && !fighting && this.goalOf(side) !== 'attack') this.homeTicks[side]++;
      if (this.m.human[side]) continue;
      const it = this.m.bots[side].intent;
      if (!it) continue;
      this.goalTicks[side][it.goal] = (this.goalTicks[side][it.goal] ?? 0) + 1;
      if (it.goal !== this.lastGoal[side]) {
        this.lastGoal[side] = it.goal;
        this.goals.push({ t, side, goal: it.goal, ratio: round(it.ratio), trueRatio: round(this.trueRatio(side)), commit: round(it.commit) });
      }
    }
    // dithering: a squad's order target returning to where it was two orders ago
    for (const s of w.squads) {
      if (!s.alive || s.order.kind === 'none' || s.order.kind === 'hold') continue;
      const h = this.orders.get(s.id) ?? [], last = h[h.length - 1];
      if (last && Math.hypot(last.x - s.order.x, last.y - s.order.y) < 5) continue;
      const back = h[h.length - 2];
      if (back && w.tick - back.t < PING_WINDOW && Math.hypot(back.x - s.order.x, back.y - s.order.y) < 5 && Math.hypot(last.x - s.order.x, last.y - s.order.y) >= PING_MIN) {
        const label = this.m.human[s.side] ? 'human' : this.m.bots[s.side].intent?.squads[s.id] ?? '?';
        this.pingPong.push({ t, side: s.side, squad: s.id, type: s.type.id, label, a: [round(back.x), round(back.y)], b: [round(last.x), round(last.y)] });
      }
      h.push({ x: s.order.x, y: s.order.y, t: w.tick });
      if (h.length > 3) h.shift();
      this.orders.set(s.id, h);
    }
  }

  private goalOf(side: Side): string { return this.m.human[side] ? '' : this.m.bots[side].intent?.goal ?? ''; }

  /** What the ratio really was: both whole armies as they stand, health-blind like the bot's own. */
  private trueRatio(side: Side): number {
    const forces = (sd: number) => {
      const by = new Map<string, number>();
      for (const u of this.m.world.units) if (u.alive && u.side === sd) by.set(u.type.id, (by.get(u.type.id) ?? 0) + 1);
      return [...by].map(([id, count]) => { const type = UNIT_BY_ID.get(id)!; return { type, count, hp: count * type.hp, w: 1 }; });
    };
    const a = forces(side), b = forces(1 - side);
    return b.length ? power(a, b) / Math.max(power(b, a), 1e-6) : Infinity;
  }

  finish(): BattleReport {
    const w = this.m.world;
    const side = (sd: Side): SideReport => {
      const lost: Record<string, number> = {};
      let valueLost = 0;
      for (const u of w.units) if (u.side === sd && !u.alive) { lost[u.type.id] = (lost[u.type.id] ?? 0) + 1; valueLost += u.type.cost; }
      const secs = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v / TICK_HZ)]));
      return {
        deployed: this.deployed[sd], shipsLost: w.shipsLost[sd], lost, valueLost,
        dealtBy: roundAll(w.dealtBy[sd]), takenBy: roundAll(w.takenBy[sd]),
        goalSeconds: secs(this.goalTicks[sd]), idleAtHomeSeconds: Math.round(this.homeTicks[sd] / TICK_HZ),
        zonesHeldEnd: w.zones.filter((z) => z.owner === sd).length,
        pingPongs: this.pingPong.filter((p) => p.side === sd).length,
      };
    };
    const worst = [...this.lossBuckets].map(([k, b]) => ({ t: Math.floor(k / 2) * 10, ...b })).sort((a, b) => b.value - a.value).slice(0, 5);
    return {
      version: 1, seed: w.seed, map: this.map, seconds: w.tick / TICK_HZ, winner: w.winner, stalled: w.stalled, players: this.players,
      sides: [side(0), side(1)], goals: this.goals, zones: this.zones, pingPong: this.pingPong, worstLosses: worst, commands: w.commandLog,
    };
  }
}

/** Human-readable summary (terminal and the viewers' end screen). */
export function reportText(r: BattleReport): string {
  const L: string[] = [];
  const who = r.winner === null ? (r.stalled ? 'STALLED' : 'unfinished') : r.winner === -1 ? 'draw' : `side ${r.winner} (${r.players[r.winner]}) wins`;
  L.push(`${r.map} seed ${r.seed}: ${who} after ${fmt(r.seconds)}  [${r.players[0]} vs ${r.players[1]}]`);
  for (const sd of [0, 1] as Side[]) {
    const s = r.sides[sd];
    L.push('');
    L.push(`SIDE ${sd} (${r.players[sd]}): lost ${s.valueLost} unit value, ${s.zonesHeldEnd} zones at the end`);
    L.push(`  landed  ${list(s.deployed) || '-'}${s.shipsLost ? ` · ${s.shipsLost} drop ship(s) shot down` : ''}`);
    L.push(`  lost    ${list(s.lost) || '-'}`);
    L.push(`  damage dealt by  ${list(s.dealtBy) || '-'}`);
    L.push(`  damage taken by  ${list(s.takenBy) || '-'}`);
    if (Object.keys(s.goalSeconds).length) L.push(`  time per goal  ${Object.entries(s.goalSeconds).map(([g, v]) => `${g} ${fmt(v)}`).join(', ')}`);
    L.push(`  idle at HQ ${fmt(s.idleAtHomeSeconds)}${s.idleAtHomeSeconds > 60 ? '  <- parked at home' : ''}, back-and-forth orders ${s.pingPongs}${s.pingPongs > 5 ? '  <- dithering' : ''}`);
  }
  if (r.goals.length) {
    L.push('');
    L.push('DECISIONS (estimate vs truth; a big gap = the bot misjudged)');
    for (const g of r.goals) {
      const off = isFinite(g.ratio) && isFinite(g.trueRatio) && (g.ratio > 1.5 * g.trueRatio || g.trueRatio > 1.5 * g.ratio) ? '  <- misjudged' : '';
      L.push(`  ${fmt(g.t).padStart(6)}  side ${g.side} -> ${g.goal.padEnd(7)} thinks ${num(g.ratio)} (commits at ${g.commit}), really ${num(g.trueRatio)}${off}`);
    }
  }
  if (r.zones.length) {
    L.push('');
    L.push('ZONES  ' + r.zones.map((z) => `${fmt(z.t)} #${z.zone}->${z.owner === -1 ? 'neutral' : `S${z.owner}`}`).join(', '));
  }
  if (r.worstLosses.length) {
    L.push('');
    L.push('WORST 10 s');
    for (const b of r.worstLosses) L.push(`  ${fmt(b.t).padStart(6)}  side ${b.side} lost ${b.value} cr (${list(b.types)})`);
  }
  if (r.pingPong.length) {
    L.push('');
    L.push(`BACK-AND-FORTH ORDERS (first 8 of ${r.pingPong.length})`);
    for (const p of r.pingPong.slice(0, 8)) L.push(`  ${fmt(p.t).padStart(6)}  side ${p.side} ${p.type} #${p.squad} (${p.label}) ${p.a} <-> ${p.b}`);
  }
  if (r.rating) L.push('', `RATED ${r.rating.verdict}${r.rating.note ? `: ${r.rating.note}` : ''}`);
  return L.join('\n');
}

const round = (v: number) => (isFinite(v) ? Math.round(v * 100) / 100 : v);
const roundAll = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]));
const list = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ');
const num = (v: number) => (isFinite(v) ? v.toFixed(2) : 'inf');
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
