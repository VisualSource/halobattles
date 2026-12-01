import { describe, expect, it } from 'vitest';
import { MAPS, TICK_HZ, UNIT_BY_ID, createWorld, step, type Command, type World } from '../src/index.ts';

// side 0 artillery at x 32, side 1 marines parked 20 m away: inside its own 22 m sight (no spotter needed), outside min range 15
function setup(): World {
  const w = createWorld({ map: MAPS.open(), seed: 1, jitter: 0, armies: [[{ type: 'artillery', squads: 1 }], [{ type: 'marine', squads: 1 }]] });
  const art = w.squads[0];
  for (const u of w.units) if (u.side === 1) { u.x = art.cx + 20; u.y = art.cy; }
  for (const s of w.squads) if (s.side === 1) s.stance = 'holdFire';
  step(w, [{ side: 1, squads: [1], kind: 'hold' }]); // stay put (an idle squad walks back to its anchor)
  return w;
}
const deployT = UNIT_BY_ID.get('artillery')!.deployTime;
const cmd = (c: Partial<Command>): Command => ({ side: 0, squads: [0], kind: 'deploy', ...c }) as Command;
const run = (w: World, s: number, cmds: Command[] = []) => { step(w, cmds); for (let i = 1; i < s * TICK_HZ; i++) step(w); };
const shots = (w: World) => w.damageDealt[0];

describe('artillery lockdown', () => {
  it('cannot fire while mobile, even with a target in range', () => {
    const w = setup();
    run(w, 10);
    expect(shots(w)).toBe(0);
  });

  it('fires once deployed, and only after the deploy time', () => {
    const w = setup();
    run(w, deployT - 0.5, [cmd({ deploy: true })]);
    expect(w.squads[0].deploy).toBe('deploying');
    expect(shots(w)).toBe(0);
    run(w, 10);
    expect(w.squads[0].deploy).toBe('deployed');
    expect(shots(w)).toBeGreaterThan(0);
  });

  it('a deployed squad given an attack order shoots that target and does not move', () => {
    const w = setup();
    run(w, deployT + 0.5, [cmd({ deploy: true })]);
    const at = w.units.filter((u) => u.squad === 0).map((u) => [u.x, u.y]);
    run(w, 10, [cmd({ kind: 'attack', target: 1 })]);
    expect(w.units.filter((u) => u.squad === 0).map((u) => [u.x, u.y])).toEqual(at);
    expect(shots(w)).toBeGreaterThan(0);
  });

  it('a move order packs up first (deploy time), then moves', () => {
    const w = setup();
    run(w, deployT + 0.5, [cmd({ deploy: true })]);
    const x0 = w.squads[0].cx;
    run(w, deployT - 0.5, [cmd({ kind: 'move', x: 32, y: 20 })]);
    expect(w.squads[0].deploy).toBe('packing');
    expect(w.squads[0].cx).toBe(x0);
    run(w, 5);
    expect(w.squads[0].deploy).toBe('mobile');
    expect(Math.hypot(w.squads[0].cx - x0, w.squads[0].cy - 80)).toBeGreaterThan(5);
  });

  it('units without a deploy time ignore deploy commands', () => {
    const w = setup();
    step(w, [{ side: 1, squads: [1], kind: 'deploy', deploy: true }]);
    expect(w.squads[1].deploy).toBe('mobile');
  });
});
