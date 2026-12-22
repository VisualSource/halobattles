import { describe, expect, it } from 'vitest';
import { MAPS, buildView, cellIndex, encodeInit, encodeSnap, findMap, generate, createWorld, loadMap, spawnSquad, step, type MapFile } from '../src/index.ts';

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
    let wet = 0;
    for (let seed = 1; seed <= 15; seed++) for (const kind of ['planet', 'stronghold', 'skirmish']) {
      const m = findMap(`${kind}:${seed}`)!();
      if (m.blocked.includes(2)) wet++;
      expect(m.zones.filter((z) => z.home === undefined).length).toBeGreaterThanOrEqual(3);
      expect(m.buildings.filter((b) => b.type === 'hq').map((b) => b.side)).toEqual(kind === 'skirmish' ? [1, 0] : [1]);
      expect(m.spawns[1].x - m.spawns[0].x).toBeGreaterThan(Math.abs(m.spawns[1].y - m.spawns[0].y)); // the attacker lands on the left, across from the base: its drop ships come from there
      for (const z of m.zones) m.blocked.forEach((b, i) => { // no zone clips rock or water
        if (b === 1 || b === 2) expect(Math.hypot(((i % m.cols) + 0.5) * m.cell - z.x, (Math.floor(i / m.cols) + 0.5) * m.cell - z.y)).toBeGreaterThanOrEqual(z.r);
      });
      const [h, t] = m.spawns, halves = [0, 0]; // zones spread either side of the home-to-home line, within one
      for (const z of m.zones.filter((z) => z.home === undefined)) {
        const c = ((t.x - h.x) * (z.y - h.y) - (t.y - h.y) * (z.x - h.x)) / Math.hypot(t.x - h.x, t.y - h.y);
        if (Math.abs(c) >= 18) halves[c < 0 ? 0 : 1]++;
      }
      expect(Math.abs(halves[0] - halves[1])).toBeLessThanOrEqual(1);
      for (const [i, a] of m.pads.entries()) for (const b of m.pads.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(40); // no turrets side by side
      for (const c of m.cover) for (const z of m.zones) expect(Math.hypot(c.x - z.x, c.y - z.y)).toBeGreaterThan(z.r); // cover rings around zones, not in them
      if (kind !== 'skirmish') continue;
      // a skirmish map is exactly fair: ground, zones, pads and buildings mirror left to right with the sides swapped
      expect(m.blocked.every((b, i) => b === m.blocked[i - (i % m.cols) + m.cols - 1 - (i % m.cols)])).toBe(true);
      const twin = (o: { x: number; y: number; side?: number; home?: number }) => ({ ...o, x: m.width - o.x, ...(o.side !== undefined && { side: 1 - o.side }), ...(o.home !== undefined && { home: 1 - o.home }) });
      const key = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort());
      for (const xs of [m.zones, m.pads, m.buildings, m.cover] as { x: number; y: number }[][]) expect(xs.map((o) => key(twin(o))).sort()).toEqual(xs.map(key).sort());
    }
    expect(wet).toBeGreaterThan(5); // straits and ponds: some maps are wet, by theme
    expect(findMap('planet:x')).toBeUndefined();
  }, 30_000); // 45 maps

  it("an assault's attacker lands at one of its start zones, picked by the match's seed", () => {
    const m = findMap('planet:3')!(), starts = m.zones.filter((z) => z.start);
    expect(starts.length).toBeGreaterThan(1);
    const picked = new Set<number>();
    for (let seed = 1; seed <= 20; seed++) {
      const w = createWorld({ map: m, seed, armies: [[], []] }), home = w.zones.filter((z) => z.home === 0);
      expect(home).toHaveLength(1);
      expect(home[0].start && w.map.spawns[0]).toEqual({ x: home[0].x, y: home[0].y });
      expect(w.zones[w.zones.indexOf(home[0])].owner).toBe(0);
      picked.add(w.zones.indexOf(home[0]));
    }
    expect(picked.size).toBe(starts.length); // every one comes up
  });

  it("the defender doesn't know where the attacker landed until it sees the zone", () => {
    const m = findMap('planet:3')!();
    let seed = 1;
    while (createWorld({ map: m, seed, armies: [[], []] }).map.spawns[0].x === m.spawns[0].x) seed++; // a forward start
    const w = createWorld({ map: m, seed, armies: [[], []] }), i = w.zones.findIndex((z) => z.home === 0);
    const v = buildView(w, 1), snap = encodeSnap(w, [], [null, null], 1, false, 1), init = encodeInit(w, ['', ''], 1);
    expect([v.zones[i].owner, v.zones[i].home, snap.zones[i][0], init.map.zones[i].home]).toEqual([-1, undefined, -1, undefined]);
    expect([v.map.spawns[0], init.map.spawns[0]]).toEqual([m.spawns[0], m.spawns[0]]); // the landing room, as on the map
    expect(snap.econ[0][1]).toBe(-1); // the cap would count its zones
    expect(buildView(w, 0).zones[i].owner).toBe(0); // the attacker knows its own
    w.sandbox = true; // no armies: outside the sandbox the match would end at once (and spawning is the sandbox's)
    step(w, []);
    expect(buildView(w, 1).zones[i].owner).toBe(-1); // still unseen after a tick
    expect(spawnSquad(w, 1, 'warthog', w.zones[i].x + 10, w.zones[i].y)).toBe(true);
    for (let t = 0; t < 5; t++) step(w, []); // fog updates every few ticks
    expect([buildView(w, 1).zones[i].owner, buildView(w, 1).zones[i].home]).toEqual([0, 0]); // seen
  });
});
