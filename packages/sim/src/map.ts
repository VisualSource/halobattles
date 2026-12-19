import type { MapDef, Side, Vec, ZoneDef } from './types.ts';

type Rect = [c0: number, r0: number, c1: number, r1: number]; // inclusive cells

/** Builds a map mirrored left/right from rocks and zones placed on the left half (side 0's home zone gets home: 0). */
export function mirroredMap(id: string, name: string, cols: number, rows: number, cell: number, rocksLeft: Rect[], spawnLeft: Vec, zonesLeft: ZoneDef[] = [], coverLeft: Vec[] = []): MapDef {
  const blocked = new Uint8Array(cols * rows);
  for (const [c0, r0, c1, r1] of rocksLeft) {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        blocked[r * cols + c] = 1;
        blocked[r * cols + (cols - 1 - c)] = 1;
      }
    }
  }
  const width = cols * cell;
  return {
    id, name, width, height: rows * cell, cell, cols, rows, blocked,
    spawns: [{ ...spawnLeft }, { x: width - spawnLeft.x, y: spawnLeft.y }],
    // interleaved left/right so zone i and i^1 are mirror pairs
    zones: zonesLeft.flatMap((z) => [{ ...z }, { ...z, x: width - z.x, home: z.home === undefined ? undefined : 1 as const }]),
    cover: coverLeft.flatMap((c) => [{ ...c }, { x: width - c.x, y: c.y }]),
  };
}

export const MAPS: Record<string, () => MapDef> = {
  open: () => mirroredMap('open', 'Open Field', 60, 40, 4,
    [[14, 6, 16, 9], [20, 27, 23, 30], [25, 15, 27, 17], [9, 30, 10, 33]],
    { x: 32, y: 80 }, [],
    [{ x: 94, y: 66 }, { x: 102, y: 116 }, { x: 98, y: 34 }, { x: 76, y: 90 }]),
  // room to manoeuvre: flanks need space beside a ~70 m wide army line
  large: () => mirroredMap('large', 'Large Field', 100, 60, 4,
    [[22, 8, 25, 12], [34, 44, 38, 48], [42, 24, 45, 28], [14, 46, 16, 50], [30, 16, 31, 19]],
    { x: 40, y: 120 }, [],
    [{ x: 162, y: 106 }, { x: 164, y: 186 }, { x: 170, y: 60 }, { x: 140, y: 130 }]),
  // a 32 m wall down the middle (cols 36-43) with two 20 m gaps (rows 8-12 and 37-41): two routes, chokes to hold
  choke: () => mirroredMap('choke', 'Chokepoints', 80, 50, 4,
    [[36, 0, 39, 7], [36, 13, 39, 36], [36, 42, 39, 49], [20, 22, 22, 27], [12, 6, 14, 9], [12, 40, 14, 43]],
    { x: 36, y: 100 }, [],
    [{ x: 134, y: 42 }, { x: 134, y: 158 }, { x: 106, y: 70 }, { x: 106, y: 130 }]),
  // three lanes split by two long walls (rows 15-17 and 32-34, cols 18-81) with a 32 m crossing in the middle (cols 46-53)
  lanes: () => mirroredMap('lanes', 'Lanes', 100, 50, 4,
    [[18, 15, 45, 17], [18, 32, 45, 34], [30, 6, 31, 8], [30, 41, 31, 43]],
    { x: 32, y: 100 }, [],
    [{ x: 178, y: 30 }, { x: 178, y: 170 }, { x: 174, y: 84 }, { x: 174, y: 116 }]),
  // original economy test map (480x400 m): a fortress blocks the centre so the field splits into a north lane and a
  // south lane, a river with two fords per side cuts off a southern base site, and five base sites per side run from
  // a safe home through two expansions to two contested forward sites beside the fortress
  bastion: () => mirroredMap('bastion', 'Bastion', 120, 100, 4,
    [
      [52, 40, 59, 59], [50, 44, 51, 55], [55, 36, 59, 39], [55, 60, 59, 63], // fortress (mirrors to cols 50-69)
      [0, 78, 15, 80], [22, 78, 37, 80], [44, 78, 59, 80], // river, fords at cols 16-21 and 38-43
      [20, 20, 26, 24], [36, 6, 40, 14], [36, 28, 39, 33], [28, 40, 31, 50], [8, 30, 12, 34], // north / west rocks
      [36, 64, 39, 68], [30, 86, 33, 92], // south lane and deep south (kept clear of the zones)
    ],
    { x: 40, y: 200 },
    [
      { x: 40, y: 200, r: 22, home: 0 }, // home
      { x: 90, y: 60, r: 18 }, // north expansion
      { x: 100, y: 345, r: 18 }, // deep south, across the river
      { x: 176, y: 100, r: 18 }, // forward north, beside the fortress
      { x: 180, y: 290, r: 18 }, // forward south lane
    ],
    [{ x: 66, y: 200 }, { x: 112, y: 66 }, { x: 112, y: 332 }, { x: 196, y: 90 }, { x: 198, y: 282 }]), // by the zones, towards the enemy
};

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
  return m.blocked[cellIndex(m, x, y)] === 1;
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
