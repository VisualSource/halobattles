import type { Intent } from './ai/commander.ts';
import { BUILDINGS, DROP_SHIP, TICK_HZ, UNIT_TYPES, popCap } from './data.ts';
import type { World } from './sim.ts';
import { exposed, popUsed, sees, visible } from './sim.ts';
import type { BuildingDef, Command, PadDef, SideForces, Projectile, Shot, Side, UnitType, ZoneDef } from './types.ts';

// Renderer-agnostic wire format. JSON for now.
// shortcut: full snapshots each broadcast; switch to per-side deltas + binary when unit counts or remote play need it.

export const SQUAD_STATES = ['idle', 'moving', 'engaging', 'retreating'] as const;
export const ORDER_KINDS = ['none', 'move', 'attackMove', 'attack', 'hold', 'retreat', 'ability', 'garrison'] as const;
export const DEPLOY_STATES = ['mobile', 'deploying', 'deployed', 'packing'] as const;

export interface InitMsg {
  t: 'init';
  seed: number;
  map: { id: string; name: string; width: number; height: number; cell: number; cols: number; rows: number; blocked: number[]; spawns: { x: number; y: number }[]; zones: ZoneDef[]; cover: { x: number; y: number }[]; pads: PadDef[]; buildings: BuildingDef[]; theme?: string };
  types: UnitType[];
  /** starting units per type and side: public pre-battle info (the setup screen) */
  roster: [Record<string, number>, Record<string, number>];
  bots: [string, string];
}

export interface SnapMsg {
  t: 'snap';
  tick: number;
  speed: number;
  paused: boolean;
  /** [id, typeIndex, side, x, y, hpFrac, facing, squad, turret angle, seconds left knocked down] */
  units: number[][];
  /** [x, y, side, height, 1 = small (grenade, barrage missile)] */
  proj: number[][];
  /** [x1, y1, x2, y2, side, fx, r, unit id (fx 0/1: the shooter, 3: that unit died)] */
  shots: number[][];
  /** [id, side, cx, cy, stateIndex, orderKindIndex, orderX, orderY, typeIndex, deployIndex, hpFrac of the whole squad, seconds until its ability is ready (-1: none, or an enemy's), cover spot it holds (-1 none), veterancy level 0-3] */
  squads: number[][];
  intents: [Intent | null, Intent | null];
  /** per zone: [owner (-1 neutral), progress -1..1] */
  zones: number[][];
  /** per pad, public: [owner (-1 neutral), progress -1..1, turret unit id (-1 none), s until a turret goes up (-1 none), its typeIndex (-1), s until it takes an order again (its turret fell)] */
  pads: number[][];
  /** per side: [population on the field (incl. landings under way), field cap, budget left (-1: the enemy's, hidden; its cap too, it counts zones)] */
  econ: number[][];
  /** per side: what it can still bring down (null for the enemy in a player's view: that stays hidden) */
  pools: ({ reserve: Record<string, number>; orbit: { ships: number; units: Record<string, number> } } | null)[];
  /** landings under way, the enemy's where seen (EaW: you see the drop coming): [x, y, side, seconds left, ship 0/1] */
  landings: number[][];
  /** drop ships crossing the map: [id, x, y, side, turning back 0/1] */
  ships: number[][];
  /** per side: visibility bitset (cell i = bit i), base64 */
  fog: [string, string];
  /** mop-up: where the enemy's last squads are once it's down to its last stand ([x, y]; a player's view only) */
  exposed?: number[][];
  winner: number | null;
  stalled: boolean;
  log: string[];
}

/** Which side this connection controls (-1 = spectator) and who is playing what. */
/** setup: the match is built but waits for 'begin' (nothing moves); pvp: a human on each side (speed locked, pause and restart need both); ask: a request waiting on the other player */
export interface RoleMsg { t: 'role'; side: Side | -1; players: [string, string]; sandbox: boolean; pvp?: boolean; ask?: string | null; setup?: boolean;
  /** each side's forces for the setup editor (null: hidden, the PvP opponent's); custom: edited, not the map's default */
  forces?: (SideForces | null)[]; custom?: [boolean, boolean] }

/** End of a match: the battle report's summary; `id` names the saved report a rating goes to. */
export interface ReportMsg { t: 'report'; id: string; text: string }

export type ServerMsg = InitMsg | SnapMsg | RoleMsg | ReportMsg;

export type ClientMsg =
  | { t: 'speed'; v: number }
  | { t: 'pause'; v: boolean }
  | { t: 'restart'; seed?: number; map?: string } // map: a name in MAPS, kept for later restarts
  | { t: 'forces'; side: Side; forces: SideForces | null } // setup only: a side's field, reserve and orbit (null: the map's default)
  | { t: 'begin' } // setup is done: start the battle (PvP: once both players ask)
  | { t: 'join'; side: Side | -1 } // take a side (its bot stops) or go back to spectating
  | { t: 'command'; cmd: Command } // only for the side you control; validated by the sim like a bot's
  | { t: 'difficulty'; side: Side; level: 'easy' | 'normal' | 'hard' }
  | { t: 'sandbox'; on: boolean } // restart the current map as an empty sandbox (or back to a normal match)
  | { t: 'spawn'; side: Side; typeId: string; x: number; y: number } // sandbox only: free squad at a point
  | { t: 'rate'; id: string; verdict: 'fair' | 'cheesy' | 'dumb'; note?: string }; // player's verdict on the last battle report

const r2 = (v: number) => Math.round(v * 100) / 100;
const TYPES = [...UNIT_TYPES, ...BUILDINGS]; // what init.types lists and snapshots index into
const typeIndex = new Map(TYPES.map((t, i) => [t.id, i]));

/** viewSide: a player gets its side's map (the defender's doesn't show where the attacker landed). */
export function encodeInit(w: World, bots: [string, string], viewSide: Side | -1 = -1): InitMsg {
  const m = viewSide === -1 ? w.map : w.maps[viewSide];
  return {
    t: 'init', seed: w.seed, types: TYPES, bots,
    map: { id: m.id, name: m.name, width: m.width, height: m.height, cell: m.cell, cols: m.cols, rows: m.rows, blocked: [...m.blocked], spawns: m.spawns, zones: m.zones, cover: m.cover, pads: m.pads, buildings: m.buildings, theme: m.theme },
    roster: w.roster,
  };
}

/**
 * A snapshot for a spectator (viewSide -1: everything) or a player (only what that side can see: enemies outside its
 * fog, the enemy's credits, intents and fog never leave the server, the same information a bot gets).
 */
export function encodeSnap(w: World, shots: Shot[], intents: [Intent | null, Intent | null], speed: number, paused: boolean, viewSide: Side | -1 = -1): SnapMsg {
  if (viewSide !== -1) {
    const seen = (x: number, y: number) => visible(w, viewSide, x, y);
    const full = encodeSnap(w, shots, intents, speed, paused);
    const shown = w.units.filter((u) => u.side === viewSide || sees(w, viewSide, u)); // the dead too: their last shot
    const shownUnits = new Set(shown.map((u) => u.id)), shownSquads = new Set(shown.filter((u) => u.alive).map((u) => u.squad));
    return {
      ...full,
      units: full.units.filter((u) => shownUnits.has(u[0])),
      proj: full.proj.filter((p) => p[2] === viewSide || seen(p[0], p[1])),
      shots: full.shots.filter((s) => s[4] === viewSide || seen(s[0], s[1]) || seen(s[2], s[3]) || shownUnits.has(s[7])),
      // enemy squads only by where they are; their orders stay hidden
      squads: full.squads.filter((s) => shownSquads.has(s[0])).map((s) => (s[1] === viewSide ? s : [s[0], s[1], s[2], s[3], 0, 0, s[2], s[3], s[8], s[9], s[10], -1, s[12], s[13]])),
      intents: viewSide === 0 ? [intents[0], null] : [null, intents[1]],
      zones: w.known[viewSide].map((z) => [z.owner, r2(z.progress)]), // as last seen
      log: full.log.filter((l) => !l.includes(' -> ')), // shortcut: drops every zone change line, own too (the map shows those); tag log lines by side if the log matters to players
      landings: full.landings.filter((l) => l[2] === viewSide || seen(l[0], l[1])),
      econ: full.econ.map((e, sd) => (sd === viewSide ? e : [-1, -1, -1])), // the cap would count the enemy's zones
      // the enemy's and neutral pads as last seen, like zones; what the enemy builds stays hidden
      pads: full.pads.map((p, i) => { const k = w.knownPads[viewSide][i]; return p[0] === viewSide ? p : [k.owner, r2(k.progress), k.gun, -1, -1, r2(k.wait / TICK_HZ)]; }),
      pools: full.pools.map((p, sd) => (sd === viewSide ? p : null)),
      exposed: exposed(w, (1 - viewSide) as Side) ? w.squads.filter((s) => s.alive && s.side !== viewSide && s.type.role !== 'building').map((s) => [Math.round(s.cx), Math.round(s.cy)]) : [],
      ships: full.ships.filter((s) => s[3] === viewSide || sees(w, viewSide, { type: DROP_SHIP, x: s[1], y: s[2] })),
      fog: viewSide === 0 ? [full.fog[0], ''] : ['', full.fog[1]],
    };
  }
  return {
    t: 'snap', tick: w.tick, speed, paused, winner: w.winner, stalled: w.stalled, intents, log: w.log.slice(-10),
    zones: w.zones.map((z) => [z.owner, r2(z.progress)]),
    pads: w.pads.map((p) => [p.owner, r2(p.progress), p.gun >= 0 && w.units[p.gun].alive ? p.gun : -1, p.build ? r2(p.build.t / TICK_HZ) : -1, p.build ? typeIndex.get(p.build.type)! : -1, r2(p.wait / TICK_HZ)]),
    econ: ([0, 1] as const).map((sd) => [popUsed(w, sd), popCap(w.zones, sd), w.budget[sd]]),
    pools: ([0, 1] as const).map((sd) => ({ reserve: { ...w.reserve[sd] }, orbit: { ships: w.orbit[sd].ships, units: { ...w.orbit[sd].units } } })),
    landings: w.landings.map((l) => [r2(l.x), r2(l.y), l.side, r2(l.t / TICK_HZ), l.ship ? 1 : 0]),
    ships: w.ships.map((s) => [s.id, r2(s.x), r2(s.y), s.side, s.back ? 1 : 0]),
    fog: [packBits(w.fog[0]), packBits(w.fog[1])],
    units: w.units.filter((u) => u.alive).map((u) => [u.id, typeIndex.get(u.type.id)!, u.side, r2(u.x), r2(u.y), r2(u.hp / u.type.hp), r2(u.facing), u.squad, r2(u.aim), r2(u.down)]),
    proj: w.projectiles.map((p) => [r2(p.x), r2(p.y), p.side, r2(shellHeight(p)), p.ability && p.ability.shot!.n > 1 ? 1 : 0]),
    shots: shots.map((s) => [r2(s.x1), r2(s.y1), r2(s.x2), r2(s.y2), s.side, s.fx ?? 0, r2(s.r ?? 0), s.id ?? -1]),
    squads: w.squads.filter((s) => s.alive).map((s) => [
      s.id, s.side, r2(s.cx), r2(s.cy), SQUAD_STATES.indexOf(s.state), ORDER_KINDS.indexOf(s.order.kind), r2(s.order.x), r2(s.order.y), typeIndex.get(s.type.id)!, DEPLOY_STATES.indexOf(s.deploy), r2(s.hpFrac), s.type.ability ? r2(s.abilityT) : -1, s.cover, s.level,
    ]),
  };
}

/** 0/1 cells -> base64 bitset (an eighth of the size of a 0/1 array; fog goes out every snapshot). */
export function packBits(cells: Uint8Array): string {
  const bytes = new Uint8Array(Math.ceil(cells.length / 8));
  for (let i = 0; i < cells.length; i++) if (cells[i]) bytes[i >> 3] |= 1 << (i & 7);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function unpackBits(b64: string, n: number): Uint8Array {
  const bin = atob(b64), out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (bin.charCodeAt(i >> 3) >> (i & 7)) & 1;
  return out;
}

/** Viewer height of a shell in flight: artillery, grenades and barrages lob (peak a quarter of the range, capped), direct-fire shells fly flat at gun height. */
function shellHeight(p: Projectile): number {
  if (p.ability ? p.ability.shot!.n === 1 : p.type.role !== 'artillery') return 2.2;
  const f = 1 - Math.hypot(p.tx - p.x, p.ty - p.y) / Math.max(p.d0, 1), peak = Math.min(p.d0 * 0.25, 25);
  return 2.2 + 4 * peak * f * (1 - f);
}
