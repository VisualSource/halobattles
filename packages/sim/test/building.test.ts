import { describe, expect, it } from 'vitest';
import { Commander, DIFFICULTY, PAD, TICK_HZ, buildView, encodeSnap, TIME_LIMIT, cellIndex, createWorld, loadMap, popUsed, spawnSquad, step, type MapFile } from '../src/index.ts';

const file = (o: Partial<MapFile> = {}): MapFile => ({
  name: 'T', width: 120, height: 80, spawns: [{ x: 10, y: 40 }, { x: 110, y: 20 }], terrain: [], cover: [],
  zones: [{ x: 10, y: 40, r: 8, home: 0 }, { x: 60, y: 15, r: 8 }, { x: 60, y: 65, r: 8 }], buildings: [{ type: 'hq', side: 1, x: 100, y: 50 }], ...o,
});

describe('buildings', () => {
  it('block their ground, and a bad one says why', () => {
    const m = loadMap('t', file());
    expect([m.blocked[cellIndex(m, 100, 50)], m.blocked[cellIndex(m, 94, 42)], m.blocked[cellIndex(m, 86, 50)]]).toEqual([3, 3, 0]);
    expect(() => loadMap('t', file({ buildings: [{ type: 'castle', side: 1, x: 100, y: 50 }] }))).toThrow(/type must be one of hq/);
    expect(() => loadMap('t', file({ terrain: [{ type: 'rock', rect: [96, 44, 104, 56] }] }))).toThrow(/hq at 100, 50: stands on rock/);
  });

  it('take no orders, and the side loses when its headquarters falls', () => {
    const w = createWorld({ map: loadMap('t', file()), seed: 1, armies: [[{ type: 'rocket', squads: 2 }], []] });
    const hq = w.units[w.hq[1]];
    step(w, [{ side: 1, squads: [hq.squad], kind: 'move', x: 20, y: 20 }]);
    expect([hq.x, hq.y, w.squads[hq.squad].order.kind]).toEqual([100, 50, 'none']);
    hq.hp = 300; // a nearly dead one: this is about who wins, not how long it takes
    const ours = w.squads.filter((s) => s.side === 0).map((s) => s.id);
    step(w, [{ side: 0, squads: ours, kind: 'attack', target: hq.squad }]);
    for (let i = 0; i < 60 * TICK_HZ && w.winner === null; i++) step(w);
    expect(w.winner).toBe(0);
  });

  it('at the time limit, more zones wins and a tie goes to the headquarters', () => {
    for (const [owners, winner] of [[[0, 0, 1], 0], [[0, 1, -1], 1]] as const) {
      const w = createWorld({ map: loadMap('t', file()), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] });
      w.zones.forEach((z, i) => { z.owner = owners[i]; z.progress = owners[i] === 0 ? 1 : owners[i] === 1 ? -1 : 0; });
      w.tick = TIME_LIMIT * TICK_HZ - 1;
      step(w);
      expect(w.winner).toBe(winner);
    }
  });

  it('with both headquarters standing and zones even, zone time breaks the tie, then damage', () => {
    const both = file({ buildings: [{ type: 'hq', side: 1, x: 100, y: 50 }, { type: 'hq', side: 0, x: 20, y: 60 }] });
    for (const [ticks, dealt, winner] of [[[5, 9], [100, 0], 1], [[9, 9], [100, 0], 0], [[9, 9], [0, 0], -1]] as const) {
      const w = createWorld({ map: loadMap('t', both), seed: 1, armies: [[{ type: 'marine', squads: 1 }], [{ type: 'marine', squads: 1 }]] });
      w.zones.forEach((z, i) => { z.owner = ([0, 1, -1] as const)[i]; });
      w.zoneTicks = [...ticks]; w.damageDealt = [...dealt];
      w.tick = TIME_LIMIT * TICK_HZ - 1;
      step(w);
      expect(w.winner).toBe(winner);
    }
  });

  it('two spent sides are judged at once, as at the time limit', () => {
    const w = createWorld({ map: loadMap('t', file({ buildings: [{ type: 'hq', side: 1, x: 100, y: 50 }, { type: 'hq', side: 0, x: 20, y: 60 }] })), seed: 1, armies: [[], []] });
    w.zones.forEach((z, i) => { z.owner = ([0, 0, 1] as const)[i]; });
    step(w);
    expect([w.winner, w.tick < TIME_LIMIT * TICK_HZ]).toEqual([0, true]);
  });

  it('a barracks keeps its garrison out, free, until its reserve runs out or it falls', () => {
    const w = createWorld({ map: loadMap('t', file({ buildings: [{ type: 'barracks', side: 1, x: 100, y: 50 }], zones: [{ x: 10, y: 40, r: 8, home: 0 }, { x: 110, y: 20, r: 8, home: 1 }] })), seed: 1, armies: [[{ type: 'marine', squads: 1 }], [{ type: 'marine', squads: 1 }]] }); // armies, so the match runs on
    const barracks = w.units.find((u) => u.type.id === 'barracks')!, garrison = () => w.squads.filter((s) => s.alive && s.from === barracks.id);
    expect(garrison().map((s) => s.type.id)).toEqual(['marine', 'marine']);
    expect(popUsed(w, 1)).toBe(3); // its army's marines only
    for (const u of garrison()[0].units) u.alive = false;
    for (let i = 0; i < 24 * TICK_HZ; i++) step(w);
    expect(garrison().length).toBe(1);
    for (let i = 0; i < 2 * TICK_HZ; i++) step(w);
    expect(garrison().length).toBe(2); // replaced 25 s after the loss
    expect(w.garrisonLeft.get(barracks.id)).toBe(3);
    w.garrisonLeft.set(barracks.id, 0); // its reserve used up: no more
    for (const u of garrison()[0].units) u.alive = false;
    for (let i = 0; i < 30 * TICK_HZ; i++) step(w);
    expect(garrison().length).toBe(1);
    w.garrisonLeft.set(barracks.id, 4); // nor once it has fallen
    for (const u of garrison()[0].units) u.alive = false;
    barracks.alive = false;
    for (let i = 0; i < 30 * TICK_HZ; i++) step(w);
    expect(garrison().length).toBe(0);
  });

  it("can't be placed in the sandbox", () => {
    const w = createWorld({ map: loadMap('t', file()), seed: 1, armies: [[], []] });
    w.sandbox = true;
    expect(spawnSquad(w, 0, 'hq', 40, 40)).toBe(false);
  });
});

describe('pads and turrets', () => {
  const padMap = (pads: MapFile['pads'], buildings: MapFile['buildings'] = []) => loadMap('t', file({ buildings, pads }));
  const run = (w: ReturnType<typeof createWorld>, s: number) => { for (let i = 0; i < s * TICK_HZ; i++) step(w); };
  const world = (...a: Parameters<typeof createWorld>) => { const w = createWorld(...a); w.sandbox = true; return w; }; // no winner: side 1 has no army

  it('build a turret on a held pad from the budget, or switch it, never past the budget', () => {
    const w = world({ map: padMap([{ x: 60, y: 40, side: 0 }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []], budget: [700, 0] });
    step(w, [{ side: 1, squads: [], kind: 'build', target: 0, typeId: 'gun' }]); // not side 1's pad
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'hq' }]); // not a turret
    expect(w.budget[0]).toBe(700);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'gun' }]);
    expect(w.budget[0]).toBe(300);
    run(w, PAD.buildS - 1);
    expect(w.pads[0].gun).toBe(-1); // still going up
    run(w, 1);
    const gun = w.units[w.pads[0].gun];
    expect([gun.type.id, gun.side, gun.x, gun.y]).toEqual(['gun', 0, 60, 40]);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'cannon' }]); // switch: 200
    run(w, PAD.buildS);
    expect([w.units[w.pads[0].gun].type.id, w.budget[0]]).toEqual(['cannon', 100]);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'flak' }]); // 100 left: no
    expect(w.pads[0].build).toBe(null);
    // the turret falls: no new order for PAD.rebuildS
    w.budget[0] = 1000;
    w.units[w.pads[0].gun].alive = false;
    step(w);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'gun' }]);
    expect([w.pads[0].gun, w.pads[0].build, w.budget[0]]).toEqual([-1, null, 1000]);
    run(w, PAD.rebuildS);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'gun' }]);
    expect(w.budget[0]).toBe(600);
  });

  it('turrets fire only while a generator stands', () => {
    const w = world({ map: padMap([{ x: 60, y: 40, side: 1, turret: 'gun' }], [{ type: 'generator', side: 1, x: 100, y: 60 }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] });
    const men = w.squads[0];
    step(w, [{ side: 0, squads: [men.id], kind: 'hold', x: 40, y: 40 }]);
    for (const u of men.units) { u.x = 40; u.y = 40 + (u.id % 5) - 2; }
    for (const s of w.squads) if (s.side === 0) s.stance = 'holdFire';
    w.units.find((u) => u.type.id === 'generator')!.alive = false;
    run(w, 5);
    expect(men.units.every((u) => u.hp === u.type.hp)).toBe(true);
  });

  it('an emplacement that falls is gone for good: its pad takes no builds', () => {
    const w = world({ map: padMap([{ x: 60, y: 40, side: 0, turret: 'emplacement', capturable: true }]), seed: 1, armies: [[], []] });
    w.budget[0] = 1000;
    w.units[w.pads[0].gun].alive = false;
    run(w, PAD.rebuildS + 1);
    step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'gun' }]);
    expect([w.pads[0].build, w.budget[0]]).toEqual([null, 1000]);
  });

  it('turrets kill but never become veterans', () => {
    const w = world({ map: padMap([{ x: 60, y: 40, side: 1, turret: 'gun' }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] });
    const men = w.squads[0], gun = w.squads.find((s) => s.type.id === 'gun')!;
    step(w, [{ side: 0, squads: [men.id], kind: 'hold', x: 50, y: 40 }]);
    for (const u of men.units) { u.x = 50; u.y = 40 + (u.id % 5) - 2; }
    men.stance = 'holdFire';
    run(w, 60);
    expect([men.alive, gun.xp, gun.level]).toEqual([false, 0, 0]);
  });

  it("a turret's pad can't be taken while it stands; an emplacement is taken with its pad", () => {
    for (const [capturable, taken] of [[false, false], [true, true]] as const) {
      const w = world({ map: padMap([{ x: 60, y: 40, side: 1, turret: 'cannon', capturable }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] });
      const men = w.squads[0];
      for (const s of w.squads) s.stance = 'holdFire';
      for (const u of men.units) { u.x = 52; u.y = 40 + (u.id % 5) - 2; }
      step(w, [{ side: 0, squads: [men.id], kind: 'hold', x: 52, y: 40 }]);
      run(w, 20);
      expect(w.pads[0].owner === 0).toBe(taken);
      expect(w.units[w.pads[0].gun].side === 0).toBe(taken);
    }
  });

  it('a held pad keeps watch around it, for its holder only', () => {
    const w = world({ map: padMap([{ x: 60, y: 40, side: 0 }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] }); // marines far off at the spawn
    const near = cellIndex(w.map, 72, 40);
    step(w);
    expect([w.fog[0][near], w.fog[1][near]]).toEqual([1, 0]);
  });

  it("who holds a pad shows only where it's seen, like a zone", () => {
    const w = world({ map: padMap([{ x: 60, y: 40 }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []] }); // marines 50 m off at the spawn
    step(w);
    Object.assign(w.pads[0], { owner: 1, progress: -1 }); // side 1 takes it out of side 0's sight
    step(w);
    expect([buildView(w, 0).pads[0].owner, encodeSnap(w, [], [null, null], 1, false, 0).pads[0][0], buildView(w, 1).pads[0].owner]).toEqual([-1, -1, 1]);
    for (const u of w.squads[0].units) Object.assign(u, { x: 45, y: 40 });
    step(w);
    expect(buildView(w, 0).pads[0].owner).toBe(1); // seen
  });

  it('a neutral building works for whoever takes it, and takes no turret', () => {
    for (const kind of ['sensor', 'repair'] as const) {
      const w = world({ map: padMap([{ x: 60, y: 40, kind }]), seed: 1, armies: [[{ type: 'marine', squads: 1 }], []], budget: [1000, 0] });
      const men = w.squads[0], far = cellIndex(w.map, 115, 40); // 55 m off: past a marine's sight, inside the sensor's
      for (const u of men.units) { u.x = 52; u.y = 40 + (u.id % 5) - 2; u.hp = u.type.hp / 2; }
      step(w, [{ side: 0, squads: [men.id], kind: 'hold', x: 52, y: 40 }]);
      expect([w.fog[0][far], men.units[0].hp]).toEqual([0, men.type.hp / 2]); // not held yet: nothing
      run(w, 20);
      step(w, [{ side: 0, squads: [], kind: 'build', target: 0, typeId: 'gun' }]);
      expect([w.pads[0].owner, w.budget[0]]).toEqual([0, 1000]);
      if (kind === 'sensor') expect(w.fog[0][far]).toBe(1);
      else expect(men.units[0].hp).toBeGreaterThan(men.type.hp / 2);
    }
  });
});

describe('bots and buildings', () => {
  it('a bot spends its budget on the turret that counters the enemy, on a pad it holds', () => {
    const map = loadMap('t', file({ pads: [{ x: 60, y: 40, side: 0 }, { x: 40, y: 60, side: 1 }] }));
    const w = createWorld({ map, seed: 1, armies: [[{ type: 'marine', squads: 2 }], [{ type: 'rocket', squads: 2 }]], budget: [500, 0] });
    w.tick = 10 * TICK_HZ; // time for orders (APM)
    const bot = new Commander(0, DIFFICULTY.normal);
    const build = bot.think(buildView(w, 0)).find((c) => c.kind === 'build');
    expect([build?.target, build?.typeId]).toEqual([0, 'gun']); // their own pad, not side 1's; anti-infantry against rockets
    step(w, [{ ...build!, atTick: undefined }]);
    expect(bot.think(buildView(w, 0)).some((c) => c.kind === 'build')).toBe(false); // one going up: no second
  });
});
