import { describe, expect, it } from 'vitest';
import { cellIndex, loadMap, sightLine, visible, COVER, MAPS, TICK_HZ, UNIT_BY_ID, VET, createWorld, hitChance, isBlocked, shotDamage, spawnSquad, step } from '../src/index.ts';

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

  it('a gun fires on its listed cooldown, to the tick (a 0.3 s gun fired every 0.35 s: 0.05 s steps drifted)', () => {
    const t = UNIT_BY_ID.get('warthog')!, w = range('warthog', 'scorpion', 15), shooter = w.units[0].id, times: number[] = [];
    for (let i = 0; i < TICK_HZ * 3; i++) { step(w); if (w.shots.some((x) => x.id === shooter)) times.push(w.tick); }
    expect(times.length).toBeGreaterThan(3);
    for (let i = 1; i < times.length; i++) expect((times[i] - times[i - 1]) / TICK_HZ).toBeCloseTo(t.cooldown, 9);
  });

  it('a burst: n shots gap s apart, the next burst cooldown s after the first began; same dps', () => {
    const t = UNIT_BY_ID.get('rocket')!, w = range('rocket', 'scorpion', 15), shooter = w.units[0].id, times: number[] = [];
    for (let i = 0; i < TICK_HZ * 6; i++) { step(w); if (w.shots.some((x) => x.id === shooter)) times.push(w.tick); }
    const [a, b, c] = times;
    expect((b - a) / TICK_HZ).toBe(t.burst!.gap);
    expect((c - a) / TICK_HZ).toBeCloseTo(t.cooldown, 9);
    expect((shotDamage(t, t) * t.burst!.n) / t.cooldown).toBeCloseTo(t.dps * 0.35); // rockets vs infantry: x0.35
  });

  it("a big shell knocks down the men near where it lands, a rifle doesn't", () => {
    for (const [gun, down] of [['scorpion', true], ['marine', false]] as const) {
      const w = range(gun, 'marine', 18);
      for (const u of w.squads[1].units) { u.x = 118; u.y = 100; } // all on the aim point
      let knocked = false;
      for (let i = 0; i < TICK_HZ * 4 && !knocked; i++) { step(w); knocked = w.squads[1].units.some((u) => u.down > 0); }
      expect(knocked).toBe(down);
    }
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

describe('rock', () => {
  // a 4 m thick wall at x 48-52 and its mirror at 68-72, open north of y = 24
  const wall = (type: string) => loadMap('wall', { name: 'Wall', mirror: true, width: 120, height: 120, terrain: [{ type, rect: [48, 24, 52, 120] }], spawns: [{ x: 10, y: 60 }], zones: [], cover: [] });
  const across = (a: string, b: string, type = 'rock') => {
    const w = createWorld({ map: wall(type), seed: 3, armies: [[], []] });
    w.sandbox = true;
    spawnSquad(w, 0, a, 42, 80); spawnSquad(w, 1, b, 58, 80);
    for (const s of w.squads) applyHold(w, s.id, s.side);
    for (let i = 0; i < TICK_HZ * 8; i++) step(w);
    return w;
  };
  const applyHold = (w: ReturnType<typeof createWorld>, id: number, side: 0 | 1) => step(w, [{ side, squads: [id], kind: 'hold' }]);

  it('hides and protects ground units from each other', () => {
    const w = across('marine', 'scorpion');
    expect(visible(w, 0, 58, 80)).toBe(false);
    expect(w.damageDealt).toEqual([0, 0]);
  });

  it('water stops walking, not sight or fire', () => {
    const w = across('marine', 'scorpion', 'water');
    expect(isBlocked(w.map, 50, 80)).toBe(true);
    expect(w.damageDealt[0]).toBeGreaterThan(0);
    expect(w.damageDealt[1]).toBeGreaterThan(0);
  });

  it('does not stop aircraft, either way', () => {
    const w = across('marine', 'hornet');
    expect(w.damageDealt[0]).toBeGreaterThan(0);
    expect(w.damageDealt[1]).toBeGreaterThan(0);
  });

  it('an ordered attack walks round it', () => {
    const w = across('marine', 'scorpion');
    for (let i = 0; i < TICK_HZ * 25 && !w.damageDealt[0]; i++) step(w, i ? [] : [{ side: 0, squads: [0], kind: 'attack', target: 1 }]);
    expect(w.damageDealt[0]).toBeGreaterThan(0);
  });

  it('sight is the same from both ends and in the mirror', () => {
    const m = MAPS.bastion(), mirror = (i: number) => i - (i % m.cols) + m.cols - 1 - (i % m.cols);
    let seed = 1;
    const cell = () => (seed = (seed * 48271) % 2147483647) % m.blocked.length;
    for (let i = 0; i < 20000; i++) {
      const a = cell(), b = cell(), s = sightLine(m, a, b);
      expect(sightLine(m, b, a)).toBe(s);
      expect(sightLine(m, mirror(a), mirror(b))).toBe(s);
    }
    expect(sightLine(m, cellIndex(m, 190, 200), cellIndex(m, 290, 200))).toBe(false); // through the fortress
  });
});
