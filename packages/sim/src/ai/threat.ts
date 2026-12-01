import type { MapDef, UnitType, Vec } from '../types.ts';

export interface Threat { type: UnitType; count: number; x: number; y: number; w: number }

const REACH_PAD = 8; // m beyond weapon range still counted as dangerous

/** Per-cell danger (enemy dps that could reach the cell), built only from what this side has seen. */
export function threatGrid(m: MapDef, threats: Threat[]): Float32Array {
  const g = new Float32Array(m.cols * m.rows);
  for (const t of threats) {
    const r = t.type.range + REACH_PAD, rc = Math.ceil(r / m.cell), dps = t.type.dps * t.count * t.w;
    const c0 = Math.floor(t.x / m.cell), r0 = Math.floor(t.y / m.cell);
    for (let row = Math.max(0, r0 - rc); row <= Math.min(m.rows - 1, r0 + rc); row++) {
      for (let c = Math.max(0, c0 - rc); c <= Math.min(m.cols - 1, c0 + rc); c++) {
        if (((c + 0.5) * m.cell - t.x) ** 2 + ((row + 0.5) * m.cell - t.y) ** 2 <= r * r) g[row * m.cols + c] += dps;
      }
    }
  }
  return g;
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const STEP = [10, 10, 10, 10, 14, 14, 14, 14];

/**
 * A* where each step costs distance * (1 + threat / scale): a route that trades distance for safety.
 * Returns waypoints about `spacing` cells apart ending at `to`, and the path's total threat exposure.
 */
export function safePath(m: MapDef, grid: Float32Array, from: Vec, to: Vec, o: { air: boolean; scale: number; spacing?: number }): { points: Vec[]; exposure: number; cost: number; length: number } {
  const n = m.cols * m.rows;
  const cell = (p: Vec) => Math.min(m.rows - 1, Math.max(0, Math.floor(p.y / m.cell))) * m.cols + Math.min(m.cols - 1, Math.max(0, Math.floor(p.x / m.cell)));
  const start = cell(from), goal = cell(to);
  const gc = goal % m.cols, gr = (goal - gc) / m.cols;
  const h = (i: number) => { const c = i % m.cols, r = (i - c) / m.cols, dx = Math.abs(c - gc), dy = Math.abs(r - gr); return 10 * Math.max(dx, dy) + 4 * Math.min(dx, dy); };
  const cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  // ties (equal f) go to the cell nearer the vertical centre line, then the lower row: a rule that mirrors with the map
  const mid = (i: number) => Math.abs((i % m.cols) * 2 + 1 - m.cols);
  const less = (a: [number, number, number], b: [number, number, number]) =>
    a[0] < b[0] - 1e-9 || (a[0] < b[0] + 1e-9 && (a[1] < b[1] || (a[1] === b[1] && a[2] - (a[2] % m.cols) < b[2] - (b[2] % m.cols))));
  const heap: [number, number, number][] = [];
  const push = (f: number, i: number) => {
    heap.push([f, mid(i), i]);
    for (let k = heap.length - 1; k > 0;) { const p = (k - 1) >> 1; if (!less(heap[k], heap[p])) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1; let s = k;
        if (l < heap.length && less(heap[l], heap[s])) s = l;
        if (r < heap.length && less(heap[r], heap[s])) s = r;
        if (s === k) break;
        [heap[s], heap[k]] = [heap[k], heap[s]]; k = s;
      }
    }
    return top[2];
  };
  const blocked = (i: number) => !o.air && m.blocked[i] === 1;
  cost[start] = 0;
  push(h(start), start);
  while (heap.length) {
    const i = pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === goal) break;
    const c = i % m.cols, r = (i - c) / m.cols;
    for (let k = 0; k < 8; k++) {
      const nc = c + DX[k], nr = r + DY[k];
      if (nc < 0 || nr < 0 || nc >= m.cols || nr >= m.rows) continue;
      const j = nr * m.cols + nc;
      if (blocked(j) && j !== goal) continue;
      if (k >= 4 && (blocked(r * m.cols + nc) || blocked(nr * m.cols + c))) continue;
      const nd = cost[i] + STEP[k] * (1 + grid[j] / o.scale);
      const tie = Math.abs(nd - cost[j]) < 1e-9 && prev[j] >= 0 && mid(i) < mid(prev[j]); // same rule for equal-cost parents
      if (nd < cost[j] - 1e-9 || tie) { cost[j] = Math.min(nd, cost[j]); prev[j] = i; push(nd + h(j), j); }
    }
  }
  if (prev[goal] < 0 && goal !== start) return { points: [to], exposure: Infinity, cost: Infinity, length: Infinity }; // unreachable: go direct
  const cells: number[] = [];
  for (let i = goal; i !== -1; i = prev[i]) cells.push(i);
  cells.reverse();
  let exposure = 0, length = 0;
  for (let k = 0; k < cells.length; k++) {
    exposure += grid[cells[k]];
    if (k) length += (cells[k] % m.cols !== cells[k - 1] % m.cols && Math.abs(cells[k] - cells[k - 1]) !== 1 ? Math.SQRT2 : 1) * m.cell;
  }
  const spacing = o.spacing ?? 6, points: Vec[] = [];
  for (let k = spacing; k < cells.length - 1; k += spacing) {
    const i = cells[k], c = i % m.cols;
    points.push({ x: (c + 0.5) * m.cell, y: ((i - c) / m.cols + 0.5) * m.cell });
  }
  points.push(to);
  return { points, exposure, cost: cost[goal], length };
}
