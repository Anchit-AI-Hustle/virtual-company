// Alerts on the owner's phones and computers when something new waits for approval. Standard Web Push
// (RFC 8030, 8188, 8291, 8292): no account, no cost and no library. Browsers, iPhone home screen apps
// and our Android app all take the same message. HQ makes its own key pair once and keeps it in the
// private database. An alert can show on a locked screen, so it holds counts only, never a name.

import { all, one, stmt, audit, newId, nowIso } from './lib.mjs';
import { UserError } from './crm.mjs';

export const LIVE_DATA = 'https://raw.githubusercontent.com/Anchit-AI-Hustle/virtual-company/main/hq/public/data.json';
// The decisions on the office page that still wait for the owner, by issue number.
export const pendingDecisions = (data) => (data.approvals || [])
  .filter((a) => a.status === 'pending' && a.issueUrl)
  .map((a) => Number((a.issueUrl.match(/\/issues\/(\d+)/) || [])[1]))
  .filter(Boolean);

const GAP_MS = 30 * 60000; // one alert covers everything that arrived since the last, at most every half hour
const MAX_DEVICES = 10;
// The push services of Chrome and Android, Apple, Firefox and Edge. HQ sends nowhere else.
const SERVICES = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

const text = (s) => new TextEncoder().encode(s);
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Only the device can read it: the push services in between see random bytes.
export async function encrypt(message, p256dh, auth, { salt = crypto.getRandomValues(new Uint8Array(16)), pair } = {}) {
  const mine = pair || await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const theirs = unb64(p256dh), ours = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, CURVE, false, []) }, mine.privateKey, 256));
  const secret = await hkdf(unb64(auth), shared, join(text('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, text('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text(message), [2])));
  return join(salt, [0, 0, 16, 0, ours.length], ours, sealed);
}

export async function serverKeys(db) {
  const read = () => one(db, 'SELECT public, private FROM push_keys WHERE id = 1');
  const have = await read();
  if (have) return have;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  // Two first requests at once: one key wins and both use it.
  await stmt(db, 'INSERT OR IGNORE INTO push_keys (id, public, private) VALUES (1, ?, ?)', b64(await crypto.subtle.exportKey('raw', pair.publicKey)), JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey))).run();
  return read();
}

async function pass(keys, endpoint, t) {
  const part = (o) => b64(text(JSON.stringify(o)));
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(t / 1000) + 12 * 3600, sub: 'https://hq.anchit-tandon.com' });
  const key = await crypto.subtle.importKey('jwk', JSON.parse(keys.private), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `vapid t=${body}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(body)))}, k=${keys.public}`;
}

// 'sent', 'gone' (the device dropped it), 'refused' (trying again will not help) or 'later'.
async function send(env, keys, device, message, t) {
  let r;
  try {
    r = await (env.FETCH || fetch)(device.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body: await encrypt(JSON.stringify(message), device.p256dh, device.auth),
      headers: { authorization: await pass(keys, device.endpoint, t), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', topic: 'approvals' }
    });
  } catch (e) { console.error('alert not sent', String(e && e.name)); return 'later'; }
  if (r.ok) return 'sent';
  console.error('alert not taken', r.status, (await r.text().catch(() => '')).slice(0, 200));
  return r.status === 404 || r.status === 410 ? 'gone' : r.status === 429 || r.status >= 500 ? 'later' : 'refused';
}

const things = (n) => `${n} ${n === 1 ? 'thing' : 'things'}`;
const waiting = (db) => one(db, "SELECT COUNT(*) n, coalesce(MAX(created_at), '') top FROM approvals WHERE status = 'pending'");
// Alerts follow the sign-in: a device that is signed out, removed or not the owner's gets none.
const LIVE = "FROM push_devices d JOIN sessions s ON s.id = d.session_id JOIN access_keys k ON k.id = s.key_id WHERE s.role = 'owner' AND s.revoked_at IS NULL AND k.revoked_at IS NULL AND s.expires_at > ?";

export async function alertsOn({ db, env, s, t }, { endpoint, p256dh, auth }) {
  let host = '';
  try { const u = new URL(endpoint); if (u.protocol === 'https:' && !u.port && !u.username) host = u.hostname; } catch { /* refused below */ }
  if (!SERVICES.test(host) || endpoint.length > 1000) throw new UserError('This browser uses an alert service HQ does not know');
  if (!/^B[\w-]{86}$/.test(p256dh || '') || !/^[\w-]{22}$/.test(auth || '')) throw new UserError('Bad request');
  const old = await one(db, 'SELECT id, session_id, p256dh, auth FROM push_devices WHERE endpoint = ?', endpoint);
  if (old && old.session_id === s.id && old.p256dh === p256dh && old.auth === auth) return { id: old.id };
  await stmt(db, `DELETE FROM push_devices WHERE endpoint <> ? AND id NOT IN (SELECT d.id ${LIVE})`, endpoint, nowIso(t)).run();
  if (!old && (await one(db, 'SELECT COUNT(*) n FROM push_devices')).n >= MAX_DEVICES) throw new UserError('Alerts are on for 10 devices already. Turn one off first', 409);
  const now = await waiting(db), id = old ? old.id : newId('pd');
  await db.batch([
    stmt(db, 'INSERT INTO push_devices (id, endpoint, p256dh, auth, session_id, seen) VALUES (?,?,?,?,?,?) ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, session_id = excluded.session_id, problem = NULL', id, endpoint, p256dh, auth, s.id, now.top),
    audit(db, s.actor, 'alerts_on', 'push_devices', id)
  ]);
  if (old) return { id };
  return { id, first: await hello({ db, env, t }, { id, endpoint, p256dh, auth }, now.n) };
}

async function hello({ db, env, t }, device, n) {
  const how = await send(env, await serverKeys(db), device, { title: 'Alerts are on', body: n ? `${things(n)} to approve right now.` : 'Nothing to approve right now.', url: '/business#approvals' }, t);
  await settle(db, device.id, how);
  return how;
}
const settle = (db, id, how) => (how === 'gone' ? stmt(db, 'DELETE FROM push_devices WHERE id = ?', id) : stmt(db, 'UPDATE push_devices SET problem = ? WHERE id = ?', how === 'sent' ? null : how, id)).run();

export async function alertsTest({ db, env, s, t }, { endpoint }) {
  const d = await one(db, 'SELECT * FROM push_devices WHERE endpoint = ? AND session_id = ?', String(endpoint || ''), s.id);
  if (!d) throw new UserError('Alerts are not on for this device', 404);
  return { id: d.id, first: await hello({ db, env, t }, d, (await waiting(db)).n) };
}

export async function alertsOff({ db, s }, { endpoint }) {
  const d = await one(db, 'DELETE FROM push_devices WHERE endpoint = ? RETURNING id', String(endpoint || ''));
  if (d) await audit(db, s.actor, 'alerts_off', 'push_devices', d.id).run();
  return {};
}

export async function alertsView(db, t) {
  return { key: (await serverKeys(db)).public, devices: await all(db, `SELECT d.id, k.label, d.created_at, d.problem ${LIVE} ORDER BY d.created_at`, nowIso(t)) };
}

// Run by the clock after each round of work.
export async function sendAlerts(env, t = Date.now()) {
  const db = env.DB, devices = await all(db, `SELECT d.* ${LIVE}`, nowIso(t));
  if (!devices.length) return 0;
  let open = null; // null: the office list could not be read this time
  try { const r = await (env.FETCH || fetch)(LIVE_DATA, { signal: AbortSignal.timeout(8000) }); if (r.ok) open = pendingDecisions(await r.json()); } catch { /* next round */ }
  const top = open && Math.max(0, ...open), now = await waiting(db);
  let sent = 0, keys;
  for (const d of devices) {
    if (top !== null && d.seen_issue === null) { d.seen_issue = top; await stmt(db, 'UPDATE push_devices SET seen_issue = ? WHERE id = ?', top, d.id).run(); }
    if (d.last_at && t - Date.parse(d.last_at) < GAP_MS) continue;
    const fresh = now.top > d.seen ? (await one(db, "SELECT COUNT(*) n FROM approvals WHERE status = 'pending' AND created_at > ?", d.seen)).n : 0;
    const asked = (open || []).filter((n) => n > d.seen_issue).length;
    if (!fresh && !asked) continue;
    const all = now.n + (open || []).length, n = fresh + asked;
    keys ||= await serverKeys(db);
    const how = await send(env, keys, d, { title: `${things(n)} to approve`, body: all > n ? `${all} are waiting in all. Tap to review.` : 'Tap to review.', url: fresh ? '/business#approvals' : '/#decisions' }, t);
    await settle(db, d.id, how);
    if (how === 'sent') sent++;
    if (how === 'sent' || how === 'refused') await stmt(db, 'UPDATE push_devices SET seen = ?, seen_issue = coalesce(?, seen_issue), last_at = ? WHERE id = ?', fresh ? now.top : d.seen, asked ? top : null, nowIso(t), d.id).run();
  }
  return sent;
}
