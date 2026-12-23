// Plays the owner's signed-in computer in the app tests: node computer.mjs <work folder>
// Waits for the number the app is showing, then approves it the way "Connect a phone" does.
// It reads the number from the test database, where a person would read it off the phone.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { DatabaseSync } from 'node:sqlite';

const work = process.argv[2];
const ca = fs.readFileSync(path.join(work, 'ca.pem'));
let cookie = '';
const post = (to, body) => new Promise((done, fail) => {
  const r = https.request('https://localhost:8787/api/biz/' + to, { method: 'POST', ca, headers: { 'content-type': 'application/json', 'x-hq': '1', cookie } }, (res) => {
    let text = ''; res.on('data', (d) => { text += d; });
    res.on('end', () => (res.statusCode === 200 ? done({ res, body: JSON.parse(text) }) : fail(new Error(`${to}: ${res.statusCode} ${text}`))));
  });
  r.on('error', fail); r.end(JSON.stringify(body));
});
const files = () => fs.readdirSync(path.join(work, 'state'), { recursive: true }).filter((f) => /D1.*\.sqlite$/.test(f)).map((f) => path.join(work, 'state', f));
function number() {
  for (const f of files()) {
    const db = new DatabaseSync(f, { readOnly: true });
    try { const row = db.prepare('SELECT code FROM pairings WHERE expires_at > ? LIMIT 1').get(new Date().toISOString()); if (row) return row.code; } catch { /* not this file, or busy */ } finally { db.close(); }
  }
}

cookie = (await post('signin', { key: fs.readFileSync(path.join(work, 'key.txt'), 'utf8') })).res.headers['set-cookie'][0].split(';')[0];
for (let i = 0; i < 900; i++) {
  const code = number();
  if (code) { console.log('Connected', (await post('do/pair_device', { code })).body.device); process.exit(0); }
  await new Promise((r) => setTimeout(r, 1000));
}
throw new Error('The app never showed a number');
