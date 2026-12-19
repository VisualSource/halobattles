import { describe, expect, it } from 'vitest';
import { COVER, MAPS, TICK_HZ, UNIT_BY_ID, VET, createWorld, hitChance, isBlocked, shotDamage, spawnSquad, step } from '../src/index.ts';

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

describe('leash', () => {
  // an enemy warthog lures an idle squad away; how far does the squad follow, and where does it end up?
  const bait = (id: string) => {
    const w = range(id, 'warthog', 18), u = w.squads[0], post = u.cx;
    w.units[w.units.length - 1].hp = 1e9;
    for (const x of [125, 165]) spawnSquad(w, 0, 'hornet', x, 130); // spotters: the bait must stay visible
    for (const s of w.squads.slice(2)) s.stance = 'holdFire';
    let far = 0;
    for (let i = 0; i < TICK_HZ * 40; i++) {
      const e = w.squads[1]; // stays just out of reach, then leaves for good
      const run = i < TICK_HZ * 25 ? Math.min(u.cx + u.type.range + 9, 230) : 235;
      step(w, i % 5 ? [] : [{ side: 1, squads: [e.id], kind: 'move', x: run, y: 100 }]);
      far = Math.max(far, u.cx - post);
    }
    return { far, back: Math.abs(u.cx - post), leash: u.type.leash };
  };

  it('infantry chase further than tanks; nobody passes the leash, and all walk back to their post', () => {
    const marine = bait('marine'), tank = bait('scorpion');
    for (const r of [marine, tank]) { expect(r.far).toBeGreaterThan(2); expect(r.far).toBeLessThan(r.leash + 2); expect(r.back).toBeLessThan(3); }
    expect(marine.far).toBeGreaterThan(tank.far + 10);
  });

  it('a squad that killed its attack target stays there instead of walking home', () => {
    const w = range('marine', 'rocket', 60);
    for (const u of w.units) if (u.side === 1) u.hp = 1;
    step(w, [{ side: 0, squads: [0], kind: 'attack', target: 1 }]);
    for (let i = 0; i < TICK_HZ * 30; i++) step(w);
    expect(w.squads[1].alive).toBe(false);
    expect(w.squads[0].cx).toBeGreaterThan(120);
  });
});

describe('abilities', () => {
  const use = (a: string, b: string, gap: number, seconds: number) => {
    const w = range(a, b, gap);
    for (const s of w.squads) s.stance = 'holdFire'; // only the ability does damage
    step(w, [{ side: 1, squads: [1], kind: 'hold' }, { side: 0, squads: [0], kind: 'ability', x: 100 + gap, y: 100 }]);
    const down = new Set<number>();
    for (let i = 0; i < TICK_HZ * seconds; i++) { step(w); for (const u of w.units) if (u.down > 0) down.add(u.id); }
    return { w, down };
  };

  it('canister hurts and throws a whole squad, then recharges', () => {
    const { w, down } = use('scorpion', 'marine', 30, 3);
    expect(down.size).toBe(5);
    const dealt = w.damageDealt[0];
    expect(dealt).toBeGreaterThan(5 * 120 - 1);
    step(w, [{ side: 0, squads: [0], kind: 'ability', x: 130, y: 100 }]);
    for (let i = 0; i < TICK_HZ * 3; i++) step(w);
    expect(w.damageDealt[0]).toBe(dealt);
  });

  it('out of reach, the squad walks up first and throws from its range', () => {
    const { w } = use('marine', 'scorpion', 45, 6);
    expect(w.damageDealt[0]).toBeGreaterThan(100);
    expect(w.squads[0].cx).toBeLessThan(125);
  });

  it('a ram breaks through a squad faster than it can drive, and blasts miss aircraft', () => {
    const { w, down } = use('warthog', 'marine', 20, 2);
    expect(down.size).toBeGreaterThan(0);
    expect(w.squads[0].cx).toBeGreaterThan(124);
    expect(use('wolverine', 'hornet', 20, 3).w.damageDealt[0]).toBe(0);
  });
});

describe('cover', () => {
  // open map: a spot at (94, 66)
  const run = (w: ReturnType<typeof range>, s: number) => { for (let i = 0; i < TICK_HZ * s; i++) step(w); };
  const held = (id = 'marine', kind: 'garrison' | 'move' = 'garrison') => {
    const w = createWorld({ map: MAPS.open(), seed: 3, armies: [[], []] });
    w.sandbox = true;
    spawnSquad(w, 0, id, 80, 66);
    step(w, [{ side: 0, squads: [0], kind, x: 96, y: 67 }]);
    run(w, 6);
    return w;
  };

  it('infantry goes in only when ordered to, and stands round the edge', () => {
    const w = held(), s = w.squads[0];
    expect(w.map.cover[s.cover]).toEqual({ x: 94, y: 66 });
    expect(s.units[0].type.range).toBeGreaterThan(UNIT_BY_ID.get('marine')!.range);
    for (const u of s.units) {
      expect(Math.abs(Math.hypot(u.x - 94, u.y - 66) - (COVER.r - 0.8))).toBeLessThan(0.7);
      expect(Math.cos(u.facing - Math.atan2(u.y - 66, u.x - 94))).toBeGreaterThan(0.9); // facing out
    }
    expect(held('marine', 'move').squads[0].cover).toBe(-1);
    expect(held('warthog').squads[0].cover).toBe(-1);
  });

  it('ignores every order in cover until told to leave', () => {
    const w = held(), s = w.squads[0];
    spawnSquad(w, 1, 'hornet', 200, 20);
    for (const kind of ['move', 'attackMove', 'retreat', 'attack', 'hold', 'ability', 'garrison'] as const) step(w, [{ side: 0, squads: [0], kind, x: 30, y: 66, target: 1 }]);
    run(w, 2);
    expect(s.cover).toBeGreaterThanOrEqual(0);
    expect(Math.hypot(s.cx - 94, s.cy - 66)).toBeLessThan(1);
    step(w, [{ side: 0, squads: [0], kind: 'leave' }]);
    expect(s.cover).toBe(-1);
    expect(s.units[0].type).toBe(UNIT_BY_ID.get('marine'));
    step(w, [{ side: 0, squads: [0], kind: 'move', x: 60, y: 66 }]);
    run(w, 7);
    expect(s.cx).toBeLessThan(65);
  });

  it('one squad per spot, and nobody enters with an enemy on it', () => {
    const w = held();
    spawnSquad(w, 0, 'marine', 94, 60);
    spawnSquad(w, 1, 'marine', 102, 116); spawnSquad(w, 0, 'marine', 102, 110);
    for (const s of w.squads) s.stance = 'holdFire';
    step(w, [{ side: 0, squads: [1], kind: 'garrison', x: 94, y: 66 }, { side: 0, squads: [3], kind: 'garrison', x: 102, y: 116 }]);
    run(w, 3);
    expect(w.squads.map((s) => s.cover >= 0)).toEqual([true, false, false, false]);
  });

  it('halves rifle fire but not shells, and stops a warthog running them over', () => {
    const w = held(), man = w.units[0].type, open = UNIT_BY_ID.get('marine')!;
    const dmg = (id: string, t: typeof man) => shotDamage(UNIT_BY_ID.get(id)!, t);
    expect(dmg('marine', man)).toBeCloseTo(dmg('marine', open) / 2);
    expect(dmg('artillery', man)).toBe(dmg('artillery', open));
    spawnSquad(w, 1, 'warthog', 130, 66);
    for (const s of w.squads) s.stance = 'holdFire';
    for (let i = 0; i < TICK_HZ * 8; i++) step(w, i ? [] : [{ side: 1, squads: [1], kind: 'move', x: 60, y: 66 }]);
    expect(w.squads[1].cx).toBeLessThan(90);
    expect(w.damageDealt[1]).toBe(0);
  });

  it('every spot is on open ground', () => {
    for (const map of Object.values(MAPS)) {
      const m = map();
      expect(m.cover.length).toBeGreaterThan(0);
      for (const c of m.cover) for (const [dx, dy] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) expect(isBlocked(m, c.x + dx, c.y + dy), `${m.id} ${c.x},${c.y}`).toBe(false);
    }
  });
});

describe('veterancy', () => {
  const shoot = (a = 0, b = 0) => { // damage a marine squad does to a scorpion in 3 s, at these levels
    const w = range('marine', 'scorpion', 12);
    w.squads[0].level = a; w.squads[1].level = b;
    for (let i = 0; i < TICK_HZ * 3; i++) step(w);
    return w;
  };

  it('levels raise damage and lower what is taken', () => {
    const plain = shoot().damageDealt[0];
    expect(shoot(3).damageDealt[0]).toBeCloseTo(plain * VET.damage[3]);
    expect(shoot(0, 3).damageDealt[0]).toBeCloseTo(plain / VET.armour[3]);
  });

  it('experience is the worth of health taken, shared by damage, overkill not counted', () => {
    const w = range('marine', 'marine', 12);
    spawnSquad(w, 0, 'marine', 100, 90);
    for (let i = 0; i < TICK_HZ * 60 && w.squads[1].alive; i++) step(w);
    expect(w.squads[1].alive).toBe(false);
    expect(w.squads[0].xp).toBeGreaterThan(0);
    expect(w.squads[0].xp + w.squads[2].xp).toBeCloseTo(500); // one marine squad's cost
    w.squads[0].xp = VET.at[2] * 500; step(w);
    expect(w.squads[0].level).toBe(2);
  });
});
