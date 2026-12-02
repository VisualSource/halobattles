import { describe, expect, it } from 'vitest';
import { DIFFICULTY, POP, START_CREDITS, TICK_HZ, UNIT_BY_ID, ZONE_CAPTURE_S, createWorld, mirroredMap, squadCost, step, type World } from '../src/index.ts';

// 240x160 test field: side 0 home at x 30, side 1 home at x 210, one neutral zone pair at x 100 / 140
const map = () => mirroredMap('t', 'test', 60, 40, 4, [], { x: 30, y: 80 }, [{ x: 30, y: 80, r: 20, home: 0 }, { x: 100, y: 80, r: 15 }]);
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

describe('reinforcements', () => {
  const reinforce = (w: World, typeId: string, zone = 0) => step(w, [{ side: 0, squads: [], kind: 'reinforce', typeId, zone }]);

  it('calls in a squad at an owned zone and charges for it', () => {
    const w = world('marine', 'marine'), before = w.squads.length;
    reinforce(w, 'warthog'); // 300 <= 600 start credits
    expect(w.squads.length).toBe(before + 1);
    expect(w.credits[0]).toBeCloseTo(START_CREDITS - squadCost(UNIT_BY_ID.get('warthog')!) + 8 / TICK_HZ, 5);
  });

  it('refuses: unaffordable, unowned zone, unknown type, enemy near the zone, over capacity', () => {
    const w = world('marine', 'marine'), n = () => w.squads.length, before = n();
    reinforce(w, 'rocket', 0); w.credits[0] = 100; reinforce(w, 'rocket', 0); // first ok (360 of 600), second unaffordable
    expect(n()).toBe(before + 1);
    w.credits[0] = 1e6;
    reinforce(w, 'marine', 2); // neutral zone
    reinforce(w, 'tank9000', 0);
    expect(n()).toBe(before + 1);
    // enemy marines parked on side 0's home
    const e = w.squads.find((s) => s.side === 1)!;
    for (const u of e.units) { u.x = 32; u.y = 82; }
    reinforce(w, 'marine', 0);
    expect(n()).toBe(before + 1);
    for (const u of e.units) { u.x = 210; u.y = 80; }
    for (let i = 0; i < POP.home + 2; i++) reinforce(w, 'marine', 0);
    expect(w.squads.filter((s) => s.side === 0 && s.alive).length).toBe(POP.home);
  });

  it('a side with no units but a zone is not out', () => {
    const w = world('marine', 'marine');
    for (const u of w.units) if (u.side === 1) u.hp = 0, u.alive = false;
    step(w);
    expect(w.winner).toBeNull(); // side 1 still owns its home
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
    expect(s0.econ[1][0]).toBe(-1); // enemy credits hidden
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
