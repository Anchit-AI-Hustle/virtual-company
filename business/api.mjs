// Everything under /api/biz. Reading and acting both need a signed-in session, held in a cookie
// that page scripts cannot read. Agents that call over the web use their own key and can only
// take a task and hand in a result.

import { migrate } from './schema.mjs';
import { AGENTS, KINDS, CRITERIA, WORKFLOW } from './agents.mjs';
import { ENTITIES, UserError, listRows, customer360, duplicates, toCsv } from './crm.mjs';
import { STAGES } from './schema.mjs';
import { act } from './actions.mjs';
import { tick } from './engine.mjs';
import { numbers } from './finance.mjs';
import { comparisons, dump, MIN_SAMPLE } from './edge.mjs';
import { all, one, stmt, insert, audit, newId, nowIso, istDate, addDays, parse, sha256 } from './lib.mjs';
import { FIRST_KEY_HASH } from './bootstrap.mjs';
import { alertsView } from './push.mjs';
import { wakeClock, EVERY_MS } from './clock.mjs';
import { SITES, urlOf } from '../sites/registry.mjs';

const HEAD = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEAD, ...extra } });
const COOKIE = '__Host-hq';
const DAYS = 90;
const cookie = (token) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86400}`;

async function limited(db, bucket, max, seconds, t) {
  const r = await one(db, 'INSERT INTO rate_limits (bucket, hits, reset_at) VALUES (?1, 1, ?2) ON CONFLICT (bucket) DO UPDATE SET hits = CASE WHEN reset_at < ?3 THEN 1 ELSE hits + 1 END, reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END RETURNING hits', bucket, nowIso(t + seconds * 1000), nowIso(t));
  return r.hits > max;
}

// Five forms an hour from one address is plenty for a person.
export const tooManyForms = async (db, request, t) => limited(db, 'form:' + (await sha256(request.headers.get('cf-connecting-ip') || 'local')).slice(0, 24), 5, 3600, t);

// A new device makes its own random key, sends only the hash, and gets a number to show. When the
// owner types that number on a signed-in device (actions.mjs pair_device) the hash becomes an access
// key, and the device signs in with the key only it knows. A number works once, for ten minutes.
// An iPad calls itself a Mac, so our own app's name in the text is what gives it away.
const deviceOf = (ua) => (/iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*VentureHQApp/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Windows/.test(ua) ? 'Windows computer' : /Macintosh/.test(ua) ? 'Mac' : 'New device');
async function pairing(request, env, t) {
  const db = env.DB, ip = (await sha256(request.headers.get('cf-connecting-ip') || 'local')).slice(0, 24);
  const { hash } = await request.json().catch(() => ({}));
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new UserError('Bad request');
  const open = await one(db, 'SELECT code, expires_at FROM pairings WHERE key_hash = ? AND expires_at > ?', hash, nowIso(t));
  if (open) return json(200, { ready: false, ...open });
  if (await one(db, 'SELECT 1 x FROM access_keys WHERE key_hash = ? AND revoked_at IS NULL AND used_at IS NULL', hash)) return json(200, { ready: true });
  if (await limited(db, 'pair:' + ip, 10, 900, t)) throw new UserError('Too many numbers asked for. Wait 15 minutes', 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0');
  const expires_at = nowIso(t + 10 * 60000);
  await db.batch([stmt(db, 'DELETE FROM pairings WHERE expires_at <= ? OR key_hash = ?', nowIso(t), hash), insert(db, 'pairings', { code, key_hash: hash, device: deviceOf(request.headers.get('user-agent') || ''), expires_at })]);
  return json(200, { ready: false, code, expires_at });
}

async function signIn(request, env, t, firstHash) {
  const db = env.DB;
  const ip = await sha256(request.headers.get('cf-connecting-ip') || 'local');
  if (await limited(db, 'signin:' + ip.slice(0, 24), 10, 900, t)) throw new UserError('Too many tries. Wait 15 minutes', 429);
  const { key } = await request.json().catch(() => ({}));
  if (typeof key !== 'string' || key.length < 40 || key.length > 200) throw new UserError('This sign-in link is not valid', 401);
  const hash = await sha256(key);
  let k = await one(db, 'SELECT * FROM access_keys WHERE key_hash = ?', hash);
  if (!k && hash === firstHash) {
    k = { id: newId('ak'), label: 'First device', role: 'owner', single_use: 1 };
    await insert(db, 'access_keys', { ...k, key_hash: hash }).run();
  }
  if (!k || k.revoked_at || k.role === 'agent') throw new UserError('This sign-in link is not valid', 401);
  // Taking the link and marking it used is one statement, so two devices cannot both use it.
  const took = await one(db, 'UPDATE access_keys SET used_at = ? WHERE id = ? AND (single_use = 0 OR used_at IS NULL) AND revoked_at IS NULL RETURNING id', nowIso(t), k.id);
  if (!took) throw new UserError('This sign-in link was already used. Make a new one from a signed-in device', 401);
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, '0')).join('');
  await db.batch([insert(db, 'sessions', { id: await sha256(token), key_id: k.id, role: k.role, expires_at: nowIso(t + DAYS * 86400000) }), audit(db, `${k.role}:${k.label}`, 'signed_in', 'access_keys', k.id)]);
  return json(200, { ok: true, role: k.role }, { 'set-cookie': cookie(token) });
}

async function session(request, db, t) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-hq=([a-f0-9]{64})/);
  if (!m) return null;
  const s = await one(db, 'SELECT s.*, k.label FROM sessions s JOIN access_keys k ON k.id = s.key_id WHERE s.id = ? AND s.revoked_at IS NULL AND k.revoked_at IS NULL AND s.expires_at > ?', await sha256(m[1]), nowIso(t));
  return s && { ...s, actor: `${s.role}:${s.label}` };
}

// Decisions on the main HQ page. Open until the owner first signs in, so nobody is locked out
// before they have their link; after that only an owner session may answer.
export async function ownerMayDecide(request, env, t = Date.now()) {
  if (!env.DB) return true;
  await migrate(env.DB);
  const claimed = await one(env.DB, "SELECT 1 x FROM access_keys WHERE role = 'owner' AND used_at IS NOT NULL LIMIT 1");
  if (!claimed) return true;
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  return (await session(request, env.DB, t))?.role === 'owner';
}

const views = {
  async badge({ db }) { return one(db, "SELECT COUNT(*) n FROM approvals WHERE status = 'pending'"); },
  async today({ db, t }) {
    const day = istDate(t);
    const [reports, todos, sends, tests] = (await db.batch([
      stmt(db, "SELECT kind, period, body, created_at FROM reports r WHERE kind IN ('morning','friday','monday','integrity') AND created_at = (SELECT MAX(created_at) FROM reports WHERE kind = r.kind)"),
      stmt(db, "SELECT t.*, c.name company FROM todos t LEFT JOIN companies c ON c.id = t.company_id WHERE t.status = 'open' ORDER BY t.due_on IS NULL, t.due_on LIMIT 50"),
      stmt(db, "SELECT COUNT(*) n FROM messages m WHERE m.status = 'approved' AND (m.step = 1 OR (m.due_on IS NOT NULL AND m.due_on <= ?))", day),
      stmt(db, "SELECT kind, COUNT(*) n FROM approvals WHERE status = 'pending' GROUP BY kind")
    ])).map((r) => r.results);
    return { day, month: await numbers(db, { from: day.slice(0, 8) + '01', to: day, t }), reports: Object.fromEntries(reports.map((r) => [r.kind, { ...r, body: parse(r.body, {}) }])), todos, to_send: sends[0].n, approvals: tests };
  },
  async approvals({ db }) {
    const rows = await all(db, `SELECT a.id, a.kind, a.ref_table, a.ref_id, a.title, a.snapshot, a.created_at, m.channel, m.step, m.recipient, m.subject, m.body, m.deal_id, m.due_on, d.problem, d.evidence, d.source_url, d.rank_score, d.company_id, c.name company, c.website
      FROM approvals a LEFT JOIN messages m ON a.ref_table = 'messages' AND m.id = a.ref_id LEFT JOIN deals d ON d.id = m.deal_id LEFT JOIN companies c ON c.id = d.company_id WHERE a.status = 'pending' ORDER BY a.kind = 'message', d.rank_score DESC, m.step, m.channel LIMIT 300`);
    const past = await all(db, "SELECT kind, title, status, decided_at, note FROM approvals WHERE status IN ('approved','rejected') ORDER BY decided_at DESC LIMIT 30");
    return { pending: rows, past };
  },
  async workflow({ db, t }) {
    const [cycles, tasks, deps, schedules, runs, meta, subs] = (await db.batch([
      stmt(db, 'SELECT c.*, o.name opportunity, f.name offer, f.status offer_status FROM cycles c LEFT JOIN opportunities o ON o.id = c.opportunity_id LEFT JOIN offers f ON f.id = c.offer_id ORDER BY c.rowid DESC LIMIT 5'),
      stmt(db, "SELECT id, cycle_id, kind, agent, executor, title, status, error, attempts, max_attempts, run_after, ready_at, started_at, finished_at, escalated_at, substr(output,1,300) output FROM tasks WHERE status NOT IN ('done','cancelled') OR finished_at > ? OR cycle_id = (SELECT id FROM cycles ORDER BY rowid DESC LIMIT 1) ORDER BY status IN ('done','cancelled'), created_at DESC, rowid DESC LIMIT 200", nowIso(t - 7 * 86400000)),
      stmt(db, 'SELECT x.* FROM task_deps x JOIN tasks p ON p.id = x.task_id WHERE p.status NOT IN (\'cancelled\') LIMIT 400'), stmt(db, 'SELECT * FROM schedules ORDER BY next_at'),
      stmt(db, 'SELECT r.*, k.title FROM task_runs r LEFT JOIN tasks k ON k.id = r.task_id ORDER BY r.id DESC LIMIT 60'), stmt(db, "SELECT v FROM meta WHERE k = 'last_tick'"),
      stmt(db, "SELECT MAX(started_at) v FROM task_runs WHERE kind IN ('discover_opportunities','create_offer','research_prospects','draft_outreach','deliver_work')")
    ])).map((r) => r.results);
    tasks.reverse(); // the newest 200 with open work kept first, shown in the order it was planned
    return { cycles, tasks, deps, schedules, runs, stages: WORKFLOW, last_tick: meta[0] ? meta[0].v : null, last_claude: subs[0].v };
  },
  async opportunities({ db }) {
    return { criteria: CRITERIA, rows: (await all(db, "SELECT * FROM opportunities ORDER BY status = 'selected' DESC, total DESC, slug LIMIT 300")).map((r) => ({ ...r, scores: parse(r.scores, {}), reasons: parse(r.reasons, {}), evidence: parse(r.evidence, []), competitors: parse(r.competitors, []) })) };
  },
  async offer({ db }) {
    return { rows: (await all(db, 'SELECT o.*, p.name opportunity, (SELECT decided_at FROM approvals a WHERE a.ref_table = \'pages\' AND a.ref_id = o.id AND a.status = \'approved\' ORDER BY decided_at DESC LIMIT 1) page_on, (SELECT v FROM meta WHERE k = \'page_off_\' || o.id) page_off FROM offers o JOIN opportunities p ON p.id = o.opportunity_id ORDER BY o.created_at DESC LIMIT 20')).map((r) => ({ ...r, content: parse(r.content, {}) })) };
  },
  async outreach({ db, t }) {
    const [rows, stats, sent] = (await db.batch([
      stmt(db, "SELECT m.*, c.name company, c.website, d.stage, d.problem, o.status offer_status FROM messages m JOIN deals d ON d.id = m.deal_id JOIN companies c ON c.id = m.company_id LEFT JOIN offers o ON o.id = d.offer_id ORDER BY m.status = 'approved' AND (m.step = 1 OR coalesce(m.due_on, '9') <= ?) DESC, m.status = 'sent' DESC, d.rank_score DESC, d.id, m.step, m.channel LIMIT 600", istDate(t)),
      stmt(db, "SELECT channel, step, SUM(status = 'sent') sent, SUM(status = 'approved') approved, SUM(status = 'draft') draft, SUM(outcome = 'replied') replied FROM messages GROUP BY 1, 2 ORDER BY 1, 2"),
      stmt(db, "SELECT COUNT(*) n FROM messages WHERE status = 'sent' AND sent_at > ?", nowIso(t - 86400000))
    ])).map((r) => r.results);
    return { rows, stats, today: istDate(t), daily_cap: 20, sent_today: sent[0].n,
      channels: [
        { name: 'Email', state: 'ready', how: 'Opens in your own Gmail with everything filled in. You press send there.' }, { name: 'LinkedIn', state: 'ready', how: 'Copies the text and opens their page. You paste and send.' },
        { name: 'Automatic email sending', state: 'not connected', how: 'Needs a sending service and your permission. Nothing goes out by itself.' }, { name: 'WhatsApp Business', state: 'not connected', how: 'Needs a verified WhatsApp Business number.' }
      ] };
  },
  async clients({ db }) {
    const [rows, work] = (await db.batch([
      stmt(db, "SELECT u.*, c.name company, c.website, s.id subscription_id, s.monthly_inr, s.renews_on, s.status plan_status, v.tier, (SELECT COUNT(*) FROM intake i WHERE i.customer_id = u.id AND i.answer IS NULL) waiting FROM customers u JOIN companies c ON c.id = u.company_id LEFT JOIN subscriptions s ON s.id = (SELECT id FROM subscriptions x WHERE x.customer_id = u.id ORDER BY x.status = 'cancelled', x.created_at DESC LIMIT 1) LEFT JOIN services v ON v.id = s.service_id ORDER BY u.created_at DESC"),
      stmt(db, "SELECT d.*, c.name company FROM deliverables d JOIN customers u ON u.id = d.customer_id JOIN companies c ON c.id = u.company_id ORDER BY d.status = 'delivered', d.due_on LIMIT 300")
    ])).map((r) => r.results);
    return { rows, work };
  },
  async money({ db, t, url }) {
    const day = istDate(t);
    const range = { month: { from: day.slice(0, 8) + '01', to: day }, '30': { from: addDays(day, -29), to: day }, all: {} }[url.searchParams.get('range')] || {};
    const [invoices, payments, costs, proposals] = (await db.batch([
      stmt(db, "SELECT i.*, c.name company, (SELECT coalesce(SUM(amount_inr),0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') paid_inr FROM invoices i JOIN companies c ON c.id = i.company_id ORDER BY i.issued_on DESC LIMIT 200"),
      stmt(db, 'SELECT p.*, c.name company, i.number FROM payments p JOIN companies c ON c.id = p.company_id LEFT JOIN invoices i ON i.id = p.invoice_id ORDER BY p.received_on DESC LIMIT 200'),
      stmt(db, 'SELECT * FROM expenses ORDER BY spent_on DESC LIMIT 200'), stmt(db, 'SELECT p.*, c.name company FROM proposals p JOIN companies c ON c.id = p.company_id ORDER BY p.created_at DESC LIMIT 200')
    ])).map((r) => r.results);
    return { now: await numbers(db, { ...range, t }), invoices, payments, costs, proposals, today: day };
  },
  async growth({ db }) { return { insights: await all(db, "SELECT * FROM insights ORDER BY status = 'open' DESC, created_at DESC LIMIT 60"), tables: await comparisons(db), min_sample: MIN_SAMPLE }; },
  async agents({ db }) {
    const [stats, memory] = (await db.batch([
      stmt(db, "SELECT agent, SUM(status = 'done') done, SUM(status IN ('failed','expired')) failed, SUM(status = 'running') running, CAST(AVG(CASE WHEN status = 'done' THEN ms END) AS INTEGER) avg_ms, MAX(started_at) last_at FROM task_runs GROUP BY agent"),
      stmt(db, 'SELECT * FROM agent_memory ORDER BY updated_at DESC')
    ])).map((r) => r.results);
    const queue = await all(db, "SELECT agent, COUNT(*) n FROM tasks WHERE status IN ('pending','ready') AND executor <> 'owner' GROUP BY agent");
    return { rows: Object.entries(AGENTS).map(([id, a]) => ({ id, ...a, jobs: Object.entries(KINDS).filter(([, k]) => k.agent === id).map(([kind, k]) => ({ kind, title: k.title, runs: k.executor, writes: k.writes, approval: k.approval || null, output: k.output || null })), stats: stats.find((s) => s.agent === id) || null, queued: (queue.find((q) => q.agent === id) || { n: 0 }).n, memory: memory.filter((m) => m.agent === id) })) };
  },
  async settings({ db }) {
    return { access: await all(db, 'SELECT k.id, k.label, k.role, k.created_at, k.used_at, k.revoked_at, (SELECT COUNT(*) FROM sessions s WHERE s.key_id = k.id AND s.revoked_at IS NULL) sessions FROM access_keys k ORDER BY k.created_at DESC'), log: await all(db, 'SELECT * FROM audit_log ORDER BY seq DESC LIMIT 100') };
  },
  async alerts({ db, t }) { return alertsView(db, t); },
  async duplicates({ db }) { return { pairs: await duplicates(db) }; }
};
const OWNER_VIEWS = new Set(['settings', 'alerts']);

// One statement takes a task, so two workers can never hold the same one.
export const CLAIM_SQL = `UPDATE tasks SET status = 'running', attempts = attempts + 1, started_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), lease_until = strftime('%Y-%m-%dT%H:%M:%fZ','now','+3 hours'), error = NULL, escalated_at = NULL WHERE id = (SELECT id FROM tasks WHERE executor = 'claude' AND status = 'ready' AND (run_after IS NULL OR run_after <= strftime('%Y-%m-%dT%H:%M:%fZ','now')) ORDER BY created_at, rowid LIMIT 1) AND status = 'ready' RETURNING id, kind, agent, title, attempts, input`;

async function agentApi(request, env, path, t) {
  const db = env.DB;
  const m = (request.headers.get('authorization') || '').match(/^Bearer (hq_[a-f0-9]{48})$/);
  const k = m && await one(db, "SELECT * FROM access_keys WHERE key_hash = ? AND role = 'agent' AND revoked_at IS NULL", await sha256(m[1]));
  if (!k) throw new UserError('This agent key is not valid', 401);
  if (await limited(db, 'agent:' + k.id, 60, 60, t)) throw new UserError('Too many calls', 429);
  if (request.method !== 'POST') throw new UserError('Use POST', 405);
  if (path === 'claim') { const x = await one(db, CLAIM_SQL); return json(200, { task: x ? { ...x, input: parse(x.input, {}) } : null }); }
  if (path === 'submit') {
    const b = await request.json().catch(() => null);
    if (!b || typeof b.task_id !== 'string' || typeof b.agent !== 'string' || !b.payload) throw new UserError('Send task_id, agent and payload');
    const id = newId('sb');
    await insert(db, 'submissions', { id, task_id: b.task_id, agent: b.agent, payload: JSON.stringify(b.payload) }).run();
    const out = await tick(env, t);
    return json(200, { id, result: out.ingested.find((x) => x.task === b.task_id) || null });
  }
  throw new UserError('Not found', 404);
}

export async function handle(request, env, ctx, { t = Date.now(), firstHash = FIRST_KEY_HASH } = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/biz\/?/, '');
  try {
    if (!env.DB) throw new UserError('The business database is not connected yet', 503);
    await migrate(env.DB);
    if (path === 'status') {
      const m = await one(env.DB, "SELECT (SELECT v FROM meta WHERE k = 'schema') version, (SELECT v FROM meta WHERE k = 'last_tick') last_tick, (SELECT COUNT(*) FROM tasks WHERE status = 'failed' OR (escalated_at IS NOT NULL AND status NOT IN ('done','cancelled'))) stuck, (SELECT MAX(finished_at) FROM tasks WHERE executor = 'claude' AND status = 'done') last_research, (SELECT COUNT(*) FROM tasks WHERE executor = 'claude' AND status = 'ready') waiting");
      const age = m.last_tick ? t - Date.parse(m.last_tick) : Infinity;
      // The clock keeps itself going. If it has gone quiet, whoever asks for the status starts it again.
      if (env.CLOCK && age > 2 * EVERY_MS) ctx.waitUntil(wakeClock(env));
      // Public, so it names agents and kinds of work only, never a client or a prospect.
      const work = await all(env.DB, "SELECT kind, agent, status, finished_at FROM tasks WHERE status = 'running' UNION ALL SELECT * FROM (SELECT kind, agent, status, finished_at FROM tasks WHERE status = 'done' AND executor <> 'owner' ORDER BY finished_at DESC LIMIT 1)");
      const name = (x) => ({ agent: AGENTS[x.agent]?.name || x.agent, task: KINDS[x.kind]?.title || x.kind });
      const last = work.find((x) => x.status === 'done');
      return json(200, { ok: age < 20 * 60000, ...m, now: work.filter((x) => x.status === 'running').map(name), last: last ? { ...name(last), at: last.finished_at } : null, sites: SITES.map((s) => ({ name: s.name, kind: s.kind, url: urlOf(s) })) });
    }
    if (path.startsWith('agent/')) return await agentApi(request, env, path.slice(6), t);
    if (request.method === 'POST') {
      // Another site cannot send this header or this content type to us without being refused.
      if (request.headers.get('x-hq') !== '1' || !(request.headers.get('content-type') || '').startsWith('application/json')) throw new UserError('Bad request');
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) throw new UserError('Bad request', 403);
      if (Number(request.headers.get('content-length') || 0) > 1000000) throw new UserError('Too large', 413);
      if (path === 'signin') return await signIn(request, env, t, firstHash);
      if (path === 'pair') return await pairing(request, env, t);
    }
    const s = await session(request, env.DB, t);
    if (!s && path === 'me' && request.method === 'GET') return json(200, { role: null });
    if (!s) throw new UserError('Sign in first', 401);
    if (request.method === 'POST') {
      if (path === 'signout') {
        await env.DB.batch([stmt(env.DB, 'UPDATE sessions SET revoked_at = ? WHERE id = ?', nowIso(t), s.id), stmt(env.DB, 'DELETE FROM push_devices WHERE session_id = ?', s.id)]);
        return json(200, { ok: true }, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
      }
      if (await limited(env.DB, 'act:' + s.id.slice(0, 24), 120, 60, t)) throw new UserError('Slow down a little and try again', 429);
      const body = await request.json().catch(() => { throw new UserError('Bad request'); });
      return json(200, { ok: true, ...(await act(path.replace(/^do\//, ''), { db: env.DB, env, s, t }, body)) });
    }
    if (request.method !== 'GET') throw new UserError('Not allowed', 405);
    if (path === 'me') {
      // A device in use stays signed in: opening HQ starts the 90 days again, at most once a day.
      const more = Date.parse(s.expires_at) - t < (DAYS - 1) * 86400000;
      if (more) await stmt(env.DB, 'UPDATE sessions SET expires_at = ? WHERE id = ?', nowIso(t + DAYS * 86400000), s.id).run();
      return json(200, { role: s.role, label: s.label, stages: STAGES, entities: ENTITIES }, more ? { 'set-cookie': cookie(request.headers.get('cookie').match(/__Host-hq=([a-f0-9]{64})/)[1]) } : {});
    }
    const [kind, name, id] = path.split('/');
    if (kind === 'view' && Object.hasOwn(views, name)) {
      if (OWNER_VIEWS.has(name) && s.role !== 'owner') throw new UserError('Only the owner can see this', 403);
      return json(200, await views[name]({ db: env.DB, t, url }));
    }
    const p = Object.fromEntries(url.searchParams);
    if (kind === 'list') return json(200, await listRows(env.DB, name, p));
    if (kind === 'company') return json(200, await customer360(env.DB, name));
    if (kind === 'export') {
      if (s.role === 'viewer') throw new UserError('Your access does not allow this', 403);
      if (name === 'backup') {
        if (s.role !== 'owner') throw new UserError('Only the owner can download everything', 403);
        return new Response(JSON.stringify(await dump(env.DB)), { headers: { ...HEAD, 'content-disposition': `attachment; filename="hq-backup-${istDate(t)}.json"` } });
      }
      const { rows } = await listRows(env.DB, name, { ...p, limit: 1000 });
      return new Response('\ufeff' + toCsv(rows), { headers: { ...HEAD, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}-${istDate(t)}.csv"` } });
    }
    throw new UserError('Not found', 404);
  } catch (e) {
    if (e instanceof UserError) return json(e.status, { error: e.message });
    // The database rules speak in plain words; pass those on, and hide everything else.
    const rule = String(e.message || e).match(/(?:D1_ERROR: |^)([a-zA-Z][^:]*?)(?:: SQLITE_CONSTRAINT.*)?$/);
    if (/SQLITE_CONSTRAINT_TRIGGER|constraint failed/i.test(String(e.message)) || e.errcode === 1811) {
      const text = rule && !/constraint failed/i.test(rule[1]) ? rule[1] : 'This clashes with a record that already exists';
      return json(409, { error: text[0].toUpperCase() + text.slice(1) });
    }
    console.error('biz', path, e.stack || e);
    return json(500, { error: 'Something went wrong on our side. Try again' });
  }
}
