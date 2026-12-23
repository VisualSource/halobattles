import { exposed, popUsed, sees, type World } from './sim.ts';
import { TICK_HZ, popCap } from './data.ts';
import type { Side, SideView } from './types.ts';


/** Fog-filtered copy of what one side knows. Bots get nothing else. */
export function buildView(w: World, side: Side): SideView {
  const known = exposed(w, (1 - side) as Side); // mop-up: the bot knows where the last of them are, to hunt them down
  return {
    tick: w.tick,
    side,
    map: w.maps[side],
    fog: w.fog[side].slice(),
    own: w.squads.filter((s) => s.alive && s.side === side && s.type.role !== 'building').map((s) => ({
      id: s.id, typeId: s.type.id, role: s.type.role, cls: s.type.cls, cx: s.cx, cy: s.cy,
      count: s.units.filter((u) => u.alive).length,
      hp: s.units.reduce((a, u) => a + (u.alive ? u.hp : 0), 0),
      hpFrac: s.hpFrac, order: { ...s.order }, state: s.state, deploy: s.deploy, abilityT: s.abilityT, dashing: s.dashT > 0, cover: s.cover,
    })),
    enemies: w.units
      .filter((u) => u.alive && u.side !== side && u.type.role !== 'building' && (known || sees(w, side, u)))
      .map((u) => ({ id: u.id, squad: u.squad, typeId: u.type.id, x: u.x, y: u.y, hp: u.hp })),
    enemyRoster: { ...w.roster[1 - side] },
    enemyKills: { ...w.kills[side] },
    zones: w.known[side].map((z) => ({ ...z })),
    reserve: { ...w.reserve[side] },
    orbit: { ships: w.orbit[side].ships, units: { ...w.orbit[side].units } },
    pop: popUsed(w, side),
    popCap: popCap(w.zones, side),
    buildings: w.units.filter((u) => u.alive && u.type.role === 'building' && (u.side === side || sees(w, side, u)))
      .map((u) => ({ id: u.id, squad: u.squad, typeId: u.type.id, side: u.side, x: u.x, y: u.y, hp: u.hp })),
    pads: w.knownPads[side].map((p) => ({ x: p.x, y: p.y, kind: p.kind, capturable: p.capturable, owner: p.owner, progress: p.progress, // as last seen
      armed: p.gun >= 0, building: p.owner === side && !!p.build && p.build.side === side, wait: p.wait / TICK_HZ })),
    budget: w.budget[side],
  };
}
