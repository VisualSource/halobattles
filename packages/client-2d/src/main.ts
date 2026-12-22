import { COVER, DEPLOY_STATES, ORDER_KINDS, SQUAD_STATES, unpackBits, type ClientMsg, type InitMsg, type ServerMsg, type SnapMsg } from '@rts/sim';

const SIDE_COLOR = ['#4ea1ff', '#ff6a5c'];
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const $ = (id: string) => document.getElementById(id)!;
const canvas = $('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

let init: InitMsg | null = null;
let prev: SnapMsg | null = null, cur: SnapMsg | null = null, curAt = 0;
let showIntent = true;
let ws: WebSocket;

function connect(): void {
  ws = new WebSocket(`ws://${location.hostname}:8787`);
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data) as ServerMsg;
    if (m.t === 'init') { init = m; prev = cur = null; $('seed').textContent = `seed ${m.seed}`; }
    else if (m.t === 'snap') { prev = cur; cur = m; curAt = performance.now(); updatePanel(m); }
  };
  ws.onclose = () => setTimeout(connect, 1000);
}
const send = (m: ClientMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

for (const s of SPEEDS) {
  const b = document.createElement('button');
  b.textContent = `${s}×`;
  b.dataset.speed = String(s);
  b.onclick = () => send({ t: 'speed', v: s });
  $('speeds').append(b);
}
$('pause').onclick = () => send({ t: 'pause', v: !cur?.paused });
$('restart').onclick = () => send({ t: 'restart', seed: init?.seed });
$('next').onclick = () => send({ t: 'restart', seed: (init?.seed ?? 0) + 1 });
const toggleIntent = () => { showIntent = !showIntent; $('intent').classList.toggle('on', showIntent); };
$('intent').onclick = toggleIntent;
// fog: -1 = see everything (spectator), 0/1 = exactly what that side sees (enemies outside its vision hidden)
let fogSide = -1;
const setFog = (f: number) => { fogSide = f; for (const b of document.querySelectorAll<HTMLElement>('[data-fog]')) b.classList.toggle('on', Number(b.dataset.fog) === f); };
for (const b of document.querySelectorAll<HTMLElement>('[data-fog]')) b.onclick = () => setFog(Number(b.dataset.fog));
addEventListener('keydown', (e) => {
  if (e.key === 'i' || e.key === 'I') toggleIntent();
  if (e.key === 'f' || e.key === 'F') setFog(fogSide === 1 ? -1 : fogSide + 1);
  if (e.key === ' ') { e.preventDefault(); send({ t: 'pause', v: !cur?.paused }); }
});

function updatePanel(m: SnapMsg): void {
  for (const b of $('speeds').children) (b as HTMLElement).classList.toggle('on', Number((b as HTMLElement).dataset.speed) === m.speed);
  $('pause').textContent = m.paused ? 'Resume' : 'Pause';
  const t = (m.tick / 20).toFixed(1);
  $('status').textContent = m.winner !== null
    ? (m.winner === -1 ? `Draw at ${t}s` : `Side ${m.winner} wins at ${t}s — next match in 5s`)
    : `${t}s${m.stalled ? ' — STALLED' : ''}${m.paused ? ' — paused' : ''}`;
  for (const side of [0, 1]) {
    const it = m.intents[side];
    const alive = m.units.filter((u) => u[2] === side).length;
    const [pop, cap] = m.econ[side] ?? [0, 0];
    $(`side${side}`).innerHTML = `<b>Side ${side}</b> (${init?.bots[side]}) · ${alive} units` +
      (init?.map.zones.length ? ` · ${m.zones.filter((z) => z[0] === side).length} zones · pop ${pop < 0 ? '?' : pop}/${cap < 0 ? '?' : cap}` : '') + '<br>' +
      (it ? `goal <b>${it.goal}</b> · power ratio ${fmt(it.ratio)} / commit ${it.commit.toFixed(2)}` : '');
  }
  $('log').textContent = m.log.join('\n');
}
const fmt = (r: number) => (Number.isFinite(r) ? r.toFixed(2) : '∞');

function frame(): void {
  requestAnimationFrame(frame);
  const dpr = devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) { canvas.width = cw * dpr; canvas.height = ch * dpr; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#111418';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!init || !cur) return;
  const map = init.map;
  const scale = Math.min((cw - 20) / map.width, (ch - 20) / map.height) * dpr;
  ctx.setTransform(scale, 0, 0, scale, (canvas.width - map.width * scale) / 2, (canvas.height - map.height * scale) / 2);

  ctx.fillStyle = '#1d2a1f';
  ctx.fillRect(0, 0, map.width, map.height);
  for (let i = 0; i < map.blocked.length; i++) {
    ctx.fillStyle = map.blocked[i] === 2 ? '#24506e' : '#4a4f57'; // water, rock
    if (map.blocked[i] === 1 || map.blocked[i] === 2) ctx.fillRect((i % map.cols) * map.cell, Math.floor(i / map.cols) * map.cell, map.cell, map.cell);
  }
  map.spawns.forEach((s, i) => { ctx.strokeStyle = SIDE_COLOR[i]; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); ctx.stroke(); });
  ctx.strokeStyle = '#b09a6a'; ctx.lineWidth = 1; // cover spots
  for (const c of map.cover) { ctx.beginPath(); ctx.arc(c.x, c.y, COVER.r, 0, Math.PI * 2); ctx.stroke(); }
  // zones: filled by owner, arc = capture progress towards whoever is swinging it
  map.zones.forEach((z, i) => {
    const [owner, progress] = cur!.zones[i] ?? [-1, 0];
    ctx.fillStyle = owner < 0 ? '#ffffff14' : SIDE_COLOR[owner] + '33';
    ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 0.8; ctx.strokeStyle = owner < 0 ? '#ffffff55' : SIDE_COLOR[owner];
    ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2); ctx.stroke();
    if (Math.abs(progress) > 0.001 && Math.abs(progress) < 0.999) {
      ctx.lineWidth = 2; ctx.strokeStyle = SIDE_COLOR[progress > 0 ? 0 : 1];
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r + 2, -Math.PI / 2, -Math.PI / 2 + Math.abs(progress) * Math.PI * 2); ctx.stroke();
    }
    if (z.home !== undefined) { ctx.fillStyle = '#ffffffaa'; ctx.font = '5px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('HQ', z.x, z.y); }
  });
  for (const [x, y, side] of cur.landings) { ctx.strokeStyle = SIDE_COLOR[side]; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  for (const [, x, y, side] of cur.ships) { ctx.fillStyle = SIDE_COLOR[side]; ctx.fillRect(x - 2.5, y - 4, 5, 8); }
  const fog = fogSide >= 0 ? unpackBits(cur.fog[fogSide], map.cols * map.rows) : null;
  const seen = (x: number, y: number) => !fog || fog[Math.min(map.rows - 1, Math.floor(y / map.cell)) * map.cols + Math.min(map.cols - 1, Math.floor(x / map.cell))] === 1;

  // interpolate between the last two snapshots
  const a = Math.min(1, (performance.now() - curAt) / 50);
  const prevPos = new Map(prev?.units.map((u) => [u[0], u]) ?? []);
  const lerp = (u: number[]): [number, number] => {
    const p = prevPos.get(u[0]);
    return p ? [p[3] + (u[3] - p[3]) * a, p[4] + (u[4] - p[4]) * a] : [u[3], u[4]];
  };

  if (showIntent) {
    ctx.setLineDash([1.5, 1.5]);
    ctx.lineWidth = 0.3;
    for (const s of cur.squads) {
      const kind = ORDER_KINDS[s[5]];
      if (kind === 'none') continue;
      ctx.strokeStyle = SIDE_COLOR[s[1]] + '88';
      ctx.beginPath(); ctx.moveTo(s[2], s[3]); ctx.lineTo(s[6], s[7]); ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  for (const s of cur.shots) {
    if (s[5] === 1) continue; // shell launch: the shell is drawn in flight
    ctx.strokeStyle = s[5] === 2 ? '#ff9a3c' : s[4] === 0 ? '#9fd0ffaa' : '#ffb3aaaa';
    ctx.lineWidth = s[5] === 2 ? 0.5 : 0.25;
    ctx.beginPath();
    if (s[5] === 2) ctx.arc(s[2], s[3], Math.max(s[6], 1.5), 0, Math.PI * 2); // shell blast, splash-sized
    else { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); }
    ctx.stroke();
  }

  // ground first, air on top
  const sorted = [...cur.units].sort((x, y) => Number(init!.types[x[1]].cls === 'air') - Number(init!.types[y[1]].cls === 'air'));
  for (const u of sorted) {
    const t = init.types[u[1]], [x, y] = lerp(u), r = Math.max(t.radius, 0.9);
    if (fogSide >= 0 && u[2] !== fogSide && !seen(x, y)) continue; // that side can't see this enemy
    ctx.fillStyle = SIDE_COLOR[u[2]];
    ctx.beginPath();
    if (t.cls === 'infantry') ctx.arc(x, y, r, 0, Math.PI * 2);
    else if (t.cls === 'vehicle') ctx.rect(x - r, y - r, r * 2, r * 2);
    else { const f = u[6]; for (let k = 0; k < 3; k++) { const ang = f + (k * Math.PI * 2) / 3; ctx.lineTo(x + Math.cos(ang) * r * (k ? 0.9 : 1.6), y + Math.sin(ang) * r * (k ? 0.9 : 1.6)); } ctx.closePath(); }
    ctx.fill();
    if (t.cls !== 'infantry' || t.role !== 'line') { ctx.fillStyle = '#000a'; ctx.font = `${r * 1.2}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t.id[0].toUpperCase(), x, y); }
    if (u[5] < 1) { ctx.fillStyle = '#000'; ctx.fillRect(x - r, y - r - 1, r * 2, 0.5); ctx.fillStyle = u[5] > 0.5 ? '#7ddc6b' : u[5] > 0.25 ? '#f0c64a' : '#f05a4a'; ctx.fillRect(x - r, y - r - 1, r * 2 * u[5], 0.5); }
  }

  if (fog) {
    ctx.fillStyle = '#000000a0';
    for (let i = 0; i < fog.length; i++) if (!fog[i]) ctx.fillRect((i % map.cols) * map.cell, Math.floor(i / map.cols) * map.cell, map.cell, map.cell);
  }

  ctx.fillStyle = '#ffe08a';
  for (const p of cur.proj) { ctx.beginPath(); ctx.arc(p[0], p[1], 0.6, 0, Math.PI * 2); ctx.fill(); }

  if (showIntent) {
    ctx.font = '2.6px sans-serif';
    ctx.textAlign = 'center';
    for (const s of cur.squads) {
      const it = cur.intents[s[1]];
      const label = it?.squads[s[0]] ?? '';
      const state = SQUAD_STATES[s[4]];
      ctx.fillStyle = '#ffffffcc';
      const dep = DEPLOY_STATES[s[9]] ?? 'mobile'; // lockdown: ▼ deployed, … deploying/packing
      ctx.fillText(`${label}${state === 'engaging' ? ' ⚔' : state === 'retreating' ? ' ↩' : ''}${dep === 'deployed' ? ' ▼' : dep === 'mobile' ? '' : ' …'}`, s[2], s[3] - 5);
    }
    for (const side of [0, 1]) {
      const tg = cur.intents[side]?.target;
      if (!tg) continue;
      ctx.strokeStyle = SIDE_COLOR[side];
      ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(tg.x - 3, tg.y - 3); ctx.lineTo(tg.x + 3, tg.y + 3); ctx.moveTo(tg.x + 3, tg.y - 3); ctx.lineTo(tg.x - 3, tg.y + 3); ctx.stroke();
    }
  }
}

connect();
frame();
