import { describe, expect, it } from 'vitest';
import { MAPS, TICK_HZ, UNIT_BY_ID, createWorld, hitChance, shotDamage, spawnSquad, step } from '../src/index.ts';

const range = (a: string, b: string, gap: number) => {
  const w = createWorld({ map: MAPS.open(), seed: 3, armies: [[], []] });
  w.sandbox = true;
  spawnSquad(w, 0, a, 100, 100); spawnSquad(w, 1, b, 100 + gap, 100);
  w.squads[1].stance = 'holdFire';
  step(w); // fog: nobody sees anything before the first tick
  return w;
};

describe('shooting', () => {
  it('misses more when far and when moving', () => {
    const t = UNIT_BY_ID.get('marine')!;
    expect(hitChance(t, 0, false)).toBeGreaterThan(hitChance(t, t.range, false));
    expect(hitChance(t, t.range, false)).toBeCloseTo(t.accuracy);
    expect(hitChance(t, t.range, true)).toBeCloseTo(t.accuracy / 2);
  });

  it('two guns together do the listed dps', () => {
    const s = UNIT_BY_ID.get('scorpion')!, perS = shotDamage(s, s) / s.cooldown + shotDamage(s, s, true) / s.coax!.cooldown;
    expect(perS).toBeCloseTo(s.dps);
  });

  it('a turret tracks a target behind a still hull, and holds fire until it bears', () => {
    const w = range('scorpion', 'rocket', -20), u = w.units[0], hull = u.facing;
    for (let i = 0; i < TICK_HZ; i++) step(w);
    expect(Math.abs(u.aim - hull)).toBeCloseTo(Math.PI / 3, 1); // 60 deg/s
    expect(w.projectiles.length).toBe(0);
    for (let i = 0; i < TICK_HZ * 3; i++) step(w);
    expect(u.facing).toBeCloseTo(hull);
    expect(w.damageDealt[0]).toBeGreaterThan(0);
  });

  it('the cannon takes the tank while the machine gun takes the infantry', () => {
    const w = range('scorpion', 'scorpion', 20);
    spawnSquad(w, 1, 'marine', 115, 110);
    w.squads[2].stance = 'holdFire';
    step(w); step(w);
    const u = w.units[0];
    expect(w.units[u.target].type.id).toBe('scorpion');
    expect(w.units[u.target2].type.id).toBe('marine');
  });
});

describe('running infantry over', () => {
  const pass = (kind: 'move' | 'hold') => {
    const w = range('warthog', 'marine', 30);
    w.squads[0].stance = 'holdFire';
    const hurt = new Set<number>(), down = new Set<number>();
    for (let i = 0; i < TICK_HZ * 5; i++) {
      step(w, i ? [] : [{ side: 0, squads: [0], kind, x: 160, y: 100 }, { side: 1, squads: [1], kind: 'hold' }]);
      for (const u of w.units) if (u.side === 1) { if (u.hp < u.type.hp) hurt.add(u.id); if (u.down > 0) down.add(u.id); }
    }
    return { w, hurt, down };
  };

  it('a warthog at speed hurts and throws the men in its path, once each, and gets through', () => {
    const { w, hurt, down } = pass('move');
    expect(hurt.size).toBeGreaterThan(0);
    expect([...down]).toEqual([...hurt]);
    for (const id of hurt) expect(w.units[id].hp).toBe(w.units[id].type.hp - w.units[0].type.ram);
    expect(w.units[0].x).toBeGreaterThan(150);
    expect(w.units.every((u) => u.down === 0)).toBe(true); // back on their feet
  });

  it('a parked one hurts nobody', () => { expect(pass('hold').hurt.size).toBe(0); });
});
