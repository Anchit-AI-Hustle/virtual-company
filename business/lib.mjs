// Small helpers shared by every part of the business engine.

export const nowIso = (t = Date.now()) => new Date(t).toISOString();
const IST = 330 * 60000;
export const istDate = (t = Date.now()) => new Date(new Date(t).getTime() + IST).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const newId = (p) => p + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
export const parse = (t, fallback) => { try { return t == null ? fallback : JSON.parse(t); } catch { return fallback; } };

export async function sha256(text) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// Next run after `from`, for 'daily HH:MM' or 'weekly day HH:MM' in India time.
export function nextRun(cadence, from = Date.now()) {
  const [every, a, b] = cadence.split(' ');
  const [h, m] = (every === 'weekly' ? b : a).split(':').map(Number);
  const local = new Date(from + IST);
  let t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - IST;
  while (t <= from || (every === 'weekly' && DAYS[new Date(t + IST).getUTCDay()] !== a)) t += 86400000;
  return nowIso(t);
}

// The monthly period a date falls in, counted from the start date. Month ends are kept inside
// the month: a plan started on the 31st runs from the 30th or 28th in shorter months.
export function periodStart(started, today, offset = 0) {
  const [y, m, d] = started.split('-').map(Number);
  const at = (n) => {
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
  };
  const [ty, tm] = today.split('-').map(Number);
  let n = Math.max(0, (ty - y) * 12 + (tm - m));
  if (n > 0 && at(n) > today) n--;
  return at(Math.max(0, n + offset));
}

export const all = async (db, sql, ...b) => (await db.prepare(sql).bind(...b).all()).results;
export const one = (db, sql, ...b) => db.prepare(sql).bind(...b).first();
export const stmt = (db, sql, ...b) => db.prepare(sql).bind(...b);

// The audit log can never be changed, so names, emails and messages must not enter it: a person who
// asks to be deleted has to be really gone. Stages, dates, amounts and ids are kept, words are not.
const PLAIN = /^(stage|status|kind|channel|tier|role|by|from|invoice|number|website_status|label)$|_(id|on|at|inr|score|months)$/;
const CODE = /^[\w.:/-]{1,60}$/;
const plainOnly = (d) => (typeof d === 'string' ? (CODE.test(d) ? d : 'text')
  : Object.fromEntries(Object.entries(d).map(([k, v]) => [k, PLAIN.test(k) || typeof v === 'number' || typeof v === 'boolean' || v == null ? v : 'text'])));
export const audit = (db, actor, action, entity = null, id = null, detail = null) =>
  stmt(db, 'INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (?,?,?,?,?)', actor, action, entity, id, detail == null ? null : typeof detail === 'string' ? plainOnly(detail) : JSON.stringify(plainOnly(detail)).slice(0, 2000));

export function insert(db, table, row, { ignore = false } = {}) {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  return db.prepare(`INSERT ${ignore ? 'OR IGNORE ' : ''}INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .bind(...keys.map((k) => (row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : typeof row[k] === 'boolean' ? Number(row[k]) : row[k])));
}

// Everything still waiting to go out for some deals is called off, with its place in the approval queue.
export function stopContact(db, where, id, t) {
  const at = nowIso(t), deals = `(SELECT id FROM deals WHERE ${where} = ?)`;
  return [
    ['approvals', stmt(db, `UPDATE approvals SET status = 'withdrawn', updated_at = ? WHERE status = 'pending' AND (ref_id IN (SELECT id FROM messages WHERE status IN ('draft','approved') AND deal_id IN ${deals}) OR ref_id IN (SELECT id FROM proposals WHERE status = 'draft' AND deal_id IN ${deals}))`, at, id, id)],
    ['messages', stmt(db, `UPDATE messages SET status = 'cancelled', updated_at = ? WHERE status IN ('draft','approved') AND deal_id IN ${deals}`, at, id)],
    ['proposals', stmt(db, `UPDATE proposals SET status = 'rejected', updated_at = ? WHERE status = 'draft' AND deal_id IN ${deals}`, at, id)]
  ];
}

export const inr = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-IN');
export const messageSnapshot = (m) => [m.channel, m.recipient, m.subject, m.body].join('\n');
export const proposalSnapshot = (p) => [p.title, p.monthly_inr, p.setup_inr, p.term_months, p.body].join('\n');

export function approvalFor(db, kind, table, id, title, snapshot) {
  return insert(db, 'approvals', { id: newId('ap'), kind, ref_table: table, ref_id: id, title, snapshot }, { ignore: true });
}
