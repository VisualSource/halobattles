import { distanceField } from './flow.ts';
import bastion from './maps/bastion.json' with { type: 'json' };
import choke from './maps/choke.json' with { type: 'json' };
import firebase from './maps/firebase.json' with { type: 'json' };
import lanes from './maps/lanes.json' with { type: 'json' };
import large from './maps/large.json' with { type: 'json' };
import open from './maps/open.json' with { type: 'json' };
import { BUILDINGS, PAD, SITES } from './data.ts';
import type { BuildingDef, MapDef, PadDef, Side, Vec, ZoneDef } from './types.ts';

const CELL = 4; // m

/** A map as written in maps/*.json, in metres from the top left. Entries may carry a `name`: for people, the sim ignores it. */
export interface MapFile {
  name: string;
  mirror?: boolean; // only the left half is written (side 0's); the right is its reflection
  width: number;
  height: number;
  spawns: Vec[]; // side 0, then side 1 (mirror: side 0 only)
  terrain: { type: string; rect?: number[]; poly?: number[][]; name?: string }[]; // rock | water; rect [x0, y0, x1, y1] or a polygon's corners
  rows?: string[]; // the ground cell by cell, before terrain: one string per row, '#' rock, '~' water, anything else open (generated maps)
  theme?: string; // how it looks (gen.ts THEMES); the sim ignores it
  zones: (Omit<ZoneDef, 'home' | 'held'> & { home?: number; held?: number; name?: string })[];
  cover: Vec[];
  buildings?: (Omit<BuildingDef, 'side'> & { side: number; name?: string })[]; // side 0 or 1; type: an id in data.ts BUILDINGS
  pads?: (Omit<PadDef, 'side' | 'kind'> & { side?: number; kind?: string; name?: string })[]; // side: who holds it at the start (none: neutral); turret: one already on it
}

/** Turns a map file into the sim's grid. Maps are written by hand, so every mistake says what and where. */
export function loadMap(id: string, f: MapFile): MapDef {
  const fail = (what: string): never => { throw new Error(`map ${id}: ${what}`); };
  const cols = f.width / CELL, rows = f.height / CELL, blocked = new Uint8Array(cols * rows || 0);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) fail(`width and height must be multiples of ${CELL}`);
  if (f.mirror && cols % 2) fail(`a mirrored map's width must be a multiple of ${CELL * 2}`);
  if (f.rows) {
    if (f.mirror || f.rows.length !== rows || f.rows.some((r) => r.length !== cols)) fail(`rows: needs ${rows} strings of ${cols} cells, and no mirror`);
    f.rows.forEach((s, r) => { for (let c = 0; c < cols; c++) blocked[r * cols + c] = s[c] === '#' ? 1 : s[c] === '~' ? 2 : 0; });
  }
  for (const [i, t] of f.terrain.entries()) {
    const where = `terrain ${i}${t.name ? ` (${t.name})` : ''}`, kind = ['rock', 'water'].indexOf(t.type) + 1;
    if (!kind) fail(`${where}: type must be rock or water`);
    const [x0, y0, x1, y1] = t.rect ?? [], poly = t.poly ?? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    if (poly.length < 3 || !poly.every((p) => p.length === 2 && p.every(Number.isFinite))) fail(`${where}: needs a rect [x0, y0, x1, y1] or a poly of 3 or more [x, y]`);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!inside(poly, (c + 0.5) * CELL, (r + 0.5) * CELL)) continue; // a cell belongs to the shape its middle is in
      blocked[r * cols + c] = kind;
      if (f.mirror) blocked[r * cols + cols - 1 - c] = kind;
    }
  }
  const flip = <T extends Vec>(p: T): T => ({ ...p, x: f.width - p.x }), both = <T extends Vec>(ps: T[], other = flip<T>): T[] => (f.mirror ? ps.flatMap((p) => [{ ...p }, other(p)]) : ps.map((p) => ({ ...p })));
  const swap = (s?: Side) => (s === undefined ? undefined : (1 - s) as Side);
  const spawns = both(f.spawns);
  if (spawns.length !== 2) fail(`needs ${f.mirror ? 'one spawn (the other is mirrored)' : 'two spawns'}`);
  const zones = both(f.zones as ZoneDef[], (z) => ({ ...flip(z), home: swap(z.home), held: swap(z.held) }));
  const buildings = both(f.buildings ?? [], (b) => ({ ...flip(b), side: 1 - b.side })) as BuildingDef[];
  const stand = (p: Vec, R: number, where: string) => { // a building's ground: the cells whose middle is under its square
    const under = (v: number, i: number) => Math.abs((i + 0.5) * CELL - v) < R;
    if (p.x - R < 0 || p.y - R < 0 || p.x + R > f.width || p.y + R > f.height) fail(`${where}: off the map`);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!under(p.x, c) || !under(p.y, r)) continue;
      if (blocked[r * cols + c]) fail(`${where}: stands on rock, water or another building`);
      blocked[r * cols + c] = 3;
    }
  };
  const typeOk = (type: string | undefined, where: string) => {
    if (!BUILDINGS.some((t) => t.id === type)) fail(`${where}: type must be one of ${BUILDINGS.map((t) => t.id).join(', ')}`);
  };
  for (const b of buildings) {
    const where = `building ${b.type} at ${b.x}, ${b.y}`;
    typeOk(b.type, where);
    if (b.side !== 0 && b.side !== 1) fail(`${where}: side must be 0 or 1`);
    stand(b, BUILDINGS.find((t) => t.id === b.type)!.radius, where);
  }
  const pads = both(f.pads ?? [], (p) => ({ ...flip(p), side: p.side === undefined ? undefined : 1 - p.side })) as PadDef[];
  for (const p of pads) { // a pad's ground is always blocked, turret or not, so flow fields never change mid-battle
    const where = `pad at ${p.x}, ${p.y}`;
    if (![undefined, 0, 1].includes(p.side)) fail(`${where}: side must be 0 or 1`);
    if (p.turret !== undefined) typeOk(p.turret, where);
    if (p.turret !== undefined && p.side === undefined) fail(`${where}: a turret needs a side`);
    if (p.kind !== undefined && (!Object.hasOwn(SITES, p.kind) || p.turret !== undefined)) fail(`${where}: kind must be one of ${Object.keys(SITES).join(', ')}, with no turret`);
    stand(p, PAD.half, where);
  }
  const m: MapDef = { id, name: f.name, width: f.width, height: f.height, cell: CELL, cols, rows, blocked, spawns: spawns as [Vec, Vec], zones, cover: both(f.cover), buildings, pads, theme: f.theme };
  const walk = distanceField(m, cellIndex(m, spawns[0].x, spawns[0].y)).dist;
  for (const [kind, ps] of Object.entries({ spawn: m.spawns, zone: zones, cover: m.cover })) for (const p of ps) {
    if (isBlocked(m, p.x, p.y)) fail(`${kind} at ${p.x}, ${p.y} is off the map or in rock, water or a building`);
    if (walk[cellIndex(m, p.x, p.y)] === 0x7fffffff) fail(`${kind} at ${p.x}, ${p.y} can't be reached on foot`);
  }
  for (const p of pads) if (walk[cellIndex(m, nearestOpen(m, p).x, nearestOpen(m, p).y)] === 0x7fffffff) fail(`pad at ${p.x}, ${p.y} can't be reached on foot`);
  for (const z of zones) if (!(z.r > 0) || ![undefined, 0, 1].includes(z.home) || ![undefined, 0, 1].includes(z.held) || (z.start && (z.home !== undefined || z.held !== undefined || f.mirror))) fail(`zone at ${z.x}, ${z.y}: needs r > 0, home and held 0 or 1, and a start zone neither (and no mirror)`);
  return m;
}

/** Is a point inside a polygon? (how many edges a ray to the right crosses) */
export function inside(poly: number[][], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}

const FILES: Record<string, MapFile> = { open, large, choke, lanes, bastion, firebase }; // a new map: its file, its import, its name here
export const MAPS: Record<string, () => MapDef> = Object.fromEntries(Object.entries(FILES).map(([id, f]) => [id, () => loadMap(id, f)]));

/** Column of x. A point exactly on a cell edge goes to the cell nearer the map centre, so x and width-x mirror exactly. */
export function colOf(m: MapDef, x: number): number {
  const c = x * 2 < m.width ? Math.floor(x / m.cell) : Math.ceil(x / m.cell) - 1;
  return Math.min(m.cols - 1, Math.max(0, c));
}

export function cellIndex(m: MapDef, x: number, y: number): number {
  const c = colOf(m, x);
  const r = Math.min(m.rows - 1, Math.max(0, Math.floor(y / m.cell)));
  return r * m.cols + c;
}

export function isBlocked(m: MapDef, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return true;
  return m.blocked[cellIndex(m, x, y)] !== 0;
}

/** Nearest open point (cell centre if p is blocked), clamped to the map. */
/** Where a side's drop ships enter: its own map edge, level with its HQ (mirrored). */
export function dropEntry(m: { width: number; spawns: Vec[] }, side: Side): Vec {
  return { x: side === 0 ? 2 : m.width - 2, y: m.spawns[side].y };
}

export function nearestOpen(m: MapDef, p: Vec): Vec {
  const x = Math.min(m.width - 1, Math.max(1, p.x));
  const y = Math.min(m.height - 1, Math.max(1, p.y));
  if (!isBlocked(m, x, y)) return { x, y };
  const c0 = colOf(m, x), r0 = Math.floor(y / m.cell);
  for (let rad = 1; rad < Math.max(m.cols, m.rows); rad++) {
    let best: Vec | null = null, bestD = Infinity;
    for (let r = r0 - rad; r <= r0 + rad; r++) {
      for (let c = c0 - rad; c <= c0 + rad; c++) {
        if (c < 0 || r < 0 || c >= m.cols || r >= m.rows || m.blocked[r * m.cols + c]) continue;
        const cx = (c + 0.5) * m.cell, cy = (r + 0.5) * m.cell;
        const d = (cx - x) ** 2 + (cy - y) ** 2;
        // ties go to the candidate nearer the centre line, so mirrored queries pick mirrored cells
        if (d < bestD - 1e-9 || (d < bestD + 1e-9 && best && Math.abs(cx * 2 - m.width) < Math.abs(best.x * 2 - m.width))) { bestD = Math.min(d, bestD); best = { x: cx, y: cy }; }
      }
    }
    if (best) return best;
  }
  return { x, y };
}
