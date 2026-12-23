#!/usr/bin/env node
// How a Claude work session takes a task from the business queue and hands in the result. The
// session has no direct line to the database; it runs the SQL printed here with the Cloudflare
// connector's D1 tool on the database "virtual-company-business".
//
//   node scripts/business-work.mjs claim                      SQL that takes the next task
//   node scripts/business-work.mjs submit task.json work.json checks the work, then prints SQL
//   node scripts/business-work.mjs result <submission id>     SQL that shows if it was accepted
//   node scripts/business-work.mjs restore backup.json ...    SQL that fills a new, empty database (all parts of one day)
//
// task.json is the row "claim" returned. The engine checks everything again within 5 minutes;
// checking here first saves a wasted attempt.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CLAIM_SQL } from '../business/api.mjs';
import { BACKUP_TABLES } from '../business/edge.mjs';
import { MIGRATIONS } from '../business/schema.mjs';
import { checkWork } from '../business/rules.mjs';
import { newId } from '../business/lib.mjs';

const MAX_SQL = 90000; // D1 refuses a statement over 100 KB
export const quote = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

export function submitSql(task, payload) {
  const input = typeof task.input === 'string' ? JSON.parse(task.input) : task.input || {};
  const errors = checkWork(task.kind, payload, input.check || {});
  if (errors.length) return { errors };
  const id = newId('sb');
  const sql = `INSERT INTO submissions (id, task_id, agent, payload) VALUES (${[id, task.id, task.agent, JSON.stringify(payload)].map(quote).join(', ')})`;
  if (Buffer.byteLength(sql) > MAX_SQL) return { errors: [`the result is too large to hand in (${Buffer.byteLength(sql)} bytes, the limit is ${MAX_SQL})`] };
  return { id, sql };
}

// For a new database that HQ has already set up but that holds no records. The safety triggers
// refuse records that arrive already approved, sent or paid, so they are lifted for the restore
// and put back at the end. To undo a recent mistake in a live database, use D1 Time Travel instead.
export function restoreSql(backup) {
  const unknown = Object.keys(backup).filter((t) => !BACKUP_TABLES.includes(t));
  if (unknown.length) throw new Error('Not a business backup: ' + unknown.join(', '));
  // A later migration can replace a rule, so the last version of each name counts.
  const triggers = [...new Map(MIGRATIONS.flat().map((sql) => [(sql.match(/^CREATE TRIGGER (\w+)/) || [])[1], sql]).filter(([name]) => name))];
  const rows = BACKUP_TABLES.filter((t) => t !== 'meta').flatMap((t) => (backup[t] || []).map((raw) => {
    // Old sign-ins come back only as the record of who approved what. None of them can be used again.
    const row = t === 'sessions' ? { ...raw, revoked_at: raw.revoked_at || raw.created_at } : raw;
    const cols = Object.keys(row);
    if (cols.some((c) => !/^[a-z0-9_]+$/.test(c))) throw new Error('Not a business backup: bad column in ' + t);
    return `INSERT OR IGNORE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map((c) => quote(row[c])).join(', ')})`;
  }));
  return [...triggers.map(([name]) => `DROP TRIGGER IF EXISTS ${name}`), ...rows, ...triggers.map(([, sql]) => sql)];
}

const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
function main([cmd, a, b, ...more]) {
  if (cmd === 'claim') return console.log(CLAIM_SQL);
  if (cmd === 'result' && /^[\w-]+$/.test(a || '')) return console.log(`SELECT status, error FROM submissions WHERE id = '${a}'`);
  if (cmd === 'restore' && a) return console.log(restoreSql(Object.assign({}, ...[a, b, ...more].filter(Boolean).map(read))).join(';\n') + ';');
  if (cmd === 'submit' && a && b) {
    const out = submitSql(read(a), read(b));
    if (out.errors) { console.error('Fix these first:\n- ' + out.errors.join('\n- ')); process.exit(1); }
    console.error('Submission ' + out.id); return console.log(out.sql);
  }
  console.error('Usage: claim | submit task.json work.json | result <id> | restore backup.json ...'); process.exit(2);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
