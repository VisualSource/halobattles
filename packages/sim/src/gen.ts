import layouts from './maps/layouts.json' with { type: 'json' };
import { COVER } from './data.ts';
import { MAPS, inside, loadMap, type MapFile } from './map.ts';
import { rng } from './rng.ts';
import type { MapDef } from './types.ts';

/** Generated maps (BATTLES.md "Generated maps"): a hand-made layout, carved, its slots filled, from the planet's seed. */

const CELL = 4, TRIES = 20;

/** A room: a circle with a wobbly edge, or `poly` (its corners) for a shape drawn by hand; x, y, r still place its slots.
 * role: landing (the attacker; in a skirmish layout, side 0's home) or base (the defender). */
export interface Room { id: string; x: number; y: number; r: number; role?: string; poly?: number[][] }
export interface Layout { name: string; width: number; height: number; rooms: Room[]; corridors: (string | number)[][] } // [room, room, width]

/** A theme changes the look (the client colours ground and rock by it), how much loose rock the rooms get and how wet the map
 * is (the chance a strait or a loose blob is water), never the rules. */
export const THEMES: Record<string, { clutter: number; water: number }> = {
  temperate: { clutter: 1, water: 0.35 }, snow: { clutter: 0.7, water: 0.2 }, desert: { clutter: 0.5, water: 0.05 }, jungle: { clutter: 1.8, water: 0.5 },
};

/** What a planet asks for. assault: a defender's base against a landing. stronghold: a long assault layout, defence 2 by
 * default. skirmish: two equal sides, each with a base, the map mirrored. `defence` 0-2 raises turrets and emplacements. */
export type Mode = 'assault' | 'stronghold' | 'skirmish';
export interface Planet { seed: number; mode?: Mode; theme?: string; defence?: number }

type Fill = 'empty' | 'zone' | 'held' | 'turret' | 'emplacement' | 'pad' | 'neutral';
interface Slot { x: number; y: number; depth: number; tag: 'centre' | 'mouth' | 'choke'; mid: boolean; dom: Set<Fill>; v?: Fill }

const ZONE_R = 18, HOME_R = 22, SPACE = 20, ZONE_SPACE = 70, PAD_SPACE = 40; // m: zones; nothing else this close to a filled slot; zones, pads this far apart
const PADS: Fill[] = ['turret', 'emplacement', 'pad', 'neutral'];
// where each thing may go, by depth (0 at the base whose defences these are, 1 at the far end: the landing, or a skirmish
// map's middle) and kind of slot. On a skirmish map's middle line (mid) only zones: anything else would belong to one side
const ALLOWED: Record<Exclude<Fill, 'empty'>, (s: Slot) => boolean> = {
  zone: (s) => s.tag === 'centre' && s.depth > 0.2 && (s.mid || s.depth < 0.85), // in a room's middle, never in a corridor or its mouth
  held: (s) => s.depth > 0.1 && s.depth < 0.5 && s.tag === 'centre', // a zone the defender starts with
  turret: (s) => (s.tag === 'mouth' && s.depth < 0.5) || (s.tag === 'choke' && s.depth < 0.65), // near the base, or on a choke facing the attacker
  emplacement: (s) => s.depth > 0.3 && s.depth < 0.8 && s.tag !== 'centre',
  pad: (s) => s.depth > 0.35 && s.depth < 0.9,
  neutral: (s) => s.depth > 0.25 && s.depth < 0.75 && s.tag === 'centre',
};

/** A map id from the list, or planet:<seed> / stronghold:<seed> / skirmish:<seed>, generated; :<0-2> after the seed sets
 * the defence level (not for skirmish). */
export function findMap(id: string): (() => MapDef) | undefined {
  if (Object.hasOwn(MAPS, id)) return MAPS[id];
  const m = /^(planet|stronghold|skirmish):(\d{1,9})(?::([0-2]))?$/.exec(id);
  const mode = m?.[1] === 'planet' ? 'assault' : (m?.[1] as Mode);
  return m ? () => loadMap(id, generate({ seed: Number(m[2]), mode, defence: m[3] === undefined ? undefined : Number(m[3]) })) : undefined;
}

/** The planet's map. A try that fails a check is rolled again from the next seed, so the same planet always gets the same map. */
export function generate(p: Planet): MapFile {
  for (let t = 0; t < TRIES; t++) {
    const f = attempt(p, t);
    if (f) return f;
  }
  throw new Error(`planet ${p.seed}: no map passed the checks in ${TRIES} tries`);
}

function attempt(p: Planet, t: number): MapFile | null {
  const mode = p.mode ?? 'assault', skirmish = mode === 'skirmish';
  const r = rng(p.seed * 31 + t), pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  // a skirmish layout is its left half; only flipped top to bottom, so it stays mirrored left to right
  const chosen = pick(layouts[mode] as Layout[]), k = Math.floor(r() * 8);
  const L = skirmish ? orient(mirrored(chosen), k) : orient(chosen, k);
  const theme = p.theme ?? pick(Object.keys(THEMES)), defence = p.defence ?? (mode === 'stronghold' ? 2 : 1);
  const W = L.width, cols = W / CELL, rows = L.height / CELL, open = new Uint8Array(cols * rows);
  const room = new Map(L.rooms.map((rm) => [rm.id, rm])), land = L.rooms.find((rm) => rm.role === 'landing')!, base = L.rooms.find((rm) => rm.role === 'base')!;
  // most corridors bend: their middle pushed sideways up to a quarter of their length; the choke sits on the bend
  const corridors = L.corridors.map(([a, b, w]) => {
    const A = room.get(a as string)!, B = room.get(b as string)!, d = Math.hypot(B.x - A.x, B.y - A.y), push = r() < 0.7 ? (r() * 2 - 1) * 0.25 * d : 0;
    return { a: A, b: B, w: w as number, m: { x: (A.x + B.x) / 2 + ((A.y - B.y) / d) * push, y: (A.y + B.y) / 2 + ((B.x - A.x) / d) * push } };
  });
  const legs = corridors.flatMap((c) => [{ a: c.a as Vec2, b: c.m, w: c.w }, { a: c.m, b: c.b as Vec2, w: c.w }]);
  if (corridors.filter((c) => c.a === base || c.b === base).length < 2) throw new Error(`layout ${L.name}: the base needs two routes in`);
  const mid = (i: number) => ({ x: ((i % cols) + 0.5) * CELL, y: (Math.floor(i / cols) + 0.5) * CELL });
  const cellOf = (x: number, y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / CELL)));
  const twin = (i: number) => i - (i % cols) + cols - 1 - (i % cols); // the mirrored cell
  const near = (a: Vec2, b: Vec2, d: number) => Math.hypot(a.x - b.x, a.y - b.y) < d;

  // carve: rooms with wobbly edges (or their drawn shape), corridors that swell and pinch
  for (const rm of L.rooms) {
    const ph = [r(), r(), r()].map((x) => x * 2 * Math.PI);
    const edge = (a: number) => rm.r * (1 + 0.08 * Math.sin(2 * a + ph[0]) + 0.06 * Math.sin(3 * a + ph[1]) + 0.04 * Math.sin(5 * a + ph[2]));
    for (let i = 0; i < open.length; i++) {
      const q = mid(i);
      if (rm.poly ? inside(rm.poly, q.x, q.y) : Math.hypot(q.x - rm.x, q.y - rm.y) < edge(Math.atan2(q.y - rm.y, q.x - rm.x))) open[i] = 1;
    }
  }
  for (const c of legs) {
    const ph = r() * 2 * Math.PI, len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
    for (let i = 0; i < open.length; i++) {
      const q = mid(i), s = Math.max(0, Math.min(1, ((q.x - c.a.x) * (c.b.x - c.a.x) + (q.y - c.a.y) * (c.b.y - c.a.y)) / (len * len)));
      if (Math.hypot(q.x - c.a.x - s * (c.b.x - c.a.x), q.y - c.a.y - s * (c.b.y - c.a.y)) < (c.w / 2) * (1 + 0.25 * Math.sin((s * len) / 25 + ph))) open[i] = 1;
    }
  }
  // straits: water through the rock between two rooms near each other with no corridor: no way across, but sight and fire cross
  const wet = new Uint8Array(open.length), joined = (a: Room, b: Room) => corridors.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
  for (const [i, a] of L.rooms.entries()) for (const b of L.rooms.slice(i + 1)) {
    const gap = Math.hypot(b.x - a.x, b.y - a.y) - a.r - b.r;
    if (gap <= 0 || gap > 60 || joined(a, b) || r() >= THEMES[theme].water * 1.5) continue;
    for (let j = 0; j < open.length; j++) if (!open[j] && segDist(mid(j), a, b) < 10) wet[j] = 1;
  }
  if (skirmish) for (let i = 0; i < open.length; i++) if (i % cols < cols / 2) { open[twin(i)] = open[i]; wet[twin(i)] = wet[i]; } // the right half is the left's reflection

  // a skirmish map's things are made for its left half (side 0) and mirrored for side 1, sides swapped
  const flip = <T extends { x: number; side?: number; home?: number; held?: number }>(o: T): T => ({ ...o, x: W - o.x,
    ...(o.side !== undefined && { side: 1 - o.side }), ...(o.home !== undefined && { home: 1 - o.home }), ...(o.held !== undefined && { held: 1 - o.held }) });
  const both = <T extends { x: number }>(xs: T[]): T[] => (skirmish ? [...xs, ...xs.filter((o) => o.x * 2 !== W).map(flip)] : xs);

  // the base: the defender's home zone in the middle, the headquarters behind it, production around
  const back = unit(base.x - land.x, base.y - land.y), side = { x: -back.y, y: back.x };
  const inBase = (along: number, across: number) => ({ x: Math.round(base.x + back.x * along + side.x * across), y: Math.round(base.y + back.y * along + side.y * across) });
  const buildings = both([
    { type: 'hq', side: 1, ...inBase(base.r * 0.55, 0) },
    { type: 'barracks', side: 1, ...inBase(base.r * 0.1, base.r * 0.6) },
    { type: 'depot', side: 1, ...inBase(base.r * 0.1, -base.r * 0.6) },
    { type: 'generator', side: 1, ...inBase(base.r * 0.55, pick([1, -1]) * base.r * 0.55) },
  ]).map((b) => ({ ...b, x: Math.round(b.x) }));
  // an assault's attacker lands at a start zone picked per match (sim.ts startAt): its landing room's, or a forward one
  const starts = mode === 'assault';
  const zones: MapFile['zones'] = [{ name: skirmish ? 'home' : 'landing zone', x: land.x, y: land.y, r: HOME_R, ...(starts ? { start: true } : { home: 0 }) }, { name: skirmish ? 'home' : 'base', x: base.x, y: base.y, r: HOME_R, home: 1 }];

  // slots from the graph: room middles, the mouths where corridors meet rooms, corridor middles (the chokes). Depth is walking
  // distance from the base the defences belong to: the defender's, or in a skirmish side 0's home, out to the middle
  const own = skirmish ? land : base, other = skirmish ? base : land;
  const fromOwn = walk(open, cols, cellOf(own.x, own.y)), far = fromOwn[cellOf(other.x, other.y)];
  const fromOther = skirmish ? walk(open, cols, cellOf(other.x, other.y)) : null;
  // skirmish: 1 exactly where both bases are as far (the middle line), whatever way the grid counts steps
  const depthAt = (i: number) => Math.min(1, fromOther ? (2 * fromOwn[i]) / (fromOwn[i] + fromOther[i]) : fromOwn[i] / far);
  const slots: Slot[] = [];
  const slot = (x: number, y: number, tag: Slot['tag']) => {
    if (skirmish && x * 2 > W + 1) return; // the right half is a mirror
    slots.push({ x: Math.round(x), y: Math.round(y), tag, mid: skirmish && Math.abs(x * 2 - W) <= 1, depth: depthAt(cellOf(x, y)), dom: new Set() });
  };
  for (const rm of L.rooms) if (rm !== base && rm !== land) slot(rm.x, rm.y, 'centre');
  for (const c of corridors) {
    slot(c.m.x, c.m.y, 'choke');
    for (const x of [c.a, c.b]) if (x !== other) { const d = unit(c.m.x - x.x, c.m.y - x.y), k = x.r - 10; slot(x.x + d.x * k, x.y + d.y * k, 'mouth'); }
  }

  // fill: wave function collapse over the slots. Each slot keeps what it may still hold; the one with the fewest choices
  // left is decided first (ties by the seed); every choice takes options away from its neighbours
  const left: Record<Fill, number> = skirmish ? { empty: Infinity, zone: 2, held: 0, turret: 2, emplacement: 0, pad: 1, neutral: 1 } // per side
    : { empty: Infinity, zone: 3, held: defence >= 2 ? 1 : 0, turret: 1 + defence, emplacement: defence, pad: 2, neutral: defence >= 2 ? 2 : 1 };
  for (const s of slots) s.dom = new Set(['empty', ...(Object.keys(ALLOWED) as Fill[]).filter((v) => ALLOWED[v as keyof typeof ALLOWED](s))]);
  const noZone = (s: Slot) => { s.dom.delete('zone'); s.dom.delete('held'); };
  for (const s of slots) for (const z of zones) if (near(s, z, ZONE_SPACE)) noZone(s);
  // a zone only where its whole circle is open ground: a corridor is narrower than one, and room edges wobble in
  const clear = (s: Vec2, rad: number) => {
    for (let y = Math.floor((s.y - rad) / CELL); y <= Math.floor((s.y + rad) / CELL); y++) for (let x = Math.floor((s.x - rad) / CELL); x <= Math.floor((s.x + rad) / CELL); x++) {
      const inMap = x >= 0 && y >= 0 && x < cols && y < rows;
      if ((!inMap || !open[cellOf(x * CELL, y * CELL)]) && Math.hypot((x + 0.5) * CELL - s.x, (y + 0.5) * CELL - s.y) < rad) return false;
    }
    return true;
  };
  for (const s of slots) if (!clear(s, ZONE_R + 2)) noZone(s);
  for (const s of slots) for (const b of buildings) if (near(s, b, SPACE + 8)) s.dom = new Set(['empty']);
  if (skirmish) for (const s of slots) if (!s.mid) { // a slot and its own reflection keep the same distances as any two slots
    if (W - 2 * s.x < SPACE) s.dom = new Set(['empty']);
    else { if (W - 2 * s.x < ZONE_SPACE) noZone(s); if (W - 2 * s.x < PAD_SPACE) for (const v of PADS) s.dom.delete(v); }
  }
  // zones spread over both halves of the map, either side of the line from home to home: one goes on the half with fewer
  // (on the line only while they're even). A skirmish zone off the middle line counts twice: it has a reflection
  const halfOf = (q: Vec2) => { const c = ((other.x - own.x) * (q.y - own.y) - (other.y - own.y) * (q.x - own.x)) / Math.hypot(other.x - own.x, other.y - own.y); return Math.abs(c) < ZONE_R ? 0 : Math.sign(c); };
  const onHalf: Record<number, number> = { [-1]: 0, 0: 0, 1: 0 };
  const evenOut = (s: Slot) => { const h = halfOf(s); return h ? onHalf[h] <= onHalf[-h] : onHalf[1] === onHalf[-1]; };
  // two passes: the zones first (they are the battle: a neutral building took the last room a zone could have), then the rest
  for (const pass of [['zone', 'held'], PADS] as Fill[][]) {
    const choices = (s: Slot) => [...s.dom].filter((v) => pass.includes(v) && left[v] > 0 && (PADS.includes(v) || evenOut(s)));
    for (let todo = slots.filter((s) => !s.v && choices(s).length); todo.length; todo = slots.filter((s) => !s.v && choices(s).length)) {
      const fewest = Math.min(...todo.map((s) => choices(s).length)), s = pick(todo.filter((x) => choices(x).length === fewest)), c = choices(s);
      let roll = r() * c.reduce((a, v) => a + left[v], 0);
      s.v = c.find((v) => (roll -= left[v]) < 0) ?? c[c.length - 1];
      left[s.v]--;
      if (!PADS.includes(s.v)) onHalf[halfOf(s)] += skirmish && !s.mid ? 2 : 1;
      for (const o of slots) if (!o.v && near(o, s, SPACE)) o.dom = new Set(['empty']);
      if (s.v === 'zone' || s.v === 'held') for (const o of slots) if (near(o, s, ZONE_SPACE) || (s.mid && o.mid)) noZone(o); // one shared zone in the middle at most: the rest go to the sides
      if (PADS.includes(s.v)) for (const o of slots) if (near(o, s, PAD_SPACE)) for (const v of PADS) o.dom.delete(v); // two turrets side by side cover the same ground
    }
  }
  if (left.zone > 0 || left.held > 0 || Math.abs(onHalf[1] - onHalf[-1]) > 1) return null; // the zones are the battle: all of them, spread, or roll again
  // turret kinds by spot: anti-air for the one nearest the base (air goes for it), with two or more; cannons on chokes, where
  // vehicles come through; machine guns at room mouths, against the infantry that captures
  const guns = slots.filter((s) => s.v === 'turret'), aa = guns.length >= 2 ? guns.reduce((a, s) => (s.depth < a.depth ? s : a)) : null;
  const kind = (s: Slot) => (s === aa ? 'flak' : s.tag === 'choke' ? 'cannon' : 'gun');
  const owner = skirmish ? 0 : 1, pads: NonNullable<MapFile['pads']> = [], towers: typeof buildings = [];
  let neutrals = 0;
  const placed: MapFile['zones'] = [];
  for (const s of slots) {
    const at = { x: s.x, y: s.y };
    if (s.v === 'zone') placed.push({ ...at, r: ZONE_R });
    else if (s.v === 'held') placed.push({ ...at, r: ZONE_R, held: 1 });
    else if (s.v === 'turret') towers.push({ ...at, type: kind(s), side: owner }); // a base turret (EaW): standing from the start, gone once destroyed
    else if (s.v === 'emplacement') pads.push({ ...at, side: owner, turret: 'emplacement', capturable: true });
    else if (s.v === 'pad') pads.push(skirmish ? at : { ...at, side: 1 }); // empty: a skirmish side captures it first; a defender holds its own
    else if (s.v === 'neutral') pads.push({ ...at, kind: neutrals++ % 2 ? 'repair' : 'sensor' });
  }
  const allPads = both(pads), allTowers = both(towers);
  buildings.push(...allTowers);
  // a forward start: on the attacker's half, out of reach of the defender's turrets
  if (starts) for (const z of placed) if (z.held === undefined && depthAt(cellOf(z.x, z.y)) >= 0.55 && ![...allPads, ...allTowers].some((q) => q.side === 1 && near(q, z, 70))) z.start = true;
  zones.push(...both(placed));
  // cover (EaW): two sandbag rings just outside each contested zone's edge, on the first clear spots from its flanks round
  // to the front and back; clear of rock, pads and buildings
  const coverAt = (z: Vec2) => {
    const out: Vec2[] = [], d = ZONE_R + COVER.r + 2, a0 = Math.atan2(back.y, back.x);
    for (const deg of [90, -90, 60, -60, 120, -120, 30, -30, 150, -150]) {
      const a = a0 + (deg * Math.PI) / 180, c = { x: Math.round(z.x + Math.cos(a) * d), y: Math.round(z.y + Math.sin(a) * d) };
      if (out.length < 2 && clear(c, COVER.r + 2) && !out.some((o) => near(o, c, 20)) && ![...allPads, ...buildings].some((o) => near(o, c, COVER.r + 14))) out.push(c);
    }
    return out;
  };
  const cover = both(zones.filter((z) => z.home === undefined && (!skirmish || z.x * 2 <= W)).flatMap(coverAt));

  // clutter: loose rock in the open, never on what was placed, in a corridor's middle or cutting any ground off
  const keep = [...zones, ...allPads, ...buildings, ...cover].map((o) => ({ x: o.x, y: o.y }));
  const blobs = Math.round((THEMES[theme].clutter * open.reduce((a, x) => a + x, 0) * CELL * CELL) / 1500 / (skirmish ? 2 : 1));
  for (let n = 0; n < blobs; n++) {
    const pond = r() < THEMES[theme].water, c = mid(Math.floor(r() * open.length)), rad = pond ? 6 + r() * 8 : 3 + r() * 5;
    if (skirmish && c.x > W / 2 - rad - CELL) continue; // made on the left, mirrored
    if (!open[cellOf(c.x, c.y)] || keep.some((q) => near(q, c, 22 + rad)) || legs.some((co) => segDist(c, co.a, co.b) < co.w / 2 + rad + 4)) continue;
    const hit: number[] = [];
    for (let i = 0; i < open.length; i++) if (open[i] && near(mid(i), c, rad)) hit.push(...(skirmish ? [i, twin(i)] : [i]));
    for (const i of hit) { open[i] = 0; wet[i] = pond ? 1 : 0; }
    const reach = walk(open, cols, cellOf(land.x, land.y));
    if (reach.some((d, i) => open[i] && d < 0)) for (const i of hit) { open[i] = 1; wet[i] = 0; } // cut something off: put it back
  }

  const file: MapFile = {
    name: `${L.name}, ${theme}`, theme, width: W, height: L.height, spawns: [{ x: land.x, y: land.y }, { x: base.x, y: base.y }],
    terrain: [], cover, zones, buildings, pads: allPads,
    rows: Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => (open[y * cols + x] ? '.' : wet[y * cols + x] ? '~' : '#')).join('')),
  };
  // checks: the loader's (everything on open ground and reachable), and the attacker's first zone neither on top of it nor far
  try { loadMap('check', file); } catch { return null; }
  const fromLand = walk(open, cols, cellOf(land.x, land.y));
  const first = Math.min(...zones.filter((z) => z.home === undefined && z.held === undefined && z.name !== 'landing zone').map((z) => fromLand[cellOf(z.x, z.y)] * CELL));
  return first >= 50 && first <= 260 ? file : null;
}

type Vec2 = { x: number; y: number };
const unit = (x: number, y: number) => { const d = Math.hypot(x, y) || 1; return { x: x / d, y: y / d }; };
function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y, s = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - s * dx, p.y - a.y - s * dy);
}

/** Steps (4-way) from one cell over open ground; -1 where it can't get. */
function walk(open: Uint8Array, cols: number, from: number): Int32Array {
  const d = new Int32Array(open.length).fill(-1), q = [from];
  d[from] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h], c = i % cols;
    for (const j of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) if (j >= 0 && j < open.length && open[j] && d[j] < 0) { d[j] = d[i] + 1; q.push(j); }
  }
  return d;
}

/** A skirmish layout (its left half, side 0's home the landing room) made whole: every room off the middle line gets its
 * reflection, the reflected home is side 1's base, and every corridor not along the middle line its reflection too. */
function mirrored(L: Layout): Layout {
  const W = L.width, onMid = (id: string) => L.rooms.find((rm) => rm.id === id)!.x * 2 === W, id = (s: string) => (onMid(s) ? s : `${s}'`);
  const twins = L.rooms.filter((rm) => rm.x * 2 !== W).map((rm) => ({ ...rm, id: `${rm.id}'`, x: W - rm.x, role: rm.role === 'landing' ? 'base' : rm.role, poly: rm.poly?.map(([x, y]) => [W - x, y]) }));
  const back = L.corridors.filter(([a, b]) => !(onMid(a as string) && onMid(b as string))).map(([a, b, w]) => [id(a as string), id(b as string), w]);
  return { ...L, rooms: [...L.rooms, ...twins], corridors: [...L.corridors, ...back] };
}

/** A layout as drawn, or flipped top to bottom (k & 2), turned so the landing is on the left: drop ships come in from the
 * attacker's own (left) edge. No quarter turns: they stood the map on end, the landing at the bottom. */
function orient(L: Layout, k: number): Layout {
  const W = L.width, H = L.height, tf = (x: number, y: number) => ({ x, y: k & 2 ? H - y : y });
  let rooms = L.rooms.map((rm) => ({ ...rm, ...tf(rm.x, rm.y), poly: rm.poly?.map(([x, y]) => { const q = tf(x, y); return [q.x, q.y]; }) }));
  const land = rooms.find((rm) => rm.role === 'landing')!, base = rooms.find((rm) => rm.role === 'base')!;
  if (land.x > base.x) rooms = rooms.map((rm) => ({ ...rm, x: W - rm.x, poly: rm.poly?.map(([x, y]) => [W - x, y]) }));
  return { ...L, rooms };
}
