// The records: one registry drives create, read, update, delete, search, import and export for
// every kind of record, so the checks are the same everywhere.

import { all, one, stmt, insert, audit, newId, nowIso, istDate, stopContact } from './lib.mjs';
import { isHttpUrl, isEmail, isDate, domainOf, plainName as plain } from './rules.mjs';
import { STAGES } from './schema.mjs';

const text = (max = 500, required = false) => ({ t: 'text', max, required });
const long = (max = 8000, required = false) => ({ t: 'long', max, required });
const pick = (options, required = false) => ({ t: 'pick', options, required });
const ref = (entity, required = false) => ({ t: 'ref', entity, required });
const date = (required = false) => ({ t: 'date', required });
const num = (min, max, required = false) => ({ t: 'num', min, max, required });

// write: which role may change it. owner = only the owner. none = changed only by its own action.
export const ENTITIES = {
  companies: { label: 'Companies', prefix: 'co', write: 'operator', search: ['name', 'website', 'industry', 'location'], fields: { name: text(200, true), website: { t: 'url' }, industry: text(), location: text(), size: text(), notes: long() } },
  contacts: { label: 'Contacts', prefix: 'ct', write: 'operator', search: ['name', 'role', 'email', 'phone'], fields: { company_id: ref('companies', true), name: text(200), role: text(200), email: { t: 'email' }, phone: text(40), linkedin: { t: 'url' }, source_url: { t: 'url' }, notes: long() } },
  deals: { label: 'Pipeline', prefix: 'dl', write: 'operator', search: ['title', 'problem', 'service'], fields: { company_id: ref('companies', true), contact_id: ref('contacts'), title: text(200, true), stage: pick(STAGES), problem: long(1000), evidence: long(1500), source_url: { t: 'url' }, decision_role: text(200), channel: text(400), fit_score: num(1, 5), pay_score: num(1, 5), reach_score: num(1, 5), service: text(200), value_prop: long(1000), monthly_value_inr: num(0, 1e8), acquisition_channel: pick(['outreach', 'website', 'referral', 'other']), follow_up_on: date(), lost_reason: text(300) } },
  proposals: { label: 'Proposals', prefix: 'pr', write: 'none', search: ['title'], fields: {} },
  customers: { label: 'Customers', prefix: 'cu', write: 'operator', noCreate: true, search: ['notes'], fields: { health: pick(['good', 'watch', 'at risk']), notes: long() } },
  services: { label: 'Services', prefix: 'sv', write: 'none', search: ['name'], fields: {} },
  subscriptions: { label: 'Subscriptions', prefix: 'su', write: 'none', search: [], fields: {} },
  invoices: { label: 'Invoices', prefix: 'iv', write: 'none', search: ['number'], fields: {} },
  payments: { label: 'Payments', prefix: 'pa', write: 'none', search: ['reference'], fields: {} },
  expenses: { label: 'Costs', prefix: 'ex', write: 'owner', search: ['description'], fields: { spent_on: date(true), category: pick(['tools', 'delivery', 'acquisition', 'operations'], true), description: text(300, true), amount_inr: num(1, 1e8, true), company_id: ref('companies') } },
  todos: { label: 'Tasks', prefix: 'td', write: 'operator', search: ['title'], fields: { title: text(300, true), company_id: ref('companies'), deal_id: ref('deals'), assignee: text(80), due_on: date(), status: pick(['open', 'done']), notes: long() } },
  interactions: { label: 'Interactions', prefix: 'in', write: 'operator', search: ['body'], fields: { company_id: ref('companies', true), deal_id: ref('deals'), kind: pick(['note', 'call', 'meeting'], true), body: long(8000, true) } },
  consents: { label: 'Consent records', prefix: 'cs', write: 'operator', noDelete: true, noEdit: true, search: ['basis'], fields: { company_id: ref('companies', true), channel: pick(['all', 'email', 'linkedin', 'whatsapp', 'phone'], true), status: pick(['opted_in', 'opted_out'], true), basis: text(500, true) } }
};
// Leads and prospects are the early and middle part of the one pipeline, not separate copies.
const VIEWS = { leads: 'deals', prospects: 'deals' };

export class UserError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

export function cleanRow(entity, body, { partial = false } = {}) {
  const def = ENTITIES[entity];
  const out = {};
  for (const k of Object.keys(body || {})) if (!def.fields[k]) throw new UserError(`"${k}" cannot be set here`);
  for (const [k, f] of Object.entries(def.fields)) {
    if (!(k in body)) { if (!partial && f.required) throw new UserError(`${k.replace(/_/g, ' ')} is required`); continue; }
    let v = body[k];
    if (typeof v === 'string') v = v.trim();
    if (v === '' || v === null || v === undefined) { if (f.required) throw new UserError(`${k.replace(/_/g, ' ')} is required`); out[k] = null; continue; }
    const name = k.replace(/_/g, ' ');
    if (f.t === 'num') { v = Number(v); if (!Number.isInteger(v) || v < f.min || v > f.max) throw new UserError(`${name} must be a whole number from ${f.min} to ${f.max}`); }
    else if (typeof v !== 'string') throw new UserError(`${name} must be text`);
    else if (f.max && v.length > f.max) throw new UserError(`${name} is too long`);
    if (f.t === 'url' && !isHttpUrl(v)) throw new UserError(`${name} must be a full web link starting with https://`);
    if (f.t === 'email' && !isEmail(v)) throw new UserError(`${name} is not a valid email`);
    if (f.t === 'date' && !isDate(v)) throw new UserError(`${name} must be a date`);
    if (f.t === 'pick' && !f.options.includes(v)) throw new UserError(`${name} must be one of: ${f.options.join(', ')}`);
    out[k] = v;
  }
  // Columns with a default must not be set to nothing.
  for (const k of ['stage', 'status', 'monthly_value_inr', 'acquisition_channel']) if (out[k] === null) delete out[k];
  return out;
}

// D1 takes patterns up to 50 bytes, and a cut may not land inside a letter or an escape.
export function like(q) {
  let out = '', bytes = 0;
  for (const c of String(q)) {
    const x = /[%_\\]/.test(c) ? '\\' + c : c;
    bytes += new TextEncoder().encode(x).length;
    if (bytes > 48) break;
    out += x;
  }
  return '%' + out + '%';
}

export async function listRows(db, entity, { q = '', stage = '', sort = '', limit = 200, offset = 0 } = {}) {
  const def = ENTITIES[VIEWS[entity] || entity];
  if (!def) throw new UserError('Unknown record type', 404);
  const where = [], bind = [];
  const joined = !['companies', 'services', 'subscriptions'].includes(entity);
  const pipeline = VIEWS[entity] || entity === 'deals';
  if (q && (def.search.length || joined)) {
    const cols = def.search.map((c) => `t.${c}`);
    if (joined) cols.push(pipeline && entity !== 'deals' ? 't.company' : 'c.name');
    if (pipeline) cols.push(entity === 'deals' ? 'c.industry' : 't.industry', entity === 'deals' ? 'c.location' : 't.location');
    where.push('(' + cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
    cols.forEach(() => bind.push(like(q)));
  }
  if (stage) { where.push(`t.${pipeline ? 'stage' : 'status'} = ?`); bind.push(stage); }
  const cols = await columns(db, entity);
  const [col, dir] = String(sort).split(':');
  const order = cols.includes(col) ? `t.${col} ${dir === 'asc' ? 'ASC' : 'DESC'}` : pipeline ? 't.rank_score DESC' : 't.created_at DESC';
  const extra = VIEWS[entity] ? '' : !joined ? '' : ', c.name AS company' + (entity === 'deals' ? ', c.website, c.industry, c.location, c.website_status' : '');
  const join = VIEWS[entity] || !joined ? '' : 'LEFT JOIN companies c ON c.id = t.company_id';
  const cond = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [rows, count] = await db.batch([
    db.prepare(`SELECT t.*${extra} FROM ${entity} t ${join} ${cond} ORDER BY ${order}, t.id LIMIT ? OFFSET ?`).bind(...bind, Math.min(Number(limit) || 200, 1000), Number(offset) || 0),
    db.prepare(`SELECT COUNT(*) n FROM ${entity} t ${join} ${cond}`).bind(...bind)
  ]);
  return { rows: rows.results, total: count.results[0].n };
}
const cache = {};
async function columns(db, entity) {
  if (!cache[entity]) cache[entity] = (await all(db, 'SELECT name FROM pragma_table_info(?)', entity)).map((r) => r.name);
  return cache[entity];
}

// These stages are reached by doing the thing, not by dragging a card.
const BY_ACTION = { Approved: 'approving the message', Contacted: 'marking a message as sent', 'Proposal Sent': 'marking the proposal as sent', Won: 'an accepted proposal and a recorded payment' };

// The audit log can never be changed, so names, emails and messages must not enter it: a person who
// asks to be deleted has to be really gone. Stages, dates, amounts and ids are kept, words are not.
const PLAIN = /^(stage|status|kind|channel|tier|website_status)$|_(id|on|at|inr|score)$/;
const noWords = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, PLAIN.test(k) || typeof v === 'number' || v == null ? v : 'text']));

export async function saveRow(db, actor, entity, id, body) {
  const def = ENTITIES[entity];
  if (!def || def.write === 'none') throw new UserError('This record changes only through its own action', 403);
  const row = cleanRow(entity, body, { partial: !!id });
  if (!Object.keys(row).length) throw new UserError('Nothing to save');
  for (const [k, f] of Object.entries(def.fields)) if (f.t === 'ref' && row[k] && !(await one(db, `SELECT 1 x FROM ${f.entity} WHERE id = ?`, row[k]))) throw new UserError(`That ${k.replace(/_id$/, '')} does not exist`);
  if (entity === 'companies' && 'website' in row) {
    row.domain = row.website ? domainOf(row.website) : null;
    const twin = row.domain && await one(db, 'SELECT id, name FROM companies WHERE domain = ? AND id <> ?', row.domain, id || '');
    if (twin) throw new UserError(`${twin.name} already uses this website`, 409);
  }
  if (!id) {
    if (def.noCreate) throw new UserError('This record is created by winning a deal', 403);
    if (row.stage && !['New', 'Researched', 'Qualified'].includes(row.stage)) throw new UserError('A new deal starts at New, Researched or Qualified');
    const nid = newId(def.prefix);
    const quiet = entity === 'consents' && row.status === 'opted_out' ? stopContact(db, 'company_id', row.company_id).map((x) => x[1]) : [];
    await db.batch([insert(db, entity, { id: nid, ...row }), ...quiet, audit(db, actor, 'created', entity, nid, noWords(row))]);
    return nid;
  }
  if (def.noEdit) throw new UserError('Consent records are kept as they were. Add a new one instead', 403);
  const old = await one(db, `SELECT * FROM ${entity} WHERE id = ?`, id);
  if (!old) throw new UserError('This record no longer exists', 404);
  if (entity === 'deals' && row.stage && row.stage !== old.stage) {
    if (BY_ACTION[row.stage]) throw new UserError(`A deal reaches "${row.stage}" by ${BY_ACTION[row.stage]}`);
    if (old.stage === 'Won') throw new UserError('A won deal stays won. Change the customer record instead');
  }
  if (entity === 'interactions' && !['note', 'call', 'meeting'].includes(old.kind)) throw new UserError('Sent messages and replies are kept as they were', 403);
  const lost = entity === 'deals' && row.stage === 'Lost' && old.stage !== 'Lost' ? stopContact(db, 'id', id).map((x) => x[1]) : [];
  const keys = Object.keys(row);
  const changed = Object.fromEntries(keys.filter((k) => row[k] !== old[k]).map((k) => [k, [old[k], row[k]]]));
  await db.batch([stmt(db, `UPDATE ${entity} SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => row[k]), nowIso(), id), ...lost, audit(db, actor, 'updated', entity, id, noWords(changed))]);
  return id;
}

export async function deleteRow(db, actor, entity, id) {
  const def = ENTITIES[entity];
  if (!def || def.write === 'none' || def.noDelete || def.noCreate) throw new UserError('This record is kept for the books and cannot be deleted', 403);
  const old = await one(db, `SELECT * FROM ${entity} WHERE id = ?`, id);
  if (!old) throw new UserError('This record no longer exists', 404);
  const s = [];
  if (entity === 'companies' || entity === 'deals') {
    const col = entity === 'companies' ? 'company_id' : 'deal_id';
    const kept = await one(db, `SELECT (SELECT COUNT(*) FROM messages WHERE ${col} = ?1 AND status = 'sent') + (SELECT COUNT(*) FROM proposals WHERE ${col} = ?1 AND status IN ('sent','accepted')) + ${entity === 'companies' ? "(SELECT COUNT(*) FROM payments WHERE company_id = ?1) + (SELECT COUNT(*) FROM consents WHERE company_id = ?1 AND status = 'opted_out')" : '0'} n`, id);
    if (kept.n) throw new UserError('This one has sent messages, proposals, payments or an opt-out, so it is kept. Mark the deal Lost instead', 409);
    s.push(stmt(db, `UPDATE approvals SET status = 'withdrawn' WHERE status = 'pending' AND ref_id IN (SELECT id FROM messages WHERE ${col} = ?1 UNION SELECT id FROM proposals WHERE ${col} = ?1)`, id));
    for (const x of ['messages', 'proposals', 'interactions', 'todos']) s.push(stmt(db, `DELETE FROM ${x} WHERE ${col} = ?`, id));
    if (entity === 'companies') for (const x of ['deals', 'contacts', 'consents']) s.push(stmt(db, `DELETE FROM ${x} WHERE company_id = ?`, id));
  }
  if (entity === 'contacts') s.push(stmt(db, 'UPDATE deals SET contact_id = NULL WHERE contact_id = ?', id));
  if (entity === 'interactions' && !['note', 'call', 'meeting'].includes(old.kind)) throw new UserError('Sent messages and replies are kept', 403);
  await db.batch([...s, stmt(db, `DELETE FROM ${entity} WHERE id = ?`, id), audit(db, actor, 'deleted', entity, id)]);
}

export async function customer360(db, id) {
  const q = (sql) => stmt(db, sql, id);
  const [c, contacts, deals, messages, interactions, proposals, invoices, payments, customer, subs, deliverables, docs, intake, consents, todos, history] = (await db.batch([
    q('SELECT * FROM companies WHERE id = ?'), q('SELECT * FROM contacts WHERE company_id = ?'), q('SELECT * FROM deals WHERE company_id = ? ORDER BY created_at DESC'),
    q('SELECT * FROM messages WHERE company_id = ? ORDER BY channel, step'), q('SELECT * FROM interactions WHERE company_id = ? ORDER BY at DESC'), q('SELECT * FROM proposals WHERE company_id = ? ORDER BY created_at DESC'),
    q("SELECT i.*, (SELECT coalesce(SUM(amount_inr),0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') paid_inr FROM invoices i WHERE company_id = ? ORDER BY issued_on DESC"), q('SELECT * FROM payments WHERE company_id = ? ORDER BY received_on DESC'),
    q('SELECT * FROM customers WHERE company_id = ?'), q('SELECT s.*, v.name service, v.tier FROM subscriptions s LEFT JOIN services v ON v.id = s.service_id WHERE s.customer_id IN (SELECT id FROM customers WHERE company_id = ?)'),
    q('SELECT * FROM deliverables WHERE customer_id IN (SELECT id FROM customers WHERE company_id = ?) ORDER BY period DESC, due_on'), q("SELECT * FROM documents WHERE ref_id IN (SELECT id FROM customers WHERE company_id = ?) ORDER BY created_at DESC"),
    q('SELECT * FROM intake WHERE customer_id IN (SELECT id FROM customers WHERE company_id = ?) ORDER BY id'), q('SELECT * FROM consents WHERE company_id = ? ORDER BY at DESC'), q('SELECT * FROM todos WHERE company_id = ? ORDER BY status DESC, due_on'),
    q('SELECT h.* FROM stage_history h JOIN deals d ON d.id = h.deal_id WHERE d.company_id = ? ORDER BY h.at DESC')
  ])).map((r) => r.results);
  if (!c.length) throw new UserError('This company is not in the records', 404);
  const paid = payments.filter((p) => p.status === 'confirmed').reduce((a, p) => a + p.amount_inr, 0);
  return { company: c[0], contacts, deals, messages, interactions, proposals, invoices, payments, customer: customer[0] || null, subscriptions: subs, deliverables, documents: docs, intake, consents, todos, history,
    totals: { paid, outstanding: invoices.filter((i) => i.status === 'issued').reduce((a, i) => a + Math.max(0, i.amount_inr - i.paid_inr), 0), mrr: subs.filter((s) => s.status === 'active' && s.renews_on > istDate()).reduce((a, s) => a + s.monthly_inr, 0) } };
}

// "Sharma Clinic" and "Sharma Clinic Pune" are worth a look, not proof.
const firstWords = (s) => { const w = (String(s || '').toLowerCase().match(/[a-z0-9]+/g) || []).filter((x) => !['the', 'dr', 'shri', 'sri', 'new'].includes(x)); return w.length > 1 && (w[0] + w[1]).length > 7 ? w[0] + ' ' + w[1] : null; };
export async function duplicates(db) {
  const rows = await all(db, 'SELECT c.id, c.name, c.website, c.domain, (SELECT group_concat(lower(email)) FROM contacts t WHERE t.company_id = c.id) emails, (SELECT group_concat(phone) FROM contacts t WHERE t.company_id = c.id) phones FROM companies c ORDER BY c.created_at LIMIT 2000');
  const seen = new Map(), pairs = [];
  for (const r of rows) {
    const keys = [];
    if (plain(r.name).length > 2) keys.push(['same name', 'n' + plain(r.name)]);
    if (firstWords(r.name)) keys.push(['similar name', 's' + firstWords(r.name)]);
    for (const e of (r.emails || '').split(',').filter(Boolean)) keys.push(['same email', 'e' + e]);
    for (const p of (r.phones || '').split(',').map((x) => x.replace(/\D/g, '').slice(-10)).filter((x) => x.length === 10)) keys.push(['same phone', 'p' + p]);
    for (const [why, k] of keys) {
      const first = seen.get(k);
      if (first && first.id !== r.id && !pairs.some((x) => x.keep.id === first.id && x.other.id === r.id)) pairs.push({ why, keep: { id: first.id, name: first.name, website: first.website }, other: { id: r.id, name: r.name, website: r.website } });
      if (!first) seen.set(k, r);
    }
  }
  return pairs;
}

export async function mergeCompanies(db, actor, keep, other) {
  if (!keep || !other || keep === other) throw new UserError('Pick two different companies');
  const [a, b] = await Promise.all([one(db, 'SELECT * FROM companies WHERE id = ?', keep), one(db, 'SELECT * FROM companies WHERE id = ?', other)]);
  if (!a || !b) throw new UserError('One of these companies no longer exists', 404);
  const k = await one(db, 'SELECT (SELECT COUNT(*) FROM payments WHERE company_id = ?1) + (SELECT COUNT(*) FROM customers WHERE company_id = ?1) n', other);
  if (k.n) throw new UserError(`${b.name} is a paying customer. Keep that one and merge the other into it`, 409);
  const domain = a.domain || b.domain;
  await db.batch([
    ...['contacts', 'deals', 'messages', 'interactions', 'todos', 'consents', 'proposals', 'invoices', 'expenses'].map((x) => stmt(db, `UPDATE ${x} SET company_id = ? WHERE company_id = ?`, keep, other)),
    stmt(db, 'DELETE FROM companies WHERE id = ?', other),
    stmt(db, 'UPDATE companies SET website = coalesce(website, ?), domain = ?, industry = coalesce(industry, ?), location = coalesce(location, ?), size = coalesce(size, ?), notes = trim(coalesce(notes, \'\') || char(10) || coalesce(?, \'\')), updated_at = ? WHERE id = ?', b.website, domain, b.industry, b.location, b.size, b.notes, nowIso(), keep),
    audit(db, actor, 'merged', 'companies', keep, { from: b.id })
  ]);
}

// Leads from a file. Rows with problems are reported, the good ones go in, known companies are skipped.
export async function importLeads(db, actor, rows) {
  if (!Array.isArray(rows) || !rows.length) throw new UserError('The file has no rows');
  if (rows.length > 300) throw new UserError('Import at most 300 rows at a time');
  const known = await all(db, 'SELECT name, domain FROM companies');
  const domains = new Set(known.map((r) => r.domain).filter(Boolean)), names = new Set(known.map((r) => plain(r.name)));
  const s = [], errors = [];
  let added = 0, skipped = 0;
  rows.forEach((r, i) => {
    try {
      const c = cleanRow('companies', Object.fromEntries(['name', 'website', 'industry', 'location', 'size', 'notes'].map((k) => [k, r[k] ?? (k === 'name' ? r.company : null) ?? null])));
      const t = cleanRow('contacts', { company_id: 'x', name: r.contact_name || null, role: r.role || null, email: r.email || null, phone: r.phone || null, linkedin: r.linkedin || null });
      const domain = c.website ? domainOf(c.website) : null;
      if ((domain && domains.has(domain)) || names.has(plain(c.name))) { skipped++; return; }
      if (domain) domains.add(domain);
      names.add(plain(c.name));
      const company_id = newId('co'), contact_id = newId('ct');
      s.push(insert(db, 'companies', { ...c, id: company_id, domain }), insert(db, 'contacts', { ...t, id: contact_id, company_id }), insert(db, 'deals', { id: newId('dl'), company_id, contact_id, title: c.name, stage: 'New', problem: r.problem ? String(r.problem).slice(0, 1000) : null, acquisition_channel: 'other' }));
      added++;
    } catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
  });
  if (s.length) await db.batch([...s, audit(db, actor, 'imported', 'companies', null, { added, skipped, errors: errors.length })]);
  return { added, skipped, errors: errors.slice(0, 20) };
}

export function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  // A leading apostrophe stops a spreadsheet from running a cell that looks like a formula.
  const cell = (v) => { let s = v == null ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}
