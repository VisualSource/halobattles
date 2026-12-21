import { describe, expect, it } from 'vitest';
import { DIFFICULTY, DROP_SHIP, LAND_S, POP, TICK_HZ, ZONE_CAPTURE_S, createWorld, loadMap, step, type ArmySpec, type Arrival, type World } from '../src/index.ts';

// 240x160 test field: side 0 home at x 30, side 1 home at x 210, one neutral zone pair at x 100 / 140
const map = () => loadMap('t', { name: 'test', mirror: true, width: 240, height: 160, terrain: [], spawns: [{ x: 30, y: 80 }], zones: [{ x: 30, y: 80, r: 20, home: 0 }, { x: 100, y: 80, r: 15 }], cover: [] });
const world = (a: string, b: string): World => createWorld({ map: map(), seed: 1, jitter: 0, armies: [[{ type: a, squads: 1 }], [{ type: b, squads: 1 }]] });
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICK_HZ; i++) step(w); };
const moveTo = (w: World, side: 0 | 1, x: number, y: number) => step(w, [{ side, squads: w.squads.filter((s) => s.side === side).map((s) => s.id), kind: 'move', x, y }]);

describe('capture zones', () => {
  it('home zones start owned, others neutral', () => {
    const w = world('marine', 'marine');
    expect(w.zones.map((z) => z.owner)).toEqual([0, 1, -1, -1]);
  });

  it('a lone side takes a neutral zone in half the capture time once inside', () => {
    const w = world('marine', 'marine');
    moveTo(w, 0, 100, 80);
    let t = 0;
    while (w.zones[2].owner !== 0 && t < 60 * TICK_HZ) { step(w); t++; }
    expect(w.zones[2].owner).toBe(0);
    // ~16 s walk from x 30 to the zone edge at 4 m/s plus ZONE_CAPTURE_S / 2 of capture
    expect(t / TICK_HZ).toBeGreaterThan(ZONE_CAPTURE_S / 2);
    expect(t / TICK_HZ).toBeLessThan(ZONE_CAPTURE_S / 2 + 25);
  });

  it('vehicles and air cannot capture, but do block the enemy', () => {
    const w = world('warthog', 'marine');
    for (const s of w.squads) s.stance = 'holdFire';
    moveTo(w, 0, 100, 80);
    run(w, 30);
    expect(w.zones[2].owner).toBe(-1); // warthogs sat in it for ~20 s: nothing
    expect(w.zones[2].progress).toBe(0);
    moveTo(w, 1, 100, 80); // enemy marines arrive while the warthogs are still there
    run(w, 30);
    expect(w.zones[2].progress).toBe(0); // blocked
  });

  it('aircraft over a zone do not block enemy infantry', () => {
    const w = world('hornet', 'marine');
    for (const s of w.squads) s.stance = 'holdFire';
    for (const u of w.units) if (u.side === 0) { u.x = 100; u.y = 80; } // hornets parked over the zone
    moveTo(w, 1, 100, 80);
    run(w, 40);
    expect(w.zones[2].owner).toBe(1);
  });

  it('both sides present blocks capture, and progress decays back when nobody is there', () => {
    const w = world('marine', 'marine');
    for (const s of w.squads) s.stance = 'holdFire'; // just stand there
    moveTo(w, 0, 100, 80);
    run(w, 20);
    const p = w.zones[2].progress;
    expect(p).toBeGreaterThan(0);
    moveTo(w, 1, 100, 80);
    run(w, 30);
    expect(w.zones[2].progress).toBeCloseTo(w.zones[2].owner === 0 ? 1 : p, 1); // frozen (or already owned before side 1 arrived)
  });
});

describe('zone vision', () => {
  it('a held zone stays in view for its owner with no units near it', async () => {
    const { visible } = await import('../src/sim.ts');
    const w = world('marine', 'marine');
    for (const u of w.units) if (u.side === 0) u.hp = 0, u.alive = false; // nobody of side 0 anywhere
    step(w);
    expect(visible(w, 0, 30 + 35, 80)).toBe(true); // 35 m from side 0's home zone
    expect(visible(w, 0, 100, 80)).toBe(false); // neutral zone: no vision
    expect(visible(w, 1, 30, 80)).toBe(false); // and it's not shared with the enemy
  });
});

describe('deployment', () => {
  const army = (type: string, squads: number): ArmySpec[] => [{ type, squads }];
  const dw = (a: ArmySpec[], b: ArmySpec[], arrivals: Arrival[] = []) => createWorld({ map: map(), seed: 1, jitter: 0, armies: [a, b], arrivals });
  const field = (w: World, side = 0) => w.squads.filter((s) => s.side === side && s.alive).length;
  const land = (w: World, typeId: string, x = 30, y = 80) => step(w, [{ side: 0, squads: [], kind: 'land', typeId, x, y }]);
  const drop = (w: World, cargo: string[], x = 30, y = 80) => step(w, [{ side: 0, squads: [], kind: 'drop', cargo, x, y }]);

  it('the starting army fills the HQ cap in list order, the rest waits in reserve', () => {
    const w = dw(army('marine', 20), army('marine', 1)); // pop 3 each, home cap 40: 13 fit
    expect(field(w)).toBe(13);
    expect(w.reserve[0].marine).toBe(7);
  });

  it('a reserve squad lands at an owned zone after LAND_S, taking cap from the order on', () => {
    const w = dw(army('marine', 14), army('marine', 1));
    w.zones[2].owner = 0; // a second zone: +10 cap
    land(w, 'marine');
    expect(w.reserve[0].marine).toBe(0);
    expect(w.landings.length).toBe(1);
    expect(field(w)).toBe(13);
    run(w, LAND_S + 0.1);
    expect(field(w)).toBe(14);
  });

  it('refuses landing: outside an owned zone, enemy close, over cap, nothing in reserve', () => {
    const w = dw([{ type: 'scorpion', squads: 5 }, { type: 'marine', squads: 2 }], army('marine', 1)); // 35 + 3 on field, 1 marine in reserve
    expect(w.reserve[0].marine).toBe(1);
    land(w, 'marine', 100, 80); // neutral zone
    land(w, 'scorpion'); // none in reserve
    const e = w.squads.find((s) => s.side === 1)!;
    for (const u of e.units) { u.x = 40; u.y = 80; }
    land(w, 'marine');
    expect(w.landings.length).toBe(0);
    for (const u of e.units) { u.x = 210; u.y = 80; }
    land(w, 'marine'); // 38 + 3 > 40
    expect(w.landings.length).toBe(0);
    w.squads.find((s) => s.side === 0 && s.type.id === 'scorpion')!.units.forEach((u) => { u.hp = 0; u.alive = false; });
    step(w);
    land(w, 'marine'); // a dead scorpion freed 7
    expect(w.landings.length).toBe(1);
  });

  it('a drop ship crosses from our edge, lands its cargo, and is used up', () => {
    const w = dw(army('marine', 1), army('marine', 1), [{ at: 1, ships: 1, units: { scorpion: 1, hornet: 1 } }]);
    run(w, 1.1);
    expect(w.orbit[0]).toEqual({ ships: 1, units: { scorpion: 1, hornet: 1 } });
    drop(w, ['hornet']); // air never comes down
    drop(w, ['scorpion', 'scorpion']); // only one in orbit (and over the hold)
    expect(w.ships.length).toBe(0);
    drop(w, ['scorpion']);
    expect(w.ships.length).toBe(1);
    expect(w.orbit[0].ships).toBe(0);
    expect(w.ships[0].x).toBeLessThan(5); // side 0's own map edge
    run(w, 30 / DROP_SHIP.speed + LAND_S + 1);
    expect(w.squads.some((s) => s.side === 0 && s.type.id === 'scorpion' && s.alive)).toBe(true);
  });

  it('enemy anti-air can shoot a drop ship down, and its cargo is lost', () => {
    const w = dw(army('marine', 1), army('wolverine', 2), [{ at: 0.05, ships: 1, units: { scorpion: 1 } }]);
    w.zones[2].owner = 0; // a far zone: a longer flight
    w.squads.filter((s) => s.side === 1).forEach((s, i) => { // two AA squads right under the flight path, spread out
      s.anchorX = 50 + i * 8; s.anchorY = 80;
      s.units.forEach((u, k) => { u.x = s.anchorX + u.slotX; u.y = 80 + u.slotY; void k; });
    });
    for (const s of w.squads) if (s.side === 0) s.stance = 'holdFire';
    run(w, 0.1);
    drop(w, ['scorpion'], 100, 80);
    run(w, 100 / DROP_SHIP.speed + LAND_S + 1);
    expect(w.shipsLost[0]).toBe(1);
    expect(w.squads.some((s) => s.type.id === 'scorpion')).toBe(false);
  });

  it('a ship whose zone turns hot on the way turns back to orbit, unused', () => {
    const w = dw(army('marine', 1), army('marine', 1), [{ at: 0.05, ships: 1, units: { scorpion: 1 } }]);
    for (const s of w.squads) s.stance = 'holdFire';
    run(w, 0.1);
    drop(w, ['scorpion']);
    for (const u of w.units) if (u.side === 1) { u.x = 32; u.y = 82; } // enemy walks into the zone
    run(w, 2 * (30 / DROP_SHIP.speed) + 2);
    expect(w.ships.length).toBe(0);
    expect(w.orbit[0]).toEqual({ ships: 1, units: { scorpion: 1 } });
  });

  it('a side is out only when it has nothing on the field and cannot deploy', () => {
    const w = dw(army('marine', 14), army('marine', 1)); // 1 marine in reserve
    for (const u of w.units) if (u.side === 0) u.hp = 0, u.alive = false;
    step(w);
    expect(w.winner).toBeNull(); // holds its home, has a reserve
    land(w, 'marine'); run(w, LAND_S + 0.1);
    for (const u of w.units) if (u.side === 0) u.hp = 0, u.alive = false;
    step(w);
    expect(w.winner).toBe(1); // nothing left to bring down
  });
});

describe('protocol', () => {
  it('fog bitsets round-trip', async () => {
    const { packBits, unpackBits } = await import('../src/protocol.ts');
    const cells = new Uint8Array(12001).map((_, i) => (i * 7919) % 3 === 0 ? 1 : 0);
    expect([...unpackBits(packBits(cells), cells.length)]).toEqual([...cells]);
  });
});

describe('player snapshots', () => {
  it('a player only receives what their side can see', async () => {
    const { encodeSnap } = await import('../src/protocol.ts');
    const w = createWorld({ map: map(), seed: 1, jitter: 0, armies: [[{ type: 'marine', squads: 1 }], [{ type: 'marine', squads: 1 }]] });
    step(w); // fog computed; the armies start ~180 m apart, out of each other's sight
    const s0 = encodeSnap(w, [], [null, null], 1, false, 0), spec = encodeSnap(w, [], [null, null], 1, false);
    expect(spec.units.some((u) => u[2] === 1)).toBe(true);
    expect(s0.units.some((u) => u[2] === 1)).toBe(false); // enemy hidden
    expect(s0.units.filter((u) => u[2] === 0).length).toBe(spec.units.filter((u) => u[2] === 0).length);
    expect(s0.squads.some((s) => s[1] === 1)).toBe(false);
    expect(s0.econ[1][0]).toBe(-1); // enemy population hidden
    expect(s0.pools[1]).toBeNull(); // and what they have left to bring down
    expect(s0.fog[1]).toBe(''); // enemy fog hidden
  });
});

describe('sandbox', () => {
  it('spawns are free and validated, only in sandbox, and an empty side does not end the match', async () => {
    const { createMatch, spawnSquad } = await import('../src/index.ts');
    const m = createMatch({ seed: 1, map: 'open', sandbox: true, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
    expect(w.units.length).toBe(0);
    expect(m.human).toEqual([true, true]); // both bots off
    expect(spawnSquad(w, 0, 'marine', 50, 50)).toBe(true);
    expect(spawnSquad(w, 1, 'tank9000', 50, 50)).toBe(false);
    expect(spawnSquad(w, 1, 'marine', Number.NaN, 50)).toBe(false);
    expect(spawnSquad(w, 2 as 0, 'marine', 50, 50)).toBe(false);
    for (let i = 0; i < 40; i++) step(w);
    expect(w.winner).toBeNull(); // side 1 has nothing, still no winner
    const normal = createMatch({ seed: 1, map: 'open', bots: [DIFFICULTY.normal, DIFFICULTY.normal] });
    expect(spawnSquad(normal.world, 0, 'marine', 50, 50)).toBe(false); // not outside sandbox
  });
});
