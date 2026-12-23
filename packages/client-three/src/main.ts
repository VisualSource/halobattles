import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { COVER, DEPLOY_STATES, DROP_CAP, DROP_SHIP, LAND_S, MAPS, PAD, RAM, TURRETS, VET, dropEntry, rng, unpackBits, type ClientMsg, type Command, type InitMsg, type ServerMsg, type Side, type SideForces, type SnapMsg, type UnitType } from '@rts/sim';
import { drawOverview, fieldNote, forcesEditor, forcesHead, readForces } from './overview.ts';
import { acknowledge, playCues, setVolume, unlock, type Cue, type Sound } from './audio.ts';

// Sim coordinates are (x, y) metres on the ground; three.js uses x right, y up, z = sim y.
const SIDE_COLOR = [new THREE.Color('#4ea1ff'), new THREE.Color('#ff6a5c')];
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const WALL_H = 8, AIR_H = 12;
const $ = (id: string) => document.getElementById(id)!;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d1014');
scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a3326', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 1.8);
sun.position.set(-200, 400, -100);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
const controls = new MapControls(camera, renderer.domElement);
controls.maxPolarAngle = Math.PI * 0.45;
controls.minDistance = 20;
controls.maxDistance = 900;

let init: InitMsg | null = null;
let prev: SnapMsg | null = null, cur: SnapMsg | null = null, curAt = 0;
const fogParam = new URLSearchParams(location.search).get('fog');
let fogSide = fogParam === '0' || fogParam === '1' ? Number(fogParam) : -1; // ?fog=0|1 opens on that side's view
let world = new THREE.Group(); // everything built from the init message; rebuilt on a new map
scene.add(world);

// ---------- models: one template per .glb, scaled per unit type to its in-sim size ----------
const loader = new GLTFLoader();
const templates = new Map<string, THREE.Object3D>();
const loading = new Map<string, Promise<void>>();
function loadModel(name: string): void {
  if (!name || loading.has(name)) return;
  loading.set(name, loader.loadAsync(`/models/${name}.glb`).then((g) => { templates.set(name, g.scene); }).catch(() => {}));
}
/** A fresh object for a unit type: the model if loaded, else a simple shape. Sized so its longest side ~ 2.5 x radius. */
function makeBody(t: UnitType): THREE.Object3D {
  if (t.role === 'building') { // shortcut: a plain block per building until they have models
    const h = t.id === 'hq' ? 9 : 5, block = new THREE.Mesh(new THREE.BoxGeometry(t.radius * 1.9, h, t.radius * 1.9), new THREE.MeshStandardMaterial({ color: '#9a9484', roughness: 0.9 }));
    block.position.y = h / 2;
    return block;
  }
  const size = Math.max(t.radius * 2.5, 1.5);
  const tpl = templates.get(t.model);
  if (tpl) {
    const o = tpl.clone(true);
    const box = new THREE.Box3().setFromObject(o), dim = box.getSize(new THREE.Vector3());
    o.scale.setScalar(size / Math.max(dim.x, dim.y, dim.z));
    const wrap = new THREE.Group();
    o.position.y = -box.min.y * o.scale.y; // stand on the ground
    wrap.add(o);
    if (t.role === 'antiVehicle') { // rocket troopers share the marine model: give them a visible launcher
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.09, size * 0.09, size * 0.75, 8), new THREE.MeshStandardMaterial({ color: '#d9822b' }));
      tube.rotation.x = Math.PI / 2;
      tube.position.set(size * 0.22, size * 0.72, -size * 0.05);
      wrap.add(tube);
    }
    return wrap;
  }
  // placeholder until the model has loaded
  const mat = new THREE.MeshStandardMaterial({ color: '#8a8f78', roughness: 0.8 });
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(size * 0.6, size * 0.3, size), mat);
  hull.position.y = size * 0.15;
  g.add(hull);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.06, size * 0.06, size * (t.role === 'artillery' ? 0.9 : 0.5)).rotateX(Math.PI / 2), mat); // along +z, like the models
  barrel.rotation.x = -0.15;
  barrel.name = 'barrel'; // artillery raises it when deployed (see frame)
  barrel.position.set(0, size * 0.45, size * 0.25);
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.add(barrel);
  g.add(turret);
  return g;
}

// ---------- per-map scene ----------
interface UnitObj { root: THREE.Group; body: THREE.Object3D; ring: THREE.Mesh; type: UnitType; placeholder: boolean; side: number; squad: number; seen?: boolean; smoke?: number }
const WRECK_S = 4; // s a dead unit stays before it's gone
const wrecks = new Set<UnitObj & { t0: number; puff: number }>();
const units = new Map<number, UnitObj>();
const ringGeo = new THREE.RingGeometry(0.8, 1, 24).rotateX(-Math.PI / 2);
let zoneArcs: THREE.Mesh[] = [], zoneDiscs: THREE.Mesh[] = [], coverDiscs: THREE.Mesh[] = [], padRings: THREE.Mesh[] = [], padFrames: THREE.Mesh[] = [];
let padSel = -1; // the own pad whose build buttons show
let fogTex: THREE.DataTexture | null = null, fogMesh: THREE.Mesh | null = null;
let shotLines: THREE.LineSegments, projMesh: THREE.InstancedMesh;

/** Props by theme (look only, the sim never sees them): trees along the rock walls, shrubs and boulders there and a few in
 * the open; per edge cell the chance of each, and the foliage colour. */
const PROPS: Record<string, { tree: number; shrub: number; boulder: number; leaf: string; trunk: string }> = {
  temperate: { tree: 0.25, shrub: 0.2, boulder: 0.12, leaf: '#2e4f25', trunk: '#5a4630' },
  snow: { tree: 0.2, shrub: 0.05, boulder: 0.15, leaf: '#3e5c50', trunk: '#4d3f33' },
  desert: { tree: 0, shrub: 0.12, boulder: 0.25, leaf: '#8a7d4c', trunk: '#6b5536' },
  jungle: { tree: 0.5, shrub: 0.45, boulder: 0.05, leaf: '#1c4a1b', trunk: '#4a3a26' },
};
/** Ground and rock colours per theme (gen.ts THEMES); hand-made maps have none and look temperate. */
const LOOK: Record<string, [string, string]> = { temperate: ['#3b4a32', '#6b6e73'], snow: ['#c9d0d8', '#7d848c'], desert: ['#c4ab7a', '#7a5640'], jungle: ['#1f3b1c', '#47523f'] };

function buildProps(m: InitMsg['map'], rockColor: string): void {
  const look = PROPS[m.theme ?? ''] ?? PROPS.temperate, r = rng([...m.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
  const keep = [...m.zones.map((z) => ({ x: z.x, y: z.y, d: z.r + 4 })), ...m.pads.map((p) => ({ x: p.x, y: p.y, d: PAD.r + 3 })), ...m.cover.map((c) => ({ x: c.x, y: c.y, d: COVER.r + 4 }))];
  const at = (c: number, row: number) => (c < 0 || row < 0 || c >= m.cols || row >= m.rows ? 1 : m.blocked[row * m.cols + c]);
  const trees: number[][] = [], shrubs: number[][] = [], boulders: number[][] = [];
  for (let i = 0; i < m.blocked.length; i++) {
    const c = i % m.cols, row = Math.floor(i / m.cols);
    if (m.blocked[i]) continue;
    const near = [at(c - 1, row), at(c + 1, row), at(c, row - 1), at(c, row + 1)];
    if (near.includes(3)) continue; // a building's ground: leave it clear
    const edge = near.includes(1), x = (c + 0.2 + r() * 0.6) * m.cell, y = (row + 0.2 + r() * 0.6) * m.cell, roll = r();
    if (keep.some((k) => Math.hypot(k.x - x, k.y - y) < k.d)) continue;
    const s = 0.7 + r() * 0.6, chance = edge ? 1 : 0.04; // the open: a few low things, never a tree to hide units behind
    if (edge && roll < look.tree) trees.push([x, y, s]);
    else if (roll < (edge ? look.tree : 0) + look.shrub * chance) shrubs.push([x, y, s]);
    else if (roll < (edge ? look.tree : 0) + (look.shrub + look.boulder) * chance) boulders.push([x, y, s]);
  }
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const place = (geo: THREE.BufferGeometry, color: string, list: number[][], lift: number, sc: (s: number) => [number, number, number]) => {
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }), Math.max(list.length, 1));
    mesh.count = list.length;
    list.forEach(([x, y, s], k) => mesh.setMatrixAt(k, mtx.compose(new THREE.Vector3(x, lift * s, y), q.setFromAxisAngle(up, s * 17), new THREE.Vector3(...sc(s)))));
    world.add(mesh);
  };
  place(new THREE.CylinderGeometry(0.25, 0.35, 2, 5), look.trunk, trees, 1, (s) => [s, s, s]);
  place(new THREE.ConeGeometry(1.6, 4, 7), look.leaf, trees, 3.5, (s) => [s, s, s]);
  if (m.theme === 'snow') place(new THREE.ConeGeometry(0.9, 1.6, 7), '#e8eef2', trees, 4.9, (s) => [s, s, s]); // snow on top
  place(new THREE.IcosahedronGeometry(0.9, 0), look.leaf, shrubs, 0.5, (s) => [s * 1.2, s * 0.7, s * 1.2]);
  place(new THREE.DodecahedronGeometry(1, 0), rockColor, boulders, 0.4, (s) => [s * 1.3, s * 0.8, s]);
}

function buildMap(m: InitMsg['map']): void {
  scene.remove(world);
  world = new THREE.Group();
  scene.add(world);
  units.clear(); wrecks.clear(); barLag.clear();
  const [groundColor, rockColor] = LOOK[m.theme ?? ''] ?? LOOK.temperate;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(m.width, m.height).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: groundColor, roughness: 1 }));
  ground.position.set(m.width / 2, 0, m.height / 2);
  world.add(ground);

  const mtx = new THREE.Matrix4();
  for (const [kind, h, color] of [[1, WALL_H, rockColor], [2, 0.1, '#24506e']] as const) { // rock, water
    const cells = m.blocked.flatMap((b, i) => (b === kind ? [i] : []));
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(m.cell, h, m.cell), new THREE.MeshStandardMaterial({ color, roughness: kind === 2 ? 0.2 : 0.9 }), Math.max(cells.length, 1));
    mesh.count = cells.length;
    cells.forEach((i, k) => mesh.setMatrixAt(k, mtx.makeTranslation(((i % m.cols) + 0.5) * m.cell, h / 2, (Math.floor(i / m.cols) + 0.5) * m.cell)));
    world.add(mesh);
  }

  buildProps(m, rockColor);

  // cover spots: a ring of sandbags with gaps, and a disc in the colour of whoever holds it
  const bags = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 1, 2.2), new THREE.MeshStandardMaterial({ color: '#b09a6a', roughness: 1 }), Math.max(m.cover.length * 8, 1));
  bags.count = 0;
  for (const c of m.cover) for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * Math.PI) / 4, r = COVER.r + 0.8; // just outside the men
    bags.setMatrixAt(bags.count++, mtx.makeRotationY(-a).setPosition(c.x + Math.cos(a) * r, 0.5, c.y + Math.sin(a) * r));
  }
  world.add(bags);
  coverDiscs = m.cover.map((c) => {
    const d = new THREE.Mesh(new THREE.CircleGeometry(COVER.r + 0.4, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    d.position.set(c.x, 0.06, c.y);
    world.add(d);
    return d;
  });

  zoneDiscs = m.zones.map((z) => {
    const d = new THREE.Mesh(new THREE.CircleGeometry(z.r, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.15, depthWrite: false }));
    d.position.set(z.x, 0.05, z.y);
    world.add(d);
    return d;
  });
  // turret pads: a plate, and a ring around its capture circle in the colour of whoever holds it
  // a turret going up: a scaffold frame that rises with the build
  padFrames = m.pads.map((p) => {
    const f = new THREE.Mesh(new THREE.BoxGeometry(PAD.half * 1.6, 3, PAD.half * 1.6).translate(0, 1.5, 0), new THREE.MeshBasicMaterial({ color: '#d8c27a', wireframe: true }));
    f.position.set(p.x, 0.4, p.y);
    f.visible = false;
    world.add(f);
    return f;
  });
  padRings = m.pads.map((p) => {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(PAD.half * 2, 0.4, PAD.half * 2), new THREE.MeshStandardMaterial({ color: '#6d7480', roughness: 0.8 }));
    plate.position.set(p.x, 0.2, p.y);
    world.add(plate);
    if (p.kind) { // a neutral building: shortcut: plain block (sensor a mast, repair a low shed), until there are models
      const [wd, h] = p.kind === 'sensor' ? [1.2, 8] : [4, 2.5];
      const b = new THREE.Mesh(new THREE.BoxGeometry(wd, h, wd), new THREE.MeshStandardMaterial({ color: '#9aa3ad', roughness: 0.7 }));
      b.position.set(p.x, 0.4 + h / 2, p.y);
      world.add(b);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(PAD.r - 0.5, PAD.r, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false }));
    ring.position.set(p.x, 0.08, p.y);
    world.add(ring);
    return ring;
  });
  padSel = -1;
  zoneArcs = m.zones.map((z) => {
    const a = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }));
    a.position.set(z.x, 0.1, z.y);
    world.add(a);
    return a;
  });

  // fog: one texel per cell, black where the chosen side can't see
  fogTex = new THREE.DataTexture(new Uint8Array(m.cols * m.rows * 4), m.cols, m.rows);
  fogTex.magFilter = THREE.LinearFilter;
  fogMesh = new THREE.Mesh(new THREE.PlaneGeometry(m.width, m.height).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: fogTex, transparent: true, depthWrite: false }));
  fogMesh.position.set(m.width / 2, WALL_H + 0.5, m.height / 2);
  fogMesh.renderOrder = 2;
  world.add(fogMesh);

  shotLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }));
  world.add(shotLines);
  projMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd060' }), 512);
  projMesh.count = 0;
  projMesh.frustumCulled = false; // its bounding sphere is computed once and goes stale as shells move: culled when zoomed in
  world.add(projMesh);

  // ?focus=x,y,distance opens on a spot (sim metres), e.g. ?focus=40,200,60 for side 0's base on bastion;
  // ?focus=army0,distance (or army1) centres on that side's army at the first snapshot
  const focus = new URLSearchParams(location.search).get('focus') ?? '';
  armyFocus = /^army[01]/.test(focus) ? { side: Number(focus[4]), dist: Number(focus.split(',')[1]) || 60 } : null;
  const [fx, fy, fd] = focus.split(',').map(Number);
  const tx = Number.isFinite(fx) ? fx : m.width / 2, ty = Number.isFinite(fy) ? fy : m.height / 2;
  const dist = Number.isFinite(fd) ? fd : Math.max(m.width, m.height) * 1.1;
  controls.target.set(tx, 0, ty);
  camera.position.set(tx, dist * 0.7, ty + dist * 0.7);
  controls.update();
}

// ---------- network ----------
let ws: WebSocket;
function connect(): void {
  ws = new WebSocket(`ws://${location.hostname}:${new URLSearchParams(location.search).get('port') ?? 8787}`); // ?port= for a second server
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data) as ServerMsg;
    if (msg.t === 'init') {
      init = msg; prev = cur = null;
      $('seed').textContent = `${msg.map.name} · seed ${msg.seed}`;
      const pickMap = $('map') as HTMLSelectElement;
      if (![...pickMap.options].some((o) => o.value === msg.map.id)) pickMap.add(new Option(`${msg.map.name} (${msg.map.id})`, msg.map.id), pickMap.options.length - 3);
      pickMap.value = msg.map.id;
      ($('mapid') as HTMLInputElement).value = msg.map.id;
      for (const t of msg.types) loadModel(t.model);
      buildMap(msg.map);
    } else if (msg.t === 'role') {
      askNote = msg.ask ?? '';
      forces = msg.forces ?? [null, null]; custom = msg.custom ?? [false, false];
      if (setupOn && !msg.setup && msg.side >= 0 && !msg.sandbox) armyFocus = { side: msg.side, dist: 90 }; // the battle opens on your army
      setupOn = !!msg.setup;
      $('setup').style.display = setupOn ? 'flex' : 'none'; // the overview is for before a battle only
      document.querySelector('aside')!.style.display = setupOn ? 'none' : '';
      pvp = !!msg.pvp;
      for (const b of document.querySelectorAll<HTMLButtonElement>('#speeds button, #sandbox')) b.disabled = pvp; // PvP: the server refuses them
      const key = JSON.stringify([msg.side, msg.players, msg.sandbox]);
      if (key !== roleKey) { roleKey = key; onRole(msg.side, msg.players, msg.sandbox); } // a PvP request alone keeps the selection
    }
    else if (msg.t === 'report') showReport(msg.id, msg.text);
    else { prev = cur; cur = msg; curAt = performance.now(); onSnap(msg); }
  };
  ws.onclose = () => setTimeout(connect, 1000);
}
let askNote = '', pvp = false, roleKey = '', setupOn = false, forcesKey = '';
let forces: (SideForces | null)[] = [null, null], custom = [false, false];
/** The setup screen: map overview, forces, and who's waiting on whom. */
function drawSetup(): void {
  if (!setupOn || !init) return;
  drawOverview($('overview') as HTMLCanvasElement, init, cur, LOOK[init.map.theme ?? ''] ?? LOOK.temperate);
  const key = JSON.stringify([forces, custom, mySide, pvp, sandbox, init.map.id, init.seed]);
  if (key !== forcesKey) { // rebuild the editors only when what they hold changes: typing survives the snapshots
    forcesKey = key;
    $('forces').innerHTML = sandbox ? '<div class="muted">Sandbox: no armies; spawn what you like.</div>'
      : [0, 1].map((sd) => `<div class="side s${sd}"><div id="fhead${sd}"></div>${forcesEditor(init!, forces[sd], sd, !pvp || mySide === sd, custom[sd])}</div>`).join('');
  }
  for (const sd of [0, 1]) {
    const head = document.getElementById(`fhead${sd}`), note = document.querySelector<HTMLElement>(`[data-note="${sd}"]`);
    if (head) head.innerHTML = forcesHead(init, cur, mySide, sd);
    const cap = cur?.econ[sd]?.[1] ?? -1;
    if (note && cap >= 0) note.textContent = fieldNote(init, readForces($('forces'), sd, init.map.zones.length > 0), init.map.zones.length ? cap : Infinity);
  }
  $('maptitle').textContent = `${init.map.name} · seed ${init.seed}`;
  $('setupnote').textContent = askNote ? `${askNote}: press the same to agree` : pvp ? 'PvP: the battle starts when both players press Start' : '';
}
$('begin').onclick = () => send({ t: 'begin' });
$('forces').onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-apply], [data-default]');
  if (!b || !init) return;
  const sd = Number(b.dataset.apply ?? b.dataset.default) as Side;
  send({ t: 'forces', side: sd, forces: b.dataset.apply !== undefined ? readForces($('forces'), sd, init.map.zones.length > 0) : null });
};
addEventListener('resize', drawSetup);
const send = (msg: ClientMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

// battle report at the end of a match; stays up across the restart until rated or closed
let reportId = '';
function showReport(id: string, text: string): void {
  reportId = id;
  $('reporttext').textContent = text;
  ($('reportnote') as HTMLInputElement).value = '';
  $('report').style.display = 'flex';
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#report [data-v]')) {
  b.onclick = () => {
    send({ t: 'rate', id: reportId, verdict: b.dataset.v as 'fair' | 'cheesy' | 'dumb', note: ($('reportnote') as HTMLInputElement).value.trim() || undefined });
    $('report').style.display = 'none';
  };
}
$('reportclose').onclick = () => { $('report').style.display = 'none'; };

for (const s of SPEEDS) {
  const b = document.createElement('button');
  b.textContent = `${s}×`;
  b.dataset.speed = String(s);
  b.onclick = () => send({ t: 'speed', v: s });
  $('speeds').append(b);
}
$('pause').onclick = () => send({ t: 'pause', v: !cur?.paused });
($('map') as HTMLSelectElement).append(...Object.keys(MAPS).map((id) => new Option(id, id)), new Option('new planet', 'planet'), new Option('new stronghold', 'stronghold'), new Option('new skirmish', 'skirmish'));
$('map').onchange = (e) => { // the two "new" entries roll a planet seed: the same seed is always the same map
  const v = (e.target as HTMLSelectElement).value;
  send({ t: 'restart', seed: init?.seed, map: ['planet', 'stronghold', 'skirmish'].includes(v) ? `${v}:${Math.floor(Math.random() * 1e6)}` : v });
};
$('mapid').onkeydown = (e) => { // type a map id: a map name, or planet|stronghold|skirmish:<seed>[:<defence 0-2>]
  if (e.key === 'Enter') send({ t: 'restart', seed: init?.seed, map: ($('mapid') as HTMLInputElement).value.trim() });
};
$('restart').onclick = () => send({ t: 'restart', seed: init?.seed });
$('next').onclick = () => send({ t: 'restart', seed: (init?.seed ?? 0) + 1 });
const setFog = (f: number) => { fogSide = f; for (const b of document.querySelectorAll<HTMLElement>('[data-fog]')) b.classList.toggle('on', Number(b.dataset.fog) === f); };
for (const b of document.querySelectorAll<HTMLElement>('[data-fog]')) b.onclick = () => setFog(Number(b.dataset.fog));
setFog(fogSide); // reflect ?fog= in the buttons
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || setupOn) return; // typing a report note isn't a hotkey, and nothing runs in setup
  if (e.key === ' ') { e.preventDefault(); send({ t: 'pause', v: !cur?.paused }); }
  if ((e.key === 'f' || e.key === 'F') && mySide < 0) setFog(fogSide === 1 ? -1 : fogSide + 1); // players only get their own fog
});

let armyFocus: { side: number; dist: number } | null = null;

let exposedAt = -1e9;
function onSnap(m: SnapMsg): void {
  if (!init) return;
  drawSetup();
  if (m.exposed?.length && m.tick - exposedAt >= 3 * 20) { // mop-up: where the enemy's last squads are, every 3 s (seeing them is still up to you)
    exposedAt = m.tick;
    for (const [x, y] of m.exposed) ping(x, y, `#${SIDE_COLOR[1 - mySide].getHexString()}`);
  }
  updateBuyBar(m);
  if (armyFocus) {
    const us = m.units.filter((u) => u[2] === armyFocus!.side);
    if (us.length) {
      const x = us.reduce((a, u) => a + u[3], 0) / us.length, y = us.reduce((a, u) => a + u[4], 0) / us.length, d = armyFocus.dist;
      controls.target.set(x, 0, y);
      camera.position.set(x, d * 0.7, y + d * 0.7);
      armyFocus = null;
    }
  }
  // panel
  for (const b of $('speeds').children) (b as HTMLElement).classList.toggle('on', Number((b as HTMLElement).dataset.speed) === m.speed);
  $('pause').textContent = m.paused ? 'Resume' : 'Pause';
  const t = (m.tick / 20).toFixed(1);
  $('status').textContent = m.winner !== null ? (m.winner === -1 ? `Draw at ${t}s` : `Side ${m.winner} wins at ${t}s`) : `${t}s${m.stalled ? ' — STALLED' : ''}${m.paused ? ' — paused' : ''}${pvp ? ' — PvP' : ''}${askNote ? ` — ${askNote} (press the same to agree)` : ''}`;
  for (const side of [0, 1]) {
    const it = m.intents[side], [pop, cap] = m.econ[side] ?? [0, 0];
    $(`side${side}`).innerHTML = `<b>Side ${side}</b> · ${m.units.filter((u) => u[2] === side).length} units` +
      (init.map.zones.length ? ` · ${m.zones.filter((z) => z[0] === side).length} zones<br>pop ${pop < 0 ? '?' : pop}/${cap < 0 ? '?' : cap}` : '') +
      ((m.econ[side]?.[2] ?? -1) >= 0 && !sandbox ? ` · budget ${m.econ[side][2]}` : '') +
      (it ? `<br>goal <b>${it.goal}</b> · ratio ${Number.isFinite(it.ratio) ? it.ratio.toFixed(2) : '∞'}` : '');
  }
  // units: add new, drop dead
  const alive = new Set<number>();
  for (const u of m.units) {
    alive.add(u[0]);
    if (units.has(u[0])) continue;
    const type = init.types[u[1]], root = new THREE.Group(), body = makeBody(type);
    root.add(body);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: SIDE_COLOR[u[2]], transparent: true }));
    ring.scale.setScalar(type.role === 'building' ? type.radius * 1.15 : Math.max(type.radius * 1.6, 1.2));
    ring.position.y = type.cls === 'air' ? -AIR_H + 0.15 : 0.15; // stays on the ground under aircraft
    root.add(ring);
    world.add(root);
    units.set(u[0], { root, body, ring, type, placeholder: !!type.model && !templates.has(type.model), side: u[2], squad: u[7] });
  }
  const died = new Set(m.shots.filter((s) => s[5] === 3).map((s) => s[7])); // gone without dying = lost in the fog
  for (const [id, o] of units) if (!alive.has(id)) {
    units.delete(id);
    if (died.has(id) && o.root.visible) wreck(o); else world.remove(o.root);
  }
  for (const s of m.squads) if (s[13] > (prev?.squads.find((q) => q[0] === s[0])?.[13] ?? s[13])) ping(s[2], s[3], '#ffd23c'); // promoted
  // cover spots: white = nobody known to be in it
  coverDiscs.forEach((d, i) => {
    const s = m.squads.find((q) => q[12] === i), mat = d.material as THREE.MeshBasicMaterial;
    mat.color = s ? SIDE_COLOR[s[1]] : WHITE;
    mat.opacity = s ? 0.4 : 0.12;
  });
  m.pads.forEach(([owner, , , left], i) => {
    (padRings[i].material as THREE.MeshBasicMaterial).color = owner < 0 ? new THREE.Color('#ffffff') : SIDE_COLOR[owner];
    padFrames[i].visible = left >= 0;
    padFrames[i].scale.y = Math.max(0.05, 1 - left / PAD.buildS);
  });
  // zones
  m.zones.forEach(([owner, progress], i) => {
    (zoneDiscs[i].material as THREE.MeshBasicMaterial).color = owner < 0 ? new THREE.Color('#ffffff') : SIDE_COLOR[owner];
    const z = init!.map.zones[i], arc = Math.abs(progress) * Math.PI * 2;
    zoneArcs[i].geometry.dispose();
    zoneArcs[i].geometry = new THREE.RingGeometry(z.r, z.r + 1.5, 48, 1, Math.PI / 2, arc).rotateX(-Math.PI / 2);
    (zoneArcs[i].material as THREE.MeshBasicMaterial).color = SIDE_COLOR[progress >= 0 ? 0 : 1];
  });
  // fog texture
  if (fogTex && fogMesh) {
    fogMesh.visible = fogSide >= 0;
    if (fogSide >= 0) {
      const { cols, rows } = init.map, bits = unpackBits(m.fog[fogSide], cols * rows), d = fogTex.image.data as Uint8Array;
      // the rotated plane puts texture row 0 at sim y = height, so map row r goes to texel row rows-1-r (was mirrored)
      for (let i = 0; i < bits.length; i++) {
        const c = i % cols, r = (i - c) / cols;
        d[((rows - 1 - r) * cols + c) * 4 + 3] = bits[i] ? 0 : 170;
      }
      fogTex.needsUpdate = true;
    }
  }
  // shots and shells
  const pos: number[] = [], col: number[] = [];
  for (const s of m.shots) {
    const c = SIDE_COLOR[s[4]];
    if (s[5] === 2) boom(s[2], s[3], s[6] > 3 ? 'blast' : 'hit', s[6]);
    else if (s[5] !== 3) hear(s[0], s[1], gunOf(units.get(s[7])?.type.id, s[5] === 1));
    if (s[5] === 3) continue; // a death: see wreck()
    if (s[5] === 2) { flash(s[2], s[3], Math.max(s[6], 1.5), '#ff9a3c', 450, 1); continue; } // shell lands: blast the size of its splash
    flash(s[0], s[1], s[5] === 1 ? 1 + s[6] * 0.35 : 0.6, s[5] === 1 ? '#fff1b0' : '#ffe9a0', s[5] === 1 ? 160 : 90, s[5] === 1 ? 2.2 : 1.5); // muzzle flash
    if (s[5] === 1) continue; // the shell itself is drawn in flight
    pos.push(s[0], 1.5, s[1], s[2], 1.5, s[3]);
    col.push(c.r, c.g, c.b, 1, 1, 0.8);
  }
  playCues(cues); // deaths above added theirs too
  cues = [];
  shotLines.geometry.dispose();
  shotLines.geometry = new THREE.BufferGeometry();
  shotLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shotLines.geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // landings (public) and drop ships (fogged by the server): a ring on the ground, the ship sinking in and rising out
  for (const o of [...deployFx.children]) deployFx.remove(o);
  for (const [x, y, side, left, ship] of m.landings) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(5, 6, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: SIDE_COLOR[side], transparent: true, opacity: 0.7 }));
    ring.position.set(x, 0.2, y);
    deployFx.add(ring);
    if (ship) { const h = Math.abs(left - LAND_S / 2) / (LAND_S / 2); shipMesh(x, y, side, 1.5 + h * AIR_H); } // down, unload, up
  }
  for (const [, x, y, side, back] of m.ships) shipMesh(x, y, side, AIR_H + 4, back);
  const mtx = new THREE.Matrix4();
  projMesh.count = Math.min(m.proj.length, 512);
  for (let i = 0; i < projMesh.count; i++) { const k = m.proj[i][4] ? 0.35 : 1; projMesh.setMatrixAt(i, mtx.makeScale(k, k, k).setPosition(m.proj[i][0], m.proj[i][3] ?? 3, m.proj[i][1])); } // artillery shells arc
  projMesh.instanceMatrix.needsUpdate = true;
}

// ---------- frame ----------
let lastFrame = performance.now();
function frame(): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (performance.now() - lastFrame) / 1000);
  lastFrame = performance.now();
  panCamera();
  for (const f of [...flashes]) {
    const a = (performance.now() - f.userData.t0) / f.userData.ms;
    if (a >= 1) { world.remove(f); (f.material as THREE.Material).dispose(); flashes.delete(f); }
    else { f.scale.setScalar(f.userData.size * (0.6 + 0.8 * a)); (f.material as THREE.MeshBasicMaterial).opacity = 1 - a; }
  }
  for (const o of [...wrecks]) { // the dead fall or burn, then sink away
    const s = (performance.now() - o.t0) / 1000, inf = o.type.cls === 'infantry';
    if (s > WRECK_S) { world.remove(o.root); wrecks.delete(o); continue; }
    if (o.type.cls === 'air') o.root.position.y = Math.max(0, AIR_H - 10 * s * s); // shot down: drops, then burns
    if (inf) o.body.rotation.x = -Math.min(1, s * 4) * Math.PI / 2;
    else if (s < WRECK_S - 1.5 && performance.now() > o.puff) { o.puff = performance.now() + 140; flash(o.root.position.x + Math.random() - 0.5, o.root.position.z + Math.random() - 0.5, o.type.radius * 0.5, Math.random() < 0.3 ? '#ff9a3c' : '#3a3a3a', 900, o.root.position.y + 1.5 + Math.random() * 2); }
    if (s > WRECK_S - 1) o.body.position.y = -(s - WRECK_S + 1) * o.type.radius * 2;
  }
  for (const p of [...pings]) { // order confirmations fade out
    const a = (performance.now() - p.userData.t0) / 600;
    if (a >= 1) { world.remove(p); pings.delete(p); } else { p.scale.setScalar(1 + a); (p.material as THREE.MeshBasicMaterial).opacity = 1 - a; }
  }
  const w = innerWidth, h = innerHeight;
  if (renderer.domElement.width !== Math.floor(w * devicePixelRatio)) {
    bars.width = Math.floor(w * devicePixelRatio); bars.height = Math.floor(h * devicePixelRatio);
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  controls.update();
  if (init && cur) {
    const a = Math.min(1, (performance.now() - curAt) / 50);
    const prevPos = new Map(prev?.units.map((u) => [u[0], u]) ?? []);
    const fog = fogSide >= 0 && mySide < 0 ? // a player is only sent what that side sees
      unpackBits(cur.fog[fogSide], init.map.cols * init.map.rows) : null;
    const m = init.map;
    const deployOf = new Map(cur.squads.map((s) => [s[0], DEPLOY_STATES[s[9]] ?? 'mobile']));
    for (const u of cur.units) {
      const o = units.get(u[0]);
      if (!o) continue;
      const p = prevPos.get(u[0]), x = p ? p[3] + (u[3] - p[3]) * a : u[3], y = p ? p[4] + (u[4] - p[4]) * a : u[4];
      o.root.position.set(x, o.type.cls === 'air' ? AIR_H : 0, y);
      // models face +z; sim facing is an angle in (x, y). Eased: it arrives in 20 Hz steps and infantry jitter round corners
      const want = Math.atan2(Math.cos(u[6]), Math.sin(u[6])), d = want - o.root.rotation.y;
      o.root.rotation.y += o.seen ? Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * 12) : d;
      if (o.type.turret) { // the gun turns apart from the hull (node 'turret', see scripts/splitturret.ts)
        const gun = o.body.getObjectByName('turret'), to = Math.atan2(Math.cos(u[8]), Math.sin(u[8])) - o.root.rotation.y;
        if (gun) { const g = to - gun.rotation.y; gun.rotation.y += o.seen ? Math.atan2(Math.sin(g), Math.cos(g)) * Math.min(1, dt * 12) : g; }
      }
      o.seen = true;
      if (o.type.cls === 'infantry') { // run over: thrown up, lands flat, gets up
        const k = (u[9] ?? 0) / RAM.downS;
        o.body.position.y = k > 0.6 ? Math.sin(((1 - k) / 0.4) * Math.PI) * 1.2 : 0;
        o.body.rotation.x = -Math.min(1, k * 4) * (Math.PI / 2);
      }
      (o.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.65 * u[5];
      (o.ring.material as THREE.MeshBasicMaterial).color = selected.has(o.squad) ? WHITE : SIDE_COLOR[o.side];
      if (o.type.deployTime) { // lockdown: barrel flat when mobile, raised when deployed, halfway while switching
        const b = o.body.getObjectByName('barrel'), legs = o.body.getObjectByName('legs'), dep = deployOf.get(u[7]);
        if (legs) legs.visible = dep !== 'mobile'; // the Kodiak's supports
        if (b) b.rotation.x = dep === 'deployed' ? -Math.PI / 4 : dep === 'mobile' ? 0 : -Math.PI / 8;
      }
      // a side's view hides enemies it can't see
      o.root.visible = !fog || u[2] === fogSide || fog[Math.min(m.rows - 1, Math.floor(y / m.cell)) * m.cols + Math.min(m.cols - 1, Math.floor(x / m.cell))] === 1;
      // damage you can see (EaW): vehicles, aircraft and buildings smoke below 2/3 health and burn below 1/3
      if (o.type.cls !== 'infantry' && u[5] < 0.66 && o.root.visible && performance.now() > (o.smoke ?? 0)) {
        const burning = u[5] < 0.33, r = o.type.radius;
        o.smoke = performance.now() + (burning ? 110 : 280);
        flash(x + (Math.random() - 0.5) * r, y + (Math.random() - 0.5) * r, r * (burning ? 0.4 : 0.3), burning && Math.random() < 0.5 ? '#ff9a3c' : '#3a3a3a', 1000, o.root.position.y + r + Math.random() * 1.5);
      }
      // a unit created before its model finished loading gets the model as soon as it's there
      if (o.placeholder && templates.has(o.type.model)) { o.root.remove(o.body); o.body = makeBody(o.type); o.root.add(o.body); o.placeholder = false; }
    }
  }
  // shake: only for the drawing, so the controls never drift
  shake = Math.max(0, shake - dt * 1.6);
  const at = camera.position.clone(), k = shake * shake * 2.5;
  camera.position.x += (Math.random() - 0.5) * k; camera.position.y += (Math.random() - 0.5) * k; camera.position.z += (Math.random() - 0.5) * k;
  renderer.render(scene, camera);
  drawBars(dt);
  camera.position.copy(at);
}

// ---------- health bars: one per squad, floating over it (Halo Wars' HPBar: per squad, green, red below 38 %) ----------
const bars = document.createElement('canvas');
Object.assign(bars.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
renderer.domElement.after(bars); // over the 3D view, under the panels
const bctx = bars.getContext('2d')!;
const barLag = new Map<number, number>(); // squad -> health still shown as "just lost" (white), draining to the real value
const barAt = new THREE.Vector3();
function drawBars(dt: number): void {
  const px = devicePixelRatio;
  bctx.setTransform(px, 0, 0, px, 0, 0);
  bctx.clearRect(0, 0, innerWidth, innerHeight);
  if (!cur || !init) return;
  const at = new Map<number, { x: number; y: number; z: number; n: number }>(); // squad -> sum of its visible units
  for (const o of units.values()) {
    if (!o.root.visible) continue;
    const s = at.get(o.squad) ?? { x: 0, y: 0, z: 0, n: 0 }, p = o.root.position;
    s.x += p.x; s.y = p.y; s.z += p.z; s.n++;
    at.set(o.squad, s);
  }
  for (const s of cur.squads) {
    const a = at.get(s[0]), hp = s[10];
    const lag = Math.max(hp, (barLag.get(s[0]) ?? hp) - dt * 0.25);
    barLag.set(s[0], lag);
    if (!a) continue;
    const t = init.types[s[8]];
    barAt.set(a.x / a.n, a.y + t.radius * 1.5 + 2, a.z / a.n);
    const depth = barAt.distanceTo(camera.position);
    const [x, y] = toScreen(barAt);
    if (ndc.z > 1 || x < -60 || y < -20 || x > innerWidth + 60 || y > innerHeight + 20) continue;
    const wide = Math.min(64, Math.max(22, 3600 / depth)), h = Math.max(3, wide / 9), l = Math.round(x - wide / 2), top = Math.round(y - h);
    bctx.fillStyle = selected.has(s[0]) ? '#ffffff' : `#${SIDE_COLOR[s[1]].getHexString()}`; // frame = team (white = selected)
    bctx.fillRect(l - 1.5, top - 1.5, wide + 3, h + 3);
    bctx.fillStyle = '#14181d'; bctx.fillRect(l, top, wide, h);
    bctx.fillStyle = '#ffffff'; bctx.fillRect(l, top, wide * lag, h);
    bctx.fillStyle = hp < 0.38 ? '#d01010' : '#92e441'; bctx.fillRect(l, top, wide * hp, h);
    if (s[13]) { // veterancy: one chevron per level above the bar
      bctx.strokeStyle = '#ffd23c'; bctx.lineWidth = 2;
      bctx.beginPath();
      for (let i = 0; i < s[13]; i++) { const cy = top - 5 - i * 5; bctx.moveTo(x - 6, cy); bctx.lineTo(x, cy - 4); bctx.lineTo(x + 6, cy); }
      bctx.stroke();
    }
    if (s[11] >= 0 && t.ability) { // ability: fills while it recharges, bright when ready
      bctx.fillStyle = '#14181d'; bctx.fillRect(l - 1.5, top + h + 2, wide + 3, 4);
      bctx.fillStyle = s[11] > 0 ? '#8a7a3a' : '#ffd23c'; bctx.fillRect(l, top + h + 3, wide * (1 - s[11] / t.ability.cooldown), 2);
    }
  }
}

// ================= playing a side =================
// Commands go to the server like a bot's (validated there; you only ever command your own side) and the server only
// sends this connection what that side can see.
const WHITE = new THREE.Color('#ffffff');
let mySide = -1;
const selected = new Set<number>(); // squad ids
let armed = false; // A pressed: the next left-click is an attack-move
const keys = new Set<string>();
const pings = new Set<THREE.Mesh>();
let sandbox = false; // free spawning, both sides yours, full vision
let spawnType: string | null = null; // sandbox: armed unit type, left-click places it
let spawnSide: 0 | 1 = 0;
const controllable = (side: number) => sandbox || side === mySide;
const active = () => sandbox || mySide >= 0; // anything to command at all

function onRole(side: number, players: [string, string], sb = false): void {
  mySide = side;
  sandbox = sb;
  spawnType = null;
  selected.clear();
  $('sandbox').textContent = `Sandbox: ${sb ? 'on' : 'off'}`;
  $('sandbox').classList.toggle('on', sb);
  for (const b of document.querySelectorAll<HTMLElement>('[data-join]')) b.classList.toggle('on', Number(b.dataset.join) === side);
  for (const sel of document.querySelectorAll<HTMLSelectElement>('[data-diff]')) {
    const sd = Number(sel.dataset.diff);
    sel.disabled = players[sd] === 'human';
    if (players[sd] !== 'human') sel.value = players[sd];
  }
  // playing: left = select, right = order, middle-drag = pan; spectating: the usual map controls
  controls.mouseButtons = active() ? { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: null } : { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  setFog(!sb && side >= 0 ? side : -1); // a player sees through their own side's eyes (the server only sends that anyway)
  $('fogrow').style.display = !sb && side >= 0 ? 'none' : '';
  $('buy').style.display = !sb && side >= 0 && init?.map.zones.length ? 'flex' : 'none';
  $('spawn').style.display = sb ? 'flex' : 'none';
  setMode('');
  $('help').textContent = sb
    ? 'SANDBOX: pick a side + unit below, left-click the ground to place (stays armed; right-click/Esc stops) · select and order either side · A attack-move · R ability at the cursor (artillery: lock down / pack up) · H hold · W/S/arrows pan · Q/E rotate · wheel zoom'
    : side >= 0
    ? 'Left: select (drag = box, Shift = add) · Right: move / attack enemy / infantry into sandbags, and out again · A then left-click: attack-move · R ability at the cursor (yellow bar = ready; artillery: lock down / pack up, and a group move leaves it locked) · chevrons = veteran (stronger) · H hold · Esc clear · W/S/arrows pan · Q/E rotate · wheel zoom · middle-drag pan'
    : 'Drag: pan · right-drag: rotate · wheel: zoom · Space: pause · ring under a unit = team (dimmer = hurt) · bar = squad health, chevrons = veteran';
  buildBuyBar();
  buildSpawnBar();
}
$('sandbox').onclick = () => send({ t: 'sandbox', on: !sandbox });

// sandbox spawn bar: side toggle + one button per unit type
function buildSpawnBar(): void {
  const bar = $('spawn');
  bar.innerHTML = '';
  for (const sd of [0, 1] as const) {
    const b = document.createElement('button');
    b.textContent = `Side ${sd}`;
    b.style.color = `#${SIDE_COLOR[sd].getHexString()}`;
    b.classList.toggle('on', spawnSide === sd);
    b.onclick = () => { spawnSide = sd; buildSpawnBar(); };
    bar.append(b);
  }
  for (const t of init?.types.filter((t) => t.role !== 'building') ?? []) {
    const b = document.createElement('button');
    b.textContent = t.name;
    b.classList.toggle('on', spawnType === t.id);
    b.onclick = () => { spawnType = spawnType === t.id ? null : t.id; setMode(spawnType ? `Placing ${t.name} for side ${spawnSide}: left-click ground (right-click/Esc stops)` : ''); buildSpawnBar(); };
    bar.append(b);
  }
}
for (const b of document.querySelectorAll<HTMLElement>('[data-join]')) b.onclick = () => send({ t: 'join', side: Number(b.dataset.join) as 0 | 1 | -1 });
for (const sel of document.querySelectorAll<HTMLSelectElement>('[data-diff]')) sel.onchange = () => send({ t: 'difficulty', side: Number(sel.dataset.diff) as 0 | 1, level: sel.value as 'easy' | 'normal' | 'hard' });

function command(c: Omit<Command, 'side'>, side = mySide): void {
  if (!controllable(side) || side < 0) return;
  if (c.kind === 'move' || c.kind === 'attackMove') { // locked-down artillery stays put under a group order (as the bot does); ordered alone, it packs up and goes
    const locked = new Set(cur?.squads.filter((s) => c.squads.includes(s[0]) && ['deployed', 'deploying'].includes(DEPLOY_STATES[s[9]])).map((s) => s[0]));
    if (locked.size < c.squads.length) c = { ...c, squads: c.squads.filter((id) => !locked.has(id)) };
  }
  send({ t: 'command', cmd: { ...c, side: side as 0 | 1 } });
  const lead = cur?.squads.find((s) => s[0] === c.squads[0]);
  if (lead) acknowledge(c.kind === 'attack' || c.kind === 'attackMove' || c.kind === 'ability', init!.types[lead[8]].cls !== 'infantry');
}
/** The selection grouped by side (a sandbox selection can hold both). */
function selectionBySide(): Map<number, number[]> {
  const by = new Map<number, number[]>();
  for (const s of cur?.squads ?? []) if (selected.has(s[0])) by.set(s[1], [...(by.get(s[1]) ?? []), s[0]]);
  return by;
}
// ---------- sound and shake ----------
let cues: Cue[] = [], shake = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Queue a sound at a point: quieter away from the camera, panned by where it is on screen. */
function hear(x: number, y: number, name: Sound): void {
  const p = new THREE.Vector3(x, 1, y), d = p.distanceTo(camera.position), right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  cues.push({ name, gain: 1 / (1 + (d / 90) ** 2), pan: 0.8 * p.sub(camera.position).dot(right) / d });
}
/** An explosion: heard, and felt when it's big and near the middle of the view. */
function boom(x: number, y: number, name: Sound, r: number): void {
  hear(x, y, name);
  const view = camera.position.distanceTo(controls.target), off = Math.hypot(x - controls.target.x, y - controls.target.z);
  if (r > 3 && !calm.matches) shake = Math.min(1, shake + (r / 12) * Math.max(0, 1 - off / view) * Math.min(1, 80 / view));
}
const GUN: Record<string, Sound> = { marine: 'rifle', rocket: 'rocket', warthog: 'mg', hornet: 'mg', scorpion: 'mg', wolverine: 'rocket', gun: 'mg', flak: 'rocket' }; // scorpion: its second gun, the cannon fires shells
const gunOf = (id = 'marine', shell: boolean): Sound => (!shell ? GUN[id] ?? 'rifle' : id === 'marine' ? 'lob' : id === 'wolverine' ? 'rocket' : 'cannon');
const vol = $('volume') as HTMLInputElement;
vol.value = localStorage.getItem('volume') ?? '0.5';
setVolume(Number(vol.value));
vol.oninput = () => { setVolume(Number(vol.value)); localStorage.setItem('volume', vol.value); };
vol.onchange = () => vol.blur(); // or it would keep the hotkeys
addEventListener('pointerdown', unlock);
addEventListener('keydown', unlock);
// short-lived effects (muzzle flashes, shell blasts): grow and fade, then go
const flashes = new Set<THREE.Mesh>();
const flashGeo = new THREE.SphereGeometry(1, 10, 8);
function flash(x: number, y: number, size: number, color: string, ms: number, h: number): void {
  if (flashes.size > 300) return; // huge battles: skip effects rather than slow the frame
  const f = new THREE.Mesh(flashGeo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
  f.position.set(x, h, y);
  f.scale.setScalar(size);
  f.userData = { t0: performance.now(), ms, size };
  world.add(f);
  flashes.add(f);
}
/** A unit that died: no ring, charred, with an explosion for anything bigger than a man. frame() lets it fall and sink. */
function wreck(o: UnitObj): void {
  o.root.remove(o.ring);
  const p = o.root.position;
  if (o.type.cls !== 'infantry') {
    o.body.traverse((c) => {
      if (!(c instanceof THREE.Mesh)) return;
      const burnt = (mat: THREE.Material) => { const k = mat.clone(); if ('color' in k) (k.color as THREE.Color).multiplyScalar(0.2); return k; };
      c.material = Array.isArray(c.material) ? c.material.map(burnt) : burnt(c.material); // clones: templates share materials
    });
    flash(p.x, p.z, o.type.radius * 2.2, '#ff9a3c', 500, p.y + 1);
    flash(p.x, p.z, o.type.radius * 1.2, '#fff1b0', 220, p.y + 1.5);
    boom(p.x, p.z, 'wreck', 6);
  }
  wrecks.add({ ...o, t0: performance.now(), puff: 0 });
}
const deployFx = new THREE.Group();
loadModel(DROP_SHIP.model);
scene.add(deployFx); // not world: that's rebuilt on every new map
/** A drop ship at height h, flying straight from its side's edge (or back to it), with a team ring on the ground below. */
function shipMesh(x: number, y: number, side: number, h: number, back = 0): void {
  const s = makeBody({ ...DROP_SHIP, radius: 5 }), e = dropEntry(init!.map, side as Side); // big enough to hold a Scorpion
  s.position.set(x, h, y);
  s.rotation.y = Math.atan2(x - e.x, y - e.y) + (back ? Math.PI : 0); // models face +z
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: SIDE_COLOR[side], transparent: true }));
  ring.scale.setScalar(5);
  ring.position.set(x, 0.15, y);
  deployFx.add(s, ring);
}
function ping(x: number, y: number, color: string): void {
  const p = new THREE.Mesh(new THREE.RingGeometry(2, 3, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true }));
  p.position.set(x, 0.3, y);
  p.userData.t0 = performance.now();
  world.add(p);
  pings.add(p);
}
function setMode(text: string): void {
  $('mode').textContent = text;
  $('mode').style.display = text ? 'block' : 'none';
}

// screen <-> world
const ndc = new THREE.Vector3(), ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function toScreen(p: THREE.Vector3): [number, number] {
  ndc.copy(p).project(camera);
  return [((ndc.x + 1) / 2) * innerWidth, ((1 - ndc.y) / 2) * innerHeight];
}
function groundAt(px: number, py: number): { x: number; y: number } | null {
  ray.setFromCamera(new THREE.Vector2((px / innerWidth) * 2 - 1, -((py / innerHeight) * 2 - 1)), camera);
  const hit = new THREE.Vector3();
  return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, y: hit.z } : null;
}
/** The unit drawn nearest a screen point (within 22 px) that passes `want`. */
function unitAt(px: number, py: number, want: (o: UnitObj) => boolean): UnitObj | null {
  let best: UnitObj | null = null, bd = 22 * 22;
  for (const o of units.values()) {
    if (!o.root.visible || !want(o)) continue;
    const [sx, sy] = toScreen(o.root.position), d = (sx - px) ** 2 + (sy - py) ** 2;
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}

// hover: what is this, and what does it beat / lose to (rocket troopers and riflemen look alike from afar)
const ROLE_HINT: Record<string, string> = {
  line: '', scout: 'scout: fast, sees far, fragile',
  antiVehicle: 'anti-vehicle: shreds vehicles, weak vs infantry',
  antiAir: 'anti-air: shreds aircraft, weak vs ground',
  artillery: 'artillery: long range, must deploy (D), helpless up close',
};
const CLASS_HINT: Record<string, string> = { infantry: 'beats air, loses to vehicles', vehicle: 'beats infantry, loses to air', air: 'beats vehicles, loses to infantry' };
const tip = document.createElement('div');
Object.assign(tip.style, { position: 'fixed', pointerEvents: 'none', background: '#1b2027ee', padding: '4px 8px', borderRadius: '4px', fontSize: '12px', display: 'none', whiteSpace: 'nowrap' });
document.body.append(tip);
const vetTip = (squad: number) => {
  const n = cur?.squads.find((s) => s[0] === squad)?.[13] ?? 0;
  return n ? `<br>Veteran ${n}: ${VET.damage[n]}x damage, ${VET.armour[n]}x armour` : '';
};
/** The cover spot at a point on the ground, -1 none (the sim allows the same margin). */
const spotAt = (g: { x: number; y: number }) => init?.map.cover.findIndex((c) => Math.hypot(c.x - g.x, c.y - g.y) <= COVER.r + 2) ?? -1;
const mouse = { x: 0, y: 0 }; // the ability key fires at the cursor
addEventListener('pointermove', (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY;
  const o = unitAt(e.clientX, e.clientY, () => true), at = o ? null : groundAt(e.clientX, e.clientY);
  const spot = at ? spotAt(at) : -1;
  if (spot >= 0) {
    tip.innerHTML = `<b>Cover</b> · ${cur?.squads.some((s) => s[12] === spot && controllable(s[1])) ? 'select the squad and right-click here to bring it out' : 'right-click to send infantry in (one squad)'}<br>further reach, more damage, half damage from direct fire; blasts still hit in full`;
    Object.assign(tip.style, { display: 'block', left: `${e.clientX + 14}px`, top: `${e.clientY + 14}px` });
    return;
  }
  if (!o) { tip.style.display = 'none'; return; }
  tip.innerHTML = `<b style="color:#${SIDE_COLOR[o.side].getHexString()}">${o.type.name}</b> · ${o.type.cls}, ${CLASS_HINT[o.type.cls]}` + (ROLE_HINT[o.type.role] ? `<br>${ROLE_HINT[o.type.role]}` : '') + (o.type.ability ? `<br>R: ${o.type.ability.name}, every ${o.type.ability.cooldown} s` : o.type.deployTime ? '<br>R: lock down / pack up' : '') + vetTip(o.squad);
  Object.assign(tip.style, { display: 'block', left: `${e.clientX + 14}px`, top: `${e.clientY + 14}px` });
});

// mouse: left selects (click or box), right orders (move, or attack the enemy under the cursor)
const canvas = renderer.domElement, box = $('box');
let dragFrom: [number, number] | null = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (!active()) return;
  if (e.button === 0) {
    if (placing) { // land a reserve squad / send a drop ship at the clicked point (the server checks zone and cap)
      const g = groundAt(e.clientX, e.clientY);
      if (g) {
        command(placing.kind === 'land' ? { squads: [], kind: 'land', typeId: placing.typeId, x: g.x, y: g.y } : { squads: [], kind: 'drop', cargo: [...cargo], x: g.x, y: g.y });
        ping(g.x, g.y, '#4ea1ff');
      }
      placing = null; cargo.length = 0; setMode(''); refreshBar(true);
      return;
    }
    const g0 = groundAt(e.clientX, e.clientY), pad = g0 ? init?.map.pads.findIndex((p) => Math.abs(p.x - g0.x) <= PAD.half + 1 && Math.abs(p.y - g0.y) <= PAD.half + 1) ?? -1 : -1;
    if (pad >= 0 && cur?.pads[pad][0] === mySide && !sandbox && !init?.map.pads[pad].kind && !init?.map.pads[pad].capturable) { padSel = pad; refreshBar(true); return; } // own pad: its build buttons
    if (sandbox && spawnType) { // place a squad, stay armed for the next one
      const g = groundAt(e.clientX, e.clientY);
      if (g) { send({ t: 'spawn', side: spawnSide, typeId: spawnType, x: g.x, y: g.y }); ping(g.x, g.y, `#${SIDE_COLOR[spawnSide].getHexString()}`); }
      return;
    }
    if (armed) {
      const g = groundAt(e.clientX, e.clientY);
      if (g) for (const [sd, ids] of selectionBySide()) command({ squads: ids, kind: 'attackMove', x: g.x, y: g.y }, sd);
      if (g && selected.size) ping(g.x, g.y, '#ffb03a');
      armed = false;
      setMode('');
      return;
    }
    dragFrom = [e.clientX, e.clientY];
  } else if (e.button === 2) {
    if (spawnType) { spawnType = null; setMode(''); buildSpawnBar(); return; }
    if (placing) { placing = null; setMode(''); return; }
    // per side: right-clicking a unit of the other side attacks it, otherwise move there
    const g = groundAt(e.clientX, e.clientY);
    setMode('');
    for (const [sd, all] of selectionBySide()) {
      const spot = g ? spotAt(g) : -1, squad = (id: number) => cur!.squads.find((s) => s[0] === id)!;
      const ids = all.filter((id) => squad(id)[12] < 0), inside = all.filter((id) => spot >= 0 && squad(id)[12] === spot);
      if (inside.length) { command({ squads: inside, kind: 'leave' }, sd); ping(g!.x, g!.y, '#ffffff'); continue; } // out first, then it takes orders
      if (!ids.length) { setMode('In cover: right-click its sandbags to bring the squad out first'); continue; }
      const enemy = unitAt(e.clientX, e.clientY, (o) => o.side !== sd);
      if (enemy) { command({ squads: ids, kind: 'attack', target: enemy.squad }, sd); ping(enemy.root.position.x, enemy.root.position.z, '#ff5a4a'); }
      else if (g && spot >= 0 && ids.some((id) => init!.types[squad(id)[8]].cls === 'infantry')) { command({ squads: ids, kind: 'garrison', x: g.x, y: g.y }, sd); ping(g.x, g.y, '#b09a6a'); }
      else if (g) { command({ squads: ids, kind: 'move', x: g.x, y: g.y }, sd); ping(g.x, g.y, '#7ddc6b'); }
    }
  }
});
addEventListener('pointermove', (e) => {
  if (!dragFrom) return;
  const [x0, y0] = dragFrom, w = Math.abs(e.clientX - x0), h = Math.abs(e.clientY - y0);
  if (w + h < 6) return;
  Object.assign(box.style, { display: 'block', left: `${Math.min(x0, e.clientX)}px`, top: `${Math.min(y0, e.clientY)}px`, width: `${w}px`, height: `${h}px` });
});
addEventListener('pointerup', (e) => {
  if (!dragFrom || e.button !== 0) return;
  const [x0, y0] = dragFrom;
  dragFrom = null;
  box.style.display = 'none';
  if (!e.shiftKey) selected.clear();
  if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 6) { // a click: the squad under the cursor
    const o = unitAt(e.clientX, e.clientY, (u) => controllable(u.side) && u.type.role !== 'building'); // buildings take no orders
    if (o) selected.add(o.squad);
    return;
  }
  const [l, r, t, b] = [Math.min(x0, e.clientX), Math.max(x0, e.clientX), Math.min(y0, e.clientY), Math.max(y0, e.clientY)];
  for (const o of units.values()) {
    if (!controllable(o.side) || o.type.role === 'building') continue;
    const [sx, sy] = toScreen(o.root.position);
    if (sx >= l && sx <= r && sy >= t && sy <= b) selected.add(o.squad);
  }
});

// keys: orders while playing, camera always
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  keys.add(e.key.toLowerCase());
  if (!active()) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') { selected.clear(); armed = false; spawnType = null; placing = null; setMode(''); buildSpawnBar(); return; }
  if (!selected.size) return;
  if (k === 'a') { armed = true; setMode('Attack-move: left-click a spot (Esc cancels)'); }
  else if (k === 'h') for (const [sd, ids] of selectionBySide()) command({ squads: ids, kind: 'hold' }, sd);
  else if (k === 'r' && !e.repeat) { // the ability key, the same for every unit: artillery locks down / packs up, the rest fire theirs at the cursor
    const g = groundAt(mouse.x, mouse.y);
    let any = false;
    for (const [sd, ids] of selectionBySide()) {
      const sel = cur?.squads.filter((s) => ids.includes(s[0])) ?? [], deps = sel.filter((s) => init!.types[s[8]].deployTime > 0);
      if (deps.length) command({ squads: deps.map((s) => s[0]), kind: 'deploy', deploy: deps.some((s) => DEPLOY_STATES[s[9]] === 'mobile') }, sd);
      const ready = sel.filter((s) => s[11] === 0).map((s) => s[0]);
      if (g && ready.length) { command({ squads: ready, kind: 'ability', x: g.x, y: g.y }, sd); any = true; }
    }
    if (g && any) ping(g.x, g.y, '#ffd23c');
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
function panCamera(): void {
  const speed = camera.position.distanceTo(controls.target) * 0.015;
  const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize(), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const move = new THREE.Vector3();
  const playing = active(); // A and D are orders while playing, so they only pan when spectating
  if (keys.has('w') || keys.has('arrowup')) move.add(fwd);
  if (keys.has('s') || keys.has('arrowdown')) move.sub(fwd);
  if (keys.has('arrowright') || (!playing && keys.has('d'))) move.add(right);
  if (keys.has('arrowleft') || (!playing && keys.has('a'))) move.sub(right);
  if (move.lengthSq()) { move.normalize().multiplyScalar(speed); camera.position.add(move); controls.target.add(move); }
  const turn = (keys.has('q') ? 1 : 0) - (keys.has('e') ? 1 : 0);
  if (turn) { const off = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * 0.03); camera.position.copy(controls.target).add(off); }
}

// Reserves bar: the reserve lands at an owned zone (pick a type, click near the zone); orbit units need a drop ship that
// crosses the map (tick cargo up to DROP_CAP population of ground units, then click the point). Greyed = won't fit.
let placing: { kind: 'land'; typeId: string } | { kind: 'drop' } | null = null;
let cargoOpen = false, barKey = '';
const cargo: string[] = [];
function buildBuyBar(): void { barKey = ''; cargoOpen = false; cargo.length = 0; placing = null; }
function refreshBar(force = false): void {
  const m = cur, pool = m?.pools[mySide];
  if (!m || !init || !pool) return;
  const [pop, cap] = m.econ[mySide] ?? [0, 0], free = cap - pop, type = (id: string) => init!.types.find((t) => t.id === id)!;
  const cargoPop = cargo.reduce((a, id) => a + type(id).pop, 0);
  const pad = padSel >= 0 && m.pads[padSel][0] === mySide ? m.pads[padSel] : null, budget = m.econ[mySide]?.[2] ?? 0;
  const key = JSON.stringify([pool, free, cargoOpen, cargo, pad, budget]);
  if (!force && key === barKey) return;
  barKey = key;
  const bar = $('buy');
  bar.innerHTML = `<span class="muted" style="align-self:center">free ${free}<br>of ${cap}</span>`;
  const button = (html: string, disabled: boolean, onclick: () => void) => {
    const b = document.createElement('button');
    b.innerHTML = html; b.disabled = disabled; b.onclick = onclick;
    bar.append(b);
  };
  if (pad) { // the chosen pad: build a turret, or switch the one there (the server checks pad, budget and kind)
    const gun = pad[2] >= 0 ? cur?.units.find((u) => u[0] === pad[2]) : undefined, now = gun ? init.types[gun[1]].id : null;
    bar.insertAdjacentHTML('beforeend', `<span class="muted" style="align-self:center">pad<br>${pad[3] >= 0 ? `up in ${Math.ceil(pad[3])} s` : pad[5] > 0 ? `rebuild in ${Math.ceil(pad[5])} s` : `budget ${budget}`}</span>`);
    for (const id of TURRETS) {
      const t = type(id), cost = now ? PAD.change : PAD.cost;
      button(`<b>${now ? 'To ' : ''}${t.name}</b><span class="muted">${cost}</span>`, pad[3] >= 0 || pad[5] > 0 || id === now || cost > budget, () => command({ squads: [], kind: 'build', target: padSel, typeId: id }));
    }
  }
  for (const [id, n] of Object.entries(pool.reserve)) if (n > 0) {
    const t = type(id);
    button(`<b>${t.name} ×${n}</b><span class="muted">pop ${t.pop}</span>`, t.pop > free, () => {
      placing = { kind: 'land', typeId: id };
      setMode(`Landing ${t.name}: left-click inside an owned zone with no enemy close (right-click/Esc cancels)`);
    });
  }
  if (pool.orbit.ships > 0) {
    button(`<b>Drop ship</b><span class="muted">${pool.orbit.ships} left</span>`, false, () => { cargoOpen = !cargoOpen; cargo.length = 0; refreshBar(true); });
    if (cargoOpen) {
      const left = { ...pool.orbit.units };
      for (const id of cargo) left[id]--;
      for (const [id, n] of Object.entries(left)) {
        const t = type(id);
        if (t.cls === 'air') continue; // air in orbit can never come down
        button(`<b>+ ${t.name} ×${n}</b><span class="muted">pop ${t.pop}</span>`, n < 1 || cargoPop + t.pop > Math.min(DROP_CAP, free), () => { cargo.push(id); refreshBar(true); });
      }
      button(`<b>Send (${cargoPop}/${DROP_CAP})</b><span class="muted">${cargo.map((id) => type(id).name).join(', ') || 'empty'}</span>`, !cargo.length, () => {
        placing = { kind: 'drop' };
        setMode('Drop ship: left-click inside an owned zone with no enemy close; it flies in from your edge (right-click/Esc cancels)');
      });
    }
  }
}
function updateBuyBar(m: SnapMsg): void {
  for (const id of [...selected]) if (!m.squads.some((s) => s[0] === id)) selected.delete(id); // dead squads drop out
  if (mySide < 0 || sandbox || !init) return;
  refreshBar();
}

connect();
frame();
