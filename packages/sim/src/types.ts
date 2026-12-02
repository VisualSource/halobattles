export type Side = 0 | 1;
export type UnitClass = 'infantry' | 'vehicle' | 'air';
export type Role = 'line' | 'scout' | 'artillery' | 'antiVehicle' | 'antiAir';
export type Stance = 'aggressive' | 'defensive' | 'holdFire';
export type OrderKind = 'move' | 'attackMove' | 'attack' | 'hold' | 'retreat';

export interface UnitType {
  id: string;
  name: string;
  cls: UnitClass;
  role: Role;
  model: string; // .glb basename, '' = placeholder
  hp: number;
  speed: number; // m/s
  radius: number;
  sight: number;
  range: number;
  minRange: number;
  dps: number;
  cooldown: number; // s between shots
  windup: number; // s standing still before a shot
  hitsGround: boolean;
  hitsAir: boolean;
  fireOnMove: boolean;
  splash: number; // m, 0 = single target
  projectileSpeed: number; // m/s, 0 = instant hit
  squadSize: number;
  cost: number;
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
  blocked: Uint8Array; // cols*rows, 1 = impassable for ground
  spawns: [Vec, Vec];
  zones: ZoneDef[]; // capture zones; none = no economy (elimination only)
}

/** A capture zone (base site). `home` zones start owned by that side. */
export interface ZoneDef { x: number; y: number; r: number; home?: Side }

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
  slotX: number;
  slotY: number;
  vx: number; // desired velocity this tick
  vy: number;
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

  alive: boolean;
}

export interface Command {
  side: Side;
  squads: number[];
  kind: OrderKind | 'stance' | 'reinforce' | 'deploy';
  x?: number;
  y?: number;
  target?: number; // squad id for 'attack'
  stance?: Stance;
  typeId?: string; // 'reinforce': unit type to call in
  zone?: number; // 'reinforce': index of an owned zone to call it in at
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
  d0: number; // distance at launch (viewers draw artillery arcs from it)
}

/** fx (viewers only): 0 instant hit, 1 shell launched (x1,y1 gun, x2,y2 aim point), 2 shell landed at x2,y2 with splash r */
export interface Shot { x1: number; y1: number; x2: number; y2: number; side: Side; fx?: 1 | 2; r?: number }

export interface ArmySpec { type: string; squads: number }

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
}

export interface EnemyView { id: number; squad: number; typeId: string; x: number; y: number; hp: number }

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
  credits: number;
  pop: number; // own squads alive
  popCap: number; // own reinforcement capacity, in squads
}
