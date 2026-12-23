import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Clock, EVERY_MS, SOON_MS } from '../business/clock.mjs';
import { handle } from '../business/api.mjs';
import { office } from './helpers/business.mjs';

const store = () => { const s = { at: null, sets: 0, getAlarm: async () => s.at, setAlarm: async (t) => { s.at = t; s.sets++; } }; return s; };

test('the clock starts once, runs the orchestrator, and sets its next alarm', async () => {
  const o = await office({ at: Date.now() }), storage = store(), c = new Clock({ storage }, o.env);
  await c.fetch(); await c.fetch();
  assert.equal(storage.sets, 1, 'a second call does not add a second alarm');
  storage.at = null; // Cloudflare clears the alarm when it rings
  await c.alarm();
  assert.ok(o.rows("SELECT v FROM meta WHERE k = 'last_tick'")[0].v, 'the orchestrator ran');
  assert.ok(Math.abs(storage.at - Date.now() - SOON_MS) < 5000, 'work was done, so it looks again soon');
  for (let i = 0; i < 6; i++) await c.alarm();
  assert.ok(Math.abs(storage.at - Date.now() - EVERY_MS) < 5000, 'with nothing left to do it goes back to five minutes');
});

test('a failed run does not stop the clock', async () => {
  const storage = store(), real = console.error; console.error = () => {};
  try { await new Clock({ storage }, { DB: { prepare() { throw new Error('down'); }, batch() { throw new Error('down'); } } }).alarm(); } finally { console.error = real; }
  assert.ok(storage.at > Date.now());
});

test('asking for the status restarts a silent clock, leaves a running one alone, and says what is happening', async () => {
  const o = await office({ at: Date.now() }); let woke = 0; const waits = [];
  o.env.CLOCK = { idFromName: (n) => n, get: () => ({ fetch: async () => { woke++; } }) };
  const ask = async (t) => (await handle(new Request('https://hq.example/api/biz/status'), o.env, { waitUntil: (p) => waits.push(p) }, { t })).json();
  assert.equal((await ask(o.t)).ok, false); assert.equal(woke, 1);
  await o.tick(2);
  const s = await ask(o.t + 1000);
  assert.equal(s.ok, true); assert.equal(woke, 1);
  assert.deepEqual(s.now, []);
  assert.equal(s.waiting, 1, 'research is queued');
  o.db.raw.prepare("UPDATE tasks SET status = 'running' WHERE kind = 'discover_opportunities'").run();
  assert.deepEqual((await ask(o.t + 1000)).now, [{ agent: 'Market Scout', task: 'Find and score 10 new business opportunities' }]);
  assert.ok(s.sites.length >= 3 && s.sites.every((x) => x.url.startsWith('https://')));
  await ask(o.t + 11 * 60000); assert.equal(woke, 2);
});

test('the release config carries the clock and no cron timer', () => {
  const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(cfg, /"class_name": "Clock"/); assert.doesNotMatch(cfg, /"crons"/);
  assert.match(readFileSync(new URL('../worker.js', import.meta.url), 'utf8'), /export \{ Clock \}/);
});
