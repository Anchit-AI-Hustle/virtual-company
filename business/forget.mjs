// Deleting a person means every copy goes, not only the record: reports, task notes, handed-in work
// and approvals also quote people. Copies are found by record id. Text that carries no id is matched
// only by an email, a phone or a full name: a single common word would wipe other people's records.
// Work still open for someone else is changed by id alone, so it can always be finished.

import { all, stmt, parse } from './lib.mjs';

const GONE = '[deleted]';

// Entries that carry the person's id go whole. Elsewhere only the matching words are blanked.
export function scrub(v, ids, words = []) {
  const about = (x) => (typeof x === 'string' ? ids.has(x) : x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).some((y) => typeof y === 'string' && ids.has(y)));
  if (Array.isArray(v)) return v.filter((x) => !about(x)).map((x) => scrub(x, ids, words));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !ids.has(k)).map(([k, x]) => [k, scrub(x, ids, words)]));
  if (typeof v !== 'string') return v;
  return ids.has(v) ? GONE : words.reduce((t, w) => t.replace(w, GONE), v);
}

const word = (x) => new RegExp(`(?<![\\p{L}\\p{N}])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu');

export async function forgetCopies(db, col, id) {
  const ids = new Set([id]);
  // Companies merged into this one: their old id is still in older reports.
  if (col === 'company_id') for (const x of ids) for (const r of await all(db, "SELECT json_extract(detail, '$.from') old FROM audit_log WHERE action = 'merged' AND entity_id = ?", x)) if (r.old) ids.add(r.old);
  const names = [];
  for (const table of ['messages', 'proposals', 'interactions', 'todos', 'deals', 'contacts']) {
    const key = table === 'deals' && col === 'deal_id' ? 'id' : col;
    if (table === 'contacts' && col === 'deal_id') continue;
    for (const r of await all(db, `SELECT * FROM ${table} WHERE ${key} = ?`, id)) { ids.add(r.id); if (table === 'contacts') names.push(r.name, r.email, r.phone); }
  }
  if (col === 'company_id') names.push(...(await all(db, 'SELECT name FROM companies WHERE id = ?', id)).map((r) => r.name));
  const said = [...new Set(names.filter(Boolean).map((x) => x.trim()))];
  const terms = said.filter((x) => x.length > 5 && /[\s.@\d]/.test(x)), words = terms.map(word);
  // The owner's own note about a rejected message may use a first name.
  const inNotes = [...words, ...said.flatMap((x) => x.split(/\s+/)).filter((x) => x.length > 2).map(word)];
  const find = JSON.stringify([...ids, ...terms.map((x) => JSON.stringify(x).slice(1, -1))]);
  const has = (cols) => `EXISTS (SELECT 1 FROM json_each(?) j WHERE ${cols.map((c) => `instr(lower(coalesce(${c}, '')), lower(j.value))`).join(' OR ')})`;

  const tasks = await all(db, `SELECT id, idem_key, title, status, input, output, error FROM tasks WHERE ${has(['idem_key', 'title', 'input', 'output', 'error'])}`, find);
  const out = [
    stmt(db, 'DELETE FROM approvals WHERE ref_id IN (SELECT value FROM json_each(?))', JSON.stringify([...ids])),
    // Reminders about this person that were not linked to the record.
    stmt(db, `DELETE FROM todos WHERE deal_id IN (SELECT value FROM json_each(?)) OR (company_id IS NULL AND ${has(['title', 'notes'])})`, JSON.stringify([...ids]), JSON.stringify(terms))
  ];
  const clean = (text, w = words) => (text == null ? null : JSON.stringify(scrub(parse(text, GONE), ids, w)));
  for (const x of tasks) {
    const input = parse(x.input, {}), deals = Array.isArray(input.deal_ids) ? input.deal_ids : [];
    const only = [...ids].some((i) => x.idem_key.includes(i)) || (deals.length > 0 && deals.every((d) => ids.has(d)));
    if (only) ids.add(x.id);
    const open = ['pending', 'ready', 'running', 'failed'].includes(x.status);
    const kept = scrub(input, ids, open ? [] : words);
    if (typeof kept.change_request === 'string') kept.change_request = scrub(input.change_request, ids, inNotes);
    out.push(stmt(db, 'UPDATE tasks SET title = ?, input = ?, output = ?, error = ?, status = ? WHERE id = ?', only ? 'Work for a deleted record' : scrub(x.title, ids, words), only ? '{}' : JSON.stringify(kept), only ? null : clean(x.output), x.error && !only ? 'The details were deleted' : null, only && open ? 'cancelled' : x.status, x.id));
    out.push(stmt(db, 'UPDATE task_runs SET detail = NULL WHERE task_id = ?', x.id));
  }
  for (const x of await all(db, `SELECT id, payload, status FROM submissions WHERE ${has(['payload', 'error'])}`, find)) out.push(stmt(db, 'UPDATE submissions SET payload = ?, error = CASE WHEN error IS NULL THEN NULL ELSE ? END WHERE id = ?', clean(x.payload, x.status === 'new' ? [] : words), 'The details were deleted', x.id));
  for (const x of await all(db, `SELECT id, body FROM reports WHERE ${has(['body'])} OR ${has(['body'])}`, find, JSON.stringify(tasks.map((k) => k.id)))) out.push(stmt(db, 'UPDATE reports SET body = ? WHERE id = ?', clean(x.body), x.id));
  return out;
}
