import type { InitMsg, SideForces, SnapMsg, UnitType } from '@rts/sim';

// The EaW-style overview on the setup screen: the whole map from above, its zones, pads, buildings and what this side
// knows of the forces. Only drawn before a battle (the server holds the match there); during one it's gone.

const SIDE = ['#4ea1ff', '#ff6a5c'], NEUTRAL = '#c8c8c8';
const WATER = '#1d4f66', BUILT = '#5d636b';
const own = (o: number) => (o === 0 || o === 1 ? SIDE[o] : NEUTRAL);

let terrain: { key: string; img: HTMLCanvasElement } | null = null;

/** The ground, one pixel per cell, cached per map: rock, water and building ground over the theme's ground colour. */
function ground(m: InitMsg['map'], look: [string, string]): HTMLCanvasElement {
  const key = m.id; // both sides' maps share their ground (only zones and spawns differ)
  if (terrain?.key === key) return terrain.img;
  const img = document.createElement('canvas');
  img.width = m.cols; img.height = m.rows;
  const g = img.getContext('2d')!, px = g.createImageData(m.cols, m.rows);
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const cols = [rgb(look[0]).map((v) => Math.min(255, v * 1.5)), rgb(look[1]).map((v) => v * 0.4), rgb(WATER), rgb(BUILT)]; // ground lit, rock dark: readable from above
  m.blocked.forEach((b, i) => { px.data.set([...cols[b] ?? cols[0], 255], i * 4); });
  g.putImageData(px, 0, 0);
  terrain = { key, img };
  return img;
}

export function drawOverview(cv: HTMLCanvasElement, init: InitMsg, snap: SnapMsg | null, look: [string, string]): void {
  const m = init.map, box = cv.parentElement!.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  const s = Math.min(box.width / m.width, box.height / m.height);
  const W = Math.floor(m.width * s), H = Math.floor(m.height * s);
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.imageSmoothingEnabled = true; // soft edges, like EaW's blurred map
  g.drawImage(ground(m, look), 0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,0.12)'; // scanlines
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  const P = (x: number, y: number) => [x * s, y * s] as const;
  g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';

  g.fillStyle = 'rgba(210,210,210,0.6)';
  for (const c of m.cover) { const [x, y] = P(c.x, c.y); g.fillRect(x - 1.5, y - 1.5, 3, 3); }

  m.zones.forEach((z, i) => {
    const [x, y] = P(z.x, z.y), owner = snap?.zones[i]?.[0] ?? z.home ?? z.held ?? -1, c = own(owner);
    g.beginPath(); g.arc(x, y, Math.max(z.r * s, 7), 0, Math.PI * 2);
    g.fillStyle = `${c}33`; g.fill();
    g.lineWidth = z.home !== undefined ? 3 : 1.5; g.strokeStyle = c; g.stroke();
    g.fillStyle = c; g.fillText('⚑', x, y);
  });

  m.pads.forEach((p, i) => {
    const [x, y] = P(p.x, p.y), owner = snap?.pads[i]?.[0] ?? p.side ?? -1, c = own(owner);
    g.save(); g.translate(x, y); g.rotate(Math.PI / 4);
    g.fillStyle = '#1b2027'; g.fillRect(-6, -6, 12, 12);
    g.lineWidth = 1.5; g.strokeStyle = c; g.strokeRect(-6, -6, 12, 12);
    g.restore();
    g.fillStyle = c;
    g.fillText(p.kind === 'sensor' ? 'S' : p.kind === 'repair' ? 'R' : p.turret ? p.turret[0].toUpperCase() : '·', x, y + 0.5);
  });

  for (const b of m.buildings) {
    const t = init.types.find((t) => t.id === b.type), [x, y] = P(b.x, b.y), r = Math.max((t?.radius ?? 4) * s, 8);
    g.fillStyle = '#1b2027e6'; g.fillRect(x - r, y - r, r * 2, r * 2);
    g.lineWidth = 2; g.strokeStyle = SIDE[b.side]; g.strokeRect(x - r, y - r, r * 2, r * 2);
    label(g, t?.name ?? b.type, x, y + r + 8);
  }

  // forces this view may see (a player's: its own, and what of the enemy is in sight)
  for (const u of snap?.units ?? []) {
    if (init.types[u[1]]?.role === 'building') continue;
    const [x, y] = P(u[3], u[4]);
    g.fillStyle = SIDE[u[2]]; g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill();
  }
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  g.lineWidth = 3; g.strokeStyle = '#000a'; g.strokeText(text, x, y);
  g.fillStyle = '#e8e8e8'; g.fillText(text, x, y);
}

const list = (init: InitMsg, counts: Record<string, number> | undefined, unit: string) => {
  const rows = Object.entries(counts ?? {}).filter(([, n]) => n > 0).map(([id, n]) => `<li>${init.types.find((t) => t.id === id)?.name ?? id} <span class="muted">×${n} ${unit}</span></li>`);
  return rows.length ? `<ul>${rows.join('')}</ul>` : '<div class="muted">none</div>';
};

/** A side's heading on the setup screen: who plays it, its role, and (yours) budget and cap. Redrawn every snapshot. */
export function forcesHead(init: InitMsg, snap: SnapMsg | null, mySide: number, sd: number): string {
  const econ = snap?.econ[sd], zones = init.map.zones.filter((z) => z.home === sd || z.held === sd).length;
  return `<b>Side ${sd}${mySide === sd ? ' (you)' : ''}</b> <span class="muted">${init.bots[sd]}</span>` +
    `<div class="muted">${init.map.buildings.some((b) => b.side === sd && b.type === 'hq') ? 'defends a headquarters' : 'attacks'} · ${zones} zone${zones === 1 ? '' : 's'} at start</div>` +
    (econ && econ[2] >= 0 ? `<div>Budget <b>${econ[2]}</b> · field cap <b>${econ[1]}</b> pop</div>` : '');
}

/** The forces editor: squads per unit type on the field, in reserve and in the orbit wave. Not editable: the PvP opponent's
 * (only its public starting army shows) or anyone's in a PvP match you don't play. Redrawn only when the forces change. */
export function forcesEditor(init: InitMsg, f: SideForces | null, sd: number, editable: boolean, custom: boolean): string {
  if (!f) return `<h3>Starting army</h3>${list(init, init.roster[sd], 'men')}<div class="muted">Reserve and orbit stay hidden.</div>`;
  const orbit = init.map.zones.length > 0, dis = editable ? '' : ' disabled';
  const cell = (col: string, t: UnitType, v: number | undefined, off = false) =>
    `<td><input type="number" min="0" max="40" step="1" value="${v ?? 0}" data-sd="${sd}" data-col="${col}" data-type="${t.id}"${off ? ' disabled data-air title="Drop ships carry ground units only"' : dis} /></td>`;
  const rows = init.types.filter((t) => t.role !== 'building').map((t) => `<tr><td>${t.name} <span class="muted">${t.pop}</span></td>` +
    cell('field', t, f.field[t.id]) + (orbit ? cell('reserve', t, f.reserve[t.id]) + cell('orbit', t, f.orbit?.units[t.id], t.cls === 'air') : '') + '</tr>').join('');
  return `<table class="forces"><tr><th>Unit <span class="muted">pop</span></th><th>Field</th>${orbit ? '<th>Reserve</th><th>Orbit</th>' : ''}</tr>${rows}</table>` +
    (orbit ? `<div class="row">Orbit wave at <input type="number" min="1" max="600" value="${f.orbit?.at ?? 150}" data-sd="${sd}" data-col="at"${dis} /> s,
      <input type="number" min="0" max="8" value="${f.orbit?.ships ?? 0}" data-sd="${sd}" data-col="ships"${dis} /> drop ships</div>` : '') +
    `<div class="muted" data-note="${sd}"></div>` +
    (editable ? `<div class="row"><button data-apply="${sd}">Apply</button><button data-default="${sd}"${custom ? '' : ' disabled'}>Map default</button>${custom ? '<span class="muted">edited</span>' : ''}</div>` : '');
}

/** What a side's editor holds now, as the server takes it. */
export function readForces(root: HTMLElement, sd: number, orbit: boolean): SideForces {
  const f: SideForces = { field: {}, reserve: {}, orbit: orbit ? { at: 150, ships: 0, units: {} } : null };
  for (const el of root.querySelectorAll<HTMLInputElement>(`input[data-sd="${sd}"]`)) {
    const v = Math.max(0, Math.round(Number(el.value) || 0)), col = el.dataset.col!, id = el.dataset.type!;
    if (col === 'at') { if (f.orbit) f.orbit.at = Math.max(1, v); } else if (col === 'ships') { if (f.orbit) f.orbit.ships = v; }
    else if (el.dataset.air !== undefined) continue;
    else if (v > 0) (col === 'orbit' ? f.orbit!.units : f[col as 'field' | 'reserve'])[id] = v;
  }
  return f;
}

/** The note under an editor: field population against the cap, and how much spills into reserve (the sim fills the field in
 * list order and holds the rest back). */
export function fieldNote(init: InitMsg, f: SideForces, cap: number): string {
  let used = 0, over = 0;
  for (const t of init.types) for (let k = 0; k < (f.field[t.id] ?? 0); k++) { if (used + t.pop > cap) over++; else used += t.pop; }
  const lost = f.orbit && f.orbit.ships === 0 && Object.keys(f.orbit.units).length ? ' · the orbit wave needs a drop ship to land' : '';
  return cap === Infinity ? '' : `Field ${used}/${cap} pop${over ? ` · ${over} squad${over === 1 ? '' : 's'} over the cap start in reserve` : ''}${lost}`;
}
