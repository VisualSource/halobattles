import { canHit, mult } from '../combat.ts';
import { COVERED, DROP_CAP, PAD, REINFORCE_CLEAR_R, TICK_HZ, TURRETS, UNIT_BY_ID, UNIT_TYPES } from '../data.ts';
import { cellIndex, dropEntry, isBlocked, nearestOpen } from '../map.ts';
import { safePath, threatGrid, type Threat } from './threat.ts';
import { distanceField, stepToward } from '../flow.ts';
import type { Command, EnemyView, MapDef, OrderKind, Side, SideView, SquadView, UnitType, Vec, Zone } from '../types.ts';

export interface BotConfig {
  name: string;
  apm: number;
  reactionMs: number;
  commit: number; // power ratio needed to attack
  retreat: number; // power ratio below which an engaged army pulls back
  patience: number; // commit ratio drop per second spent holding
  noArtilleryCover?: boolean; // A/B switch: artillery stays in the push instead of covering it
  noBombard?: boolean; // A/B switch: push goes in at once instead of waiting for the opening volleys
  noFlank?: boolean; // no flanking task group (easy bots, and A/B)
  noCaptureTeams?: boolean; // A/B switch: no infantry capture teams (only the army takes zones)
  noDefend?: boolean; // A/B switch: don't send squads to a raided zone of ours
  noGuard?: boolean; // A/B switch: don't peel off squads to meet an enemy flank
  straightLines?: boolean; // A/B switch: movement decisions use straight-line instead of walking distance
  noGoalMemory?: boolean; // A/B switch: no bonus for continuing a goal, no penalty after a failed one
  holdFlank?: boolean; // opt-in: also set flanks up while holding (lost 70→58 % on open; see DESIGN)
  // flank routes: by default safe routes only on maps where terrain forces routes (the straight line between the bases
  // is blocked). Always-safe won 74 % on chokepoints but lost 36 % in lanes and 44 % in the open: there safe = longer.
  // A per-route "worth it" rule (dodge half the danger for <=1.5x the length) lost on 3 of 4 maps.
  routeMode?: 'safe' | 'direct';
  flankByCounter?: boolean; // A/B switch: pick flankers by counters first, speed second
  noLocalFights?: boolean; // A/B switch: in contact, judge the fight only by the global estimate
  noGatherHold?: boolean; // A/B switch: re-pick the regroup point every think
  noAbilities?: boolean; // A/B switch: never use abilities
  noCover?: boolean; // A/B switch: never go for cover or stay in it on purpose
  noLastStand?: boolean; // A/B switch: retreat even when the fight is already at our HQ
}

export const DIFFICULTY: Record<'easy' | 'normal' | 'hard', BotConfig> = {
  easy: { name: 'easy', apm: 60, reactionMs: 600, commit: 1.4, retreat: 0.5, patience: 0.01, noFlank: true },
  normal: { name: 'normal', apm: 120, reactionMs: 350, commit: 1.25, retreat: 0.6, patience: 0.01 },
  hard: { name: 'hard', apm: 200, reactionMs: 250, commit: 1.15, retreat: 0.65, patience: 0.01 },
};

export const THINK_TICKS = 10; // both sides think on the same ticks
const MEMORY_TTL = 90 * TICK_HZ;
const TOKEN_CAP = 4;
const GATHER_R = 30;
const CONTACT_R = 50;
const ADVANCE_STEP = 30;
const BOMBARD_TICKS = 10 * TICK_HZ; // two artillery volleys before the push goes in
const PRESSED_R = 35; // enemy army this close to our push = no time to bombard
const ARTY_COVER = UNIT_BY_ID.get('artillery')!.range * 0.8; // artillery firing position: this far back from the push target, inside its range
const HOLD_STANDOFF = 55; // m between army centres while holding: past line weapons (max 32 + formation depth), inside artillery (120)
const FLANK_MIN = 6; // push squads needed before a flank group is worth splitting off
const FLANK_CLEAR = 40; // staging point this far past the enemy's outermost seen squad (outside AA reach 32 + pad)
const FLANK_EDGE = 12; // a staging point closer than this to the map edge doesn't count
const FLANK_TIMEOUT = 30 * TICK_HZ; // go anyway if staging takes longer
const FLANK_COMMIT_BONUS = 0.25; // commit ratio drop while our flank waits in position
const COMMIT_FLOOR = 0.8; // patience (and a staged flank) lower the commit ratio down to this
const STANDOFF_MAX = 30; // s of holding after which the army probes with an attack anyway (watchdog calls a stall at 60)
const PROBE_TICKS = 20 * TICK_HZ; // a probe keeps attacking this long unless contact turns into a retreat
const THREAT_SCALE = 20; // a cell under this much enemy dps costs double to cross (a whole army's reach costs ~25x)
const REPLAN_TICKS = 5 * TICK_HZ;
const GUARD_R = 80; // enemy army units this close to our army...
const GUARD_LAT = 35; // ...and this far off the line to their main body (or behind us) are a flank
const GUARD_DETACH = 40; // remembered enemy squad this far from their main body = a group splitting off
const GUARD_SCREEN = 25; // guards post this far out on the threatened side
const GUARD_FRESH = 3 * TICK_HZ;
const RAID_PAD = 10; // enemies within zone radius + this count as raiding it
const GUARD_EDGE = 1.3; // guard is sized to beat the flank by this much, from at most a third of the main body
const SCOUT_THREAT_R = 30; // scouts react to enemies this close (warthog sight is 42)
const SCOUT_SHADOW_R = 38; // watch distance: outside every weapon range (max 32), inside scout sight
const SCOUT_FRESH = 10 * TICK_HZ;
const SCOUT_HUNT = 1.5; // only hunt enemy scouts with a clear edge; even scout duels just trade both away
const SCOUT_REST_HP = 0.5;
const BUY_DIVERSITY = 2; // production: counter value minus this x the share of our army already of that type
const MIX_TTL = 60 * TICK_HZ; // enemy mix = types seen within this long
const AA_FRESH = 30 * TICK_HZ; // drop ships avoid paths near enemy anti-air seen within this long
const CAPTURE_TEAMS = 2; // infantry squads sent off to take zones (only infantry captures)
const ZONE_DANGER_R = 45; // scouts don't go capture a zone with enemy army remembered this close...
const ZONE_DANGER_TTL = 30 * TICK_HZ; // ...within this long
const SCOUT_FINISH_RATIO = 1.5; // at this edge wounded scouts stop resting and join the attack
// goal memory (from EaW's AI): continuing what you're doing gets a bonus, a goal that just failed gets a penalty
const HOLD_HUNT = 1.1; // keep hunting down to this edge (starting needs SCOUT_HUNT)
const HOLD_WATCH = 12; // keep the watch spot unless the ideal one moved further than this
const HUNT_FAIL_HP = 0.15; // a hunt that costs this share of the scout's hp failed...
const HUNT_BAN = 20 * TICK_HZ; // ...and that scout doesn't hunt again for this long
const HOLD_RETREAT_PAD = 20; // a retreat ends only when no enemy army is within contact range + this...
const HOLD_RETREAT_TICKS = 4 * TICK_HZ; // ...for this long
const FAIL_PENALTY = 0.3; // commit ratio added after an attack ends in retreat...
const FAIL_DECAY = 30 * TICK_HZ; // ...fading to nothing over this long
const LOCAL_R = 80; // a local fight = enemy army seen within this of the contact point...
const LOCAL_FRESH = 10 * TICK_HZ; // ...within this long
const RAM_LANE = 2.5, RAM_MEN = 3, RAM_SUPPORT = 40; // ram when this many infantry stand within this far of the line, with our army this near
const CANISTER_HITS = 2; // a single big shell waits for this many full hits' worth of damage
const COVER_WALK = 18; // infantry goes this far out of its way for a cover spot
const HOME_STAND = 60; // in contact this close to our HQ there's nowhere left to retreat to: fight

export type Goal = 'advance' | 'gather' | 'hold' | 'attack' | 'retreat';

interface Memory { type: UnitType; x: number; y: number; count: number; hp: number; tick: number }
interface Force { type: UnitType; count: number; hp: number; w: number }
interface Desired { key: string; squads: number[]; kind: OrderKind | 'land' | 'drop' | 'deploy' | 'leave' | 'build'; cargo?: string[]; x: number; y: number; target?: number; typeId?: string; zone?: number; deploy?: boolean; label: string }

export interface Intent { goal: Goal; ratio: number; commit: number; target: Vec | null; squads: Record<number, string>; enemyEst?: number }

export class Commander {
  side: Side;
  cfg: BotConfig;
  memory = new Map<number, Memory>();
  tokens = TOKEN_CAP;
  lastTick = 0;
  goal: Goal = 'advance';
  gatherPt: Vec | null = null; // regroup point, kept until gathered (re-picking it each think marched squads back and forth)
  waited = 0;
  attackSince = 0;
  attackEnd = -Infinity;
  flank: number[] = []; // squad ids of the flanking task group (only while attacking)
  flankSince = 0;
  flankGo = false;
  flankSign = 0;
  flankPath: Vec[] = [];
  flankStaged = false;
  flankPathAt = 0;
  guard: number[] = []; // squad ids currently peeled off to meet an enemy flank
  defend: number[] = []; // squad ids sent to a raided zone
  captureTeams = new Map<number, number>(); // infantry squad id -> zone index it's sent to take
  zoneProgress: number[] = []; // last think's zone progress, to see a zone being swung away
  buildingHp = new Map<number, number>(); // last think's health of our buildings, to see one under fire
  flankWhy = ''; // why the flank went in: staged | timeout | flank pressed
  searchIdx = 0;
  lastBuy = -Infinity;
  probeUntil = -Infinity; // stand-off probe in progress until this tick
  eField: Int8Array | null = null; // walking directions towards the enemy's remembered position (cached per cell)
  eFieldCell = -1;
  scoutMem = new Map<number, { label: string; x: number; y: number; hp: number; banUntil: number }>();
  failTick = -Infinity;
  reachTick = -Infinity; // last time enemy army was within contact range + HOLD_RETREAT_PAD // when an attack last ended in retreat
  searchPts: Vec[] = [];
  searching = false;
  issued = new Map<string, { x: number; y: number; tick: number }>();
  scoutWp = new Map<number, number>();
  intent: Intent = { goal: 'advance', ratio: 0, commit: 0, target: null, squads: {} };

  constructor(side: Side, cfg: BotConfig) {
    this.side = side;
    this.cfg = cfg;
  }

  shouldThink(tick: number): boolean {
    return tick % THINK_TICKS === 0;
  }

  think(v: SideView): Command[] {
    const dt = (v.tick - this.lastTick) / TICK_HZ;
    this.lastTick = v.tick;
    this.tokens = Math.min(TOKEN_CAP, this.tokens + (this.cfg.apm / 60) * dt);
    this.remember(v);

    const m = v.map, home = m.spawns[v.side];
    // a side with a headquarters is beaten there (it can't fall without the match ending, so the map's position is enough)
    const eHQ = m.buildings.find((b) => b.type === 'hq' && b.side !== v.side), enemyHome = eHQ ?? m.spawns[1 - v.side];

    // how strong: their whole starting army (field + reserve, public before battle) - every kill in our kill feed, together. (Subtracting
    // kills from the starting roster alone, clamped at 0, lost every kill of a reinforcement, so estimates only grew
    // and both sides' ratios slid until nobody attacked.)
    const count: Record<string, number> = { ...v.enemyRoster };
    // extras from orbit are hidden until seen: types we've seen more of than their roster could explain count as seen
    const seen: Record<string, number> = {};
    for (const mm of this.memory.values()) if (v.tick - mm.tick < MIX_TTL) seen[mm.type.id] = (seen[mm.type.id] ?? 0) + mm.count;
    for (const [id, n] of Object.entries(seen)) count[id] = Math.max(count[id] ?? 0, n + (v.enemyKills[id] ?? 0));
    let deficit = 0, left = 0; // kills of types we didn't expect come off everything else, by value
    for (const [id, k] of Object.entries(v.enemyKills)) if (UNIT_BY_ID.get(id)!.role !== 'building') count[id] = (count[id] ?? 0) - k; // a turret down isn't army lost
    for (const [id, n] of Object.entries(count)) if (n < 0) deficit -= n * UNIT_BY_ID.get(id)!.cost; else left += n * UNIT_BY_ID.get(id)!.cost;
    const theirs: Force[] = [];
    for (const [id, n] of Object.entries(count)) {
      const type = UNIT_BY_ID.get(id)!, c = n * Math.max(0, 1 - deficit / Math.max(left, 1));
      if (c > 0) theirs.push({ type, count: c, hp: c * type.hp, w: 1 });
    }
    // wiped out but still able to land troops: deployment only (returning before this left a side that could rebuild idle)
    if (!v.own.length) {
      const buy = this.deployment(v, theirs, home);
      return buy ? this.emit(v, [buy]) : [];
    }
    // enemy scouts are not the enemy army: they must not halt our advance or drag the army around,
    // unless scouts are all the enemy has left
    const onlyScoutsLeft = theirs.every((f) => f.type.role === 'scout');
    const isArmy = (typeId: string) => onlyScoutsLeft || UNIT_BY_ID.get(typeId)!.role !== 'scout';
    // where: fading memory of sightings
    let ex = 0, ey = 0, ew = 0;
    for (const mm of this.memory.values()) {
      if (!isArmy(mm.type.id)) continue;
      const w = (1 - (v.tick - mm.tick) / MEMORY_TTL) * mm.hp;
      ex += mm.x * w; ey += mm.y * w; ew += w;
    }
    const ePos = ew > 0 ? { x: ex / ew, y: ey / ew } : null;
    // health-blind on both sides, so the two commanders' ratios are reciprocal and one of them can commit
    const mine: Force[] = v.own.map((s) => { const type = UNIT_BY_ID.get(s.typeId)!; return { type, count: s.count, hp: s.count * type.hp, w: 1 }; });
    // our reserve counts too, as theirs does in our estimate of them (their roster includes it)
    for (const [id, n] of Object.entries(v.reserve)) if (n > 0) { const type = UNIT_BY_ID.get(id)!, c = n * type.squadSize; mine.push({ type, count: c, hp: c * type.hp, w: 1 }); }
    const ratio = theirs.length ? power(mine, theirs) / Math.max(power(theirs, mine), 1e-6) : Infinity;

    // scouts stay scouts and wounded ones rest behind the army, until we're clearly winning: then wounded scouts
    // join the attack (resting forever let slow artillery-only armies fail to finish fast survivors: stalls)
    const finishing = ratio >= SCOUT_FINISH_RATIO;
    let scouts = v.own.filter((s) => s.role === 'scout' && !(finishing && s.hpFrac < SCOUT_REST_HP));
    let army = v.own.filter((s) => !scouts.includes(s));
    // no army, or artillery alone (it cannot hunt or guard itself): the scouts become its escort
    if (army.every((s) => s.role === 'artillery')) { army = [...army, ...scouts]; scouts = []; }
    // the flank group is out on purpose: keep it out of the army's centre and spread, or "gather" calls it back
    this.flank = this.flank.filter((id) => army.some((s) => s.id === id));
    const core = army.filter((s) => !this.flank.includes(s.id));
    const ac = centroid(core.length ? core : army);


    const near = v.enemies.filter((e) => isArmy(e.typeId) && army.some((s) => dist(s.cx, s.cy, e.x, e.y) < CONTACT_R));
    const contact = near.length > 0;
    const nearPos = contact ? { x: near.reduce((a, e) => a + e.x, 0) / near.length, y: near.reduce((a, e) => a + e.y, 0) / near.length } : null;
    // movement questions use walking distance over the (public) map; a wall between squads isn't "together".
    // (contact stays straight-line on purpose: weapons and sight ignore walls in this sim)
    const walk = !this.cfg.straightLines;
    const acCell = cellIndex(m, nearestOpen(m, ac).x, nearestOpen(m, ac).y);
    const acField = walk ? distanceField(m, acCell).dist : null;
    const wdist = (x: number, y: number) => {
      if (!acField) return dist(ac.x, ac.y, x, y);
      const p = nearestOpen(m, { x, y }), d = acField[cellIndex(m, p.x, p.y)];
      return d === 0x7fffffff ? Infinity : (d / 10) * m.cell + dist(p.x, p.y, x, y);
    };
    const coreS = core.length ? core : army;
    const spread = Math.max(...coreS.map((s) => wdist(s.cx, s.cy)));
    // gather on the squad the others reach soonest, never on a centre that may sit inside a wall
    const gatherAt = walk ? (() => { const g = coreS.reduce((a, s) => (wdist(s.cx, s.cy) < wdist(a.cx, a.cy) ? s : a)); return nearestOpen(m, { x: g.cx, y: g.cy }); })() : ac;
    const gatherR = GATHER_R + core.length * 3; // formations of many squads are wide
    // held bonus: an attack never breaks off just to regroup (stragglers get 'join' orders instead). Funnelling through
    // a gap stretches the army into a column, and stopping to regroup each time stalled choke matches
    const gathered = spread <= gatherR;
    const keepAttacking = this.goal === 'attack' && !this.cfg.noGoalMemory;
    // a flank already in position is a positional edge: commit sooner, even slightly behind on paper
    const staged = this.flankStaged && this.flank.length > 0;
    const failed = this.cfg.noGoalMemory ? 0 : FAIL_PENALTY * Math.max(0, 1 - (v.tick - this.failTick) / FAIL_DECAY);
    // floor below 1: with hidden reinforcements both sides' estimates can come out pessimistic (0.87 each in a perfect
    // mirror) and nobody ever attacks; a long stand-off makes someone go, like a player would
    const commit = Math.max(COMMIT_FLOOR, this.cfg.commit - this.waited * this.cfg.patience - (staged ? FLANK_COMMIT_BONUS : 0)) + failed;

    // The engagement check: only fight gathered and ahead; once in contact, retreat only when clearly losing.
    let goal: Goal;
    // a retreat holds until the enemy has been out of reach for a while; else it turns round into the chasers (retreat<->hold loop)
    const reach = v.enemies.some((e) => isArmy(e.typeId) && army.some((s) => dist(s.cx, s.cy, e.x, e.y) < CONTACT_R + HOLD_RETREAT_PAD));
    if (reach) this.reachTick = v.tick;
    const stillRetreating = !this.cfg.noGoalMemory && this.goal === 'retreat' && v.tick - this.reachTick < HOLD_RETREAT_TICKS && ratio < commit;
    // at full cap (or with nothing left to bring down) waiting can't make us bigger: a maxed army attacks and fights it
    // out (losses free cap to land more). Two capped armies held forever otherwise (Bastion seed 2)
    const nothingLeft = !Object.values(v.reserve).some((n) => n > 0) && !(v.orbit.ships > 0 && Object.entries(v.orbit.units).some(([id, n]) => n > 0 && UNIT_BY_ID.get(id)!.cls !== 'air'));
    // ...but while neutral zones are left, taking them raises the cap: expand first (the starting army fills the HQ cap, so
    // at-cap alone sent both armies straight at each other from second 0 and nobody ever captured a zone)
    const maxed = v.zones.length > 0 && (v.pop >= v.popCap || nothingLeft) && !v.zones.some((z) => z.owner === -1);
    // a stand-off that waiting hasn't changed in STANDOFF_MAX ends with an attack: hidden reinforcements make both sides'
    // estimates non-reciprocal, and two identical armies each rating itself 0.61 stared at each other until the watchdog
    // (no ratio condition: with hidden reinforcements the ratio itself is what's unreliable; a bad probe retreats as usual)
    if (this.goal === 'hold' && this.waited > STANDOFF_MAX) this.probeUntil = v.tick + PROBE_TICKS; // and it persists: a one-think probe went nowhere
    const staleStandoff = v.tick < this.probeUntil;
    // during a probe the fight decides, not the estimate (a probe retreated at 50 m contact before firing a shot)
    // a fight is judged by who is actually there too, not only by the estimate of their whole army: a side that fell behind
    // overall retreated from every fight, even ones it was winning, and bled out at its HQ (Bastion seed 1)
    const mineArmy = army.map(forceOf);
    const localRatio = (at: Vec) => {
      const T: Force[] = [];
      for (const mm of this.memory.values()) if (isArmy(mm.type.id) && v.tick - mm.tick < LOCAL_FRESH && dist(mm.x, mm.y, at.x, at.y) < LOCAL_R) T.push({ type: mm.type, count: mm.count, hp: mm.count * mm.type.hp, w: 1 });
      return T.length ? power(mineArmy, T) / Math.max(power(T, mineArmy), 1e-6) : 0;
    };
    const fightRatio = nearPos && !this.cfg.noLocalFights ? Math.max(ratio, localRatio(nearPos)) : ratio;
    const cornered = !this.cfg.noLastStand && dist(ac.x, ac.y, home.x, home.y) < HOME_STAND;
    if (contact) goal = !maxed && !staleStandoff && !cornered && ((this.goal === 'retreat' && fightRatio < commit) || fightRatio < this.cfg.retreat) ? 'retreat' : 'attack';
    else if (stillRetreating) goal = 'retreat';
    else if (!gathered && !keepAttacking) goal = 'gather';
    else if (maxed || staleStandoff || ratio >= commit || (this.goal === 'attack' && ratio >= this.cfg.retreat)) goal = 'attack'; // stay committed
    else if (ePos) goal = 'hold';
    else goal = 'advance';
    this.waited = goal === 'hold' ? this.waited + dt : goal === 'attack' ? 0 : this.waited;
    // back to an attack within BOMBARD_TICKS of leaving it is the same attack: restarting the bombard wait on every
    // contact flicker meant the push never went in (choke seed 321 stalled)
    if (goal === 'attack' && this.goal !== 'attack' && v.tick - this.attackEnd > BOMBARD_TICKS) this.attackSince = v.tick;
    if (goal !== 'attack' && this.goal === 'attack') this.attackEnd = v.tick;
    if (goal === 'retreat' && this.goal === 'attack') this.failTick = v.tick;
    if (goal !== 'attack' && goal !== 'hold') { this.flank = []; this.flankStaged = false; } // flankers rejoin the army's orders
    this.gatherPt = goal === 'gather' ? (!this.cfg.noGatherHold && this.gatherPt) || gatherAt : null;
    this.goal = goal;

    const toward = (from: Vec, to: Vec, len: number): Vec => {
      const d = dist(from.x, from.y, to.x, to.y);
      return d <= len ? { ...to } : { x: from.x + ((to.x - from.x) / d) * len, y: from.y + ((to.y - from.y) / d) * len };
    };
    // hold on a standoff line just outside enemy reach (not where we first saw them), so the army backs its scouts
    const standoff = (): Vec => {
      const e = ePos ?? enemyHome, d = dist(ac.x, ac.y, e.x, e.y);
      if (d <= HOLD_STANDOFF + 5) return toward(ac, e, 5);
      const straight = toward(ac, e, d - HOLD_STANDOFF);
      // keep the tuned straight point whenever it's sensibly reachable on foot (tracing every time put the line a few
      // metres inside enemy reach on 4 m cells and lost 43/57); trace only when it's in or across a wall
      if (!walk || wdist(straight.x, straight.y) <= 1.5 * dist(ac.x, ac.y, straight.x, straight.y) + 10) return straight;
      // walk the real path towards them and stop where they'd be HOLD_STANDOFF away (straight: weapons ignore walls),
      // so the hold point is on our side of any wall instead of a straight-line point inside or beyond it
      const eCell = cellIndex(m, nearestOpen(m, e).x, nearestOpen(m, e).y);
      if (this.eFieldCell !== eCell) { this.eField = distanceField(m, eCell).dir; this.eFieldCell = eCell; }
      let cell = acCell;
      for (let i = 0; i < m.cols * m.rows; i++) {
        const c = cell % m.cols, x = (c + 0.5) * m.cell, y = ((cell - c) / m.cols + 0.5) * m.cell;
        if (dist(x, y, e.x, e.y) <= HOLD_STANDOFF) return { x, y };
        const next = stepToward(m, this.eField!, cell);
        if (next < 0) return { x, y };
        cell = next;
      }
      return toward(ac, e, d - HOLD_STANDOFF);
    };
    // bombard, then push: while nothing is in weapon reach yet, the push waits on the line for the artillery's opening volleys
    const hasArty = !this.cfg.noArtilleryCover && army.some((s) => s.role === 'artillery') && army.some((s) => s.role !== 'artillery');
    const pressedNear = (ss: SquadView[]) => v.enemies.some((e) => isArmy(e.typeId) && ss.some((s) => s.role !== 'artillery' && dist(s.cx, s.cy, e.x, e.y) < PRESSED_R));
    const pressed = pressedNear(army);
    // flank staging: FLANK_CLEAR past the outermost enemy squad we've seen on that side, a little short of their line;
    // ok=false when that point is off the map (a fixed 70 m swing clamped to the map edge on small maps)
    const stageFor = (sg: number, at: Vec, from: Vec): { p: Vec; ok: boolean } => {
      const d = dist(from.x, from.y, at.x, at.y) || 1, dx = (at.x - from.x) / d, dy = (at.y - from.y) / d, px = -dy * sg, py = dx * sg;
      let ext = 0;
      for (const mm of this.memory.values()) if (isArmy(mm.type.id)) ext = Math.max(ext, (mm.x - at.x) * px + (mm.y - at.y) * py);
      const p = { x: at.x + px * (ext + FLANK_CLEAR) - dx * 10, y: at.y + py * (ext + FLANK_CLEAR) - dy * 10 };
      return { p: nearestOpen(m, p), ok: Math.min(p.x, m.width - p.x, p.y, m.height - p.y) >= FLANK_EDGE };
    };
    // pin and flank: the fastest third of the push swings wide while the rest holds the enemy in place
    const flankRoom = !!ePos && (stageFor(1, ePos, ac).ok || stageFor(-1, ePos, ac).ok);
    const formNow = (goal === 'attack' && this.attackSince === v.tick) || (!!this.cfg.holdFlank && goal === 'hold');
    if (formNow && flankRoom && !this.flank.length && !pressed && !this.cfg.noFlank) {
      const cand = core.filter((s) => s.role !== 'artillery');
      if (cand.length >= FLANK_MIN) {
        // a flank needs mobility first (counter-first picked slow infantry and lost 79/21); counters break speed ties
        const speed = (s: SquadView) => UNIT_BY_ID.get(s.typeId)!.speed;
        const score = (s: SquadView) => this.cfg.flankByCounter ? counterValue(UNIT_BY_ID.get(s.typeId)!, theirs) * 100 + speed(s) : speed(s) * 100 + counterValue(UNIT_BY_ID.get(s.typeId)!, theirs);
        this.flank = [...cand].sort((a, b) => score(b) - score(a) || a.id - b.id).slice(0, Math.ceil(cand.length / 3)).map((s) => s.id);
        this.flankSince = v.tick; this.flankGo = false; this.flankSign = 0; this.flankPath = []; this.flankStaged = false;
      }
    }
    const flankers = army.filter((s) => this.flank.includes(s.id));
    const prep = goal === 'attack' && hasArty && !flankers.length && !this.cfg.noBombard && !pressed && v.tick - this.attackSince < BOMBARD_TICKS;
    // zones to take: neutral first, then enemy-held, nearest first (economy maps only)
    const zonesToTake = v.zones.map((z, i) => ({ z, i })).filter(({ z }) => z.owner !== v.side)
      .sort((a, b) => (a.z.owner === -1 ? 0 : 1) - (b.z.owner === -1 ? 0 : 1) || dist(ac.x, ac.y, a.z.x, a.z.y) - dist(ac.x, ac.y, b.z.x, b.z.y));
    // only infantry captures: an army without any heads for the enemy instead of standing on a zone it can't take
    // ...skipping zones a capture team already owns: the nearest-zone pick flipped as the army moved, which kicked the team
    // off its zone each time and the marines walked back and forth between two zones (Bastion seed 1)
    const teamed = new Set([...this.captureTeams].filter(([id]) => army.some((s) => s.id === id)).map(([, zi]) => zi));
    const nextZone = core.some((s) => s.cls === 'infantry') ? (zonesToTake.find(({ i }) => !teamed.has(i)) ?? zonesToTake[0])?.z : undefined;
    const enemyZone = zonesToTake.find(({ z }) => z.owner !== -1)?.z;
    let target: Vec, kind: OrderKind = 'attackMove';
    // attack a real remembered group (the nearest), not the average of all of them: two groups far apart average to
    // empty ground that never gets forgotten, and the army camped there (Bastion seed 1 stalled)
    let nearestSeen: Vec | null = null;
    for (const mm of this.memory.values()) if (isArmy(mm.type.id) && (!nearestSeen || dist(ac.x, ac.y, mm.x, mm.y) < dist(ac.x, ac.y, nearestSeen.x, nearestSeen.y))) nearestSeen = mm;
    // their headquarters before their zones: it falling ends the match, the zones only count at the time limit (capture teams take those)
    if (goal === 'attack') target = nearPos ?? (nearestSeen ? { x: nearestSeen.x, y: nearestSeen.y } : null) ?? eHQ ?? enemyZone ?? enemyHome;
    else if (goal === 'hold') target = standoff();
    else if (goal === 'gather') target = this.gatherPt!;
    else if (goal === 'advance') target = toward(ac, nextZone ?? enemyHome, ADVANCE_STEP); // expand zone by zone
    else { target = toward(ac, home, 40); kind = 'move'; }
    // nobody where we expected them (usually their spawn) and no sightings: sweep the map instead of idling there
    // enemy-held zones are public and taking them is how a side is finished: go there, don't sweep (Bastion seed 2)
    if (ePos || contact || enemyZone || eHQ || (goal !== 'attack' && goal !== 'advance')) this.searching = false;
    else if (!this.searching && army.some((s) => dist(s.cx, s.cy, target.x, target.y) < 20)) { // any squad: artillery covering from far back holds the centre short
      this.searching = true; // latched, or it flip-flops at the 20 m edge
      this.searchPts = searchPoints(m.width, m.height, target);
      this.searchIdx = 0;
    }
    if (this.searching) {
      const pts = this.searchPts;
      // reached when any squad gets there: big formations stack ranks behind the point, so the centre never does
      const pt = pts[this.searchIdx % pts.length];
      if (army.some((s) => dist(s.cx, s.cy, pt.x, pt.y) < 20)) this.searchIdx++;
      target = pts[this.searchIdx % pts.length];
    }
    target = nearestOpen(m, target);

    let want: Desired[] = [];
    const labels: Record<number, string> = {};
    const buy = this.deployment(v, theirs, ac);
    if (buy) want.push(buy);
    // anti-trickle: squads far behind join the army instead of walking into the fight alone
    const stragglers = goal === 'attack' || goal === 'hold'
      ? core.filter((s) => !(goal === 'attack' && s.role === 'artillery') && wdist(s.cx, s.cy) > gatherR * 1.2 && dist(s.cx, s.cy, target.x, target.y) > dist(ac.x, ac.y, target.x, target.y))
      : [];
    let main = core.filter((s) => !stragglers.includes(s));
    // react to flanks: enemy army off the axis to their main body gets met by the squads that counter it
    let guards: SquadView[] = [];
    if (!this.cfg.noGuard && (goal === 'attack' || goal === 'hold') && ePos) {
      const d = dist(ac.x, ac.y, ePos.x, ePos.y) || 1, ux = (ePos.x - ac.x) / d, uy = (ePos.y - ac.y) / d;
      // a flank is enemy army that is off our axis and close, or that has split off from their main body (seen as it leaves)
      const threat: { x: number; y: number; f: Force }[] = [];
      for (const mm of this.memory.values()) {
        if (!isArmy(mm.type.id) || v.tick - mm.tick > GUARD_FRESH) continue;
        const rx = mm.x - ac.x, ry = mm.y - ac.y, along = rx * ux + ry * uy, lat = Math.abs(ry * ux - rx * uy);
        const near = Math.hypot(rx, ry) < GUARD_R && (lat > GUARD_LAT || along < 0);
        const detached = dist(mm.x, mm.y, ePos.x, ePos.y) > GUARD_DETACH && lat > GUARD_LAT * 0.7 && Math.hypot(rx, ry) < GUARD_R * 1.5;
        if (near || detached) threat.push({ x: mm.x, y: mm.y, f: { type: mm.type, count: mm.count, hp: mm.count * mm.type.hp, w: 1 } });
      }
      const pool = main.filter((s) => s.role !== 'artillery');
      if (threat.length && pool.length > 1) {
        const T = threat.map((t) => t.f), was = new Set(this.guard);
        const score = (s: SquadView) => counterValue(UNIT_BY_ID.get(s.typeId)!, T) + (was.has(s.id) ? 0.5 : 0); // sticky
        for (const s of [...pool].sort((a, b) => score(b) - score(a) || a.id - b.id)) {
          if (guards.length >= Math.ceil(pool.length / 3)) break;
          guards.push(s);
          const G = guards.map(forceOf);
          if (power(G, T) >= GUARD_EDGE * power(T, G)) break;
        }
        const tc = { x: threat.reduce((a, e) => a + e.x, 0) / threat.length, y: threat.reduce((a, e) => a + e.y, 0) / threat.length };
        // refuse the flank: stand on our threatened side and let it come, instead of chasing faster units
        const td = dist(ac.x, ac.y, tc.x, tc.y) || 1, reach = Math.min(GUARD_SCREEN, td);
        const post = { x: ac.x + ((tc.x - ac.x) / td) * reach, y: ac.y + ((tc.y - ac.y) / td) * reach };
        want.push({ key: 'guard', squads: guards.map((s) => s.id), kind: 'attackMove', ...nearestOpen(m, post), label: 'guard' });
        main = main.filter((s) => !guards.includes(s));
      }
    }
    this.guard = guards.map((s) => s.id);

    // zone defence: a zone of ours being raided (enemies in it, or its public capture progress swinging their way, the
    // EaW "base under attack" alert) gets a counter-picked detachment, nearest squads first, like the guard
    let defenders: SquadView[] = [];
    const ownB = v.buildings.filter((b) => b.side === v.side);
    if (!this.cfg.noDefend && (v.zones.length || ownB.length)) {
      const raidersAt = (x: number, y: number, r: number) => v.enemies.filter((e) => isArmy(e.typeId) && dist(e.x, e.y, x, y) < r + RAID_PAD);
      const raids = [...v.zones.map((z, i) => {
        const raiders = raidersAt(z.x, z.y, z.r);
        const swinging = (this.zoneProgress[i] ?? z.progress) - z.progress; // > 0: moving away from side 0
        const losing = z.owner === v.side && (v.side === 0 ? swinging > 1e-6 : swinging < -1e-6);
        return { z, raiders, hit: z.owner === v.side && (raiders.length > 0 || losing) };
      }), ...ownB.map((b) => { // a building under fire counts as raided too, even by artillery out of sight
        const raiders = raidersAt(b.x, b.y, UNIT_BY_ID.get(b.typeId)!.radius + RAID_PAD);
        return { z: b, raiders, hit: raiders.length > 0 || b.hp < (this.buildingHp.get(b.id) ?? b.hp) };
      })].filter((r) => r.hit).sort((a, b) => b.raiders.length - a.raiders.length);
      const raid = raids[0];
      const pool = main.filter((s) => s.role !== 'artillery');
      if (raid && pool.length > 1) {
        const T = forcesOf(raid.raiders), was = new Set(this.defend), far = (s: SquadView) => dist(s.cx, s.cy, raid.z.x, raid.z.y) / 200;
        const score = (s: SquadView) => (T.length ? counterValue(UNIT_BY_ID.get(s.typeId)!, T) : UNIT_BY_ID.get(s.typeId)!.speed / 10) - far(s) + (was.has(s.id) ? 0.5 : 0);
        for (const s of [...pool].sort((a, b) => score(b) - score(a) || a.id - b.id)) {
          if (defenders.length >= Math.ceil(pool.length / 2)) break;
          defenders.push(s);
          if (!T.length ? defenders.length >= 2 : power(defenders.map(forceOf), T) >= GUARD_EDGE * power(T, defenders.map(forceOf))) break;
        }
        want.push({ key: 'defend', squads: defenders.map((s) => s.id), kind: 'attackMove', x: raid.z.x, y: raid.z.y, label: 'defend' });
        main = main.filter((s) => !defenders.includes(s));
      }
    }
    this.defend = defenders.map((s) => s.id);
    this.zoneProgress = v.zones.map((z) => z.progress);
    this.buildingHp = new Map(ownB.map((b) => [b.id, b.hp]));

    // capture teams: only infantry captures (EaW), so up to CAPTURE_TEAMS infantry squads go take free, safe zones other
    // than the one the army is heading for, then pads they can take (no turret standing, or one that comes with the pad),
    // nearest first. Sticky per squad; never split off mid-fight. Pads are numbered after the zones
    const dangerous = (z: Vec) => [...this.memory.values()].some((mm) =>
      isArmy(mm.type.id) && v.tick - mm.tick < ZONE_DANGER_TTL && dist(mm.x, mm.y, z.x, z.y) < ZONE_DANGER_R);
    const padsToTake = v.pads.map((z, j) => ({ z, i: v.zones.length + j })).filter(({ z }) => z.owner !== v.side && (!z.armed || z.capturable || z.owner === -1))
      .sort((a, b) => dist(ac.x, ac.y, a.z.x, a.z.y) - dist(ac.x, ac.y, b.z.x, b.z.y));
    const free = [...zonesToTake, ...padsToTake].filter(({ z }) => z !== nextZone && !dangerous(z));
    const teams = new Map<number, number>(); // squad id -> zone index (pads after the zones)
    if (!contact && !this.cfg.noCaptureTeams) {
      for (const [id, zi] of this.captureTeams) if (free.some((f) => f.i === zi) && main.some((s) => s.id === id)) teams.set(id, zi);
      for (const { z, i } of free) {
        if (teams.size >= CAPTURE_TEAMS) break;
        if ([...teams.values()].includes(i)) continue;
        const inf = main.filter((s) => s.cls === 'infantry' && !teams.has(s.id));
        if (inf.length < 2) break; // leave the army some infantry
        teams.set(inf.reduce((a, s) => (dist(s.cx, s.cy, z.x, z.y) < dist(a.cx, a.cy, z.x, z.y) ? s : a)).id, i);
      }
      for (const [id, zi] of teams) {
        const z = zi < v.zones.length ? v.zones[zi] : v.pads[zi - v.zones.length];
        want.push({ key: `cap${id}`, squads: [id], kind: 'attackMove', x: z.x, y: z.y, label: 'capture' });
      }
      main = main.filter((s) => !teams.has(s.id));
    }
    this.captureTeams = teams;
    // attack = push + cover: artillery leaves the push (and stops slowing it to 3.5 m/s) to shell from a
    // firing position behind it, using the push and the scouts as spotters
    const cover = goal === 'attack' && !this.cfg.noArtilleryCover ? army.filter((s) => s.role === 'artillery') : [];
    if (cover.length && main.some((s) => s.role !== 'artillery')) {
      main = main.filter((s) => s.role !== 'artillery');
      const pc = centroid(main), d = dist(pc.x, pc.y, target.x, target.y) || 1;
      const spot = nearestOpen(m, { x: target.x + ((pc.x - target.x) / d) * ARTY_COVER, y: target.y + ((pc.y - target.y) / d) * ARTY_COVER });
      want.push({ key: 'cover', squads: cover.map((s) => s.id), kind: 'attackMove', ...spot, label: 'cover' });
    }
    let pin = prep;
    if (flankers.length) {
      // staging point out to the enemy's side; pick the side once (best planned route), then keep it
      const at = goal === 'attack' ? target : (ePos ?? target); // stage beside the enemy, not beside our hold point
      const mc = centroid(main.length ? main : flankers);
      const stageOf = (sg: number) => stageFor(sg, at, mc).p;
      const valid = (sg: number) => stageFor(sg, at, mc).ok;
      const room = (p: Vec) => Math.min(p.x, m.width - p.x, p.y, m.height - p.y);
      const fc = centroid(flankers), mode = this.cfg.routeMode ?? (terrainForcesRoutes(m) ? 'safe' : 'direct');
      let grid: Float32Array | null = null; // built from our own sightings only, and only when needed
      const air = flankers.every((s) => s.cls === 'air');
      // the safe route plan, scored as length + danger crossed (only used in 'safe' mode)
      const plan = (to: Vec) => {
        const p = safePath(m, (grid ??= threatGrid(m, this.threats(v))), fc, to, { air, scale: THREAT_SCALE });
        return { points: p.points, score: p.length + (p.exposure * m.cell) / THREAT_SCALE };
      };
      if (!this.flankSign) {
        const a = valid(1) ? (mode === 'direct' ? -room(stageOf(1)) : plan(stageOf(1)).score) : Infinity;
        const b = valid(-1) ? (mode === 'direct' ? -room(stageOf(-1)) : plan(stageOf(-1)).score) : Infinity;
        // ties break by absolute map direction (+y): "sign +1" is opposite sides for the two armies and biased the mirror 133/67
        this.flankSign = Math.abs(a - b) > 1e-6 ? (a < b ? 1 : -1) : stageOf(1).y >= stageOf(-1).y ? 1 : -1;
      }
      const stage = stageOf(this.flankSign);
      if (!this.flankGo) {
        if (dist(fc.x, fc.y, stage.x, stage.y) < 15) this.flankStaged = true;
        // while holding the flank never goes in alone (if it's found, that's contact and the whole army attacks);
        // once attacking, a pressed main body is the anvil: it fights, the flank keeps going
        this.flankWhy = goal !== 'attack' ? '' : this.flankStaged ? 'staged' : v.tick - this.flankSince > FLANK_TIMEOUT ? 'timeout'
          : pressedNear(flankers) ? 'flank pressed' : '';
        this.flankGo = this.flankWhy !== '';
      }
      if (this.flankGo) want.push({ key: 'flank', squads: flankers.map((s) => s.id), kind: 'attackMove', ...target, label: 'flank' });
      else {
        // walk the planned route one waypoint at a time (each order costs APM like a human clicking a path)
        let wp = stage;
        if (mode !== 'direct') {
          if (!this.flankPath.length || v.tick - this.flankPathAt >= REPLAN_TICKS) { this.flankPath = plan(stage).points; this.flankPathAt = v.tick; }
          while (this.flankPath.length > 1 && dist(fc.x, fc.y, this.flankPath[0].x, this.flankPath[0].y) < 12) this.flankPath.shift();
          wp = this.flankPath[0] ?? stage;
        }
        want.push({ key: 'flank', squads: flankers.map((s) => s.id), kind: 'move', ...wp, label: 'flank>' });
      }
      pin = !this.flankGo && !pressed; // the main body pins (holds the line while artillery shells) until the flank is in place, or fights if pressed
    }
    // only infantry captures, and formations can leave it at a zone's edge with the vehicles in the middle: when the army
    // heads for a zone it doesn't own (and isn't fighting), its infantry goes straight for the centre (Bastion seed 50)
    const zoneTarget = !contact && !pin ? v.zones.find((z) => z.owner !== v.side && dist(z.x, z.y, target.x, target.y) < 2) : undefined;
    if (zoneTarget) {
      const inf = main.filter((s) => s.cls === 'infantry');
      if (inf.length) {
        want.push({ key: 'zoneinf', squads: inf.map((s) => s.id), kind: 'attackMove', x: zoneTarget.x, y: zoneTarget.y, label: 'capture' });
        main = main.filter((s) => s.cls !== 'infantry');
      }
    }
    if (main.length) want.push({ key: 'army', squads: main.map((s) => s.id), kind, ...(pin ? nearestOpen(m, standoff()) : target), label: pin ? (flankers.length ? 'pin' : 'prep') : goal });
    if (stragglers.length) want.push({ key: 'join', squads: stragglers.map((s) => s.id), kind: 'attackMove', ...gatherAt, label: 'join' });

    // fresh sighting of the enemy's main body (not their scouts): once found, scouts shadow it instead of driving in
    let fx = 0, fy = 0, fw = 0;
    for (const mm of this.memory.values()) {
      if (mm.type.role === 'scout' || v.tick - mm.tick > SCOUT_FRESH) continue;
      fx += mm.x * mm.hp; fy += mm.y * mm.hp; fw += mm.hp;
    }
    const enemyBody = fw > 0 ? { x: fx / fw, y: fy / fw } : null;
    const wps = scoutWaypoints(m.width, m.height, home, enemyHome);
    const urgent: Desired[] = [];
    const gm = !this.cfg.noGoalMemory;
    for (const [k, s] of scouts.entries()) {
      let i = this.scoutWp.get(s.id) ?? (k * 2) % wps.length;
      const prev = gm ? this.scoutMem.get(s.id) : undefined;
      if (prev?.label === 'hunt' && s.hp < prev.hp * (1 - HUNT_FAIL_HP)) prev.banUntil = v.tick + HUNT_BAN; // that hunt went badly
      // evades are NOT held: a scout running to a stale spot (or fleeing 10 m longer) watches less, and that lost 42/58
      const threats = v.enemies.filter((e) => dist(s.cx, s.cy, e.x, e.y) < SCOUT_THREAT_R);
      if (threats.length) {
        const me: Force[] = [{ type: UNIT_BY_ID.get(s.typeId)!, count: s.count, hp: s.count * UNIT_BY_ID.get(s.typeId)!.hp, w: 1 }];
        const them = forcesOf(threats);
        const onlyScouts = them.every((f) => f.type.role === 'scout');
        const edge = prev?.label === 'hunt' ? HOLD_HUNT : SCOUT_HUNT, banned = !!prev && v.tick < prev.banUntil;
        if (onlyScouts && !banned && power(me, them) >= power(them, me) * edge) {
          // scout denial: fight enemy scouts we can beat
          const prey = nearest(threats, s.cx, s.cy);
          want.push({ key: `scout${s.id}`, squads: [s.id], kind: 'attack', x: prey.x, y: prey.y, target: prey.squad, label: 'hunt' });
        } else {
          // anything else: break contact, and skip the waypoint that led here
          let ax = 0, ay = 0;
          for (const e of threats) { ax += e.x; ay += e.y; }
          ax /= threats.length; ay /= threats.length;
          // flee away from the threat but bend towards our army, so hunters get dragged into its guns
          const d = dist(s.cx, s.cy, ax, ay) || 1, da = dist(s.cx, s.cy, ac.x, ac.y) || 1;
          let fx = (s.cx - ax) / d + (ac.x - s.cx) / da, fy = (s.cy - ay) / d + (ac.y - s.cy) / da;
          const fl = Math.hypot(fx, fy);
          if (fl < 0.2) { fx = (s.cx - ax) / d; fy = (s.cy - ay) / d; } else { fx /= fl; fy /= fl; } // army is behind the threat: just run
          urgent.push({ key: `scout${s.id}`, squads: [s.id], kind: 'move', ...nearestOpen(m, { x: s.cx + fx * 25, y: s.cy + fy * 25 }), label: 'evade' });
          this.scoutWp.set(s.id, (i + 1) % wps.length);
        }
        continue;
      }
      if (s.hpFrac < SCOUT_REST_HP && army !== scouts) {
        const p = toward(ac, home, 20);
        want.push({ key: `scout${s.id}`, squads: [s.id], kind: 'move', ...nearestOpen(m, p), label: 'rest' });
        continue;
      }
      if (enemyBody) {
        const d = dist(s.cx, s.cy, enemyBody.x, enemyBody.y) || 1;
        const p = { x: enemyBody.x + ((s.cx - enemyBody.x) / d) * SCOUT_SHADOW_R, y: enemyBody.y + ((s.cy - enemyBody.y) / d) * SCOUT_SHADOW_R };
        const spot = prev?.label === 'watch' && dist(p.x, p.y, prev.x, prev.y) < HOLD_WATCH ? { x: prev.x, y: prev.y } : nearestOpen(m, p);
        want.push({ key: `scout${s.id}`, squads: [s.id], kind: 'move', ...spot, label: 'watch' });
        continue;
      }
      if (dist(s.cx, s.cy, wps[i].x, wps[i].y) < 12) i = (i + 1) % wps.length;
      this.scoutWp.set(s.id, i);
      want.push({ key: `scout${s.id}`, squads: [s.id], kind: 'move', ...nearestOpen(m, wps[i]), label: 'scout' });
    }
    want.unshift(...urgent); // a player saves a fleeing scout before anything else
    for (const d of want) {
      if (!d.key.startsWith('scout')) continue;
      const id = d.squads[0], sv = scouts.find((s) => s.id === id)!, old = this.scoutMem.get(id);
      // hp is the baseline for judging a hunt, so it resets only when the scout starts something new
      this.scoutMem.set(id, { label: d.label, x: d.x, y: d.y, hp: old && old.label === d.label ? old.hp : sv.hp, banUntil: old?.banUntil ?? 0 });
    }

    // artillery lockdown, through the same command a player uses: deploy when there's something to shoot (side's vision:
    // the army and scouts spot), and while targets stay in range drop it from group move orders so formation drift
    // doesn't pack it up. Retreats and moving on with nothing in range pack it up (the sim does that on a move order)
    if (goal !== 'retreat') {
      const inRange = (s: SquadView) => {
        const t = UNIT_BY_ID.get(s.typeId)!;
        // in sight only: a mop-up enemy is in the view to hunt, but artillery locked down on one it can't see never fires
        return v.enemies.some((e) => { const d = dist(e.x, e.y, s.cx, s.cy); return d <= t.range && d >= t.minRange && canHit(t, UNIT_BY_ID.get(e.typeId)!) && v.fog[cellIndex(v.map, e.x, e.y)] === 1; });
      };
      // (deploying "in anticipation" of a remembered enemy didn't fire any more shots, and left deployed artillery out of
      // range forever in end-games: only real targets in range count)
      const lockers = v.own.filter((s) => UNIT_BY_ID.get(s.typeId)!.deployTime > 0 && inRange(s));
      const anchored = new Set(lockers.filter((s) => s.deploy === 'deployed' || s.deploy === 'deploying').map((s) => s.id));
      for (const d of want) d.squads = d.squads.filter((id) => !anchored.has(id));
      for (let i = want.length - 1; i >= 0; i--) if (!want[i].squads.length && want[i].kind !== 'land' && want[i].kind !== 'drop') want.splice(i, 1);
      for (const s of lockers) if (s.deploy === 'mobile') want.push({ key: `deploy${s.id}`, squads: [s.id], kind: 'deploy', x: s.cx, y: s.cy, deploy: true, label: 'deploy' });
      for (const id of anchored) labels[id] = 'fire';
    }
    {
      const busy = new Set([...flankers, ...defenders].map((s) => s.id)), ids = new Set(army.filter((s) => s.cls === 'infantry' && !busy.has(s.id) && !teams.has(s.id)).map((s) => s.id));
      const { stay, go } = this.cover(v, goal === 'retreat' || this.cfg.noCover ? [] : v.own.filter((s) => ids.has(s.id)));
      for (const d of want) d.squads = d.squads.filter((id) => !stay.has(id) && !go.some((g) => g.squads[0] === id));
      const out: Desired[] = v.own.filter((s) => s.cover >= 0 && !stay.has(s.id)).map((s) => ({ key: `leave${s.id}`, squads: [s.id], kind: 'leave', x: s.cx, y: s.cy, label: 'leave' })); // before their next order, which cover would ignore
      want = [...out, ...go, ...want.filter((d) => d.squads.length || d.kind === 'land' || d.kind === 'drop')];
      for (const id of stay) labels[id] = 'cover';
    }
    for (const d of want) for (const id of d.squads) labels[id] = d.label;
    this.intent = { goal, ratio, commit, target, squads: labels, enemyEst: theirs.reduce((a, f) => a + f.count / f.type.squadSize, 0) };
    if (!this.cfg.noAbilities) {
      const uses = this.abilities(v), dashing = new Set(v.own.filter((s) => s.dashing || uses.some((d) => d.squads[0] === s.id && UNIT_BY_ID.get(s.typeId)!.ability!.dash)).map((s) => s.id));
      for (const d of want) d.squads = d.squads.filter((id) => !dashing.has(id)); // no other orders in the middle of a ram
      want = [...uses, ...want.filter((d) => d.squads.length || d.kind === 'land' || d.kind === 'drop')];
    }
    const build = this.padBuild(v, theirs, enemyHome);
    if (build) want.push(build);
    return this.emit(v, want);
  }

  /** Cover in a fight: squads with something to shoot from their spot stay in it; others take a free one close by that has. */
  private cover(v: SideView, infantry: SquadView[]): { stay: Set<number>; go: Desired[] } {
    const stay = new Set<number>(), go: Desired[] = [], taken = new Set(v.own.map((s) => s.cover));
    const targets = (s: SquadView, at: Vec) => { const t = COVERED.get(s.typeId)!; return v.enemies.some((e) => canHit(t, UNIT_BY_ID.get(e.typeId)!) && dist(e.x, e.y, at.x, at.y) < t.range); };
    for (const s of infantry) {
      if (s.cover >= 0) { if (targets(s, v.map.cover[s.cover])) stay.add(s.id); continue; }
      let best = -1, bd = COVER_WALK;
      v.map.cover.forEach((c, i) => {
        const d = dist(s.cx, s.cy, c.x, c.y);
        if (d < bd && !taken.has(i) && targets(s, c) && !v.enemies.some((e) => dist(e.x, e.y, c.x, c.y) < d)) { bd = d; best = i; } // not if they're nearer to it
      });
      if (best < 0) continue;
      taken.add(best);
      go.push({ key: `tocover${s.id}`, squads: [s.id], kind: 'garrison', ...v.map.cover[best], label: 'to cover' });
    }
    return { stay, go };
  }

  /** Abilities worth using now, on enemies in sight and in reach: through the same command a player gives. */
  private abilities(v: SideView): Desired[] {
    const out: Desired[] = [];
    const ground = v.enemies.filter((e) => UNIT_BY_ID.get(e.typeId)!.cls !== 'air');
    for (const s of v.own) {
      const ab = UNIT_BY_ID.get(s.typeId)!.ability;
      if (!ab || s.abilityT > 0) continue;
      let best = 0, at: Vec | null = null;
      for (const e of ground) {
        const d = dist(s.cx, s.cy, e.x, e.y);
        if (d > ab.range) continue;
        if (ab.dash && v.own.filter((o) => o.role !== 'scout' && dist(o.cx, o.cy, e.x, e.y) < RAM_SUPPORT).length < 3) continue; // scouts ramming an army alone just died
        // worth: men on the line of a ram; else the damage it would do, centred on this enemy
        const worth = ab.dash
          ? ground.filter((o) => UNIT_BY_ID.get(o.typeId)!.cls === 'infantry' && onLine(s, e, o, ab.dash!.past) < RAM_LANE).length / RAM_MEN
          : ground.reduce((a, o) => { const r = ab.shot!.splash + ab.shot!.scatter / 2, k = dist(e.x, e.y, o.x, o.y); return k > r ? a : a + Math.min(o.hp, ab.shot!.damage * (1 - (0.5 * k) / r)); }, 0) / (ab.shot!.damage * (ab.shot!.n > 1 ? 1 : CANISTER_HITS));
        if (worth > best) { best = worth; at = { x: e.x, y: e.y }; }
      }
      if (at && best >= 1) out.push({ key: `ability${s.id}`, squads: [s.id], kind: 'ability', ...at, label: 'ability' });
    }
    return out;
  }

  /**
   * Deployment: bring down what counters what they (probably) have, at the owned zone nearest `near` (the army) with no
   * enemy close. Reserve first (it lands without a flight); then one drop ship from orbit, only when no enemy anti-air
   * has been seen near its straight flight path lately. One at a time; the sim validates cap, zone and cargo anyway.
   */
  private deployment(v: SideView, theirs: Force[], near: Vec): Desired | null {
    if (!v.zones.length || v.tick - this.lastBuy <= THINK_TICKS + Math.round((this.cfg.reactionMs / 1000) * TICK_HZ)) return null;
    const free = v.popCap - v.pop;
    const at = v.zones.filter((z) => z.owner === v.side && !v.enemies.some((e) => dist(e.x, e.y, z.x, z.y) < REINFORCE_CLEAR_R + 5))
      .sort((a, b) => dist(near.x, near.y, a.x, a.y) - dist(near.x, near.y, b.x, b.y))[0];
    if (!at || free <= 0) return null;
    const ownSq = v.own.length || 1, share = (id: string) => v.own.filter((s) => s.typeId === id).length / ownSq;
    const needInfantry = v.own.filter((s) => s.cls === 'infantry').length < 2; // only infantry captures: keep some
    const rank = (ids: string[]) => ids.map((id) => UNIT_BY_ID.get(id)!)
      .map((t) => ({ t, score: counterValue(t, theirs) - BUY_DIVERSITY * share(t.id) + (needInfantry && t.cls === 'infantry' ? 10 : 0) }))
      .sort((a, b) => b.score - a.score || a.t.id.localeCompare(b.t.id)).map((x) => x.t);
    const res = rank(Object.keys(v.reserve).filter((id) => v.reserve[id] > 0)).find((t) => t.pop <= free);
    if (res) {
      this.lastBuy = v.tick;
      return { key: `land${v.tick}`, squads: [], kind: 'land', x: at.x, y: at.y, typeId: res.id, label: 'land' };
    }
    if (v.orbit.ships < 1) return null;
    // fill one ship, best first, within its hold and our free cap
    const cargo: string[] = [], left = { ...v.orbit.units };
    let room = Math.min(DROP_CAP, free);
    for (let more = true; more;) {
      more = false;
      for (const t of rank(Object.keys(left).filter((id) => left[id] > 0 && UNIT_BY_ID.get(id)!.cls !== 'air'))) {
        if (t.pop > room) continue;
        cargo.push(t.id); left[t.id]--; room -= t.pop; more = true;
        break;
      }
    }
    if (!cargo.length) return null;
    const from = dropEntry(v.map, v.side);
    const aaNear = [...this.memory.values()].some((mm) => mm.type.role === 'antiAir' && v.tick - mm.tick < AA_FRESH && segDist(mm.x, mm.y, from, at) < mm.type.range + 10);
    if (aaNear) return null;
    this.lastBuy = v.tick;
    return { key: `drop${v.tick}`, squads: [], kind: 'drop', x: at.x, y: at.y, cargo, label: 'drop' };
  }

  /** Spend the battle's budget: a turret on a pad we hold that has none (the one nearest the enemy first), of the kind
   * that best counters what they have. One at a time; not while our generators are all down (it would stand silent). */
  private padBuild(v: SideView, theirs: Force[], front: Vec): Desired | null {
    if (v.budget < PAD.cost || v.pads.some((p) => p.building)) return null;
    const hadPower = v.map.buildings.some((b) => b.type === 'generator' && b.side === v.side);
    if (hadPower && !v.buildings.some((b) => b.side === v.side && b.typeId === 'generator')) return null;
    const at = v.pads.map((p, i) => ({ p, i })).filter(({ p }) => p.owner === v.side && !p.kind && !p.armed && p.wait <= 0)
      .sort((a, b) => dist(front.x, front.y, a.p.x, a.p.y) - dist(front.x, front.y, b.p.x, b.p.y))[0];
    if (!at) return null;
    const type = TURRETS.map((id) => UNIT_BY_ID.get(id)!).sort((a, b) => counterValue(b, theirs) - counterValue(a, theirs) || a.id.localeCompare(b.id))[0];
    return { key: `build${at.i}`, squads: [], kind: 'build', x: at.p.x, y: at.p.y, target: at.i, typeId: type.id, label: 'build' };
  }

  /** Spends APM tokens; skips orders that repeat what was already issued. */
  private emit(v: SideView, want: Desired[]): Command[] {
    const out: Command[] = [];
    const delay = Math.round((this.cfg.reactionMs / 1000) * TICK_HZ);
    for (const d of want) {
      const key = `${d.key}|${d.kind}|${d.squads.join(',')}|${d.target ?? ''}`;
      const prev = this.issued.get(key);
      if (prev && d.kind !== 'leave' && dist(prev.x, prev.y, d.x, d.y) < 6 && v.tick - prev.tick < 10 * TICK_HZ) continue;
      if (this.tokens < 1) break;
      this.tokens -= 1;
      this.issued.set(key, { x: d.x, y: d.y, tick: v.tick });
      out.push({ side: v.side, squads: d.squads, kind: d.kind, x: d.x, y: d.y, target: d.target, typeId: d.typeId, cargo: d.cargo, deploy: d.deploy, atTick: v.tick + delay });
    }
    return out;
  }

  /** Enemy squads as threats, faded by how long ago we saw them. Never more than this side has seen. */
  private threats(v: SideView): Threat[] {
    const out: Threat[] = [];
    for (const mm of this.memory.values()) out.push({ type: mm.type, count: mm.count, x: mm.x, y: mm.y, w: 1 - (v.tick - mm.tick) / MEMORY_TTL });
    return out;
  }

  private remember(v: SideView): void {
    const seen = new Map<number, { typeId: string; n: number; hp: number; x: number; y: number }>();
    for (const e of v.enemies) {
      const a = seen.get(e.squad) ?? { typeId: e.typeId, n: 0, hp: 0, x: 0, y: 0 };
      a.n++; a.hp += e.hp; a.x += e.x; a.y += e.y;
      seen.set(e.squad, a);
    }
    for (const [id, a] of seen) {
      this.memory.set(id, { type: UNIT_BY_ID.get(a.typeId)!, x: a.x / a.n, y: a.y / a.n, count: a.n, hp: a.hp, tick: v.tick });
    }
    for (const [id, mm] of this.memory) {
      const gone = !seen.has(id) && v.fog[cellIndex(v.map, mm.x, mm.y)] === 1; // we're looking where it was: it moved or died
      if (gone || v.tick - mm.tick > MEMORY_TTL) this.memory.delete(id);
    }
  }
}

/** How far o is from the line a ram takes from s through e and `past` m on. */
function onLine(s: { cx: number; cy: number }, e: Vec, o: Vec, past: number): number {
  const d = dist(s.cx, s.cy, e.x, e.y) || 1, fx = (e.x - s.cx) / d, fy = (e.y - s.cy) / d;
  const along = Math.max(0, Math.min(d + past, (o.x - s.cx) * fx + (o.y - s.cy) * fy));
  return dist(s.cx + fx * along, s.cy + fy * along, o.x, o.y);
}

/** Lanchester-square strength of a vs b: counter-weighted dps × hp. */
export function power(a: Force[], b: Force[]): number {
  let dps = 0, hp = 0;
  for (const x of a) {
    let m = 0, tw = 0;
    for (const y of b) { const yw = y.hp * y.w; tw += yw; if (canHit(x.type, y.type)) m += mult(x.type, y.type) * yw; }
    dps += x.type.dps * x.count * x.w * (tw > 0 ? m / tw : 1);
    hp += x.hp * x.w;
  }
  return dps * hp;
}

function scoutWaypoints(w: number, h: number, home: Vec, enemy: Vec): Vec[] {
  // never exactly on the centre line: a cell grid can't mirror a point there (both sides resolved x = w/2 to the same column)
  const mid = w / 2 + (home.x < w / 2 ? -2 : 2), ahead = enemy.x * 0.7 + home.x * 0.3;
  return [{ x: mid, y: h * 0.2 }, { x: ahead, y: h * 0.2 }, { x: ahead, y: h * 0.8 }, { x: mid, y: h * 0.8 }];
}

/** True when the straight line between the two bases crosses a wall: the map, not the enemy, decides the routes. */
function terrainForcesRoutes(m: MapDef): boolean {
  const [a, b] = m.spawns, steps = Math.ceil(dist(a.x, a.y, b.x, b.y) / (m.cell / 2));
  for (let i = 0; i <= steps; i++) if (isBlocked(m, a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps)) return true;
  return false;
}

/** Average damage multiplier of t against a force, weighted by hp, counting only what it can hit. */
function counterValue(t: UnitType, fs: Force[]): number {
  let m = 0, tw = 0;
  for (const f of fs) { const w = f.hp * f.w; tw += w; if (canHit(t, f.type)) m += mult(t, f.type) * w; }
  return tw > 0 ? m / tw : 0;
}

/** Where to look when nobody is where we expected: a 30 m ring around that spot first, then a coarse 4x2 map grid, nearest first. */
function searchPoints(w: number, h: number, from: Vec): Vec[] {
  // x steps flip with the map half so the two sides' rings are mirror images (fixed +x made side 1 search the wrong way)
  const sx = from.x * 2 <= w ? 1 : -1;
  const ring = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => ({ x: Math.min(w - 4, Math.max(4, from.x + sx * dx * 30)), y: Math.min(h - 4, Math.max(4, from.y + dy * 30)) }));
  const grid = [[1, 1], [3, 1], [5, 1], [7, 1], [7, 3], [5, 3], [3, 3], [1, 3]].map(([c, r]) => ({ x: (c * w) / 8, y: (r * h) / 4 })); // no column on the centre line
  const d = (p: Vec) => Math.hypot(p.x - from.x, p.y - from.y);
  return [...ring, ...grid.sort((a, b) => d(a) - d(b) || Math.abs(a.x * 2 - w) - Math.abs(b.x * 2 - w) || a.y - b.y)];
}

function forceOf(s: SquadView): Force {
  const type = UNIT_BY_ID.get(s.typeId)!;
  return { type, count: s.count, hp: s.count * type.hp, w: 1 };
}

function forcesOf(es: EnemyView[]): Force[] {
  const by = new Map<string, number>();
  for (const e of es) by.set(e.typeId, (by.get(e.typeId) ?? 0) + 1);
  return [...by].map(([id, count]) => { const type = UNIT_BY_ID.get(id)!; return { type, count, hp: count * type.hp, w: 1 }; });
}

function nearest(es: EnemyView[], x: number, y: number): EnemyView {
  return es.reduce((a, e) => (dist(e.x, e.y, x, y) < dist(a.x, a.y, x, y) ? e : a));
}

function centroid(ss: SquadView[]): Vec {
  let x = 0, y = 0, n = 0;
  for (const s of ss) { x += s.cx * s.count; y += s.cy * s.count; n += s.count; }
  return { x: x / n, y: y / n };
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/** Distance from (x, y) to the segment a-b. */
function segDist(x: number, y: number, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}
