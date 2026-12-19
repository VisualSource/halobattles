import { describe, expect, it } from 'vitest';
import { MAPS, UNIT_BY_ID, createWorld, isBlocked, step, type World } from '../src/index.ts';

/** One squad of `type` at `from`, ordered to `to`; the enemy is parked in a far corner. */
function walk(map: string, type: string, from: { x: number; y: number }, to: { x: number; y: number }): World {
  const w = createWorld({ map: MAPS[map](), seed: 1, jitter: 0, armies: [[{ type, squads: 1 }], [{ type: 'marine', squads: 1 }]] });
  for (const u of w.units) if (u.side === 1) { u.x = w.map.width - 5; u.y = 5; } else { u.x = from.x + u.slotX; u.y = from.y + u.slotY; }
  step(w, [{ side: 0, squads: [0], kind: 'move', ...to }]);
  return w;
}

describe('movement', () => {
  it('goes straight when nothing is in the way (not in 45 degree legs)', () => {
    const from = { x: 30, y: 100 }, to = { x: 200, y: 150 }, w = walk('large', 'marine', from, to), d = Math.hypot(to.x - from.x, to.y - from.y);
    for (let i = 0; i < 20 * 60 && w.squads[0].order.kind === 'move'; i++) {
      step(w);
      const s = w.squads[0];
      expect(Math.abs((s.cx - from.x) * (to.y - from.y) - (s.cy - from.y) * (to.x - from.x)) / d).toBeLessThan(3); // m off the line
    }
    expect(w.squads[0].order.kind).toBe('none');
  });

  for (const type of ['marine', 'warthog', 'scorpion', 'artillery']) {
    it(`${type} gets round a wall without entering it, and stops there`, () => {
      const to = { x: 220, y: 100 }, w = walk('choke', type, { x: 100, y: 100 }, to);
      for (let i = 0; i < 20 * 80; i++) { step(w); for (const u of w.units) if (u.side === 0) expect(isBlocked(w.map, u.x, u.y)).toBe(false); }
      expect(Math.hypot(w.squads[0].cx - to.x, w.squads[0].cy - to.y)).toBeLessThan(5);
      for (const u of w.units) if (u.side === 0) expect(u.speed).toBeLessThan(0.5); // not circling its goal
    });
  }

  it('vehicles turn and pick up speed over time', () => {
    const w = walk('large', 'scorpion', { x: 100, y: 120 }, { x: 40, y: 120 }), u = w.units[0], t = UNIT_BY_ID.get('scorpion')!; // starts facing +x: an about-turn
    for (let i = 0; i < 10; i++) step(w);
    expect(Math.abs(u.facing)).toBeLessThanOrEqual((t.turn * Math.PI) / 180 * 0.56);
    expect(u.speed).toBeLessThan(1);
    for (let i = 0; i < 80; i++) step(w);
    expect(u.speed).toBeGreaterThan(t.speed * 0.9);
  });
});
