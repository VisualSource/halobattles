// connects like a renderer, runs at 16x, and reports each match start until N inits or timeout
const want = Number(process.argv[2] ?? 3), ws = new WebSocket('ws://localhost:8787');
let inits = 0, snaps = 0;
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'init') { inits++; console.log('init seed', m.seed, 'snaps so far', snaps); if (inits > want) process.exit(0); } else snaps++; };
ws.onopen = () => ws.send(JSON.stringify({ t: 'speed', v: 16 }));
ws.onclose = () => { console.log('socket closed (server gone?) after', inits, 'inits'); process.exit(1); };
setTimeout(() => { console.log('timeout, inits', inits); process.exit(1); }, 170000);
