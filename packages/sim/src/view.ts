import { popUsed, visible, type World } from './sim.ts';
import { popCap } from './data.ts';
import type { Side, SideView } from './types.ts';

/** Fog-filtered copy of what one side knows. Bots get nothing else. */
export function buildView(w: World, side: Side): SideView {
  return {
    tick: w.tick,
    side,
    map: w.map,
    fog: w.fog[side].slice(),
    own: w.squads.filter((s) => s.alive && s.side === side).map((s) => ({
      id: s.id, typeId: s.type.id, role: s.type.role, cls: s.type.cls, cx: s.cx, cy: s.cy,
      count: s.units.filter((u) => u.alive).length,
      hp: s.units.reduce((a, u) => a + (u.alive ? u.hp : 0), 0),
      hpFrac: s.hpFrac, order: { ...s.order }, state: s.state, deploy: s.deploy, abilityT: s.abilityT, dashing: s.dashT > 0, cover: s.cover,
    })),
    enemies: w.units
      .filter((u) => u.alive && u.side !== side && visible(w, side, u.x, u.y))
      .map((u) => ({ id: u.id, squad: u.squad, typeId: u.type.id, x: u.x, y: u.y, hp: u.hp })),
    enemyRoster: { ...w.roster[1 - side] },
    enemyKills: { ...w.kills[side] },
    zones: w.zones.map((z) => ({ ...z })),
    reserve: { ...w.reserve[side] },
    orbit: { ships: w.orbit[side].ships, units: { ...w.orbit[side].units } },
    pop: popUsed(w, side),
    popCap: popCap(w.zones, side),
  };
}
