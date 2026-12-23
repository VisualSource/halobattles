import { Commander, type BotConfig } from './ai/commander.ts';
import { ASSAULT_ARMY, BUDGET, DEFAULT_ARMY, DEFAULT_ARRIVALS, TICK_HZ, TIME_LIMIT, UNIT_TYPES, type Arrival } from './data.ts';
import { findMap } from './gen.ts';
import { createWorld, stateHash, step, type World } from './sim.ts';
import type { ArmySpec, Command, MapDef, SideForces } from './types.ts';
import { buildView } from './view.ts';

export interface MatchSetup {
  seed: number;
  map?: string;
  armies?: [ArmySpec[], ArmySpec[]];
  bots: [BotConfig, BotConfig];
  jitter?: number; // spawn jitter in m; 0 = perfectly mirrored start
  sandbox?: boolean; // empty map, both bots off, no win condition, free spawning
  arrivals?: Arrival[]; // orbit schedule (maps with zones; default DEFAULT_ARRIVALS)
  forces?: [SideForces | null, SideForces | null]; // the setup screen's: field, reserve and orbit per side (null: the map's default); armies / arrivals win over it
}

/** human[side] = a person controls that side: its bot doesn't think (the person's commands come in as `extra`). */
export interface Match { world: World; bots: [Commander, Commander]; human: [boolean, boolean]; forces: [SideForces, SideForces] }

const specs = (r: Record<string, number>): ArmySpec[] => Object.entries(r).filter(([, n]) => n > 0).map(([type, squads]) => ({ type, squads }));
const counts = (a: ArmySpec[]) => Object.fromEntries(a.map((s) => [s.type, s.squads]));

/** The forces a map starts with: an assault (one headquarters) a big attacker against a skeleton defender, else even. */
export function defaultForces(map: MapDef): [SideForces, SideForces] {
  const hq = map.buildings.filter((b) => b.type === 'hq').map((b) => b.side), { attacker: A, defender: D } = ASSAULT_ARMY;
  const armies = hq.length === 1 ? (hq[0] === 1 ? [A, D] : [D, A]) : [DEFAULT_ARMY, DEFAULT_ARMY];
  const wave = map.zones.length ? DEFAULT_ARRIVALS[0] : undefined; // shortcut: one orbit wave per side; a list when a map wants more
  return armies.map((a) => ({ field: counts(a), reserve: {}, orbit: wave ? { at: wave.at, ships: wave.ships, units: { ...wave.units } } : null })) as [SideForces, SideForces];
}

const SQUADS_MAX = 40, SHIPS_MAX = 8;
/** Trust boundary: a side's forces from a client, or null if they aren't valid. Known unit types only, whole squad counts in
 * range, and an orbit wave within the battle that carries ground units only (drop ships can't bring air down). */
export function parseForces(x: unknown): SideForces | null {
  const o = x as SideForces | null;
  const n = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
  const tally = (r: unknown, ok: (t: typeof UNIT_TYPES[number]) => boolean): Record<string, number> | null => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
    const rec = r as Record<string, unknown>;
    if (Object.keys(rec).some((id) => !UNIT_TYPES.some((t) => t.id === id && ok(t)) || !n(rec[id], SQUADS_MAX))) return null;
    return Object.fromEntries(UNIT_TYPES.filter((t) => (rec[t.id] as number) > 0).map((t) => [t.id, rec[t.id] as number])); // in type order
  };
  if (!o || typeof o !== 'object') return null;
  const field = tally(o.field, () => true), reserve = tally(o.reserve, () => true);
  if (!field || !reserve) return null;
  if (o.orbit === null) return { field, reserve, orbit: null };
  const units = tally(o.orbit?.units, (t) => t.cls !== 'air');
  if (!units || !n(o.orbit.ships, SHIPS_MAX) || !(Number.isFinite(o.orbit.at) && o.orbit.at >= 1 && o.orbit.at <= TIME_LIMIT)) return null;
  return { field, reserve, orbit: { at: Math.round(o.orbit.at), ships: o.orbit.ships, units } };
}

export function createMatch(o: MatchSetup): Match {
  const mapFn = findMap(o.map ?? 'open');
  if (!mapFn) throw new Error(`unknown map ${o.map}`);
  const map = mapFn(), def = defaultForces(map), f: [SideForces, SideForces] = [o.forces?.[0] ?? def[0], o.forces?.[1] ?? def[1]];
  const waves: Arrival[] = f.flatMap((x, side) => (x.orbit ? [{ ...x.orbit, side: side as 0 | 1 }] : []));
  const arrivals = o.sandbox || !map.zones.length ? [] : o.arrivals ?? (o.forces ? waves : DEFAULT_ARRIVALS);
  const hq = map.buildings.filter((b) => b.type === 'hq').map((b) => b.side);
  const budget: [number, number] = hq.length === 1 ? (hq[0] === 1 ? [BUDGET.attacker, BUDGET.defender] : [BUDGET.defender, BUDGET.attacker]) : [BUDGET.even, BUDGET.even];
  const w = createWorld({
    map, seed: o.seed, jitter: o.jitter, arrivals, budget: o.sandbox ? [1e9, 1e9] : budget,
    armies: o.sandbox ? [[], []] : o.armies ?? [specs(f[0].field), specs(f[1].field)],
    reserves: o.sandbox || o.armies ? undefined : [specs(f[0].reserve), specs(f[1].reserve)],
  });
  w.sandbox = !!o.sandbox;
  return { world: w, bots: [new Commander(0, o.bots[0]), new Commander(1, o.bots[1])], human: o.sandbox ? [true, true] : [false, false], forces: f };
}

/** One tick: bots that are due think on the same view tick, then the sim steps. */
export function tickMatch(m: Match, extra: Command[] = []): void {
  const w = m.world, cmds = [...extra];
  for (const b of m.bots) if (!m.human[b.side] && b.shouldThink(w.tick)) cmds.push(...b.think(buildView(w, b.side)));
  step(w, cmds);
}

export interface MatchResult {
  seed: number;
  winner: 0 | 1 | -1 | null; // null = stalled / timed out
  stalled: boolean;
  seconds: number;
  hash: number;
  survivors: [number, number];
  damage: [number, number];
  goals: [string, string];
  log: string[];
}

export function runMatch(o: MatchSetup, maxSeconds = 20 * 60): MatchResult {
  const m = createMatch(o), w = m.world;
  while (w.winner === null && !w.stalled && w.tick < maxSeconds * TICK_HZ) tickMatch(m);
  const surv: [number, number] = [0, 0];
  for (const u of w.units) if (u.alive) surv[u.side]++;
  return {
    seed: o.seed, winner: w.winner, stalled: w.stalled, seconds: w.tick / TICK_HZ, hash: stateHash(w),
    survivors: surv, damage: [Math.round(w.damageDealt[0]), Math.round(w.damageDealt[1])],
    goals: [m.bots[0].goal, m.bots[1].goal], log: w.log,
  };
}
