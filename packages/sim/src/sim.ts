import { canHit, hitChance, mult, shotDamage } from './combat.ts';
import { AIM_TOL, COVER, COVERED, DROP_CAP, DROP_SHIP, DT, LAND_S, RAM, REINFORCE_CLEAR_R, ZONE_SIGHT, LAST_STAND, STALL_SECONDS, PAD, SITES, TICK_HZ, TIME_LIMIT, TURRETS, UNIT_BY_ID, VET, UNIT_TYPES, ZONE_CAPTURE_S, popCap, type Arrival } from './data.ts';
import { FlowCache, clearLine, distanceField, groundDist, sightField, sightLine, stepToward } from './flow.ts';
import { cellIndex, dropEntry, isBlocked, nearestOpen } from './map.ts';
import { rng } from './rng.ts';
import { SpatialHash } from './spatial.ts';
import type { ArmySpec, Command, Landing, MapDef, Pad, Projectile, Ship, Shot, Side, Squad, Stance, Unit, UnitType, Vec, Zone } from './types.ts';

export interface World {
  tick: number;
  seed: number;
  rand: () => number;
  luck: [() => number, () => number]; // hit rolls per side, same seed: mirrored armies roll alike
  map: MapDef;
  units: Unit[]; // index === id
  squads: Squad[]; // index === id
  projectiles: Projectile[];
  pending: Command[];
  commandLog: Command[]; // seed + this = replay
  hits: [squad: number, unit: number, damage: number][]; // this tick's damage by attacker (experience)
  shots: Shot[]; // instant hits this tick (for renderers)
  fog: [Uint8Array, Uint8Array]; // ground each side sees
  sky: [Uint8Array, Uint8Array]; // and the air above it: aircraft show over rock that hides the ground behind
  hash: SpatialHash;
  flow: FlowCache;
  winner: Side | -1 | null; // -1 = draw
  stalled: boolean;
  lastProgress: number;
  minGap: number;
  minZoneGap: [number, number]; // per side: closest walking distance yet to a zone it doesn't own
  damageDealt: [number, number];
  zoneTicks: [number, number]; // zone-ticks held per side: the skirmish tie-break
  dealtBy: [Record<string, number>, Record<string, number>]; // [side][attacker type] damage aimed, overkill included (battle report)
  takenBy: [Record<string, number>, Record<string, number>]; // [side][unit type] damage taken (battle report)
  roster: [Record<string, number>, Record<string, number>]; // starting units per type: public pre-battle info
  kills: [Record<string, number>, Record<string, number>]; // [side] = enemy units that side killed (its kill feed)
  zones: Zone[];
  /** each side's map (the defender's without the attacker's picked start zone) and zones as last seen: a zone's state shows
   * only to a side that sees it or owns (or owned) it, like an enemy unit */
  maps: [MapDef, MapDef];
  known: [Zone[], Zone[]];
  knownPads: [Pad[], Pad[]]; // the same for pads: who holds one, its turret, its rebuild wait
  reserve: [Record<string, number>, Record<string, number>]; // squads per type waiting to land (brought, over the cap)
  orbit: [{ ships: number; units: Record<string, number> }, { ships: number; units: Record<string, number> }];
  arrivals: Arrival[]; // orbit schedule (both sides)
  landings: Landing[];
  ships: Ship[]; // drop ships crossing the map
  shipsLost: [number, number];
  log: string[];
  sandbox: boolean; // free spawning, no win condition (testing by hand)
  garrisonT: Map<number, number>; // building unit id -> s it has been short of its garrison
  garrisonLeft: Map<number, number>; // building unit id -> replacements it still has (absent: no end)
  pads: Pad[];
  budget: [number, number]; // what each side may still spend this battle (turrets on pads)
  gens: [number[], number[]]; // each side's generators (unit ids): its turrets fire while one stands; none at the start = no power needed
  hq: [number, number]; // each side's headquarters (unit id), -1 none: a side that has one loses when it falls, and only then
}

const STANCES: Stance[] = ['aggressive', 'defensive', 'holdFire'];

const fresh = (zs: MapDef['zones']): Zone[] => zs.map((z) => { const owner = z.home ?? z.held ?? -1; return { ...z, owner, progress: owner === 0 ? 1 : owner === 1 ? -1 : 0 }; });

/** A map with start zones: side 0 lands at one, picked by the match's seed, so the defender can't know which. */
function startAt(m: MapDef, seed: number): MapDef {
  const starts = m.zones.filter((z) => z.start);
  if (!starts.length) return m;
  const s = starts[Math.floor(rng(seed ^ 0x2545f491)() * starts.length)];
  return { ...m, spawns: [{ x: s.x, y: s.y }, m.spawns[1]], zones: m.zones.map((z) => (z === s ? { ...z, home: 0 as Side } : z)) };
}

export function createWorld(o: { map: MapDef; seed: number; armies: [ArmySpec[], ArmySpec[]]; reserves?: [ArmySpec[], ArmySpec[]]; jitter?: number; arrivals?: Arrival[]; budget?: [number, number] }): World {
  const m = startAt(o.map, o.seed);
  const w: World = {
    tick: 0, seed: o.seed, rand: rng(o.seed), luck: [rng(o.seed ^ 0x5bd1e995), rng(o.seed ^ 0x5bd1e995)], map: m, units: [], squads: [], projectiles: [],
    pending: [], commandLog: [], shots: [], hits: [],
    fog: [new Uint8Array(m.cols * m.rows), new Uint8Array(m.cols * m.rows)],
    sky: [new Uint8Array(m.cols * m.rows), new Uint8Array(m.cols * m.rows)],
    hash: new SpatialHash(m.width, m.height), flow: new FlowCache(m),
    winner: null, stalled: false, lastProgress: 0, minGap: Infinity, minZoneGap: [Infinity, Infinity], damageDealt: [0, 0], zoneTicks: [0, 0], dealtBy: [{}, {}], takenBy: [{}, {}], log: [],
    roster: [{}, {}], kills: [{}, {}],
    zones: fresh(m.zones), maps: [m, o.map], known: [fresh(o.map.zones), fresh(o.map.zones)],
    reserve: [{}, {}], orbit: [{ ships: 0, units: {} }, { ships: 0, units: {} }], arrivals: o.arrivals ?? [],
    landings: [], ships: [], shipsLost: [0, 0],
    sandbox: false, hq: [-1, -1], budget: o.budget ?? [0, 0], gens: [[], []],
    pads: m.pads.map((p) => { const owner = p.side ?? -1; return { ...p, r: PAD.r, owner, progress: owner === 0 ? 1 : owner === 1 ? -1 : 0, gun: -1, build: null, wait: 0 }; }), knownPads: [[], []], garrisonT: new Map(), garrisonLeft: new Map(),
  };
  for (const side of [0, 1] as Side[]) {
    const spawn = m.spawns[side], fwd = side === 0 ? 1 : -1;
    // maps with zones: the army fills the HQ's cap in list order, the rest starts in reserve (all of it is public)
    const cap = m.zones.length ? popCap(w.zones, side) : Infinity;
    let i = 0, used = 0;
    for (const spec of o.armies[side]) {
      const type = UNIT_BY_ID.get(spec.type);
      if (!type) throw new Error(`unknown unit type ${spec.type}`);
      for (let k = 0; k < spec.squads; k++) {
        if (used + type.pop > cap) {
          w.reserve[side][type.id] = (w.reserve[side][type.id] ?? 0) + 1;
          w.roster[side][type.id] = (w.roster[side][type.id] ?? 0) + type.squadSize;
          continue;
        }
        used += type.pop;
        const p = nearestOpen(m, {
          x: spawn.x - fwd * Math.floor(i / 5) * 9 + (w.rand() - 0.5) * (o.jitter ?? 3),
          y: spawn.y + ((i % 5) - 2) * 14 + (w.rand() - 0.5) * (o.jitter ?? 3),
        });
        addSquad(w, side, type, p);
        i++;
      }
    }
    for (const spec of o.reserves?.[side] ?? []) { // waiting in reserve from the start (public, like the army)
      const type = UNIT_BY_ID.get(spec.type);
      if (!type) throw new Error(`unknown unit type ${spec.type}`);
      w.reserve[side][type.id] = (w.reserve[side][type.id] ?? 0) + spec.squads;
      w.roster[side][type.id] = (w.roster[side][type.id] ?? 0) + type.squadSize * spec.squads;
    }
  }
  for (const b of m.buildings) { // after the armies, so their ids stay as they were on maps without buildings
    const u = addBuilding(w, b.side, b.type, b);
    if (b.type === 'hq') w.hq[b.side] = u.id;
    if (b.type === 'generator') w.gens[b.side].push(u.id);
  }
  for (const p of w.pads) if (p.turret) p.gun = addBuilding(w, p.side!, p.turret, p).id;
  for (const u of [...w.units]) if (u.type.garrison) { // out from the start, as in EaW
    for (let k = 0; k < u.type.garrison.n; k++) sendGarrison(w, u);
    if (u.type.garrison.reserve !== undefined) w.garrisonLeft.set(u.id, u.type.garrison.reserve);
  }
  updateFog(w);
  return w;
}

/** Sandbox: drop a squad anywhere, free. Trust boundary (comes from a client): validated, clamped to open ground. */
export function spawnSquad(w: World, side: Side, typeId: string, x: number, y: number): boolean {
  const type = UNIT_BY_ID.get(typeId);
  if (!w.sandbox || (side !== 0 && side !== 1) || !type || type.role === 'building' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  addSquad(w, side, type, nearestOpen(w.map, { x, y }), false);
  return true;
}

function addSquad(w: World, side: Side, type: UnitType, p: Vec, starting = true, from = -1): void {
  const s: Squad = {
    id: w.squads.length, side, type, units: [], order: { kind: 'none', x: p.x, y: p.y, target: -1 },
    stance: 'aggressive', anchorX: p.x, anchorY: p.y, state: 'idle', engage: -1,
    cx: p.x, cy: p.y, hpFrac: 1, alive: true, groupSpeed: Infinity, deploy: 'mobile', deployT: 0, abilityT: 0, dashT: 0, cover: -1, xp: 0, level: 0, from,
  };
  for (let i = 0; i < type.squadSize; i++) {
    const { x: slotX, y: slotY } = slotOf(type, i, side);
    const at = nearestOpen(w.map, { x: p.x + slotX, y: p.y + slotY }); // never spawn inside rock
    const u: Unit = {
      id: w.units.length, type, side, squad: s.id, x: at.x, y: at.y, facing: side === 0 ? 0 : Math.PI,
      hp: type.hp, cooldown: 0, windup: 0, target: -1, aim: side === 0 ? 0 : Math.PI, down: 0, cooldown2: 0, burst: 0, target2: -1, slotX, slotY, vx: 0, vy: 0, speed: 0, alive: true,
    };
    w.units.push(u);
    s.units.push(u);
  }
  w.squads.push(s);
  if (starting) w.roster[side][type.id] = (w.roster[side][type.id] ?? 0) + type.squadSize; // reinforcements aren't public
}

/** Mop-up: a side down to under LAST_STAND of all its squads, with nothing left to bring down, is exposed: the enemy knows
 * where it is (bots: in their view; players: map pings) but still has to see it to shoot. Two leftover artillery squads walked
 * past each other in the fog and the match never ended (~1 % of open-map matches). It used to light up the enemy's fog, so
 * a player saw (and shot) units through it. */
export function exposed(w: World, sd: Side): boolean {
  const all = w.squads.filter((s) => s.side === sd && s.type.role !== 'building'), left = all.filter((s) => s.alive).length;
  return !w.sandbox && left < all.length * LAST_STAND && !canDeploy(w, sd);
}

/** Can a side see this unit? For a spot on the ground, use visible. */
export function sees(w: World, side: Side, u: { type: UnitType; x: number; y: number }): boolean {
  return (u.type.cls === 'air' ? w.sky : w.fog)[side][cellIndex(w.map, u.x, u.y)] === 1;
}
/** Nothing in the way of a straight shot: rock stops it, except to or from aircraft. Artillery lobs over anything. */
function lineOfFire(w: World, t: UnitType, from: Vec, e: Unit): boolean {
  return t.cls === 'air' || e.type.cls === 'air' || t.role === 'artillery' || sightLine(w.map, cellIndex(w.map, from.x, from.y), cellIndex(w.map, e.x, e.y));
}
export function visible(w: World, side: Side, x: number, y: number): boolean {
  return w.fog[side][cellIndex(w.map, x, y)] === 1;
}

// ---------- commands (trust boundary: may come from network clients) ----------

function applyCommand(w: World, c: Command): void {
  if (c.side !== 0 && c.side !== 1) return;
  if (c.kind === 'land') { land(w, c); return; }
  if (c.kind === 'drop') { drop(w, c); return; }
  if (c.kind === 'build') { build(w, c); return; }
  if (!Array.isArray(c.squads)) return;
  let ss = [...new Set(c.squads)]
    .filter((id) => Number.isInteger(id))
    .map((id) => w.squads[id])
    .filter((s) => s && s.alive && s.side === c.side && s.type.role !== 'building'); // buildings take no orders
  if (!ss.length) return;
  w.commandLog.push(c);

  if (c.kind === 'deploy') {
    for (const s of ss) {
      if (!s.type.deployTime) continue;
      if (c.deploy !== false && s.deploy === 'mobile') { // lock down where it stands
        s.deploy = 'deploying'; s.deployT = s.type.deployTime;
        s.order = { kind: 'hold', x: s.cx, y: s.cy, target: -1 }; s.anchorX = s.cx; s.anchorY = s.cy;
      } else if (c.deploy === false && (s.deploy === 'deployed' || s.deploy === 'deploying')) {
        s.deploy = 'packing'; s.deployT = s.type.deployTime;
      }
    }
    return;
  }
  if (c.kind === 'stance') {
    if (c.stance && STANCES.includes(c.stance)) for (const s of ss) s.stance = c.stance;
    return;
  }
  if (c.kind === 'leave') { // out of cover: stands where it is, free to take orders again
    for (const s of ss) if (s.cover >= 0) setCover(s, -1);
    return;
  }
  if (c.kind === 'ability') ss = ss.filter((s) => s.cover < 0 || Math.hypot(c.x! - s.cx, c.y! - s.cy) <= (s.type.ability?.range ?? 0));
  else ss = ss.filter((s) => s.cover < 0); // in cover it stays put until told to leave, so no stray order pulls it out
  if (!ss.length) return;
  if (c.kind === 'garrison') { // the nearest infantry squad goes in, the others stay where they are
    const i = w.map.cover.findIndex((p) => Math.hypot(p.x - c.x!, p.y - c.y!) <= COVER.r + 2);
    ss = ss.filter((s) => s.type.cls === 'infantry');
    if (i < 0 || !ss.length || w.squads.some((s) => s.alive && s.side === c.side && s.cover === i)) return;
    const p = w.map.cover[i], far = (s: Squad) => Math.hypot(s.cx - p.x, s.cy - p.y), s = ss.reduce((a, b) => (far(b) < far(a) ? b : a));
    s.order = { kind: 'garrison', x: p.x, y: p.y, target: i };
    s.groupSpeed = Infinity;
    return;
  }
  if (c.kind === 'hold') {
    for (const s of ss) { s.order = { kind: 'hold', x: s.cx, y: s.cy, target: -1 }; s.anchorX = s.cx; s.anchorY = s.cy; }
    return;
  }
  if (c.kind === 'attack') {
    const t = Number.isInteger(c.target) ? w.squads[c.target!] : undefined;
    if (!t || !t.alive || t.side === c.side) return;
    for (const s of ss) s.order = { kind: 'attack', x: t.cx, y: t.cy, target: t.id };
    return;
  }
  if (c.kind === 'ability') {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return;
    const p = nearestOpen(w.map, { x: c.x!, y: c.y! });
    for (const s of ss) {
      if (!s.type.ability || s.abilityT > 0) continue;
      // in reach: use it and carry on with the order in hand; else go there first
      if (!useAbility(w, s, p)) { s.order = { kind: 'ability', x: p.x, y: p.y, target: -1 }; s.groupSpeed = Infinity; }
    }
    return;
  }
  if (c.kind !== 'move' && c.kind !== 'attackMove' && c.kind !== 'retreat') return;
  let x = c.x, y = c.y;
  if (c.kind === 'retreat' && (x === undefined || y === undefined)) ({ x, y } = w.map.spawns[c.side]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const groupSpeed = c.kind === 'retreat' || ss.length === 1 ? Infinity : Math.min(...ss.map((s) => s.type.speed));
  for (const [s, p] of formation(w, ss, { x: x!, y: y! })) {
    s.order = { kind: c.kind, x: p.x, y: p.y, target: -1 };
    s.groupSpeed = groupSpeed;
  }
}

/** A man's place in the squad's block, relative to its centre. */
function slotOf(type: UnitType, i: number, side: Side): Vec {
  const per = Math.ceil(Math.sqrt(type.squadSize)), rows = Math.ceil(type.squadSize / per), sp = type.radius * 2 + 3;
  return { x: ((i % per) - (per - 1) / 2) * sp * (side === 0 ? 1 : -1), y: (Math.floor(i / per) - (rows - 1) / 2) * sp };
}

/** Puts a squad into a cover spot (or out, -1): its in-cover stats (Halo Wars' squad modes), and the men round the edge. */
function setCover(s: Squad, spot: number): void {
  s.cover = spot;
  s.type = (spot < 0 ? UNIT_BY_ID : COVERED).get(s.type.id)!;
  const men = s.units.filter((u) => u.alive);
  s.units.forEach((u, i) => {
    u.type = s.type;
    const a = (men.indexOf(u) / men.length) * 2 * Math.PI, r = COVER.r - 0.8;
    const p = spot < 0 ? slotOf(s.type, i, s.side) : { x: Math.cos(a) * r * (s.side === 0 ? 1 : -1), y: Math.sin(a) * r };
    u.slotX = p.x; u.slotY = p.y;
  });
}

/** A squad ordered into a cover spot goes in once it is there. */
function updateCover(w: World, s: Squad): void {
  if (s.order.kind !== 'garrison') return;
  const i = s.order.target, c = w.map.cover[i];
  if (Math.hypot(c.x - s.cx, c.y - s.cy) > COVER.r) return;
  // an enemy on it: stand there and fight for it. Also keeps two sides arriving together from being settled by squad id
  let contested = false;
  w.hash.query(c.x, c.y, COVER.r, (e) => { if (e.alive && e.side !== s.side && e.type.cls !== 'air') contested = true; });
  if (contested) return;
  if (!w.squads.some((o) => o.alive && o.cover === i)) setCover(s, i); // else another squad of ours was first
  s.order = { kind: 'none', x: c.x, y: c.y, target: -1 };
  s.anchorX = c.x; s.anchorY = c.y;
}

/** Uses a squad's ability on a spot. False if that is out of reach, or nobody is on his feet to do it. */
function useAbility(w: World, s: Squad, at: Vec): boolean {
  const ab = s.type.ability!, up = s.units.filter((u) => u.alive && u.down <= 0);
  if (!up.length || Math.hypot(at.x - s.cx, at.y - s.cy) > ab.range) return false;
  if (ab.shot?.n === 1 && !sightLine(w.map, cellIndex(w.map, s.cx, s.cy), cellIndex(w.map, at.x, at.y))) return false; // canister flies flat; grenades and barrages arc over rock
  s.abilityT = ab.cooldown;
  if (ab.dash) {
    const d = Math.hypot(at.x - s.cx, at.y - s.cy) || 1, k = 1 + ab.dash.past / d; // through them, not up to them
    const to = nearestOpen(w.map, { x: s.cx + (at.x - s.cx) * k, y: s.cy + (at.y - s.cy) * k });
    s.dashT = ab.dash.s;
    s.order = { kind: 'move', x: to.x, y: to.y, target: -1 };
    s.groupSpeed = Infinity;
    return true;
  }
  const shot = ab.shot!, n = s.type.squadSize > 1 ? Math.min(shot.n, up.length) : shot.n, roll = w.luck[s.side];
  for (let i = 0; i < n; i++) {
    const u = up[i % up.length], a = roll() * 2 * Math.PI, d = Math.sqrt(roll()) * shot.scatter;
    const tx = at.x + Math.cos(a) * d * (s.side === 0 ? 1 : -1), ty = at.y + Math.sin(a) * d;
    if (s.type.turret) u.aim = Math.atan2(ty - u.y, tx - u.x);
    w.projectiles.push({ x: u.x, y: u.y, tx, ty, side: s.side, squad: s.id, type: s.type, ability: ab, d0: Math.hypot(tx - u.x, ty - u.y) });
    w.shots.push({ x1: u.x, y1: u.y, x2: tx, y2: ty, side: s.side, fx: 1, r: shot.splash, id: u.id });
  }
  return true;
}

/** Field population in use: squads alive, plus landings and drop ships under way (their cap is reserved at the order). */
export function popUsed(w: World, side: Side): number {
  let n = 0;
  for (const s of w.squads) if (s.alive && s.side === side && s.from < 0) n += s.type.pop; // a building's garrison is free
  for (const l of w.landings) if (l.side === side) for (const id of l.typeIds) n += UNIT_BY_ID.get(id)!.pop;
  for (const sh of w.ships) if (sh.side === side && !sh.back) for (const id of sh.cargo) n += UNIT_BY_ID.get(id)!.pop;
  return n;
}

/** A landing point must be inside a zone the side owns, with no enemy unit within REINFORCE_CLEAR_R. */
export function landable(w: World, side: Side, x: number, y: number): boolean {
  return w.zones.some((z) => z.owner === side && Math.hypot(x - z.x, y - z.y) <= z.r)
    && !w.units.some((u) => u.alive && u.side !== side && Math.hypot(u.x - x, u.y - y) < REINFORCE_CLEAR_R);
}

/** Bring a reserve squad down at (x, y): no flight, LAND_S to land (ground units by a ship that appears over the zone). */
function land(w: World, c: Command): void {
  const type = typeof c.typeId === 'string' ? UNIT_BY_ID.get(c.typeId) : undefined;
  if (!type || !((w.reserve[c.side][type.id] ?? 0) > 0) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return;
  if (!landable(w, c.side, c.x!, c.y!) || popUsed(w, c.side) + type.pop > popCap(w.zones, c.side)) return;
  w.reserve[c.side][type.id]--;
  w.commandLog.push(c);
  const p = nearestOpen(w.map, { x: c.x!, y: c.y! });
  w.landings.push({ side: c.side, x: p.x, y: p.y, typeIds: [type.id], t: LAND_S * TICK_HZ, ship: type.cls !== 'air' });
}

/** Send one drop ship from orbit with up to DROP_CAP population of ground squads; it crosses the map from our edge. */
function drop(w: World, c: Command): void {
  const o = w.orbit[c.side];
  if (o.ships < 1 || !Array.isArray(c.cargo) || !c.cargo.length || c.cargo.length > DROP_CAP) return;
  const need: Record<string, number> = {};
  let pop = 0;
  for (const id of c.cargo) {
    const t = typeof id === 'string' ? UNIT_BY_ID.get(id) : undefined;
    if (!t || t.cls === 'air') return; // drop ships carry ground units only; air in orbit can't come down
    need[id] = (need[id] ?? 0) + 1;
    pop += t.pop;
  }
  if (pop > DROP_CAP || Object.entries(need).some(([id, n]) => (o.units[id] ?? 0) < n)) return;
  if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !landable(w, c.side, c.x!, c.y!)) return;
  if (popUsed(w, c.side) + pop > popCap(w.zones, c.side)) return;
  o.ships--;
  for (const [id, n] of Object.entries(need)) o.units[id] -= n;
  w.commandLog.push(c);
  const from = dropEntry(w.map, c.side), to = nearestOpen(w.map, { x: c.x!, y: c.y! });
  w.ships.push({ id: w.tick * 2 + c.side, side: c.side, x: from.x, y: from.y, tx: to.x, ty: to.y, cargo: [...c.cargo], hp: DROP_SHIP.hp, dmg: 0, back: false });
}

/** Orbit arrivals, drop ships in flight, and landings that finish this tick. */
function updateDeployment(w: World): void {
  for (const a of w.arrivals) if (Math.round(a.at * TICK_HZ) === w.tick) {
    for (const [sd, o] of w.orbit.entries()) {
      if (a.side !== undefined && a.side !== sd) continue;
      o.ships += a.ships;
      for (const [id, n] of Object.entries(a.units)) o.units[id] = (o.units[id] ?? 0) + n;
    }
  }
  const len = DROP_SHIP.speed * DT;
  w.ships = w.ships.filter((sh) => {
    const d = Math.hypot(sh.tx - sh.x, sh.ty - sh.y);
    if (d > len) { sh.x += ((sh.tx - sh.x) / d) * len; sh.y += ((sh.ty - sh.y) / d) * len; return true; }
    sh.x = sh.tx; sh.y = sh.ty;
    if (sh.back) { // home: the ship and its cargo are back in orbit, unused
      w.orbit[sh.side].ships++;
      for (const id of sh.cargo) w.orbit[sh.side].units[id] = (w.orbit[sh.side].units[id] ?? 0) + 1;
      return false;
    }
    if (landable(w, sh.side, sh.x, sh.y)) { w.landings.push({ side: sh.side, x: sh.x, y: sh.y, typeIds: sh.cargo, t: LAND_S * TICK_HZ, ship: true }); return false; }
    sh.back = true; // its zone was lost or contested on the way: turn back (its cap is released now)
    const e = dropEntry(w.map, sh.side);
    sh.tx = e.x; sh.ty = e.y;
    return true;
  });
  w.landings = w.landings.filter((l) => {
    if (--l.t > 0) return true;
    l.typeIds.forEach((id, k) => {
      // spread the squads round the point so they don't stack (mirrored for side 1)
      const a = k * 2.399, r = k ? 6 : 0;
      addSquad(w, l.side, UNIT_BY_ID.get(id)!, nearestOpen(w.map, { x: l.x + Math.cos(a) * r * (l.side === 0 ? 1 : -1), y: l.y + Math.sin(a) * r }), false);
    });
    return false;
  });
}

const RANK_GROUP = ['front', 'mid', 'back'];
const RANK_GROUP_OF: Record<string, number> = { antiAir: 1, artillery: 2 };
const RANK_WIDTH = 6;
const SHORT_MOVE = 20; // m
const LOOK_AHEAD = 12; // flow-field cells a unit looks ahead to cut corners

/** Spreads a group of squads into ranks behind a point: line units in front, AA in the middle, artillery at the back. */
function formation(w: World, ss: Squad[], to: Vec): [Squad, Vec][] {
  if (ss.length === 1) return [[ss[0], nearestOpen(w.map, to)]];
  // a slot across a wall from the target (e.g. in the next lane) is not part of this formation: put that squad at
  // the target instead. Without this a 72 m formation straddled lanes and a walking "gathered" check looped forever
  const centre = nearestOpen(w.map, to), field = distanceField(w.map, cellIndex(w.map, centre.x, centre.y)).dist;
  const reachable = (p: Vec) => {
    const d = field[cellIndex(w.map, p.x, p.y)];
    return d !== 0x7fffffff && (d / 10) * w.map.cell <= 1.5 * Math.hypot(p.x - centre.x, p.y - centre.y) + w.map.cell; // 2x let a slot into the next lane: never "gathered", both armies waited forever
  };
  let gx = 0, gy = 0;
  for (const s of ss) { gx += s.cx; gy += s.cy; }
  gx /= ss.length; gy /= ss.length;
  let dx = to.x - gx, dy = to.y - gy;
  const d = Math.hypot(dx, dy);
  // a short move keeps the ranks facing the enemy's side: the line centre -> target points anywhere when they nearly
  // coincide, so every regroup spun the formation and squads swapped ends
  if (d < SHORT_MOVE) { dx = ss[0].side === 0 ? 1 : -1; dy = 0; } else { dx /= d; dy /= d; }
  // lateral axis always points to +y so both sides' line-ups mirror like the map does (else marines face hornets)
  let px = -dy, py = dx;
  if (py < 0 || (py === 0 && px < 0)) { px = -px; py = -py; }
  const sorted = [...ss].sort((a, b) => a.id - b.id);
  const out: [Squad, Vec][] = [];
  let off = 0; // ranks stack backwards from the target point, RANK_WIDTH squads per rank
  for (let g = 0; g < RANK_GROUP.length; g++) {
    const group = sorted.filter((s) => (RANK_GROUP_OF[s.type.role] ?? 0) === g);
    for (let i = 0; i < group.length; i++) {
      const rankLen = Math.min(RANK_WIDTH, group.length - Math.floor(i / RANK_WIDTH) * RANK_WIDTH);
      if (i > 0 && i % RANK_WIDTH === 0) off -= 10;
      const lat = ((i % RANK_WIDTH) - (rankLen - 1) / 2) * 12;
      const slot = nearestOpen(w.map, { x: to.x + dx * off + px * lat, y: to.y + dy * off + py * lat });
      out.push([group[i], reachable(slot) ? slot : centre]);
    }
    if (group.length) off -= 10;
  }
  return out;
}

// ---------- step ----------

export function step(w: World, cmds: Command[] = []): void {
  if (w.winner !== null) return;
  for (const c of cmds) w.pending.push({ ...c, atTick: c.atTick ?? w.tick });
  const due = w.pending.filter((c) => c.atTick! <= w.tick);
  w.pending = w.pending.filter((c) => c.atTick! > w.tick);
  for (const c of due) applyCommand(w, c);

  w.shots = [];
  w.hits = [];
  updateDeployment(w);
  updateGarrisons(w);
  w.hash.rebuild(w.units);
  updateSquads(w);

  // phased so no unit sees another's same-tick move: everyone aims/fires and picks a velocity from one snapshot, then all move
  const dmg = new Float64Array(w.units.length);
  for (const u of w.units) if (u.alive) updateUnit(w, u, w.squads[u.squad], dmg);
  runOver(w, dmg);
  moveAll(w);
  updateProjectiles(w, dmg);

  // damage resolves simultaneously
  let total = 0;
  for (const [sq, id, hit] of w.hits) { // experience: each attacker's share of the health really lost
    const e = w.units[id];
    if (w.squads[sq].type.role === 'building') continue; // turrets and buildings never become veterans
    w.squads[sq].xp += (hit * Math.min(1, e.hp / dmg[id]) * e.type.cost) / e.type.hp;
  }
  for (const s of w.squads) while (s.alive && s.level < 3 && s.xp >= VET.at[s.level + 1] * s.type.cost * s.type.squadSize) s.level++;
  for (const u of w.units) {
    if (!u.alive || dmg[u.id] <= 0) continue;
    const d = Math.min(u.hp, dmg[u.id]);
    u.hp -= d;
    w.damageDealt[1 - u.side] += d;
    w.takenBy[u.side][u.type.id] = (w.takenBy[u.side][u.type.id] ?? 0) + d;
    total += d;
    if (u.hp <= 0) {
      u.alive = false;
      w.shots.push({ x1: u.x, y1: u.y, x2: u.x, y2: u.y, side: u.side, fx: 3, r: u.type.radius, id: u.id });
      const killer = (1 - u.side) as Side; // kill feed: no friendly fire, so every death is the other side's kill
      w.kills[killer][u.type.id] = (w.kills[killer][u.type.id] ?? 0) + 1;
    }
  }
  w.ships = w.ships.filter((sh) => {
    if (sh.dmg <= 0) return true;
    total += Math.min(sh.hp, sh.dmg);
    sh.hp -= sh.dmg; sh.dmg = 0;
    if (sh.hp > 0) return true;
    w.shipsLost[sh.side]++; // shot down: the ship and its cargo are gone
    w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s side ${sh.side} drop ship shot down (${sh.cargo.join(', ')})`);
    w.shots.push({ x1: sh.x, y1: sh.y, x2: sh.x, y2: sh.y, side: sh.side, fx: 2, r: 4 });
    return false;
  });
  const captured = updateZones(w);
  for (const z of w.zones) if (z.owner >= 0) w.zoneTicks[z.owner as Side]++;
  updateFog(w);
  watchdog(w, total + (captured ? 1 : 0)); // a zone changing hands is progress too

  // a side with a headquarters is out when it falls. Any other side is out with nothing on the field (or coming down) and
  // nothing it can still bring down: no zone to land at, or no reserve and no drop ship with ground cargo in orbit
  const alive = [0, 0];
  for (const u of w.units) if (u.alive && u.type.role !== 'building') alive[u.side]++;
  for (const x of [...w.landings, ...w.ships]) alive[x.side]++;
  const out = ([0, 1] as Side[]).map((sd) => (w.hq[sd] >= 0 ? !w.units[w.hq[sd]].alive : !alive[sd] && !canDeploy(w, sd)));
  // spent: nothing on the field, nothing to bring down and no garrison left to come out. Two spent sides can't change
  // anything any more (two headquarters standing, nobody to attack them): judge now as at the time limit
  const spent = ([0, 1] as Side[]).map((sd) => !alive[sd] && !canDeploy(w, sd)
    && !w.units.some((u) => u.alive && u.side === sd && u.type.garrison && w.garrisonLeft.get(u.id) !== 0));
  if (!w.sandbox && (out[0] || out[1])) w.winner = out[0] && out[1] ? -1 : out[0] ? 1 : 0;
  else if (!w.sandbox && (w.hq[0] >= 0 || w.hq[1] >= 0) && (w.tick + 1 >= TIME_LIMIT * TICK_HZ || (spent[0] && spent[1]))) {
    // time's up (EaW): more zones wins; a tie goes to the side with a headquarters. Both have one (skirmish): longer
    // zone-holding wins, then more damage dealt, a draw only if both are even
    const held = ([0, 1] as Side[]).map((sd) => w.zones.filter((z) => z.owner === sd).length);
    const by = (a: [number, number]) => (a[0] !== a[1] ? (a[0] > a[1] ? 0 : 1) : -1);
    const both = w.hq[0] >= 0 && w.hq[1] >= 0;
    const tie = held[0] === held[1] && both ? (by(w.zoneTicks) >= 0 ? 'zone time' : 'damage') : '';
    w.winner = held[0] !== held[1] ? (held[0] > held[1] ? 0 : 1) : !both ? (w.hq[0] >= 0 ? 0 : 1)
      : by(w.zoneTicks) >= 0 ? by(w.zoneTicks) as Side : by([Math.round(w.damageDealt[0]), Math.round(w.damageDealt[1])]);
    w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s ${spent[0] && spent[1] ? 'both sides spent' : 'time limit'}: zones ${held[0]}-${held[1]}${tie && w.winner >= 0 ? ` (tie-break: ${tie})` : ''}, ${w.winner < 0 ? 'draw' : `side ${w.winner} wins`}`);
  }
  w.tick++;
}

function addBuilding(w: World, side: Side, typeId: string, p: Vec): Unit {
  addSquad(w, side, UNIT_BY_ID.get(typeId)!, p, false);
  const u = w.units[w.units.length - 1];
  u.x = p.x; u.y = p.y; // addSquad moved it off its own (blocked) ground
  return u;
}

/** A turret fires only with power: one of its side's generators standing (a side that started without one needs none), and,
 * on a pad, the pad held by its side (an emplacement being captured goes quiet once the pad turns neutral). */
function powered(w: World, u: Unit): boolean {
  if (u.type.role !== 'building') return true;
  const g = w.gens[u.side];
  if (g.length && !g.some((id) => w.units[id].alive)) return false;
  const pad = w.pads.find((p) => p.gun === u.id);
  return !pad || pad.owner === u.side;
}

/** Build a turret on a pad the side holds, or switch the one there to another kind: paid from the battle's budget, up in PAD.buildS. */
function build(w: World, c: Command): void {
  const p = Number.isInteger(c.target) ? w.pads[c.target!] : undefined, type = c.typeId;
  if (!p || p.kind || p.capturable || p.owner !== c.side || p.build || p.wait > 0 || typeof type !== 'string' || !TURRETS.includes(type)) return;
  const gun = p.gun >= 0 && w.units[p.gun].alive ? w.units[p.gun] : null;
  if (gun && (gun.side !== c.side || gun.type.id === type)) return;
  const cost = gun ? PAD.change : PAD.cost;
  if (w.budget[c.side] < cost) return;
  w.budget[c.side] -= cost;
  p.build = { side: c.side, type, t: PAD.buildS * TICK_HZ };
  w.commandLog.push(c);
}

/** A building short of its garrison sends a new squad every `every` s while it stands. */
function updateGarrisons(w: World): void {
  for (const u of w.units) {
    const g = u.type.garrison;
    if (!g || !u.alive || w.garrisonLeft.get(u.id) === 0) continue;
    const out = w.squads.filter((s) => s.alive && s.from === u.id).length, t = out < g.n ? (w.garrisonT.get(u.id) ?? 0) + DT : 0;
    if (t < g.every) { w.garrisonT.set(u.id, t); continue; }
    sendGarrison(w, u);
    w.garrisonT.set(u.id, 0);
    const left = w.garrisonLeft.get(u.id);
    if (left !== undefined) w.garrisonLeft.set(u.id, left - 1);
  }
}

/** One garrison squad out of its building's door: the side facing the enemy's spawn. */
function sendGarrison(w: World, b: Unit): void {
  const e = w.map.spawns[1 - b.side], d = Math.hypot(e.x - b.x, e.y - b.y) || 1, r = b.type.radius + 6;
  addSquad(w, b.side, UNIT_BY_ID.get(b.type.garrison!.type)!, nearestOpen(w.map, { x: b.x + ((e.x - b.x) / d) * r, y: b.y + ((e.y - b.y) / d) * r }), false, b.id);
}

/** Can this side still bring anything down: a zone to land at, and a reserve or a drop ship with ground cargo. */
function canDeploy(w: World, sd: Side): boolean {
  return w.zones.some((z) => z.owner === sd) && (Object.values(w.reserve[sd]).some((n) => n > 0)
    || (w.orbit[sd].ships > 0 && Object.entries(w.orbit[sd].units).some(([id, n]) => n > 0 && UNIT_BY_ID.get(id)!.cls !== 'air')));
}

function updateSquads(w: World): void {
  // two passes: every squad's centre is current before any order reads another squad's (one pass let side 0 read stale ones)
  const alive = new Map<Squad, number>();
  for (const s of w.squads) {
    if (!s.alive) continue;
    let n = 0, sx = 0, sy = 0, hp = 0;
    for (const u of s.units) if (u.alive) { n++; sx += u.x; sy += u.y; hp += u.hp; }
    if (!n) { s.alive = false; continue; }
    s.cx = sx / n; s.cy = sy / n;
    s.hpFrac = hp / (s.type.hp * s.units.length);
    alive.set(s, n);
  }
  for (const [s, n] of alive) {
    // lockdown: any order to move packs up first; timers run
    if (s.type.deployTime) {
      const k0 = s.order.kind;
      if ((s.deploy === 'deployed' || s.deploy === 'deploying') && (k0 === 'move' || k0 === 'attackMove' || k0 === 'retreat')) { s.deploy = 'packing'; s.deployT = s.type.deployTime; }
      if (s.deploy === 'deploying' || s.deploy === 'packing') {
        s.deployT -= DT;
        if (s.deployT <= 0) s.deploy = s.deploy === 'deploying' ? 'deployed' : 'mobile';
      }
    }
    s.abilityT = Math.max(0, s.abilityT - DT);
    s.dashT = Math.max(0, s.dashT - DT);
    const o = s.order;

    if (o.kind === 'ability' && useAbility(w, s, o) && s.order === o) { // thrown: it stays where it threw from
      s.order = { kind: 'none', x: s.cx, y: s.cy, target: -1 }; s.anchorX = s.cx; s.anchorY = s.cy;
    }
    if ((o.kind === 'move' || o.kind === 'attackMove' || o.kind === 'retreat') && Math.hypot(s.cx - o.x, s.cy - o.y) < 3 + n * 0.8) {
      s.anchorX = o.x; s.anchorY = o.y;
      s.order = { kind: 'none', x: o.x, y: o.y, target: -1 };
    }
    if (o.kind === 'attack') {
      const t = w.squads[o.target];
      if (!t.alive) { s.order = { kind: 'none', x: s.cx, y: s.cy, target: -1 }; s.anchorX = s.cx; s.anchorY = s.cy; } // its new post
      else if (sees(w, s.side, { type: t.type, x: t.cx, y: t.cy })) { o.x = t.cx; o.y = t.cy; }
    }

    updateCover(w, s);
    const chased = w.units[s.engage];
    s.engage = -1;
    const k = s.order.kind;
    // squads that must deploy to fire don't chase anything while mobile (they'd walk into the enemy unable to shoot)
    const armed = !s.type.deployTime || s.deploy === 'deployed';
    if (armed && s.cover < 0 && s.stance !== 'holdFire' && (k === 'attackMove' || k === 'attack' || (k === 'none' && s.stance === 'aggressive'))) {
      let best = Infinity;
      // an idle squad fights only what it can reach without leaving its leash. Orders have none: the player sent them
      const ok = (e: Unit) => e.side !== s.side && canHit(s.type, e.type) && sees(w, s.side, e)
        && (k !== 'none' || Math.hypot(e.x - s.anchorX, e.y - s.anchorY) <= s.type.leash + s.type.range);
      w.hash.query(s.cx, s.cy, s.type.range + s.type.aggro, (e, d2) => {
        if (!ok(e)) return;
        if (k === 'attack' ? e.squad !== s.order.target : !lineOfFire(w, s.type, { x: s.cx, y: s.cy }, e)) return; // unordered, nobody runs round a wall at what a friend sees
        if (d2 < best) { best = d2; s.engage = e.id; }
      });
      // aggro is for noticing; once in a fight it keeps after a runner up to its leash
      if (s.engage < 0 && k === 'none' && chased?.alive && ok(chased)) s.engage = chased.id;
    }
    s.state = k === 'retreat' ? 'retreating' : s.engage >= 0 ? 'engaging' : k === 'none' || k === 'hold' ? 'idle' : 'moving';

  }
}

function updateUnit(w: World, u: Unit, s: Squad, dmg: Float64Array): void {
  const t = u.type, o = s.order;
  // a hair of slack: 0.3 - 6 x 0.05 isn't 0 in floats, and a 0.3 s gun fired every 0.35 s (14 % of its damage lost)
  u.cooldown = u.cooldown - DT < 1e-6 ? 0 : u.cooldown - DT;
  u.cooldown2 = u.cooldown2 - DT < 1e-6 ? 0 : u.cooldown2 - DT;
  if (u.down > 0) { // run over: slides to a stop, then gets up
    u.down = Math.max(0, u.down - DT);
    u.vx *= 0.85; u.vy *= 0.85;
    u.target = -1; u.windup = 0;
    return;
  }
  const locked = t.deployTime > 0 && s.deploy !== 'mobile'; // deployed, deploying or packing: can't move
  const armed = !t.deployTime || s.deploy === 'deployed'; // must be deployed to fire
  const fireAllowed = armed && powered(w, u) && s.stance !== 'holdFire' && ((o.kind !== 'retreat' && o.kind !== 'move' && o.kind !== 'ability') || t.fireOnMove);
  // mobile artillery can't fire but still backs off from enemies inside its minimum range: without that it walked into
  // them, never had a target far enough to deploy for, and two of them stood on each other forever (open seed 23)
  const backOff = !fireAllowed && t.minRange > 0 && !locked && s.stance !== 'holdFire' && (o.kind === 'attack' || o.kind === 'attackMove' || o.kind === 'none');
  const picked = fireAllowed || backOff ? pickTarget(w, u, s) : NO_TARGET;
  const target = fireAllowed ? picked.target : null, tooClose = picked.tooClose;
  u.target = target ? target.id : -1;

  let moved = false;
  if (locked) {
    integrate(w, u, 0, 0); // can't move, can't kite, can't back off from its minimum range
  } else if (o.kind === 'move' || o.kind === 'retreat' || o.kind === 'ability' || o.kind === 'garrison') {
    moved = steer(w, u, s, o.x + u.slotX, o.y + u.slotY, o.x, o.y, s.groupSpeed);
  } else if (o.kind === 'hold') {
    separate(w, u);
  } else if (s.cover >= 0) { // to his place at the edge (first of all, or a squad under fire never spreads out), then facing out
    const gx = s.anchorX + u.slotX, gy = s.anchorY + u.slotY;
    if (Math.hypot(gx - u.x, gy - u.y) > (target ? 1 : 0.6)) moved = steer(w, u, s, gx, gy, gx, gy);
    else { separate(w, u); if (!target) u.facing = Math.atan2(u.slotY, u.slotX); }
  } else if (tooClose) {
    moved = flee(w, u, tooClose);
  } else if (target) {
    // no automatic kiting: it turned any range edge into a perfect counter (scorpions kept marines at 26 m and took 0
    // damage) and was free micro the sim did for everyone. A player can still kite by hand
    separate(w, u);
  } else if (s.engage >= 0) {
    const e = w.units[s.engage];
    moved = steer(w, u, s, e.x, e.y, e.x, e.y);
  } else if (o.kind === 'attackMove' || o.kind === 'attack') {
    moved = steer(w, u, s, o.x + u.slotX, o.y + u.slotY, o.x, o.y, s.groupSpeed);
  } else if (Math.hypot(s.anchorX + u.slotX - u.x, s.anchorY + u.slotY - u.y) > 2) {
    moved = steer(w, u, s, s.anchorX + u.slotX, s.anchorY + u.slotY, s.anchorX, s.anchorY);
  } else {
    separate(w, u);
  }

  const ship = t.role === 'antiAir' && fireAllowed ? w.ships.find((sh) => sh.side !== u.side && Math.hypot(sh.x - u.x, sh.y - u.y) <= t.range && sees(w, u.side, { type: DROP_SHIP, x: sh.x, y: sh.y })) : undefined;
  if (ship && !moved) { // anti-air takes a drop ship over anything else (only it can)
    u.windup += DT;
    if (aimAt(u, ship, moved) && u.windup >= t.windup && u.cooldown <= 0) {
      reload(u, t);
      const hit = shotDamage(t, DROP_SHIP) * VET.damage[s.level]; // no experience for ships: they cost nothing
      ship.dmg += hit;
      w.dealtBy[u.side][t.id] = (w.dealtBy[u.side][t.id] ?? 0) + hit;
      w.shots.push({ x1: u.x, y1: u.y, x2: ship.x, y2: ship.y, side: u.side, id: u.id });
    }
  } else if (target && (!moved || t.fireOnMove)) {
    u.windup += DT; // wind-up only resets when the unit moves
    if (aimAt(u, target, moved) && u.windup >= t.windup && u.cooldown <= 0) {
      reload(u, t);
      if (t.projectileSpeed > 0) {
        const at = aimPoint(w, u, target, moved);
        w.projectiles.push({ x: u.x, y: u.y, tx: at.x, ty: at.y, side: u.side, squad: u.squad, type: t, d0: Math.hypot(at.x - u.x, at.y - u.y) });
        w.shots.push({ x1: u.x, y1: u.y, x2: at.x, y2: at.y, side: u.side, fx: 1, r: t.splash, id: u.id });
      } else fireInstant(w, u, target, moved, dmg, false);
    }
  } else {
    u.windup = 0;
    if (t.turret) u.aim = turned(u.aim, u.facing, t.turret, u.side).angle; // nothing to shoot: the gun swings back to the front
  }
  if (t.coax) {
    // shortcut: the second gun has no angle of its own, it fires any way round; give it one if a model ever shows it
    const second = fireAllowed ? pickTarget(w, u, s, true).target : null;
    u.target2 = second ? second.id : -1;
    if (second && u.cooldown2 <= 0) { u.cooldown2 = t.coax.cooldown; fireInstant(w, u, second, moved, dmg, true); }
  }
  if (!t.turret) u.aim = u.facing;
}

/** After a shot: the next one of the burst `gap` s later, or the reload, timed from the burst's first shot (EaW). */
function reload(u: Unit, t: UnitType): void {
  const b = t.burst;
  if (!b) { u.cooldown = t.cooldown; return; }
  u.burst = u.burst > 0 ? u.burst - 1 : b.n - 1;
  u.cooldown = u.burst > 0 ? b.gap : t.cooldown - (b.n - 1) * b.gap;
}

/** Turns the gun (turret, or the hull of a unit standing still) towards a point. True once it is close enough to fire. */
function aimAt(u: Unit, at: Vec, moved: boolean): boolean {
  const t = u.type, angle = Math.atan2(at.y - u.y, at.x - u.x);
  let off: number;
  if (t.turret) { const r = turned(u.aim, angle, t.turret, u.side); u.aim = r.angle; off = r.left; }
  else if (!moved) off = turnTo(u, angle);
  else if (t.turn) off = Math.atan2(Math.sin(angle - u.facing), Math.cos(angle - u.facing));
  else off = 0;
  return Math.abs(off) <= ((moved ? AIM_TOL.moving : AIM_TOL.still) * Math.PI) / 180 + 1e-9;
}

/** Where a shot goes: the target, or on a miss a spot 2-5 m beside it. Rolls come from the side's own stream, so mirrored armies roll alike. */
function aimPoint(w: World, u: Unit, e: Unit, moving: boolean): Vec & { hit: boolean } {
  const chance = hitChance(u.type, Math.hypot(e.x - u.x, e.y - u.y), moving), roll = w.luck[u.side];
  if (chance >= 1 || roll() < chance) return { x: e.x, y: e.y, hit: true };
  const a = roll() * 2 * Math.PI, d = e.type.radius + 2 + roll() * 3;
  return { x: e.x + Math.cos(a) * d * (u.side === 0 ? 1 : -1), y: e.y + Math.sin(a) * d, hit: false };
}

function fireInstant(w: World, u: Unit, e: Unit, moving: boolean, dmg: Float64Array, coax: boolean): void {
  const at = aimPoint(w, u, e, moving);
  w.shots.push({ x1: u.x, y1: u.y, x2: at.x, y2: at.y, side: u.side, id: u.id });
  if (!at.hit) return;
  hurt(w, dmg, w.squads[u.squad], e, shotDamage(u.type, e.type, coax) / u.type.accuracy); // dps already counts the misses
}

/** All damage to units goes through here: veterans hit harder and take less. */
function hurt(w: World, dmg: Float64Array, by: Squad, e: Unit, base: number): void {
  const hit = (base * VET.damage[by.level]) / VET.armour[w.squads[e.squad].level];
  dmg[e.id] += hit;
  w.hits.push([by.id, e.id, hit]);
  w.dealtBy[by.side][by.type.id] = (w.dealtBy[by.side][by.type.id] ?? 0) + hit;
}

const NO_TARGET = { target: null, tooClose: null };

function pickTarget(w: World, u: Unit, s: Squad, coax = false): { target: Unit | null; tooClose: Unit | null } {
  const t = u.type, current = coax ? u.target2 : u.target, prefers = coax ? t.coax!.prefers : t.prefers;
  let target: Unit | null = null, tooClose: Unit | null = null, best = -Infinity, closest = Infinity;
  const focusSquad = s.order.kind === 'attack' ? s.order.target : s.engage >= 0 ? w.units[s.engage].squad : -1;
  w.hash.query(u.x, u.y, t.range + 5, (e, d2) => {
    if (e.side === u.side || !canHit(t, e.type) || !sees(w, u.side, e) || !lineOfFire(w, t, u, e)) return;
    const d = Math.sqrt(d2);
    if (d < t.minRange) { if (d < closest) { closest = d; tooClose = e; } return; }
    // hysteresis: a current target stays valid 2 m past range, or units flicker at the edge and never finish a wind-up
    if (d > t.range + e.type.radius + (e.id === current ? 2 : 0)) return;
    let score = mult(t, e.type) * 10 - d / t.range + (1 - e.hp / e.type.hp) * 2;
    if (e.id === current) score += 1.5;
    if (e.type.cls === prefers) score += 5; // outweighs the class multipliers: each gun goes for what it's for
    if (e.squad === focusSquad) score += s.order.kind === 'attack' ? 20 : 1;
    if (score > best) { best = score; target = e; }
  });
  return { target, tooClose };
}

/** Top speed right now: higher during a dash. */
const topSpeed = (u: Unit, s: Squad) => u.type.speed * (s.dashT > 0 ? u.type.ability!.dash!.speed : 1);

function steer(w: World, u: Unit, s: Squad, gx: number, gy: number, fx: number, fy: number, maxSpeed = Infinity): boolean {
  const m = w.map, t = u.type;
  const dx = gx - u.x, dy = gy - u.y, dist = Math.hypot(dx, dy);
  if (dist < 0.4) { separate(w, u); return false; }
  let vx = dx / dist, vy = dy / dist;
  const r = Math.min(t.radius, m.cell * 0.4);
  if (t.cls !== 'air' && Math.hypot(fx - u.x, fy - u.y) > m.cell * 2 && !clearLine(m, u.x, u.y, gx, gy, r)) {
    // something is in the way: follow the flow field, but steer at the furthest cell ahead on it that we can reach in a
    // straight line. The field only knows 8 directions, so following it cell by cell zig-zagged round every wall
    const field = w.flow.get(cellIndex(m, fx, fy));
    let cell = cellIndex(m, u.x, u.y);
    for (let i = 0; i < LOOK_AHEAD; i++) {
      cell = stepToward(m, field, cell);
      if (cell < 0) break;
      const c = cell % m.cols, x = (c + 0.5) * m.cell, y = ((cell - c) / m.cols + 0.5) * m.cell;
      if (i && !clearLine(m, u.x, u.y, x, y, r)) break; // the next cell itself is always reachable
      const d = Math.hypot(x - u.x, y - u.y);
      if (d > 0.1) { vx = (x - u.x) / d; vy = (y - u.y) / d; }
    }
  }
  // slow down into the goal: heavy units need their braking distance
  let speed = Math.min(topSpeed(u, s), maxSpeed) * Math.min(1, dist / 2);
  if (t.turn) speed = Math.min(speed, Math.sqrt(2 * t.accel * dist));
  // cohesion: units running ahead of their squad slow down
  const spread = 4 + s.units.length;
  if ((u.x - s.cx) ** 2 + (u.y - s.cy) ** 2 > spread * spread && dist < Math.hypot(gx - s.cx, gy - s.cy)) speed *= 0.5;
  integrate(w, u, vx * speed, vy * speed);
  return speed > 0.3;
}

function flee(w: World, u: Unit, from: Unit): boolean {
  const dx = u.x - from.x, dy = u.y - from.y, d = Math.hypot(dx, dy) || 1;
  integrate(w, u, (dx / d) * u.type.speed, (dy / d) * u.type.speed);
  return true;
}

function separate(w: World, u: Unit): void {
  integrate(w, u, 0, 0);
}

/** Turns towards an angle at the unit's turn rate (at once for types without one). Returns the angle still to go. */
function turnTo(u: Unit, angle: number): number {
  if (!u.type.turn) { u.facing = angle; return 0; }
  const r = turned(u.facing, angle, u.type.turn, u.side);
  u.facing = r.angle;
  return r.left;
}

/** One tick of turning from one angle towards another at a rate in deg/s. */
function turned(from: number, to: number, rate: number, side: Side): { angle: number; left: number } {
  let d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  if (Math.abs(d) > Math.PI - 1e-6) d = side === 0 ? Math.PI : -Math.PI; // about-turn: mirrored sides turn mirrored ways
  const max = ((rate * Math.PI) / 180) * DT, s = Math.min(max, Math.max(-max, d));
  return { angle: from + s, left: d - s };
}

/** Records the unit's desired velocity; moveAll applies it. */
function integrate(_w: World, u: Unit, vx: number, vy: number): void {
  u.vx = vx;
  u.vy = vy;
}

const ramming = (u: Unit) => u.type.ram > 0 && u.speed >= u.type.speed * RAM.minSpeed;
const runsOver = (u: Unit, e: Unit) => e.side !== u.side && e.type.cls === 'infantry' && !e.type.covered; // if u is ramming

/** Vehicles at speed hurt enemy infantry in their path and throw them aside (each man once until he is back up). */
function runOver(w: World, dmg: Float64Array): void {
  for (const u of w.units) {
    if (!u.alive || !ramming(u)) continue;
    const fx = Math.cos(u.facing), fy = Math.sin(u.facing);
    let hits = 0;
    w.hash.query(u.x, u.y, u.type.radius + 1.5, (e, d2) => {
      const dx = e.x - u.x, dy = e.y - u.y;
      if (e.down > 0 || !runsOver(u, e) || d2 > (u.type.radius + e.type.radius + 0.3) ** 2 || dx * fx + dy * fy < 0) return;
      const left = fx * dy - fy * dx, out = left !== 0 ? Math.sign(left) : u.side === 0 ? 1 : -1; // thrown to the side he stands on
      e.vx = (fx * 0.6 - fy * out * 0.8) * RAM.throwSpeed;
      e.vy = (fy * 0.6 + fx * out * 0.8) * RAM.throwSpeed;
      e.down = RAM.downS;
      hurt(w, dmg, w.squads[u.squad], e, u.type.ram);
      hits++;
    });
    if (w.squads[u.squad].dashT <= 0) u.speed *= RAM.slow ** hits;
  }
}

function moveAll(w: World): void {
  const m = w.map, next: [Unit, number, number, number, number][] = [];
  const ram = new Set(w.units.filter((u) => u.alive && ramming(u))); // before anyone's speed changes: read in the loop, it favoured side 0
  for (const u of w.units) {
    if (!u.alive) continue;
    const sq = w.squads[u.squad];
    if (sq.type.deployTime && sq.deploy !== 'mobile') continue; // locked down: nothing moves or pushes it
    const air = u.type.cls === 'air';
    let sx = 0, sy = 0;
    w.hash.query(u.x, u.y, u.type.radius + 2.5, (o, d2) => {
      if (o === u || !o.alive || (o.type.cls === 'air') !== air) return;
      if ((ram.has(u) && runsOver(u, o)) || (ram.has(o) && runsOver(o, u))) return; // no shoving aside: it drives through (see runOver)
      const min = u.type.radius + o.type.radius + 0.3;
      if (d2 >= min * min) return;
      if (d2 === 0) { sx += u.id < o.id ? 1 : -1; return; }
      const d = Math.sqrt(d2), push = (min - d) / min;
      sx += ((u.x - o.x) / d) * push;
      sy += ((u.y - o.y) / d) * push;
    });
    let ux = u.vx, uy = u.vy;
    if (u.type.turn) {
      // vehicles and aircraft have weight: they drive where the hull points, slow for turns, and take time to start and stop
      const want = Math.hypot(ux, uy), off = want > 0.01 ? turnTo(u, Math.atan2(uy, ux)) : 0;
      const dv = want * Math.max(0, Math.cos(off)) - u.speed, a = (u.type.accel * DT * topSpeed(u, sq)) / u.type.speed;
      u.speed += Math.min(a, Math.max(-2 * a, dv));
      ux = Math.cos(u.facing) * u.speed; uy = Math.sin(u.facing) * u.speed;
    }
    let vx = ux + sx * u.type.speed * 1.5, vy = uy + sy * u.type.speed * 1.5;
    const stuck = !air && isBlocked(m, u.x, u.y);
    if (stuck) {
      // inside a wall: only walk out to the nearest open cell (moving freely here let units tunnel through walls)
      const o = nearestOpen(m, u), d = Math.hypot(o.x - u.x, o.y - u.y) || 1;
      vx = ((o.x - u.x) / d) * u.type.speed; vy = ((o.y - u.y) / d) * u.type.speed;
    }
    const sp = Math.hypot(vx, vy);
    if (sp < 0.01) continue;
    const top = topSpeed(u, sq);
    if (sp > top) { vx *= top / sp; vy *= top / sp; }
    let nx = u.x + vx * DT, ny = u.y + vy * DT;
    if (air) {
      nx = Math.min(m.width - 0.5, Math.max(0.5, nx));
      ny = Math.min(m.height - 0.5, Math.max(0.5, ny));
    } else if (!stuck && isBlocked(m, nx, ny)) {
      if (!isBlocked(m, nx, u.y)) ny = u.y;
      else if (!isBlocked(m, u.x, ny)) nx = u.x;
      else continue;
    }
    next.push([u, nx, ny, vx, vy]);
  }
  for (const [u, nx, ny, vx, vy] of next) {
    u.x = nx; u.y = ny;
    if (!u.type.turn && Math.hypot(vx, vy) > 0.3) u.facing = Math.atan2(vy, vx);
  }
}

function updateProjectiles(w: World, dmg: Float64Array): void {
  w.projectiles = w.projectiles.filter((p) => {
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), shot = p.ability?.shot, stepLen = (shot?.speed ?? p.type.projectileSpeed) * DT;
    if (d > stepLen) { p.x += (dx / d) * stepLen; p.y += (dy / d) * stepLen; return true; }
    const r = Math.max(shot?.splash ?? p.type.splash, 1);
    w.shots.push({ x1: p.tx, y1: p.ty, x2: p.tx, y2: p.ty, side: p.side, fx: 2, r });
    w.hash.query(p.tx, p.ty, r, (e, d2) => {
      if (e.side === p.side || (shot ? e.type.cls === 'air' : !canHit(p.type, e.type))) return;
      // Halo Wars' ThrowUnits: ability blasts throw men off their feet, and so do big shells landing close (60 % of the blast)
      if (e.type.cls === 'infantry' && (shot || (p.type.throws && d2 < (r * 0.6) ** 2))) {
        const d = Math.sqrt(d2) || 1;
        e.down = RAM.downS; e.vx = ((e.x - p.tx) / d) * RAM.throwSpeed; e.vy = ((e.y - p.ty) / d) * RAM.throwSpeed;
      }
      hurt(w, dmg, w.squads[p.squad], e, (shot?.damage ?? shotDamage(p.type, e.type) / p.type.accuracy) * (1 - 0.5 * Math.sqrt(d2) / r));
    });
    return false;
  });
}

/** Zones and pads change hands (see swing), turrets on pads go up. True on capture progress (watchdog). */
function updateZones(w: World): boolean {
  let changed = false;
  for (const [i, z] of w.zones.entries()) changed = swing(w, z, `zone ${i}`) || changed;
  for (const [i, p] of w.pads.entries()) {
    if (p.wait > 0) p.wait--;
    if (p.gun >= 0 && !w.units[p.gun].alive) { p.gun = -1; p.wait = PAD.rebuildS * TICK_HZ; p.build = null; } // fell: a refit under way goes with it
    const gun = p.gun >= 0 ? w.units[p.gun] : null;
    // a turret has to go before its pad can be taken; an emplacement (capturable) is taken with its pad
    if ((!gun || p.capturable) && swing(w, p, `pad ${i}`)) {
      changed = true;
      if (gun && p.owner >= 0 && gun.side !== p.owner) gun.side = w.squads[gun.squad].side = p.owner as Side;
    }
    if (p.kind === 'repair' && p.owner >= 0) {
      w.hash.query(p.x, p.y, SITES.repair.r, (u) => { if (u.alive && u.side === p.owner && u.type.role !== 'building') u.hp = Math.min(u.type.hp, u.hp + u.type.hp * SITES.repair.rate * DT); });
    }
    if (p.build && --p.build.t <= 0) { // up: only if the pad is still the builder's; otherwise the money is gone
      const b = p.build, type = UNIT_BY_ID.get(b.type)!, old = gun?.side === b.side ? gun : null;
      p.build = null;
      if (p.owner !== b.side) continue;
      if (old) { old.hp = (old.hp / old.type.hp) * type.hp; old.type = w.squads[old.squad].type = type; } // switched: keeps its damage
      else p.gun = addBuilding(w, b.side, b.type, p).id;
    }
  }
  return changed;
}

/** Capture (zones and pads alike, EaW): a side's infantry alone in the circle swings it towards that side (neutral -> owned takes
 * half of ZONE_CAPTURE_S, enemy -> owned the whole); ground units of both sides block it (air doesn't); otherwise it drifts back
 * to its owner. True when it changed hands or infantry moved a capture along (watchdog progress). */
function swing(w: World, z: { x: number; y: number; r: number; owner: Side | -1; progress: number }, label: string): boolean {
  const rate = DT / ZONE_CAPTURE_S;
  let changed = false;
  const here = [false, false], inf = [false, false];
  w.hash.query(z.x, z.y, z.r, (u) => { if (u.alive && u.type.cls !== 'air' && u.type.role !== 'building') { here[u.side] = true; if (u.type.cls === 'infantry') inf[u.side] = true; } });
  const before = z.owner;
  const p0 = z.progress;
  if (inf[0] && !here[1]) z.progress = Math.min(1, z.progress + rate);
  else if (inf[1] && !here[0]) z.progress = Math.max(-1, z.progress - rate);
  if (z.progress !== p0) changed = true; // capturing is progress (a full enemy -> own swing takes 2 x ZONE_CAPTURE_S)
  else if (!(here[0] && here[1])) { // nobody capturing and not contested: drift back to the owner
    const home = z.owner === 0 ? 1 : z.owner === 1 ? -1 : 0;
    z.progress = z.progress < home ? Math.min(home, z.progress + rate) : Math.max(home, z.progress - rate);
  }
  if (z.progress >= 1) z.owner = 0;
  else if (z.progress <= -1) z.owner = 1;
  else if ((z.owner === 0 && z.progress <= 0) || (z.owner === 1 && z.progress >= 0)) z.owner = -1;
  if (z.owner !== before) { changed = true; w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s ${label} -> ${z.owner < 0 ? 'neutral' : 'side ' + z.owner}`); }
  return changed;
}

const MAX_SIGHT = Math.max(ZONE_SIGHT, ...[...UNIT_TYPES, ...COVERED.values()].map((t) => t.sight));
function updateFog(w: World): void {
  const m = w.map, R = Math.ceil(MAX_SIGHT / m.cell), n = 2 * R + 1;
  for (const f of [...w.fog, ...w.sky]) f.fill(0);
  const reveal = (side: Side, x: number, y: number, r: number, air = false) => {
    const rc = Math.ceil(r / m.cell), from = cellIndex(m, x, y), c0 = from % m.cols, r0 = (from - c0) / m.cols, open = sightField(m, from, R);
    for (let row = Math.max(0, r0 - rc); row <= Math.min(m.rows - 1, r0 + rc); row++) {
      for (let c = Math.max(0, c0 - rc); c <= Math.min(m.cols - 1, c0 + rc); c++) {
        if (((c + 0.5) * m.cell - x) ** 2 + ((row + 0.5) * m.cell - y) ** 2 > r * r) continue;
        w.sky[side][row * m.cols + c] = 1;
        if (air || open[(row - r0 + R) * n + c - c0 + R]) w.fog[side][row * m.cols + c] = 1;
      }
    }
  };
  for (const u of w.units) if (u.alive) reveal(u.side, u.x, u.y, u.type.sight, u.type.cls === 'air');
  for (const z of w.zones) if (z.owner !== -1) reveal(z.owner, z.x, z.y, ZONE_SIGHT); // a held zone is an outpost: it keeps watch
  for (const p of w.pads) if (p.owner !== -1) p.kind === 'sensor' ? reveal(p.owner, p.x, p.y, SITES.sensor.r, true) : reveal(p.owner, p.x, p.y, PAD.sight);
  for (const sd of [0, 1] as Side[]) for (const [all, known] of [[w.zones, w.known[sd]], [w.pads, w.knownPads[sd]]] as [(Zone | Pad)[], (Zone | Pad)[]][]) all.forEach((z, i) => {
    const k = known[i];
    if (!k || z.owner === sd || k.owner === sd || w.fog[sd][cellIndex(m, z.x, z.y)]) known[i] = { ...z }; // yours: you hear when it's taken
  });
}

/**
 * Progress = damage dealt, or the two fronts getting closer than ever since the last fight. "Closer" is walking distance,
 * measured once a second: in straight lines a pursuit around a wall looked like a stall.
 */
function watchdog(w: World, damage: number): void {
  let gap = Infinity;
  const zoneGap: [number, number] = [Infinity, Infinity];
  if (w.tick % TICK_HZ === 0) {
    // shortcut: O(n^2) closest pair once a second (~1 ms at 500/side); use the spatial hash if armies get bigger
    // the front: closest opposing pair (straight line), then walking distance between them. Army centres lag
    // behind a chase (resting scouts and covering artillery hang back), so a pursuit looked like a stall
    let best = Infinity, pa: Unit | null = null, pb: Unit | null = null;
    for (const a of w.units) {
      if (!a.alive || a.side !== 0) continue;
      for (const b of w.units) {
        if (!b.alive || b.side !== 1) continue;
        const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (d < best) { best = d; pa = a; pb = b; }
      }
    }
    if (pa && pb) {
      const a = nearestOpen(w.map, pa), b = nearestOpen(w.map, pb);
      gap = groundDist(w.map, cellIndex(w.map, a.x, a.y), cellIndex(w.map, b.x, b.y));
    } else gap = 0;
    // marching on a zone it doesn't own is progress too: on a big map an army taking zones while the enemy army is
    // elsewhere looked like a stall (Bastion seed 1)
    for (const sd of [0, 1] as Side[]) {
      let bz = Infinity, pu: Unit | null = null, pz: Zone | null = null;
      for (const z of w.zones) {
        if (z.owner === sd) continue;
        for (const u of w.units) {
          if (!u.alive || u.side !== sd) continue;
          const d = (u.x - z.x) ** 2 + (u.y - z.y) ** 2;
          if (d < bz) { bz = d; pu = u; pz = z; }
        }
      }
      if (pu && pz) {
        const a = nearestOpen(w.map, pu), b = nearestOpen(w.map, pz);
        zoneGap[sd] = groundDist(w.map, cellIndex(w.map, a.x, a.y), cellIndex(w.map, b.x, b.y));
      }
    }
  }
  const closing = gap < w.minGap - 1 || zoneGap[0] < w.minZoneGap[0] - 1 || zoneGap[1] < w.minZoneGap[1] - 1;
  if (damage > 0 || closing) {
    w.lastProgress = w.tick;
    w.minGap = damage > 0 && gap === Infinity ? Infinity : gap; // after damage, the next measurement sets the baseline
    w.minZoneGap = [zoneGap[0], zoneGap[1]];
    if (w.stalled) { w.stalled = false; w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s stall cleared`); }
  } else if (!w.stalled && w.tick - w.lastProgress >= STALL_SECONDS * TICK_HZ) {
    w.stalled = true;
    w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s STALLED: no damage and no closing for ${STALL_SECONDS}s`);
  }
}

export function stateHash(w: World): number {
  let h = 2166136261;
  const mix = (v: number) => { h = Math.imul(h ^ (v | 0), 16777619); };
  mix(w.tick);
  for (const u of w.units) { mix(u.id); mix(Math.round(u.x * 100)); mix(Math.round(u.y * 100)); mix(Math.round(u.hp * 100)); mix(u.alive ? 1 : 0); }
  return h >>> 0;
}
