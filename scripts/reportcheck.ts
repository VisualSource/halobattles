// live check of battle reports: needs a server on PORT (default 8790). Runs a match at 16x, waits for its report, rates it,
// and checks the rating reached the saved file.  usage: PORT=8790 node scripts/reportcheck.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8790}`);
const fail = (why: string) => { console.log('FAIL', why); process.exit(1); };
setTimeout(() => fail('no report within 180 s'), 180_000);
ws.addEventListener('open', () => { ws.send(JSON.stringify({ t: 'speed', v: 16 })); ws.send(JSON.stringify({ t: 'restart', seed: 5 })); });
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(String(ev.data));
  if (m.t !== 'report') return;
  console.log(m.text.split('\n').slice(0, 3).join('\n'));
  if (!m.text.includes('DECISIONS')) fail('report text has no decisions');
  ws.send(JSON.stringify({ t: 'rate', id: m.id, verdict: 'dumb', note: 'check' }));
  ws.send(JSON.stringify({ t: 'rate', id: '../../evil', verdict: 'fair' })); // must be ignored
  setTimeout(() => {
    const r = JSON.parse(readFileSync(join(import.meta.dirname, '../reports', `${m.id}.json`), 'utf8'));
    if (r.rating?.verdict !== 'dumb' || r.rating.note !== 'check') fail(`rating not saved: ${JSON.stringify(r.rating)}`);
    console.log('OK report saved and rated:', m.id, `${r.commands.length} commands, ${r.goals.length} goal changes`);
    process.exit(0);
  }, 500);
});
