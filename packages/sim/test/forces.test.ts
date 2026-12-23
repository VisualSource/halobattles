import { describe, expect, it } from 'vitest';
import { DIFFICULTY, TICK_HZ, createMatch, parseForces, step } from '../src/index.ts';

describe('setup forces', () => {
  it('put the field, the reserve and a side-only orbit wave where they belong', () => {
    const forces = { field: { marine: 2 }, reserve: { scorpion: 3 }, orbit: { at: 2, ships: 1, units: { warthog: 2 } } };
    const m = createMatch({ seed: 1, map: 'bastion', bots: [DIFFICULTY.normal, DIFFICULTY.normal], forces: [forces, null] }), w = m.world;
    expect(w.squads.filter((s) => s.side === 0 && s.alive).map((s) => s.type.id)).toEqual(['marine', 'marine']);
    expect(w.reserve[0]).toEqual({ scorpion: 3 });
    for (let i = 0; i < 2 * TICK_HZ + 1; i++) step(w);
    expect([w.orbit[0], w.orbit[1].units]).toEqual([{ ships: 1, units: { warthog: 2 } }, {}]); // side 1 keeps its default wave (150 s)
    expect(m.forces[1].orbit?.at).toBe(150);
  });

  it('refuse what a client may not send', () => {
    const ok = { field: { marine: 2 }, reserve: {}, orbit: null };
    expect(parseForces(ok)).toEqual(ok);
    for (const bad of [
      { ...ok, field: { hq: 1 } }, // a building
      { ...ok, field: { marine: 1.5 } },
      { ...ok, reserve: { marine: 999 } },
      { ...ok, orbit: { at: 10, ships: 1, units: { hornet: 1 } } }, // air can't ride a drop ship
      { ...ok, orbit: { at: 0, ships: 1, units: {} } },
      { ...ok, field: ['marine'] },
      null,
    ]) expect(parseForces(bad)).toBeNull();
  });
});
