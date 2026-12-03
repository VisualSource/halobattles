// end-to-end: a scripted player joins side 0 over the real WebSocket and checks the player path.
// usage: PORT=8790 node packages/server/src/main.ts & PORT=8790 node scripts/playcheck.ts   (don't point it at a game you're playing)
import { unpackBits } from '../packages/sim/src/index.ts';
const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8790}`);
const send = (m: object) => ws.send(JSON.stringify(m));
let snap: any = null, init: any = null, role: any = null;
const results: string[] = [];
const check = (name: string, ok: boolean) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}`);
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'init') init = m; else if (m.t === 'role') role = m; else snap = m; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
ws.onopen = async () => {
  await wait(500);
  send({ t: 'speed', v: 8 });
  await wait(4000); // let armies spread so some enemies may be in view
  send({ t: 'speed', v: 1 });
  send({ t: 'join', side: 0 });
  await wait(600);
  check('role: side 0, human vs normal', role?.side === 0 && role.players[0] === 'human' && role.players[1] === 'normal');
  check('no bot intents sent to a player (own bot off, enemy bot private)', snap.intents[0] === null && snap.intents[1] === null);
  check('enemy pop, pools and fog not sent', snap.econ[1][0] === -1 && snap.pools[1] === null && snap.fog[1] === '');
  const fog = unpackBits(snap.fog[0], init.map.cols * init.map.rows), cell = init.map.cell;
  const enemies = snap.units.filter((u: any) => u[2] === 1);
  check(`every enemy unit sent is inside side 0's vision (${enemies.length} sent)`, enemies.every((u: any) => fog[Math.floor(u[4] / cell) * init.map.cols + Math.floor(u[3] / cell)] === 1));
  const mine = snap.squads.filter((s: any) => s[1] === 0).map((s: any) => s[0]);
  send({ t: 'command', cmd: { side: 1, squads: mine, kind: 'hold' } }); // claims side 1: the server forces our side
  await wait(600);
  check(`a command claiming the other side still acts on ours (${snap.squads.filter((s: any) => mine.includes(s[0]) && s[5] === 4).length}/${mine.length} holding)`, snap.squads.filter((s: any) => mine.includes(s[0]) && s[5] === 4).length >= mine.length - 1);
  send({ t: 'command', cmd: { side: 0, squads: mine, kind: 'move', x: 120, y: 200 } });
  await wait(800);
  check('move order reaches our squads', snap.squads.filter((s: any) => mine.includes(s[0]) && s[5] === 1).length >= mine.length - 1);
  send({ t: 'join', side: -1 });
  await wait(800);
  check('after leaving: bot back on, spectator sees all', snap.intents[0] !== null && snap.fog[1] !== '');
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
};
setTimeout(() => { console.log('timeout\n' + results.join('\n')); process.exit(1); }, 30000);
