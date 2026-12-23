import { describe, expect, it } from 'vitest';
import { DIFFICULTY, MAPS, Recorder, UNIT_BY_ID, buildView, encodeSnap, cellIndex, createMatch, createWorld, runMatch, step, tickMatch, type World } from '../src/index.ts';

/** Two cost-equal forces of one type each, ordered to attack-move at each other. No bots. */
function duel(a: string, b: string, budget = 3000): World {
  const sq = (id: string) => Math.max(1, Math.round(budget / (UNIT_BY_ID.get(id)!.cost * UNIT_BY_ID.get(id)!.squadSize)));
  const w = createWorld({ map: MAPS.open(), seed: 1, armies: [[{ type: a, squads: sq(a) }], [{ type: b, squads: sq(b) }]] });
  const ids = (side: number) => w.squads.filter((s) => s.side === side).map((s) => s.id);
  // charge at where the other army is now (aiming at its spawn lets the two armies pass each other)
  const at = (side: number) => { const ss = w.squads.filter((s) => s.side === side && s.alive); return { x: ss.reduce((t, s) => t + s.cx, 0) / ss.length, y: ss.reduce((t, s) => t + s.cy, 0) / ss.length }; };
  const charge = () => [
    { side: 0 as const, squads: ids(0), kind: 'attackMove' as const, ...at(1) },
    { side: 1 as const, squads: ids(1), kind: 'attackMove' as const, ...at(0) },
  ];
  while (w.winner === null && w.tick < 20 * 60 * 5) step(w, w.tick % 200 === 0 ? charge() : []);
  return w;
}

describe('counter triangle (cost-equal duels)', () => {
  const cases: [string, string][] = [
    ['marine', 'hornet'], // infantry > air
    ['hornet', 'scorpion'], // air > vehicle
    ['scorpion', 'marine'], // vehicle > infantry
    ['rocket', 'scorpion'], // anti-vehicle infantry > vehicle
    ['marine', 'rocket'], // line infantry > anti-vehicle infantry
    ['wolverine', 'hornet'], // anti-air > air
  ];
  for (const [winner, loser] of cases) {
    it(`${winner} beats ${loser} from either side`, () => {
      expect(duel(winner, loser).winner).toBe(0);
      expect(duel(loser, winner).winner).toBe(1);
    });
  }
});

describe('match', () => {
  const setup = { seed: 42, bots: [DIFFICULTY.normal, DIFFICULTY.normal] as [typeof DIFFICULTY.normal, typeof DIFFICULTY.normal] };

  it('is deterministic for a seed', () => {
    expect(runMatch(setup, 120).hash).toBe(runMatch(setup, 120).hash);
  });

  it('a normal-vs-normal mirror ends without stalling', () => {
    const r = runMatch(setup);
    expect(r.stalled).toBe(false);
    expect(r.winner).not.toBeNull();
  });

  // the strongest fairness check: with no spawn jitter side 1 must stay side 0's mirror image (x -> width - x).
  // Every asymmetry found so far broke it in the first minute (line-up order, flank-side ties, cell edges, A* and flow
  // tie-breaks, one-pass squad updates). Checked for up to 1200 ticks (60 s): later, float noise in a chaotic
  // fight can legitimately snowball (open diverges ~tick 2200 since artillery lockdown), so "exact draw" was too brittle
  for (const map of ['open', 'large', 'choke', 'lanes']) {
    it(`a jitter-free mirror on ${map} stays mirrored through the opening`, () => {
      const m = createMatch({ seed: 1, map, jitter: 0, bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), w = m.world;
      const half = w.units.length / 2, W = w.map.width;
      // float rounding (3e-14 at tick 1) grows smoothly (5x a tick among jostling marines, 40x when mirrored warthogs meet head-on); a real asymmetry jumps. So:
      // past 5 cm it fails if the tick before was still exact, or if it comes before the fighting; else the check ends there
      let before = 0;
      for (let t = 0; t < 1200 && w.winner === null; t++) {
        tickMatch(m);
        let worst = 0, who = '';
        for (let i = 0; i < half; i++) {
          const a = w.units[i], b = w.units[i + half];
          const off = Math.abs(a.x - (W - b.x)) + Math.abs(a.y - b.y) + Math.abs(a.hp - b.hp) + (a.alive === b.alive ? 0 : 99);
          if (off > worst) { worst = off; who = `unit ${i} (${a.type.id})`; }
        }
        if (worst > 0.05 && (before < 1e-6 || w.tick < 450)) expect.fail(`tick ${w.tick}: ${who} off by ${worst.toFixed(3)}, ${before} the tick before`);
        if (worst > 0.05) break;
        before = worst;
      }
    }, 30_000);
  }

  // guards against side bias (formation line-up order, scout routes, in-place updates all caused it before)
  // 60, not 30: at 30 a fair game fails the 2/3 limit about 1 time in 23
  it('60 mirror matches: no stalls, no side wins more than 2/3', () => {
    const wins = [0, 0];
    for (let seed = 1; seed <= 60; seed++) {
      const r = runMatch({ ...setup, seed });
      expect(r.stalled, `seed ${seed} stalled`).toBe(false);
      if (r.winner === 0 || r.winner === 1) wins[r.winner]++;
    }
    expect(Math.max(...wins)).toBeLessThanOrEqual(40);
  }, 180_000);
});

describe('regrouping', () => {
  it('a short group move keeps the line-up, whichever way it points', () => {
    const lineup = (dx: number, dy: number) => {
      const w = createWorld({ map: MAPS.open(), seed: 1, jitter: 0, armies: [[{ type: 'marine', squads: 4 }], [{ type: 'marine', squads: 1 }]] });
      const own = w.squads.filter((s) => s.side === 0), c = { x: own.reduce((a, s) => a + s.cx, 0) / 4, y: own.reduce((a, s) => a + s.cy, 0) / 4 };
      step(w, [{ side: 0, squads: own.map((s) => s.id), kind: 'move', x: c.x + dx, y: c.y + dy }]);
      return own.map((s) => [Math.round(s.order.x - c.x - dx), Math.round(s.order.y - c.y - dy)]);
    };
    const fwd = lineup(8, 0);
    for (const [dx, dy] of [[-8, 0], [0, 8], [0, -8], [6, 6]]) expect(lineup(dx, dy)).toEqual(fwd);
  });

  // the gather point was re-picked every think: about 77 A -> B -> A orders per Bastion match while "gathering"
  it('a gathering army does not march back and forth', () => {
    const m = createMatch({ seed: 7000, map: 'bastion', bots: [DIFFICULTY.normal, DIFFICULTY.normal] }), rec = new Recorder(m, 'bastion', ['normal', 'normal']);
    while (m.world.tick < 90 * 20) { tickMatch(m); rec.tick(); }
    expect(rec.finish().pingPong.filter((p) => p.label === 'gather').length).toBeLessThanOrEqual(5);
  }, 30_000);
});

it('the last squads of a beaten side are known to the enemy (bot view, player pings), not before, and never seen through fog', () => {
  const w = createWorld({ map: MAPS.large(), seed: 1, armies: [[{ type: 'marine', squads: 1 }], [{ type: 'marine', squads: 6 }]] });
  const foes = w.squads.filter((s) => s.side === 1), seen = () => foes.filter((s) => s.alive && w.fog[0][cellIndex(w.map, s.units[0].x, s.units[0].y)] === 1).length;
  const known = () => [buildView(w, 0).enemies.length > 0, (encodeSnap(w, [], [null, null], 1, false, 0).exposed ?? []).length];
  const kill = (n: number) => { for (const s of foes.slice(0, n)) for (const u of s.units) { u.alive = false; u.hp = 0; } step(w); step(w); };
  kill(4);
  expect([seen(), ...known()]).toEqual([0, false, 0]); // 2 of 6 left: still hidden
  kill(5);
  expect([seen(), ...known()]).toEqual([0, true, 1]); // 1 of 6 left: located, but not in sight (nobody can shoot it from afar)
});
