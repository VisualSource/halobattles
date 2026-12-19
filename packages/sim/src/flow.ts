import { isBlocked } from './map.ts';
import type { MapDef } from './types.ts';

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const COST = [10, 10, 10, 10, 14, 14, 14, 14];
const OPP = [1, 0, 3, 2, 7, 6, 5, 4];

/** Per-cell direction index (0..7) towards goal, -1 = goal/unreachable. Dijkstra, no corner cutting. */
export function buildFlow(m: MapDef, goal: number): Int8Array {
  return dijkstra(m, goal).dir;
}

/** Walking distance in metres between two points (Infinity if unreachable). Stops as soon as `to` is settled. */
export function groundDist(m: MapDef, fromCell: number, toCell: number): number {
  const d = dijkstra(m, toCell, fromCell).dist[fromCell];
  return d === 0x7fffffff ? Infinity : (d / 10) * m.cell;
}

/** Walking-distance field to `goal`: dist in tenths of a cell (0x7fffffff = unreachable), dir = next step towards it. */
export function distanceField(m: MapDef, goal: number): { dir: Int8Array; dist: Int32Array } {
  return dijkstra(m, goal);
}

/** The next cell from `cell` along a field's directions, or -1 at the goal / when unreachable. */
export function stepToward(m: MapDef, dir: Int8Array, cell: number): number {
  const k = dir[cell];
  if (k < 0) return -1;
  const c = cell % m.cols;
  return (cell - c + DY[k] * m.cols) + c + DX[k];
}

/** True when a body of half-width r can go straight from a to b without touching a blocked cell. */
export function clearLine(m: MapDef, ax: number, ay: number, bx: number, by: number, r: number): boolean {
  const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy), n = Math.ceil(d / (m.cell / 2));
  if (!n) return true;
  const px = (-dy / d) * r, py = (dx / d) * r;
  for (let i = 1; i <= n; i++) {
    const x = ax + (dx * i) / n, y = ay + (dy * i) / n;
    if (isBlocked(m, x + px, y + py) || isBlocked(m, x - px, y - py)) return false;
  }
  return true;
}

function dijkstra(m: MapDef, goal: number, stopAt = -1): { dir: Int8Array; dist: Int32Array } {
  const n = m.cols * m.rows;
  const dist = new Int32Array(n).fill(0x7fffffff);
  const dir = new Int8Array(n).fill(-1);
  const heap: number[] = []; // packed dist*n + cell; small grids so a plain binary heap is enough
  const push = (v: number) => {
    heap.push(v);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p] <= heap[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = (): number => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l] < heap[s]) s = l;
        if (r < heap.length && heap[r] < heap[s]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]]; i = s;
      }
    }
    return top;
  };
  dist[goal] = 0;
  push(goal);
  while (heap.length) {
    const v = pop();
    const cell = v % n, d = (v - cell) / n;
    if (d > dist[cell]) continue;
    if (cell === stopAt) break;
    const c = cell % m.cols, r = (cell - c) / m.cols;
    for (let k = 0; k < 8; k++) {
      const nc = c + DX[k], nr = r + DY[k];
      if (nc < 0 || nr < 0 || nc >= m.cols || nr >= m.rows) continue;
      const ni = nr * m.cols + nc;
      if (m.blocked[ni]) continue;
      if (k >= 4 && (m.blocked[r * m.cols + nc] || m.blocked[nr * m.cols + c])) continue;
      const nd = d + COST[k];
      if (nd < dist[ni]) {
        dist[ni] = nd;
        // neighbour reached from this cell, so it should step back towards it
        dir[ni] = OPP[k];
        push(nd * n + ni);
      } else if (nd === dist[ni]) {
        // equal routes: prefer the parent nearer the centre line, then the lower row, so mirrored fields mirror
        // (scan order picked differently for the two sides and broke the exact-mirror test)
        const pc = nc + DX[dir[ni]], pr = nr + DY[dir[ni]], mid = (cc: number) => Math.abs(cc * 2 + 1 - m.cols);
        if (mid(c) < mid(pc) || (mid(c) === mid(pc) && r < pr)) dir[ni] = OPP[k];
      }
    }
  }
  return { dir, dist };
}

/** Shared flow-field cache keyed by goal cell. */
export class FlowCache {
  map: MapDef;
  cache = new Map<number, Int8Array>();
  constructor(map: MapDef) { this.map = map; }
  get(goal: number): Int8Array {
    let f = this.cache.get(goal);
    if (!f) {
      // shortcut: wipe-all eviction; upgrade to LRU if big maps thrash the cache
      if (this.cache.size > 256) this.cache.clear();
      f = buildFlow(this.map, goal);
      this.cache.set(goal, f);
    }
    return f;
  }
}
