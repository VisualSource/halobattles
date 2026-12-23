export type Side = 0 | 1;
export type UnitClass = 'infantry' | 'vehicle' | 'air';
export type Role = 'line' | 'scout' | 'artillery' | 'antiVehicle' | 'antiAir' | 'transport' | 'building';
export type Stance = 'aggressive' | 'defensive' | 'holdFire';
export type OrderKind = 'move' | 'attackMove' | 'attack' | 'hold' | 'retreat' | 'ability' | 'garrison'; // 'ability': walk into reach, then use it; 'garrison': walk to a cover spot and go in (target = spot)

/** A unit's one ability, aimed at a spot: either a throw/salvo at the ground (shot) or a sprint to the spot (dash). */
export interface Ability {
  name: string;
  cooldown: number; // s
  range: number; // m
  shot?: { n: number; scatter: number; damage: number; splash: number; speed: number }; // n: at most one per man; damage is flat, ground units only
  dash?: { speed: number; s: number; past: number }; // x top speed and pickup, for this long, ending this many m past the spot; running men over doesn't slow it
}

export interface UnitType {
  id: string;
  name: string;
  cls: UnitClass;
  role: Role;
  model: string; // .glb basename, '' = placeholder
  hp: number;
  speed: number; // m/s
  turn: number; // deg/s the hull turns; 0 = turns and starts at once (infantry)
  accel: number; // m/s² (only with turn > 0); brakes twice as hard
  radius: number;
  sight: number;
  range: number;
  minRange: number;
  aggro: number; // m beyond its range a squad goes after an enemy by itself
  leash: number; // m from its post (anchor) an idle squad chases; then it walks back
  dps: number; // all weapons together, standing still at full range (closer hits more often, moving less)
  accuracy: number; // share of shots that hit standing still at full range; 1 = never rolls
  turret: number; // deg/s the gun turns on its own; 0 = the hull (or the man) aims
  prefers?: UnitClass; // main weapon's favourite target
  vs?: Partial<Record<UnitClass, number>>; // turrets: damage multiplier per target class, in place of the class and role tables
  ram: number; // damage to enemy infantry it drives into at speed; 0 = can't
  ability?: Ability;
  garrison?: { type: string; n: number; every: number; reserve?: number }; // buildings: keeps n squads of `type` out, each lost one replaced `every` s later, `reserve` times in all (none: no end), as EaW's Reserve_Spawned_Units
  covered?: number; // set only on the in-cover variant (data.ts COVERED): share of direct fire that gets through
  coax?: { share: number; cooldown: number; prefers: UnitClass }; // second gun: its share of dps; aims by itself, instant hits
  cooldown: number; // s between shots
  windup: number; // s standing still before a shot
  hitsGround: boolean;
  hitsAir: boolean;
  fireOnMove: boolean;
  splash: number; // m, 0 = single target
  burst?: { n: number; gap: number }; // n shots `gap` s apart, the next burst `cooldown` s after this one began (EaW); same dps
  throws?: boolean; // its shells knock infantry near the blast down (Halo Wars' ThrowUnits)
  projectileSpeed: number; // m/s, 0 = instant hit
  squadSize: number;
  cost: number;
  pop: number; // field-cap population per squad (HW2-style)
  deployTime: number; // s to lock down (and to pack up again); > 0 = must be deployed to fire and can't move deployed
}

export type DeployState = 'mobile' | 'deploying' | 'deployed' | 'packing';

export interface MapDef {
  id: string;
  name: string;
  width: number;
  height: number;
  cell: number;
  cols: number;
  rows: number;
  blocked: Uint8Array; // cols*rows: 0 open, 1 rock, 2 water, 3 a building's ground; ground units cross none, only rock stops sight and fire
  spawns: [Vec, Vec];
  zones: ZoneDef[]; // capture zones; none = no economy (elimination only)
  cover: Vec[]; // sandbag rings, one infantry squad each; open ground to everything that moves
  buildings: BuildingDef[];
  pads: PadDef[];
  theme?: string; // how it looks (gen.ts THEMES)
}

/** A turret pad. `turret`: one stands on it at the start (needs `side`). `capturable`: taking the pad takes its turret too (an
 * emplacement, never rebuilt once it falls); otherwise the turret has to be destroyed before the pad can be taken. `kind`: a neutral building on it instead of a
 * turret (data.ts SITES): it can't be destroyed or built on, and works for whoever holds it. */
export interface PadDef { x: number; y: number; side?: Side; turret?: string; capturable?: boolean; kind?: 'sensor' | 'repair' }

/** Pad state: captured like a zone (radius r), `gun` the turret on it (unit id, -1 none), `build` a turret going up. */
/** wait: ticks left before the pad takes a build order again (its turret fell). */
export interface Pad extends PadDef { r: number; owner: Side | -1; progress: number; gun: number; build: { side: Side; type: string; t: number } | null; wait: number }

/** A building standing on the map at the start: `type` is an id in data.ts BUILDINGS. */
export interface BuildingDef { type: string; side: Side; x: number; y: number }

/** A capture zone (base site). `home` is a side's main zone: it starts with it, and it's worth more cap. `held`: an ordinary zone a side starts with. */
/** start: side 0 may land here; one such zone, picked by the match's seed, becomes its home (generated assaults: the defender can't plan for it). */
export interface ZoneDef { x: number; y: number; r: number; home?: Side; held?: Side; start?: boolean; name?: string }

/** Zone state. progress runs -1 (side 1 owns) .. 0 (neutral) .. +1 (side 0 owns). Public to both sides. */
export interface Zone extends ZoneDef { owner: Side | -1; progress: number }

export interface Vec { x: number; y: number }

export interface Order { kind: OrderKind | 'none'; x: number; y: number; target: number }

export interface Unit {
  id: number;
  type: UnitType;
  side: Side;
  squad: number;
  x: number;
  y: number;
  facing: number;
  hp: number;
  cooldown: number;
  windup: number;
  target: number; // unit id or -1
  aim: number; // where the turret points (world angle); = facing without a turret
  down: number; // s until back on its feet after being run over; can't act meanwhile
  cooldown2: number; // second gun
  burst: number; // shots left in the burst under way (UnitType.burst)
  target2: number;
  slotX: number;
  slotY: number;
  vx: number; // desired velocity this tick
  vy: number;
  speed: number; // current speed along facing (types with turn > 0)
  alive: boolean;
}

export interface Squad {
  id: number;
  side: Side;
  type: UnitType;
  units: Unit[];
  order: Order;
  stance: Stance;
  anchorX: number;
  anchorY: number;
  state: 'idle' | 'moving' | 'engaging' | 'retreating';
  engage: number; // enemy unit id the squad is fighting, -1 none
  cx: number;
  cy: number;
  hpFrac: number;
  groupSpeed: number; // squads ordered together travel at the slowest one's speed
  deploy: DeployState; // lockdown (artillery): fires only when 'deployed', can't move unless 'mobile'
  deployT: number; // seconds left of deploying / packing
  abilityT: number; // seconds until the ability is ready
  dashT: number; // seconds of dash left
  cover: number; // index of the cover spot it holds, -1 none
  xp: number; // worth of the damage it has done (cost of what it destroyed)
  level: number; // veterancy 0-3, see VET
  from: number; // the building (unit id) that sent it, free and outside the cap; -1 none
  alive: boolean;
}

export interface Command {
  side: Side;
  squads: number[];
  kind: OrderKind | 'leave' | 'stance' | 'land' | 'drop' | 'deploy' | 'build';
  x?: number;
  y?: number;
  target?: number; // squad id for 'attack'
  stance?: Stance;
  typeId?: string; // 'land': reserve squad type to bring down at (x, y), inside an owned zone; 'build': turret type for pad `target`
  cargo?: string[]; // 'drop': orbit squad types for one drop ship (ground only, DROP_CAP population) to (x, y)
  deploy?: boolean; // 'deploy': true = lock down (stops the squad), false = pack up
  atTick?: number; // execute at this tick (reaction delay); default now
}

export interface Projectile {
  x: number;
  y: number;
  tx: number;
  ty: number;
  side: Side;
  type: UnitType;
  squad: number; // who fired it
  ability?: Ability; // thrown by an ability: its own damage, splash and speed
  d0: number; // distance at launch (viewers draw artillery arcs from it)
}

/** fx (viewers only): 0 instant hit, 1 shell launched (x1,y1 gun, x2,y2 aim point), 2 shell landed at x2,y2 with splash r, 3 unit `id` died here; on 0 and 1 `id` is the shooter */
export interface Shot { x1: number; y1: number; x2: number; y2: number; side: Side; fx?: 1 | 2 | 3; r?: number; id?: number }

export interface ArmySpec { type: string; squads: number }

/** A side's forces as the setup screen edits them, squads per type: on the field (over the cap they wait in reserve), in
 * reserve, and one wave arriving in orbit (`at` s, `ships` drop ships to bring ground units down). */
export interface SideForces { field: Record<string, number>; reserve: Record<string, number>; orbit: { at: number; ships: number; units: Record<string, number> } | null }

export interface SquadView {
  id: number;
  typeId: string;
  role: Role;
  cls: UnitClass;
  cx: number;
  cy: number;
  count: number;
  hp: number;
  hpFrac: number;
  order: Order;
  state: Squad['state'];
  deploy: DeployState;
  abilityT: number; // s until its ability is ready
  dashing: boolean;
  cover: number; // cover spot it holds, -1 none
}

export interface EnemyView { id: number; squad: number; typeId: string; x: number; y: number; hp: number }

/** A building a side knows of: all of its own, the enemy's while in sight. `squad` is what an attack order targets. */
export interface BuildingView { id: number; squad: number; typeId: string; side: Side; x: number; y: number; hp: number }

/** A pad as everyone sees it (who holds it, whether a turret stands); `building`: a turret going up, own pads only. */
export interface PadView { x: number; y: number; kind?: string; capturable?: boolean; owner: Side | -1; progress: number; armed: boolean; building: boolean; wait: number }

/** Everything a side may know. The only input a bot gets. */
export interface SideView {
  tick: number;
  side: Side;
  map: MapDef;
  fog: Uint8Array;
  own: SquadView[];
  enemies: EnemyView[];
  enemyRoster: Record<string, number>; // enemy starting units per type (known before battle, as in EaW)
  enemyKills: Record<string, number>; // enemy units this side killed (kill feed; humans get it in the UI too)
  zones: Zone[]; // ownership and capture progress are public (map icons in EaW)
  reserve: Record<string, number>; // own squads per type waiting to land (part of the army we brought)
  orbit: { ships: number; units: Record<string, number> }; // own drop ships and squads per type in orbit
  pop: number; // own field population, incl. landings and drop ships under way
  popCap: number; // own field cap (POP per owned zone)
  buildings: BuildingView[];
  pads: PadView[];
  budget: number; // own spending left this battle
}

/** A squad (or a drop ship's cargo) coming down at a zone: untouchable, visible to both sides, active when t reaches 0. */
export interface Landing { side: Side; x: number; y: number; typeIds: string[]; t: number; ship: boolean }

/** A drop ship crossing the map from its side's edge; `back`: turning back to orbit (its zone was lost or contested). */
export interface Ship { id: number; side: Side; x: number; y: number; tx: number; ty: number; cargo: string[]; hp: number; dmg: number; back: boolean }
