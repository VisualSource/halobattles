import { Commander, type BotConfig } from './ai/commander.ts';
import { ASSAULT_ARMY, BUDGET, DEFAULT_ARMY, DEFAULT_ARRIVALS, TICK_HZ, type Arrival } from './data.ts';
import { findMap } from './gen.ts';
import { createWorld, stateHash, step, type World } from './sim.ts';
import type { ArmySpec, Command } from './types.ts';
import { buildView } from './view.ts';

export interface MatchSetup {
  seed: number;
  map?: string;
  armies?: [ArmySpec[], ArmySpec[]];
  bots: [BotConfig, BotConfig];
  jitter?: number; // spawn jitter in m; 0 = perfectly mirrored start
  sandbox?: boolean; // empty map, both bots off, no win condition, free spawning
  arrivals?: Arrival[]; // orbit schedule (maps with zones; default DEFAULT_ARRIVALS)
}

/** human[side] = a person controls that side: its bot doesn't think (the person's commands come in as `extra`). */
export interface Match { world: World; bots: [Commander, Commander]; human: [boolean, boolean] }

export function createMatch(o: MatchSetup): Match {
  const mapFn = findMap(o.map ?? 'open');
  if (!mapFn) throw new Error(`unknown map ${o.map}`);
  return {
    world: (() => {
      const map = mapFn(), arrivals = o.sandbox || !map.zones.length ? [] : o.arrivals ?? DEFAULT_ARRIVALS;
      // an assault (only one side has a headquarters): a big attacker against a skeleton defender
      const hq = map.buildings.filter((b) => b.type === 'hq').map((b) => b.side), { attacker: A, defender: D } = ASSAULT_ARMY;
      const armies: [ArmySpec[], ArmySpec[]] = hq.length === 1 ? (hq[0] === 1 ? [A, D] : [D, A]) : [DEFAULT_ARMY, DEFAULT_ARMY];
      const budget: [number, number] = hq.length === 1 ? (hq[0] === 1 ? [BUDGET.attacker, BUDGET.defender] : [BUDGET.defender, BUDGET.attacker]) : [BUDGET.even, BUDGET.even];
      const w = createWorld({ map, seed: o.seed, armies: o.sandbox ? [[], []] : o.armies ?? armies, jitter: o.jitter, arrivals, budget: o.sandbox ? [1e9, 1e9] : budget });
      w.sandbox = !!o.sandbox;
      return w;
    })(),
    bots: [new Commander(0, o.bots[0]), new Commander(1, o.bots[1])],
    human: o.sandbox ? [true, true] : [false, false],
  };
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
