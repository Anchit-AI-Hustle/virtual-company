// The orchestrator. One tick, every five minutes on Cloudflare's scheduler, with no Mac or browser:
//   1. check and apply work agents handed in     2. put back work whose worker went quiet
//   3. start scheduled jobs that are due         4. release tasks whose inputs are done
//   5. run a few rule-based jobs                 6. escalate anything stuck
// All state lives in the database, so a restart or a new deploy carries on where it stopped.
// Free plan limits shape this: few queries per tick (a batch counts as one) and small steps.

import { KINDS, SCHEDULES, AGENTS } from './agents.mjs';
import { checkWork, plainName } from './rules.mjs';
import { all, one, stmt, insert, audit, nowIso, nextRun, istDate, parse } from './lib.mjs';
import { applyWork } from './apply.mjs';
import { runEdge } from './edge.mjs';
import { importEnquiries } from './enquiries.mjs';

const EDGE_PER_TICK = 3;
const STUCK_HOURS = 26; // the Claude session is hourly; a full day without pickup means it is down
const BACKOFF_MIN = [5, 30, 120];

export const taskId = (idem) => 't_' + idem.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 90);

// Adding the same job twice is harmless: the key decides the id, and a known id is ignored.
export function enqueue(db, { key, kind, cycle = null, input = {}, deps = [], title, agent, executor }) {
  const def = KINDS[kind] || {};
  const id = taskId(key);
  return [
    insert(db, 'tasks', { id, idem_key: key, cycle_id: cycle, kind, agent: agent || def.agent, executor: executor || def.executor, title: title || def.title, input }, { ignore: true }),
    ...deps.map((d) => insert(db, 'task_deps', { task_id: id, depends_on: d }, { ignore: true }))
  ];
}

const ownerTask = (kind, title) => ({ kind, title, agent: 'orchestrator', executor: 'owner' });

// The prospecting half of the chain. Runs once per batch of 15.
export function batchTasks(db, cycle, n, after = []) {
  const k = (kind) => `${cycle}:b${n}:${kind}`;
  return [
    ...enqueue(db, { key: k('research_prospects'), kind: 'research_prospects', cycle, input: { batch: n }, deps: after }),
    ...enqueue(db, { key: k('qualify_prospects'), kind: 'qualify_prospects', cycle, input: { batch: n }, deps: [taskId(k('research_prospects'))] }),
    ...enqueue(db, { key: k('draft_outreach'), kind: 'draft_outreach', cycle, input: { batch: n }, deps: [taskId(k('qualify_prospects'))] }),
    ...enqueue(db, { key: k('approve_messages'), cycle, input: { batch: n }, deps: [taskId(k('draft_outreach'))], ...ownerTask('approve_messages', 'Approve the messages') }),
    ...enqueue(db, { key: k('send_messages'), cycle, input: { batch: n }, deps: [taskId(k('approve_messages'))], ...ownerTask('send_messages', 'Send the approved messages') })
  ];
}

// The whole chain from discovery to sending. Later stages (reply, proposal, onboarding, delivery,
// money) start from real events: a reply, an acceptance, a payment.
export async function startCycle(db, { opportunity = null, actor = 'orchestrator' } = {}) {
  const n = (await one(db, 'SELECT COUNT(*) n FROM cycles')).n + 1;
  const cycle = 'cycle-' + n;
  const k = (kind) => `${cycle}:${kind}`;
  const s = [insert(db, 'cycles', { id: cycle, name: 'Cycle ' + n, opportunity_id: opportunity })];
  if (opportunity) s.push(...enqueue(db, { key: k('create_offer'), kind: 'create_offer', cycle, input: { opportunity_id: opportunity } }));
  else {
    s.push(...enqueue(db, { key: k('discover_opportunities'), kind: 'discover_opportunities', cycle }));
    s.push(...enqueue(db, { key: k('select_opportunity'), kind: 'select_opportunity', cycle, deps: [taskId(k('discover_opportunities'))] }));
    s.push(...enqueue(db, { key: k('create_offer'), kind: 'create_offer', cycle, deps: [taskId(k('select_opportunity'))] }));
  }
  const offer = taskId(k('create_offer'));
  s.push(...enqueue(db, { key: k('approve_offer'), cycle, deps: [offer], ...ownerTask('approve_offer', 'Approve the offer and prices') }));
  // Research and drafting carry on while the offer waits for its yes. Nothing can be sent before it.
  s.push(...batchTasks(db, cycle, 1, [offer]));
  s.push(audit(db, actor, 'cycle_started', 'cycles', cycle, opportunity));
  await db.batch(s);
  return cycle;
}

// What a check needs from the records. Used for the brief and again when the work comes in.
export async function workContext(db, task) {
  const input = parse(task.input, {});
  if (task.kind === 'discover_opportunities') return { slugs: (await all(db, 'SELECT slug FROM opportunities')).map((r) => r.slug) };
  if (task.kind === 'research_prospects') {
    const rows = await all(db, "SELECT name, domain, (SELECT status FROM consents c WHERE c.company_id = companies.id ORDER BY at DESC LIMIT 1) consent FROM companies");
    return { names: rows.map((r) => plainName(r.name)), domains: rows.map((r) => r.domain).filter(Boolean), optedOut: rows.filter((r) => r.consent === 'opted_out').map((r) => r.domain) };
  }
  if (task.kind === 'draft_outreach') {
    const rows = await all(db, "SELECT d.id, d.problem, d.evidence, d.source_url, d.decision_role, d.service, c.name company, c.website, c.industry, c.location, p.name contact, p.email FROM deals d JOIN companies c ON c.id = d.company_id LEFT JOIN contacts p ON p.id = d.contact_id WHERE d.id IN (SELECT value FROM json_each(?))", JSON.stringify(input.deal_ids || []));
    return { deals: Object.fromEntries(rows.map((r) => [r.id, r])), wanted: rows.map((r) => r.id) };
  }
  return {};
}

async function brief(db, task) {
  const input = parse(task.input, {});
  const ctx = await workContext(db, task);
  const out = { ...input, check: ctx, instructions: AGENTS[task.agent].instructions };
  out.memory = Object.fromEntries((await all(db, 'SELECT key, value FROM agent_memory WHERE agent = ?', task.agent)).map((r) => [r.key, r.value]));
  if (['create_offer', 'research_prospects', 'draft_outreach'].includes(task.kind)) {
    const row = await one(db, 'SELECT o.* FROM opportunities o JOIN cycles c ON c.opportunity_id = o.id WHERE c.id = ?', task.cycle_id);
    if (!row) throw new Error('No opportunity is selected for this cycle');
    out.opportunity = { id: row.id, name: row.name, summary: row.summary, buyer: row.buyer, evidence: parse(row.evidence, []), competitors: parse(row.competitors, []), price_low_inr: row.price_low_inr, price_high_inr: row.price_high_inr };
    const offer = await one(db, "SELECT f.* FROM offers f WHERE f.opportunity_id = ? AND f.status <> 'retired' ORDER BY f.version DESC LIMIT 1", row.id);
    if (offer) {
      const c = parse(offer.content, {});
      out.offer = task.kind === 'create_offer' ? c : { name: c.name, one_liner: c.one_liner, ideal_customer: c.ideal_customer, buyers: c.buyers, problem: c.problem, tiers: c.tiers };
    }
  }
  if (task.kind === 'draft_outreach' && input.change_request) out.rejected = await all(db, "SELECT deal_id, channel, step, subject, body FROM messages WHERE status = 'rejected' AND deal_id IN (SELECT value FROM json_each(?))", JSON.stringify(input.deal_ids || []));
  if (task.kind === 'discover_opportunities') out.hints = (await all(db, "SELECT title, detail FROM insights WHERE status = 'accepted' ORDER BY updated_at DESC LIMIT 10"));
  if (task.kind === 'deliver_work') out.work = await one(db, "SELECT v.*, c.name company, c.website, (SELECT json_group_array(json_object('q', question, 'a', answer)) FROM intake i WHERE i.customer_id = v.customer_id) intake FROM deliverables v JOIN customers u ON u.id = v.customer_id JOIN companies c ON c.id = u.company_id WHERE v.id = ?", input.deliverable_id);
  return out;
}

// A failed try goes back in the queue after a pause; the last one stops and is raised to the owner.
export function failTask(db, task, error, t = Date.now()) {
  const last = task.attempts >= task.max_attempts;
  const wait = BACKOFF_MIN[Math.min(Math.max(task.attempts - 1, 0), BACKOFF_MIN.length - 1)];
  return stmt(db, "UPDATE tasks SET status = ?, error = ?, run_after = ?, lease_until = NULL, updated_at = ?, finished_at = ?, escalated_at = CASE WHEN ? THEN coalesce(escalated_at, ?) ELSE escalated_at END WHERE id = ? AND status = 'running'",
    last ? 'failed' : 'ready', String(error).slice(0, 2000), last ? null : nowIso(t + wait * 60000), nowIso(t), last ? nowIso(t) : null, last ? 1 : 0, nowIso(t), task.id);
}

const doneTask = (db, id, output, t) =>
  stmt(db, "UPDATE tasks SET status = 'done', output = ?, error = NULL, lease_until = NULL, finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", JSON.stringify(output || {}).slice(0, 20000), nowIso(t), nowIso(t), id);

// An agent may write only the tables its job lists.
function permitted(kind, writes) {
  for (const w of writes) if (!KINDS[kind].writes.includes(w.table)) throw new Error(`${KINDS[kind].agent} may not write to ${w.table}`);
  return writes.map((w) => w.stmt);
}

export async function ingest(db, t = Date.now(), limit = 2) {
  const subs = await all(db, "SELECT * FROM submissions WHERE status = 'new' ORDER BY created_at LIMIT ?", limit);
  const out = [];
  for (const s of subs) {
    const task = await one(db, 'SELECT * FROM tasks WHERE id = ?', s.task_id);
    const refuse = async (msg, retry) => {
      const st = [stmt(db, "UPDATE submissions SET status = 'rejected', error = ? WHERE id = ?", msg.slice(0, 2000), s.id), audit(db, s.agent, 'work_rejected', 'tasks', s.task_id)];
      // Messages written for someone who was deleted meanwhile are not kept either.
      const late = parse(s.payload, null);
      if (late && Array.isArray(late.drafts)) {
        const known = new Set((await all(db, 'SELECT id FROM deals WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(late.drafts.map((d) => d && d.deal_id)))).map((r) => r.id));
        if (late.drafts.some((d) => !d || !known.has(d.deal_id))) st.push(stmt(db, 'UPDATE submissions SET payload = ? WHERE id = ?', JSON.stringify({ ...late, drafts: late.drafts.filter((d) => d && known.has(d.deal_id)) }), s.id));
      }
      if (retry) st.push(failTask(db, task, 'Result did not pass the checks: ' + msg, t));
      await db.batch(st);
      out.push({ task: s.task_id, ok: false, error: msg });
    };
    if (!task) { await refuse('no such task'); continue; }
    if (task.agent !== s.agent || !KINDS[task.kind] || KINDS[task.kind].executor !== 'claude') { await refuse(`${s.agent} may not do ${task.kind}`); continue; }
    if (task.status !== 'running') { await refuse(`the task is ${task.status}, claim it first`); continue; }
    const payload = parse(s.payload, null);
    if (!payload) { await refuse('the result is not valid JSON', true); continue; }
    const errs = checkWork(task.kind, payload, await workContext(db, task));
    if (errs.length) { await refuse(errs.slice(0, 12).join('; '), true); continue; }
    try {
      const { writes, output } = await applyWork(db, task, payload, t);
      // One transaction: the records, the finished task and the log land together or not at all.
      await db.batch([
        ...permitted(task.kind, writes), doneTask(db, task.id, output, t),
        stmt(db, "UPDATE submissions SET status = 'applied' WHERE id = ?", s.id), audit(db, s.agent, 'work_applied', 'tasks', task.id, output)
      ]);
      out.push({ task: task.id, ok: true });
    } catch (e) { await refuse(e.message, true); }
  }
  return out;
}

export async function runOneEdge(env, task, t = Date.now()) {
  const db = env.DB;
  const got = await one(db, "UPDATE tasks SET status = 'running', attempts = attempts + 1, started_at = ?, lease_until = ?, error = NULL, updated_at = ? WHERE id = ? AND status = 'ready' RETURNING *", nowIso(t), nowIso(t + 10 * 60000), nowIso(t), task.id);
  if (!got) return null; // another run took it
  try {
    const { writes = [], after = [], output, again } = await runEdge(env, got, t);
    const st = [...permitted(got.kind, writes), ...after];
    if (again) st.push(stmt(db, "UPDATE tasks SET status = 'ready', attempts = 0, error = NULL, lease_until = NULL, run_after = ? WHERE id = ?", again === true ? null : nowIso(t + again * 60000), got.id));
    else st.push(doneTask(db, got.id, output, t), audit(db, got.agent, 'work_applied', 'tasks', got.id, output));
    await db.batch(st);
    return { task: got.id, ok: true };
  } catch (e) {
    await db.batch([failTask(db, got, e.message, t), audit(db, got.agent, 'work_failed', 'tasks', got.id)]);
    return { task: got.id, ok: false, error: e.message };
  }
}

export async function tick(env, t = Date.now()) {
  const db = env.DB;
  const at = nowIso(t);
  const out = { at, ingested: [], ran: [], started: 0 };

  // 0. Enquiries people left on the company's own sites.
  try { out.enquiries = await importEnquiries(env, t); } catch (e) { console.error('enquiries', e.message); }

  // 1. Work handed in, before the time check so a result that just made it still counts.
  out.ingested = await ingest(db, t);

  // 2. Work whose worker went quiet.
  const late = await all(db, "SELECT * FROM tasks WHERE status = 'running' AND lease_until < ? LIMIT 10", at);
  if (late.length) await db.batch(late.map((x) => failTask(db, x, 'Ran out of time without a result', t)));

  // 3. Schedules. The date in the key means one run a day even if two ticks overlap.
  if (!(await one(db, "SELECT v FROM meta WHERE k = 'schedules'"))) {
    await db.batch([...SCHEDULES.map(([kind, cadence]) => insert(db, 'schedules', { id: kind, kind, agent: KINDS[kind].agent, executor: KINDS[kind].executor, title: KINDS[kind].title, cadence, next_at: kind === 'replenish' ? at : nextRun(cadence, t) }, { ignore: true })),
      stmt(db, "INSERT OR IGNORE INTO meta (k, v) VALUES ('schedules', '1')")]);
  }
  const due = await all(db, 'SELECT * FROM schedules WHERE enabled = 1 AND next_at <= ?', at);
  if (due.length) {
    await db.batch(due.flatMap((s) => [...enqueue(db, { key: `${s.kind}:${istDate(t)}`, kind: s.kind }), stmt(db, 'UPDATE schedules SET last_at = ?, next_at = ? WHERE id = ?', at, nextRun(s.cadence, t), s.id)]));
    out.started = due.length;
  }

  // 4. Owner steps finish when nothing is left for the owner in them; then release what is unblocked.
  await db.batch([
    stmt(db, `UPDATE tasks SET status = 'done', finished_at = ?1, updated_at = ?1 WHERE executor = 'owner' AND status = 'ready' AND (
      (kind = 'approve_offer' AND EXISTS (SELECT 1 FROM cycles c JOIN offers o ON o.id = c.offer_id WHERE c.id = tasks.cycle_id AND o.status = 'approved'))
      OR (kind = 'approve_messages' AND NOT EXISTS (SELECT 1 FROM messages m JOIN deals d ON d.id = m.deal_id WHERE d.cycle_id = tasks.cycle_id AND d.batch = json_extract(tasks.input, '$.batch') AND m.status = 'draft' AND m.step = 1))
      OR (kind = 'send_messages' AND NOT EXISTS (SELECT 1 FROM messages m JOIN deals d ON d.id = m.deal_id WHERE d.cycle_id = tasks.cycle_id AND d.batch = json_extract(tasks.input, '$.batch') AND m.status IN ('draft','approved') AND m.step = 1 AND NOT EXISTS (SELECT 1 FROM messages z WHERE z.deal_id = d.id AND z.status = 'sent'))))`, at),
    stmt(db, `UPDATE tasks SET status = 'ready', ready_at = ?1, updated_at = ?1 WHERE status = 'pending' AND executor <> 'claude' AND NOT EXISTS (SELECT 1 FROM task_deps x JOIN tasks p ON p.id = x.depends_on WHERE x.task_id = tasks.id AND p.status <> 'done')`, at)
  ]);
  const open = await all(db, "SELECT * FROM tasks WHERE status = 'pending' AND executor = 'claude' AND NOT EXISTS (SELECT 1 FROM task_deps x JOIN tasks p ON p.id = x.depends_on WHERE x.task_id = tasks.id AND p.status <> 'done') ORDER BY created_at LIMIT 2");
  for (const x of open) {
    try {
      const b = await brief(db, x);
      await stmt(db, "UPDATE tasks SET status = 'ready', ready_at = ?, input = ?, updated_at = ? WHERE id = ? AND status = 'pending'", at, JSON.stringify(b), at, x.id).run();
    } catch (e) {
      await stmt(db, 'UPDATE tasks SET error = ?, escalated_at = coalesce(escalated_at, ?) WHERE id = ?', e.message, at, x.id).run();
    }
  }

  // 5. Rule-based jobs, a few at a time to stay inside the free plan.
  for (const x of await all(db, "SELECT id FROM tasks WHERE status = 'ready' AND executor = 'edge' AND (run_after IS NULL OR run_after <= ?) ORDER BY created_at LIMIT ?", at, EDGE_PER_TICK)) {
    const r = await runOneEdge(env, x, t);
    if (r) out.ran.push(r);
  }

  // 6. Stuck work, and the heartbeat HQ shows.
  await db.batch([
    stmt(db, "UPDATE tasks SET escalated_at = ?1, error = coalesce(error, 'No Claude session has picked this up') WHERE executor = 'claude' AND status = 'ready' AND escalated_at IS NULL AND ready_at < ?2", at, nowIso(t - STUCK_HOURS * 3600000)),
    stmt(db, "UPDATE cycles SET status = 'done', updated_at = ?1 WHERE status = 'active' AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.cycle_id = cycles.id AND x.status NOT IN ('done','cancelled')) AND EXISTS (SELECT 1 FROM cycles n WHERE n.rowid > cycles.rowid)", at),
    stmt(db, "INSERT INTO meta (k, v) VALUES ('last_tick', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", at)
  ]);
  return out;
}
