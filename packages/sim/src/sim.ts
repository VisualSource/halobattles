import { canHit, mult, shotDamage } from './combat.ts';
import { DT, ENGAGE_PAD, REINFORCE_CLEAR_R, ZONE_SIGHT, START_CREDITS, STALL_SECONDS, TICK_HZ, UNIT_BY_ID, ZONE_CAPTURE_S, income, popCap, squadCost } from './data.ts';
import { FLOW_DIR_X, FLOW_DIR_Y, FlowCache, distanceField, groundDist } from './flow.ts';
import { cellIndex, isBlocked, nearestOpen } from './map.ts';
import { rng } from './rng.ts';
import { SpatialHash } from './spatial.ts';
import type { ArmySpec, Command, MapDef, Projectile, Shot, Side, Squad, Stance, Unit, UnitType, Vec, Zone } from './types.ts';

export interface World {
  tick: number;
  seed: number;
  rand: () => number;
  map: MapDef;
  units: Unit[]; // index === id
  squads: Squad[]; // index === id
  projectiles: Projectile[];
  pending: Command[];
  commandLog: Command[]; // seed + this = replay
  shots: Shot[]; // instant hits this tick (for renderers)
  fog: [Uint8Array, Uint8Array];
  hash: SpatialHash;
  flow: FlowCache;
  winner: Side | -1 | null; // -1 = draw
  stalled: boolean;
  lastProgress: number;
  minGap: number;
  minZoneGap: [number, number]; // per side: closest walking distance yet to a zone it doesn't own
  damageDealt: [number, number];
  dealtBy: [Record<string, number>, Record<string, number>]; // [side][attacker type] damage aimed, overkill included (battle report)
  takenBy: [Record<string, number>, Record<string, number>]; // [side][unit type] damage taken (battle report)
  roster: [Record<string, number>, Record<string, number>]; // starting units per type: public pre-battle info
  kills: [Record<string, number>, Record<string, number>]; // [side] = enemy units that side killed (its kill feed)
  zones: Zone[];
  credits: [number, number];
  log: string[];
  sandbox: boolean; // free spawning, no win condition (testing by hand)
}

const STANCES: Stance[] = ['aggressive', 'defensive', 'holdFire'];

export function createWorld(o: { map: MapDef; seed: number; armies: [ArmySpec[], ArmySpec[]]; jitter?: number }): World {
  const m = o.map;
  const w: World = {
    tick: 0, seed: o.seed, rand: rng(o.seed), map: m, units: [], squads: [], projectiles: [],
    pending: [], commandLog: [], shots: [],
    fog: [new Uint8Array(m.cols * m.rows), new Uint8Array(m.cols * m.rows)],
    hash: new SpatialHash(m.width, m.height), flow: new FlowCache(m),
    winner: null, stalled: false, lastProgress: 0, minGap: Infinity, minZoneGap: [Infinity, Infinity], damageDealt: [0, 0], dealtBy: [{}, {}], takenBy: [{}, {}], log: [],
    roster: [{}, {}], kills: [{}, {}],
    zones: m.zones.map((z) => ({ ...z, owner: z.home ?? -1, progress: z.home === 0 ? 1 : z.home === 1 ? -1 : 0 })),
    credits: [START_CREDITS, START_CREDITS],
    sandbox: false,
  };
  for (const side of [0, 1] as Side[]) {
    const spawn = m.spawns[side], fwd = side === 0 ? 1 : -1;
    let i = 0;
    for (const spec of o.armies[side]) {
      const type = UNIT_BY_ID.get(spec.type);
      if (!type) throw new Error(`unknown unit type ${spec.type}`);
      for (let k = 0; k < spec.squads; k++, i++) {
        const p = nearestOpen(m, {
          x: spawn.x - fwd * Math.floor(i / 5) * 9 + (w.rand() - 0.5) * (o.jitter ?? 3),
          y: spawn.y + ((i % 5) - 2) * 14 + (w.rand() - 0.5) * (o.jitter ?? 3),
        });
        addSquad(w, side, type, p);
      }
    }
  }
  updateFog(w);
  return w;
}

/** Sandbox: drop a squad anywhere, free. Trust boundary (comes from a client): validated, clamped to open ground. */
export function spawnSquad(w: World, side: Side, typeId: string, x: number, y: number): boolean {
  const type = UNIT_BY_ID.get(typeId);
  if (!w.sandbox || (side !== 0 && side !== 1) || !type || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  addSquad(w, side, type, nearestOpen(w.map, { x, y }), false);
  return true;
}

function addSquad(w: World, side: Side, type: UnitType, p: Vec, starting = true): void {
  const s: Squad = {
    id: w.squads.length, side, type, units: [], order: { kind: 'none', x: p.x, y: p.y, target: -1 },
    stance: 'aggressive', anchorX: p.x, anchorY: p.y, state: 'idle', engage: -1,
    cx: p.x, cy: p.y, hpFrac: 1, alive: true, groupSpeed: Infinity, deploy: 'mobile', deployT: 0,
  };
  const per = Math.ceil(Math.sqrt(type.squadSize)), rows = Math.ceil(type.squadSize / per), sp = type.radius * 2 + 3;
  for (let i = 0; i < type.squadSize; i++) {
    const slotX = ((i % per) - (per - 1) / 2) * sp * (side === 0 ? 1 : -1), slotY = (Math.floor(i / per) - (rows - 1) / 2) * sp;
    const at = nearestOpen(w.map, { x: p.x + slotX, y: p.y + slotY }); // never spawn inside rock
    const u: Unit = {
      id: w.units.length, type, side, squad: s.id, x: at.x, y: at.y, facing: side === 0 ? 0 : Math.PI,
      hp: type.hp, cooldown: 0, windup: 0, target: -1, slotX, slotY, vx: 0, vy: 0, alive: true,
    };
    w.units.push(u);
    s.units.push(u);
  }
  w.squads.push(s);
  if (starting) w.roster[side][type.id] = (w.roster[side][type.id] ?? 0) + type.squadSize; // reinforcements aren't public
}

export function visible(w: World, side: Side, x: number, y: number): boolean {
  return w.fog[side][cellIndex(w.map, x, y)] === 1;
}

// ---------- commands (trust boundary: may come from network clients) ----------

function applyCommand(w: World, c: Command): void {
  if (c.side !== 0 && c.side !== 1) return;
  if (c.kind === 'reinforce') { reinforce(w, c); return; }
  if (!Array.isArray(c.squads)) return;
  const ss = [...new Set(c.squads)]
    .filter((id) => Number.isInteger(id))
    .map((id) => w.squads[id])
    .filter((s) => s && s.alive && s.side === c.side);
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

/** Call in a squad at an owned zone: needs credits, capacity, and no enemy near the zone. */
function reinforce(w: World, c: Command): void {
  const type = typeof c.typeId === 'string' ? UNIT_BY_ID.get(c.typeId) : undefined;
  const z = Number.isInteger(c.zone) ? w.zones[c.zone!] : undefined;
  if (!type || !z || z.owner !== c.side || w.credits[c.side] < squadCost(type)) return;
  if (w.squads.filter((s) => s.alive && s.side === c.side).length >= popCap(w.zones, c.side)) return;
  if (w.units.some((u) => u.alive && u.side !== c.side && Math.hypot(u.x - z.x, u.y - z.y) < REINFORCE_CLEAR_R)) return;
  w.credits[c.side] -= squadCost(type);
  w.commandLog.push(c);
  // spread arrivals round the zone so drops don't stack (mirrored for side 1)
  const n = w.squads.filter((s) => s.side === c.side).length; // per side: side 0 applies first, a global count would differ
  const a = (n * 2.399) % (Math.PI * 2), r = z.r * 0.5;
  addSquad(w, c.side, type, nearestOpen(w.map, { x: z.x + Math.cos(a) * r * (c.side === 0 ? 1 : -1), y: z.y + Math.sin(a) * r }), false);
}

const RANK_GROUP = ['front', 'mid', 'back'];
const RANK_GROUP_OF: Record<string, number> = { antiAir: 1, artillery: 2 };
const RANK_WIDTH = 6;

/** Spreads a group of squads into ranks behind a point: line units in front, AA in the middle, artillery at the back. */
function formation(w: World, ss: Squad[], to: Vec): [Squad, Vec][] {
  if (ss.length === 1) return [[ss[0], nearestOpen(w.map, to)]];
  // a slot across a wall from the target (e.g. in the next lane) is not part of this formation: put that squad at
  // the target instead. Without this a 72 m formation straddled lanes and a walking "gathered" check looped forever
  const centre = nearestOpen(w.map, to), field = distanceField(w.map, cellIndex(w.map, centre.x, centre.y)).dist;
  const reachable = (p: Vec) => {
    const d = field[cellIndex(w.map, p.x, p.y)];
    return d !== 0x7fffffff && (d / 10) * w.map.cell <= 2 * Math.hypot(p.x - centre.x, p.y - centre.y) + 2 * w.map.cell;
  };
  let gx = 0, gy = 0;
  for (const s of ss) { gx += s.cx; gy += s.cy; }
  gx /= ss.length; gy /= ss.length;
  let dx = to.x - gx, dy = to.y - gy;
  const d = Math.hypot(dx, dy);
  if (d < 1) { dx = ss[0].side === 0 ? 1 : -1; dy = 0; } else { dx /= d; dy /= d; }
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
  w.hash.rebuild(w.units);
  updateSquads(w);

  // phased so no unit sees another's same-tick move: everyone aims/fires and picks a velocity from one snapshot, then all move
  const dmg = new Float64Array(w.units.length);
  for (const u of w.units) if (u.alive) updateUnit(w, u, w.squads[u.squad], dmg);
  moveAll(w);
  updateProjectiles(w, dmg);

  // damage resolves simultaneously
  let total = 0;
  for (const u of w.units) {
    if (!u.alive || dmg[u.id] <= 0) continue;
    const d = Math.min(u.hp, dmg[u.id]);
    u.hp -= d;
    w.damageDealt[1 - u.side] += d;
    w.takenBy[u.side][u.type.id] = (w.takenBy[u.side][u.type.id] ?? 0) + d;
    total += d;
    if (u.hp <= 0) {
      u.alive = false;
      const killer = (1 - u.side) as Side; // kill feed: no friendly fire, so every death is the other side's kill
      w.kills[killer][u.type.id] = (w.kills[killer][u.type.id] ?? 0) + 1;
    }
  }
  const captured = updateZones(w);
  updateFog(w);
  watchdog(w, total + (captured ? 1 : 0)); // a zone changing hands is progress too

  // a side is out with no units left and no zone to call reinforcements in at
  const alive = [0, 0];
  for (const u of w.units) if (u.alive) alive[u.side]++;
  const out = [0, 1].map((sd) => !alive[sd] && !w.zones.some((z) => z.owner === sd));
  if (!w.sandbox && (out[0] || out[1])) w.winner = out[0] && out[1] ? -1 : out[0] ? 1 : 0;
  w.tick++;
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
    const o = s.order;

    if ((o.kind === 'move' || o.kind === 'attackMove' || o.kind === 'retreat') && Math.hypot(s.cx - o.x, s.cy - o.y) < 3 + n * 0.8) {
      s.anchorX = o.x; s.anchorY = o.y;
      s.order = { kind: 'none', x: o.x, y: o.y, target: -1 };
    }
    if (o.kind === 'attack') {
      const t = w.squads[o.target];
      if (!t.alive) s.order = { kind: 'none', x: s.cx, y: s.cy, target: -1 };
      else if (visible(w, s.side, t.cx, t.cy)) { o.x = t.cx; o.y = t.cy; }
    }

    s.engage = -1;
    const k = s.order.kind;
    // squads that must deploy to fire don't chase anything while mobile (they'd walk into the enemy unable to shoot)
    const armed = !s.type.deployTime || s.deploy === 'deployed';
    if (armed && s.stance !== 'holdFire' && (k === 'attackMove' || k === 'attack' || (k === 'none' && s.stance === 'aggressive'))) {
      let best = Infinity;
      w.hash.query(s.cx, s.cy, s.type.range + ENGAGE_PAD, (e, d2) => {
        if (e.side === s.side || !canHit(s.type, e.type) || !visible(w, s.side, e.x, e.y)) return;
        if (k === 'attack' && e.squad !== s.order.target) return;
        if (d2 < best) { best = d2; s.engage = e.id; }
      });
    }
    s.state = k === 'retreat' ? 'retreating' : s.engage >= 0 ? 'engaging' : k === 'none' || k === 'hold' ? 'idle' : 'moving';

  }
}

function updateUnit(w: World, u: Unit, s: Squad, dmg: Float64Array): void {
  const t = u.type, o = s.order;
  u.cooldown = Math.max(0, u.cooldown - DT);
  const locked = t.deployTime > 0 && s.deploy !== 'mobile'; // deployed, deploying or packing: can't move
  const armed = !t.deployTime || s.deploy === 'deployed'; // must be deployed to fire
  const fireAllowed = armed && s.stance !== 'holdFire' && ((o.kind !== 'retreat' && o.kind !== 'move') || t.fireOnMove);
  // mobile artillery can't fire but still backs off from enemies inside its minimum range: without that it walked into
  // them, never had a target far enough to deploy for, and two of them stood on each other forever (open seed 23)
  const backOff = !fireAllowed && t.minRange > 0 && !locked && s.stance !== 'holdFire' && (o.kind === 'attack' || o.kind === 'attackMove' || o.kind === 'none');
  const picked = fireAllowed || backOff ? pickTarget(w, u, s) : NO_TARGET;
  const target = fireAllowed ? picked.target : null, tooClose = picked.tooClose;
  u.target = target ? target.id : -1;

  let moved = false;
  if (locked) {
    integrate(w, u, 0, 0); // can't move, can't kite, can't back off from its minimum range
  } else if (o.kind === 'move' || o.kind === 'retreat') {
    moved = steer(w, u, s, o.x + u.slotX, o.y + u.slotY, o.x, o.y, s.groupSpeed);
  } else if (o.kind === 'hold') {
    separate(w, u);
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

  if (target && (!moved || t.fireOnMove)) {
    u.windup += DT; // wind-up only resets when the unit moves
    if (!moved) u.facing = Math.atan2(target.y - u.y, target.x - u.x);
    if (u.windup >= t.windup && u.cooldown <= 0) {
      u.cooldown = t.cooldown;
      if (t.projectileSpeed > 0) {
        w.projectiles.push({ x: u.x, y: u.y, tx: target.x, ty: target.y, side: u.side, type: t, d0: Math.hypot(target.x - u.x, target.y - u.y) });
        w.shots.push({ x1: u.x, y1: u.y, x2: target.x, y2: target.y, side: u.side, fx: 1, r: t.splash });
      }
      else {
        const hit = shotDamage(t, target.type);
        dmg[target.id] += hit;
        w.dealtBy[u.side][t.id] = (w.dealtBy[u.side][t.id] ?? 0) + hit;
        w.shots.push({ x1: u.x, y1: u.y, x2: target.x, y2: target.y, side: u.side });
      }
    }
  } else {
    u.windup = 0;
  }
}

const NO_TARGET = { target: null, tooClose: null };

function pickTarget(w: World, u: Unit, s: Squad): { target: Unit | null; tooClose: Unit | null } {
  const t = u.type;
  let target: Unit | null = null, tooClose: Unit | null = null, best = -Infinity, closest = Infinity;
  const focusSquad = s.order.kind === 'attack' ? s.order.target : s.engage >= 0 ? w.units[s.engage].squad : -1;
  w.hash.query(u.x, u.y, t.range + 5, (e, d2) => {
    if (e.side === u.side || !canHit(t, e.type) || !visible(w, u.side, e.x, e.y)) return;
    const d = Math.sqrt(d2);
    if (d < t.minRange) { if (d < closest) { closest = d; tooClose = e; } return; }
    // hysteresis: a current target stays valid 2 m past range, or units flicker at the edge and never finish a wind-up
    if (d > t.range + e.type.radius + (e.id === u.target ? 2 : 0)) return;
    let score = mult(t, e.type) * 10 - d / t.range + (1 - e.hp / e.type.hp) * 2;
    if (e.id === u.target) score += 1.5;
    if (e.squad === focusSquad) score += s.order.kind === 'attack' ? 20 : 1;
    if (score > best) { best = score; target = e; }
  });
  return { target, tooClose };
}

function steer(w: World, u: Unit, s: Squad, gx: number, gy: number, fx: number, fy: number, maxSpeed = Infinity): boolean {
  const m = w.map, t = u.type;
  const dx = gx - u.x, dy = gy - u.y, dist = Math.hypot(dx, dy);
  if (dist < 0.4) { separate(w, u); return false; }
  let vx = dx / dist, vy = dy / dist;
  if (t.cls !== 'air' && Math.hypot(fx - u.x, fy - u.y) > m.cell * 2) {
    const k = w.flow.get(cellIndex(m, fx, fy))[cellIndex(m, u.x, u.y)];
    if (k >= 0) { vx = FLOW_DIR_X[k]; vy = FLOW_DIR_Y[k]; }
  }
  let speed = Math.min(t.speed, maxSpeed) * Math.min(1, dist / 2);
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

/** Records the unit's desired velocity; moveAll applies it. */
function integrate(_w: World, u: Unit, vx: number, vy: number): void {
  u.vx = vx;
  u.vy = vy;
}

function moveAll(w: World): void {
  const m = w.map, next: [Unit, number, number, number, number][] = [];
  for (const u of w.units) {
    if (!u.alive) continue;
    const sq = w.squads[u.squad];
    if (sq.type.deployTime && sq.deploy !== 'mobile') continue; // locked down: nothing moves or pushes it
    const air = u.type.cls === 'air';
    let sx = 0, sy = 0;
    w.hash.query(u.x, u.y, u.type.radius + 2.5, (o, d2) => {
      if (o === u || !o.alive || (o.type.cls === 'air') !== air) return;
      const min = u.type.radius + o.type.radius + 0.3;
      if (d2 >= min * min) return;
      if (d2 === 0) { sx += u.id < o.id ? 1 : -1; return; }
      const d = Math.sqrt(d2), push = (min - d) / min;
      sx += ((u.x - o.x) / d) * push;
      sy += ((u.y - o.y) / d) * push;
    });
    let vx = u.vx + sx * u.type.speed * 1.5, vy = u.vy + sy * u.type.speed * 1.5;
    const stuck = !air && isBlocked(m, u.x, u.y);
    if (stuck) {
      // inside a wall: only walk out to the nearest open cell (moving freely here let units tunnel through walls)
      const o = nearestOpen(m, u), d = Math.hypot(o.x - u.x, o.y - u.y) || 1;
      vx = ((o.x - u.x) / d) * u.type.speed; vy = ((o.y - u.y) / d) * u.type.speed;
    }
    const sp = Math.hypot(vx, vy);
    if (sp < 0.01) continue;
    if (sp > u.type.speed) { vx *= u.type.speed / sp; vy *= u.type.speed / sp; }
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
    if (Math.hypot(vx, vy) > 0.3) u.facing = Math.atan2(vy, vx);
  }
}

function updateProjectiles(w: World, dmg: Float64Array): void {
  w.projectiles = w.projectiles.filter((p) => {
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), stepLen = p.type.projectileSpeed * DT;
    if (d > stepLen) { p.x += (dx / d) * stepLen; p.y += (dy / d) * stepLen; return true; }
    const r = Math.max(p.type.splash, 1);
    w.shots.push({ x1: p.tx, y1: p.ty, x2: p.tx, y2: p.ty, side: p.side, fx: 2, r });
    w.hash.query(p.tx, p.ty, r, (e, d2) => {
      if (e.side === p.side || !canHit(p.type, e.type)) return;
      const hit = shotDamage(p.type, e.type) * (1 - 0.5 * Math.sqrt(d2) / r);
      dmg[e.id] += hit;
      w.dealtBy[p.side][p.type.id] = (w.dealtBy[p.side][p.type.id] ?? 0) + hit;
    });
    return false;
  });
}

/**
 * EaW-style capture: a side's infantry alone in a zone swings it towards that side (neutral -> owned takes half of ZONE_CAPTURE_S,
 * enemy -> owned the whole). Ground units of both sides present block it (air doesn't); otherwise it drifts back to its owner.
 * Returns true when a zone changed hands or infantry moved a capture along (watchdog progress).
 */
function updateZones(w: World): boolean {
  const rate = DT / ZONE_CAPTURE_S;
  let changed = false;
  for (const z of w.zones) {
    // only infantry captures (EaW); any ground unit present blocks the other side (aircraft overhead don't)
    const here = [false, false], inf = [false, false];
    w.hash.query(z.x, z.y, z.r, (u) => { if (u.alive && u.type.cls !== 'air') { here[u.side] = true; if (u.type.cls === 'infantry') inf[u.side] = true; } });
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
    if (z.owner !== before) { changed = true; w.log.push(`t=${(w.tick / TICK_HZ).toFixed(1)}s zone ${w.zones.indexOf(z)} -> ${z.owner < 0 ? 'neutral' : 'side ' + z.owner}`); }
  }
  for (const sd of [0, 1] as Side[]) w.credits[sd] += income(w.zones, sd) * DT;
  return changed;
}

function updateFog(w: World): void {
  const m = w.map;
  w.fog[0].fill(0);
  w.fog[1].fill(0);
  const reveal = (f: Uint8Array, x: number, y: number, r: number) => {
    const rc = Math.ceil(r / m.cell), c0 = Math.floor(x / m.cell), r0 = Math.floor(y / m.cell);
    for (let row = Math.max(0, r0 - rc); row <= Math.min(m.rows - 1, r0 + rc); row++) {
      for (let c = Math.max(0, c0 - rc); c <= Math.min(m.cols - 1, c0 + rc); c++) {
        if (((c + 0.5) * m.cell - x) ** 2 + ((row + 0.5) * m.cell - y) ** 2 <= r * r) f[row * m.cols + c] = 1;
      }
    }
  };
  for (const u of w.units) if (u.alive) reveal(w.fog[u.side], u.x, u.y, u.type.sight);
  for (const z of w.zones) if (z.owner !== -1) reveal(w.fog[z.owner], z.x, z.y, ZONE_SIGHT); // a held zone is an outpost: it keeps watch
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
