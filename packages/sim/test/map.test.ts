import { describe, expect, it } from 'vitest';
import { MAPS, cellIndex, findMap, generate, createWorld, loadMap, type MapFile } from '../src/index.ts';

const file = (o: Partial<MapFile> = {}): MapFile => ({ name: 'T', width: 80, height: 80, spawns: [{ x: 10, y: 40 }, { x: 70, y: 40 }], terrain: [], zones: [], cover: [], ...o });

describe('map files', () => {
  it('all load', () => { for (const load of Object.values(MAPS)) expect(load().blocked.length).toBeGreaterThan(0); });

  it('fills polygons, and mirrors terrain, zones and who holds them', () => {
    const m = loadMap('t', file({ mirror: true, spawns: [{ x: 10, y: 40 }], terrain: [{ type: 'rock', poly: [[0, 0], [24, 0], [0, 24]] }], zones: [{ x: 20, y: 60, r: 8, held: 0 }] }));
    const at = (x: number, y: number) => m.blocked[cellIndex(m, x, y)];
    expect([at(2, 2), at(78, 2), at(22, 22), at(58, 22)]).toEqual([1, 1, 0, 0]);
    expect(m.zones.map((z) => [z.x, z.held])).toEqual([[20, 0], [60, 1]]);
    expect(createWorld({ map: m, seed: 1, armies: [[], []] }).zones.map((z) => z.owner)).toEqual([0, 1]);
  });

  it('says what is wrong with a bad file', () => {
    const wall = { type: 'rock', rect: [36, 0, 44, 80] };
    const bad: [Partial<MapFile>, RegExp][] = [
      [{ width: 81 }, /multiples of 4/],
      [{ spawns: [{ x: 10, y: 40 }] }, /two spawns/],
      [{ terrain: [{ type: 'lava', rect: [0, 0, 8, 8] }] }, /rock or water/],
      [{ terrain: [{ type: 'rock', name: 'hill' }] }, /hill.*needs a rect/],
      [{ terrain: [{ type: 'rock', rect: [36, 32, 44, 48] }], cover: [{ x: 40, y: 40 }] }, /cover at 40, 40 is off the map or in rock/],
      [{ zones: [{ x: 90, y: 40, r: 5 }] }, /zone at 90, 40 is off the map/],
      [{ terrain: [wall] }, /can't be reached/],
      [{ zones: [{ x: 40, y: 40, r: 5, home: 2 }] }, /home and held/],
    ];
    for (const [o, msg] of bad) expect(() => loadMap('t', file(o))).toThrow(msg);
  });
});

describe('generated maps', () => {
  it('the same seed is always the same map; every one loads, with its zones and headquarters', () => {
    expect(generate({ seed: 5 })).toEqual(generate({ seed: 5 }));
    expect(generate({ seed: 5 }).rows).not.toEqual(generate({ seed: 6 }).rows);
    for (let seed = 1; seed <= 15; seed++) for (const kind of ['planet', 'stronghold', 'skirmish']) {
      const m = findMap(`${kind}:${seed}`)!();
      expect(m.zones.filter((z) => z.home === undefined).length).toBeGreaterThanOrEqual(3);
      expect(m.buildings.filter((b) => b.type === 'hq').map((b) => b.side)).toEqual(kind === 'skirmish' ? [1, 0] : [1]);
      expect(m.spawns[0].x).toBeLessThanOrEqual(m.spawns[1].x); // the attacker lands on the left: its drop ships come from there
      for (const z of m.zones) m.blocked.forEach((b, i) => { // no zone clips rock
        if (b === 1) expect(Math.hypot(((i % m.cols) + 0.5) * m.cell - z.x, (Math.floor(i / m.cols) + 0.5) * m.cell - z.y)).toBeGreaterThanOrEqual(z.r);
      });
      for (const [i, a] of m.pads.entries()) for (const b of m.pads.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(40); // no turrets side by side
      for (const c of m.cover) for (const z of m.zones) expect(Math.hypot(c.x - z.x, c.y - z.y)).toBeGreaterThan(z.r); // cover rings around zones, not in them
      if (kind !== 'skirmish') continue;
      // a skirmish map is exactly fair: ground, zones, pads and buildings mirror left to right with the sides swapped
      expect(m.blocked.every((b, i) => b === m.blocked[i - (i % m.cols) + m.cols - 1 - (i % m.cols)])).toBe(true);
      const twin = (o: { x: number; y: number; side?: number; home?: number }) => ({ ...o, x: m.width - o.x, ...(o.side !== undefined && { side: 1 - o.side }), ...(o.home !== undefined && { home: 1 - o.home }) });
      const key = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort());
      for (const xs of [m.zones, m.pads, m.buildings, m.cover] as { x: number; y: number }[][]) expect(xs.map((o) => key(twin(o))).sort()).toEqual(xs.map(key).sort());
    }
    expect(findMap('planet:x')).toBeUndefined();
  }, 30_000); // 45 maps
});
