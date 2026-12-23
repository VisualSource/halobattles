import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { DIFFICULTY, Recorder, findMap, parseForces, TICK_HZ, createMatch, encodeInit, encodeSnap, reportText, spawnSquad, tickMatch, type BattleReport, type ClientMsg, type Command, type InitMsg, type Match, type Shot, type Side, type SideForces } from '@rts/sim';

const PORT = Number(process.env.PORT ?? 8787);
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const LEVELS = ['easy', 'normal', 'hard'] as const;
let map = process.env.MAP ?? 'bastion'; // starting map: any name in packages/sim/src/maps; clients can switch it
const REPORTS = join(import.meta.dirname, '../../../reports'); // battle reports: <repo>/reports/<id>.json
const VERDICTS = ['fair', 'cheesy', 'dumb'];

let match: Match;
let init: InitMsg;
let speed = 1, paused = false, acc = 0, shots: Shot[] = [], endedAt = 0, stallLogged = false;
let levels: [typeof LEVELS[number], typeof LEVELS[number]] = ['normal', 'normal'];
let queued: Command[] = []; // human commands for the next tick
let sandbox = false; // empty map, both bots off, no win condition; everyone controls both sides and sees everything
let custom: [SideForces | null, SideForces | null] = [null, null]; // forces edited on the setup screen (null: the map's default); kept across maps until reset
let setup = true; // a new match waits here, nothing moving, until someone starts it ('begin')
let rec: Recorder | null = null; // battle report of the running match (none in the sandbox)
let last: { id: string; report: BattleReport } | null = null; // the finished match a rating goes to

const wss = new WebSocketServer({ port: PORT });
const role = new Map<WebSocket, Side | -1>(); // every connection: spectator (-1) or the side it controls

const controller = (side: Side) => [...role].find(([, s]) => s === side)?.[0];
// PvP (a human on each side): speed stays 1×, no sandbox, no taking a held side, and pause or restart waits for both
const pvp = () => !sandbox && !!controller(0) && !!controller(1);
let ask: { key: string; side: Side; text: string } | null = null; // PvP: what one player asked for, until the other agrees
/** Whether a PvP request goes ahead now: the second player asking the same thing agrees to the first's. */
function agreed(ws: WebSocket, key: string, text: string): boolean {
  if (!pvp()) return true;
  const side = role.get(ws);
  if (side !== 0 && side !== 1) return false; // spectators don't steer a PvP match
  if (ask && ask.key === key && ask.side !== side) { ask = null; announce(false); return true; }
  ask = { key, side, text };
  announce(false);
  return false;
}
const players = (): [string, string] => [0, 1].map((sd) => (controller(sd as Side) ? 'human' : levels[sd])) as [string, string];

function start(seed: number): void {
  match = createMatch({ seed, map, bots: [DIFFICULTY[levels[0]], DIFFICULTY[levels[1]]], sandbox, forces: custom });
  if (!sandbox) match.human = [!!controller(0), !!controller(1)]; // whoever holds a side keeps it across matches
  init = encodeInit(match.world, players()); // spectators'; a player gets its side's (announce)
  rec = sandbox ? null : new Recorder(match, map, players());
  shots = []; acc = 0; endedAt = 0; stallLogged = false; queued = []; ask = null; setup = true;
  console.log(`match start seed=${seed} ${sandbox ? 'SANDBOX' : `players=${players().join(' vs ')}`}`);
  announce();
}

function saveReport(id: string, r: BattleReport): void {
  try { mkdirSync(REPORTS, { recursive: true }); writeFileSync(join(REPORTS, `${id}.json`), JSON.stringify(r)); }
  catch (e) { console.log(`report not saved: ${e}`); } // a full disk must not take the match down
}

function send(ws: WebSocket, msg: object): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

/** A connection's role, and the match state the setup screen shows it. In PvP a player doesn't see the other's forces. */
function roleMsg(side: Side | -1) {
  const forces = match.forces.map((f, sd) => (pvp() && side >= 0 && side !== sd ? null : f));
  return { t: 'role', side, players: players(), sandbox, pvp: pvp(), setup, ask: ask && `side ${ask.side} asks to ${ask.text}`, forces, custom: [!!custom[0], !!custom[1]] };
}

/** Tell everyone who plays what (and each connection its own side). */
function announce(inits = true): void {
  match.human = sandbox ? [true, true] : [!!controller(0), !!controller(1)];
  if (pvp()) speed = 1;
  else ask = null;
  for (const [ws, side] of role) {
    if (inits) send(ws, sandbox || side < 0 ? init : encodeInit(match.world, players(), side)); // a player's map hides what its side can't know
    send(ws, roleMsg(side));
  }
}

wss.on('connection', (ws) => {
  role.set(ws, -1);
  send(ws, init);
  send(ws, roleMsg(-1));
  ws.on('close', () => { role.delete(ws); announce(false); }); // a side left behind goes back to its bot
  ws.on('message', (raw) => {
    let m: ClientMsg;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m?.t === 'forces' && (m.side === 0 || m.side === 1)) {
      // setup only; in PvP each player sets only their own side. Validated: it comes from a client
      const f = m.forces === null ? null : parseForces(m.forces);
      if (setup && (!pvp() || role.get(ws) === m.side) && (m.forces === null || f)) { custom[m.side] = f; start(match.world.seed); }
    } else if (m?.t === 'begin') { if (setup && agreed(ws, 'begin', 'start the battle')) { setup = false; announce(false); } }
    else if (m?.t === 'speed' && SPEEDS.includes(m.v)) { if (!pvp()) speed = m.v; }
    else if (m?.t === 'pause' && typeof m.v === 'boolean') { if (agreed(ws, `pause:${m.v}`, m.v ? 'pause' : 'resume')) paused = m.v; }
    else if (m?.t === 'restart') {
      const next = typeof m.map === 'string' && findMap(m.map) ? m.map : map; // a listed map, or planet:<seed> / stronghold:<seed>
      const seed = Number.isInteger(m.seed) && m.seed! >= 0 ? m.seed! : match.world.seed;
      if (agreed(ws, `restart:${next}:${seed}`, `restart on ${next}, seed ${seed}`)) { map = next; start(seed); }
    } else if (m?.t === 'join' && (m.side === 0 || m.side === 1 || m.side === -1)) {
      if (m.side !== -1) {
        const prev = controller(m.side);
        if (prev && prev !== ws && pvp()) return; // PvP: a held side isn't up for grabs
        if (prev && prev !== ws) role.set(prev, -1); // one human per side
      }
      role.set(ws, m.side);
      announce();
    } else if (m?.t === 'difficulty' && (m.side === 0 || m.side === 1) && LEVELS.includes(m.level)) {
      levels[m.side] = m.level;
      match.bots[m.side].cfg = DIFFICULTY[m.level];
      announce(false);
    } else if (m?.t === 'sandbox' && typeof m.on === 'boolean' && !pvp()) {
      sandbox = m.on;
      start(match.world.seed);
    } else if (m?.t === 'spawn' && sandbox) {
      spawnSquad(match.world, m.side, m.typeId, m.x, m.y); // validated there
    } else if (m?.t === 'rate' && last && m.id === last.id && VERDICTS.includes(m.verdict)) {
      // only the last report, by its id, and only a known verdict: the file name never comes from the client
      last.report.rating = { verdict: m.verdict, note: typeof m.note === 'string' ? m.note.slice(0, 500) : undefined, side: role.get(ws) };
      saveReport(last.id, last.report);
    } else if (m?.t === 'command' && m.cmd && typeof m.cmd === 'object') {
      // sandbox: you command either side; otherwise only the side you hold
      const side = sandbox ? (m.cmd.side === 0 || m.cmd.side === 1 ? m.cmd.side : -1) : role.get(ws);
      // trust boundary: a player only commands their own side, now (no reaction delay: theirs is real);
      // everything else about the command is validated by the sim exactly like a bot's
      if (side === 0 || side === 1) queued.push({ ...m.cmd, side, atTick: undefined });
    }
  });
});

setInterval(() => {
  const w = match.world;
  if (!setup && !paused && w.winner === null) {
    acc += speed;
    for (; acc >= 1 && w.winner === null; acc--) {
      tickMatch(match, queued);
      rec?.tick();
      queued = [];
      shots.push(...w.shots);
    }
    if (w.stalled && !stallLogged) { stallLogged = true; console.log(w.log.at(-1)); } // live: log only, never force
  }
  if (w.winner !== null && !endedAt) {
    endedAt = Date.now();
    console.log(`seed=${w.seed} winner=${w.winner} at ${(w.tick / TICK_HZ).toFixed(1)}s`);
    if (rec) {
      const report = rec.finish();
      report.players = players(); // whoever held each side at the end
      const id = `${map}-${w.seed}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      last = { id, report };
      saveReport(id, report);
      for (const ws of role.keys()) send(ws, { t: 'report', id, text: reportText(report) });
      rec = null;
    }
  }
  // each connection gets only what its role may see (players: their side's fog; spectators: everything)
  const intents: [typeof match.bots[0]['intent'] | null, typeof match.bots[1]['intent'] | null] = [match.human[0] ? null : match.bots[0].intent, match.human[1] ? null : match.bots[1].intent];
  const snaps = new Map<Side | -1, string>();
  for (const [ws, side] of role) {
    const view = sandbox ? -1 : side; // sandbox: everyone sees everything
    if (!snaps.has(view)) snaps.set(view, JSON.stringify(encodeSnap(w, shots.slice(-400), intents, speed, paused, view)));
    if (ws.readyState === ws.OPEN) ws.send(snaps.get(view)!);
  }
  shots = [];
  if (endedAt && Date.now() - endedAt > 5000) start(w.seed + 1);
}, 1000 / TICK_HZ);

start(Number(process.env.SEED ?? 1));
console.log(`rts server on ws://localhost:${PORT}`);
