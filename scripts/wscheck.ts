// connects like a renderer would and reports what it receives
const ws = new WebSocket('ws://localhost:8787');
let snaps = 0, last: any = null;
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'init') console.log('init', m.map.name, m.types.length, 'types, bots', m.bots); else { snaps++; last = m; } };
ws.onopen = () => ws.send(JSON.stringify({ t: 'speed', v: 16 }));
setTimeout(() => { console.log('snaps', snaps, 'tick', last?.tick, 'units', last?.units.length, 'squads', last?.squads.length, 'intents', last?.intents.map((i: any) => i?.goal), 'winner', last?.winner); ws.send(JSON.stringify({ t: 'speed', v: 1 })); setTimeout(() => process.exit(0), 200); }, 3000);
