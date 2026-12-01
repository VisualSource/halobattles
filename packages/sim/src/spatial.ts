import type { Unit } from './types.ts';

/** Uniform grid of alive units, rebuilt every tick. */
export class SpatialHash {
  size: number;
  cols: number;
  rows: number;
  buckets: Unit[][];
  constructor(width: number, height: number, size = 16) {
    this.size = size;
    this.cols = Math.ceil(width / size);
    this.rows = Math.ceil(height / size);
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
  }
  rebuild(units: Unit[]): void {
    for (const b of this.buckets) b.length = 0;
    for (const u of units) if (u.alive) this.buckets[this.key(u.x, u.y)].push(u);
  }
  key(x: number, y: number): number {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.size)));
    const r = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.size)));
    return r * this.cols + c;
  }
  /** Calls fn for every unit within r of (x,y). Order is deterministic (bucket, then insertion). */
  query(x: number, y: number, r: number, fn: (u: Unit, d2: number) => void): void {
    const c0 = Math.max(0, Math.floor((x - r) / this.size)), c1 = Math.min(this.cols - 1, Math.floor((x + r) / this.size));
    const r0 = Math.max(0, Math.floor((y - r) / this.size)), r1 = Math.min(this.rows - 1, Math.floor((y + r) / this.size));
    const rr = r * r;
    for (let row = r0; row <= r1; row++) {
      for (let c = c0; c <= c1; c++) {
        for (const u of this.buckets[row * this.cols + c]) {
          const d2 = (u.x - x) ** 2 + (u.y - y) ** 2;
          if (d2 <= rr) fn(u, d2);
        }
      }
    }
  }
}
