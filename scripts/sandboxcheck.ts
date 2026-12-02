// end-to-end sandbox check over the real WebSocket. usage: PORT=8790 node packages/server/src/main.ts & PORT=8790 node scripts/sandboxcheck.ts
const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8790}`);
const send = (m: object) => ws.send(JSON.stringify(m));
let snap: any = null, role: any = null;
const results: string[] = [], check = (n: string, ok: boolean) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}`);
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'role') role = m; else if (m.t === 'snap') snap = m; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
ws.onopen = async () => {
  await wait(400);
  send({ t: 'sandbox', on: true });
  await wait(600);
  check('sandbox on: empty map, role says sandbox', role?.sandbox === true && snap.units.length === 0);
  send({ t: 'spawn', side: 0, typeId: 'warthog', x: 100, y: 80 });
  send({ t: 'spawn', side: 1, typeId: 'marine', x: 140, y: 80 });
  send({ t: 'spawn', side: 1, typeId: 'rocket', x: 145, y: 90 });
  await wait(600);
  const sq = snap.squads.map((s: any) => [s[0], s[1]]);
  check(`spawned 1 squad for side 0 and 2 for side 1 (${JSON.stringify(sq)})`, sq.filter((s: any) => s[1] === 0).length === 1 && sq.filter((s: any) => s[1] === 1).length === 2);
  const mine = sq.find((s: any) => s[1] === 0)[0], foe = sq.find((s: any) => s[1] === 1)[0];
  send({ t: 'command', cmd: { side: 0, squads: [mine], kind: 'attack', target: foe } }); // side 0 orders...
  send({ t: 'command', cmd: { side: 1, squads: sq.filter((s: any) => s[1] === 1).map((s: any) => s[0]), kind: 'hold' } }); // ...and side 1, same client
  await wait(5000);
  const hurt = snap.units.some((u: any) => u[5] < 1);
  check('the fight happens (someone is damaged)', hurt);
  await wait(6000);
  check(`no winner even if one side is wiped (winner ${snap.winner})`, snap.winner === null);
  send({ t: 'sandbox', on: false });
  await wait(600);
  check('sandbox off: back to a normal match with armies', role?.sandbox === false && snap.units.length > 0);
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
};
setTimeout(() => { console.log('timeout\n' + results.join('\n')); process.exit(1); }, 30000);
