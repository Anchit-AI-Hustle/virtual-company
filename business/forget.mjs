// Deleting a person means every copy goes, not only the record: reports, task notes, handed-in work
// and approvals also quote people. Copies are found by record id first, because a name can be edited
// later, and by name, email and phone for text that carries no id.

import { all, stmt, parse } from './lib.mjs';

const GONE = '[deleted]';

export function scrub(v, ids, words) {
  const bad = (x) => typeof x === 'string' && (ids.has(x) || words.some((w) => w.test(x)));
  // A list entry about the person goes whole, so nothing said about them stays behind.
  const about = (x) => bad(x) || (x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).some(bad));
  if (Array.isArray(v)) return v.filter((x) => !about(x)).map((x) => scrub(x, ids, words));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !ids.has(k)).map(([k, x]) => [k, scrub(x, ids, words)]));
  return bad(v) ? GONE : v;
}

export async function forgetCopies(db, col, id) {
  const ids = new Set([id]);
  // Companies merged into this one: their old id is still in older reports.
  if (col === 'company_id') for (const x of ids) for (const r of await all(db, "SELECT json_extract(detail, '$.from') old FROM audit_log WHERE action = 'merged' AND entity_id = ?", x)) if (r.old) ids.add(r.old);
  const names = [];
  for (const table of ['messages', 'proposals', 'interactions', 'todos', 'deals', 'contacts']) {
    const key = table === 'deals' && col === 'deal_id' ? 'id' : col;
    if (table === 'contacts' && col === 'deal_id') continue;
    for (const r of await all(db, `SELECT * FROM ${table} WHERE ${key} = ?`, id)) { ids.add(r.id); if (table === 'contacts') names.push(r.name, r.email, r.phone); if (table === 'deals') names.push(r.title, r.problem); }
  }
  const refs = JSON.stringify([...ids]);
  if (col === 'company_id') names.push(...(await all(db, 'SELECT name FROM companies WHERE id = ?', id)).map((r) => r.name));
  const terms = [...new Set(names.filter(Boolean).map((x) => x.trim()).filter((x) => x.length > 3))];
  const words = terms.map((x) => new RegExp(`(?<![\\p{L}\\p{N}])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu'));
  const find = JSON.stringify([...ids, ...terms.map((x) => JSON.stringify(x).slice(1, -1))]);
  const has = (cols) => `EXISTS (SELECT 1 FROM json_each(?) j WHERE ${cols.map((c) => `instr(lower(coalesce(${c}, '')), lower(j.value))`).join(' OR ')})`;

  const tasks = await all(db, `SELECT id, idem_key, title, status, input, output, error FROM tasks WHERE ${has(['idem_key', 'title', 'input', 'output', 'error'])}`, find);
  for (const x of tasks) if ([...ids].some((i) => x.idem_key.includes(i))) ids.add(x.id);
  const out = [stmt(db, 'DELETE FROM approvals WHERE ref_id IN (SELECT value FROM json_each(?))', refs)];
  const clean = (text) => (text == null ? null : JSON.stringify(scrub(parse(text, GONE), ids, words)));
  for (const x of tasks) {
    const only = ids.has(x.id); // a task about this person alone
    const dead = only && ['pending', 'ready', 'running', 'failed'].includes(x.status);
    out.push(stmt(db, 'UPDATE tasks SET title = ?, input = ?, output = ?, error = ?, status = ? WHERE id = ?', only ? 'Work for a deleted record' : scrub(x.title, ids, words), only ? '{}' : clean(x.input), only ? null : clean(x.output), x.error && !only ? 'The details were deleted' : null, dead ? 'cancelled' : x.status, x.id));
    out.push(stmt(db, 'UPDATE task_runs SET detail = NULL WHERE task_id = ?', x.id));
  }
  for (const x of await all(db, `SELECT id, payload FROM submissions WHERE ${has(['payload', 'error'])}`, find)) out.push(stmt(db, 'UPDATE submissions SET payload = ?, error = CASE WHEN error IS NULL THEN NULL ELSE ? END WHERE id = ?', clean(x.payload), 'The details were deleted', x.id));
  for (const x of await all(db, `SELECT id, body FROM reports WHERE ${has(['body'])} OR ${has(['body'])}`, find, JSON.stringify(tasks.map((k) => k.id)))) out.push(stmt(db, 'UPDATE reports SET body = ? WHERE id = ?', clean(x.body), x.id));
  return out;
}
