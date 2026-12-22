// What the owner can do from HQ. Every one is checked here and again by the database rules.

import { all, one, stmt, insert, audit, newId, nowIso, istDate, addDays, approvalFor, messageSnapshot, sha256 } from './lib.mjs';
import { UserError, saveRow, deleteRow, mergeCompanies, importLeads } from './crm.mjs';
import { enqueue, startCycle, tick, taskId } from './engine.mjs';
import { checkMessage, isEmail, isHttpUrl, isDate } from './rules.mjs';

const need = async (db, table, id, what) => { const r = id && await one(db, `SELECT * FROM ${table} WHERE id = ?`, id); if (!r) throw new UserError(`${what} was not found`, 404); return r; };
const said = (v, min, msg) => { if (typeof v !== 'string' || v.trim().length < min) throw new UserError(msg); return v.trim().slice(0, 4000); };

async function decide(c, { ids, answer, note }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 80) throw new UserError('Pick what you are deciding');
  if (!['approved', 'rejected'].includes(answer)) throw new UserError('The answer is approve or reject');
  const { db, s, t } = c;
  const rows = await all(db, 'SELECT * FROM approvals WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
  if (rows.length !== new Set(ids).size || rows.some((r) => r.status !== 'pending')) throw new UserError('This was already decided or changed. Reload to see the latest', 409);
  const at = nowIso(t);
  const q = rows.map((r) => stmt(db, 'UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, note = ?, updated_at = ? WHERE id = ?', answer, at, s.id, note ? String(note).slice(0, 1000) : null, at, r.id));
  for (const r of rows) {
    if (['offers', 'messages', 'proposals'].includes(r.ref_table)) q.push(stmt(db, `UPDATE ${r.ref_table} SET status = ?, updated_at = ? WHERE id = ?`, answer, at, r.ref_id));
    if (r.ref_table === 'offers') {
      const o = await one(db, "SELECT o.*, (SELECT id FROM cycles WHERE offer_id = o.id ORDER BY rowid DESC LIMIT 1) cycle FROM offers o WHERE o.id = ?", r.ref_id);
      if (answer === 'approved') {
        q.push(stmt(db, "UPDATE services SET status = 'active' WHERE offer_id = ?", o.id), stmt(db, "UPDATE services SET status = 'retired' WHERE offer_id IN (SELECT id FROM offers WHERE opportunity_id = ? AND id <> ?)", o.opportunity_id, o.id), stmt(db, "UPDATE offers SET status = 'retired' WHERE opportunity_id = ? AND id <> ? AND status = 'approved'", o.opportunity_id, o.id));
      } else {
        // Your reason goes to the Offer Architect with the old version, and a new one comes back.
        q.push(...enqueue(db, { key: `${o.cycle}:create_offer:v${o.version + 1}`, kind: 'create_offer', cycle: o.cycle, input: { opportunity_id: o.opportunity_id, change_request: note || 'The owner rejected the last version without a note' }, title: 'Rewrite the offer with your changes' }));
      }
    }
    q.push(audit(db, s.actor, answer, r.ref_table, r.ref_id, r.title));
  }
  const msgs = rows.filter((r) => r.ref_table === 'messages').map((r) => r.ref_id);
  if (msgs.length && answer === 'approved') q.push(stmt(db, "UPDATE deals SET stage = 'Approved', updated_at = ? WHERE stage = 'Outreach Drafted' AND id IN (SELECT deal_id FROM messages WHERE step = 1 AND id IN (SELECT value FROM json_each(?)))", at, JSON.stringify(msgs)));
  await db.batch(q);
  return { decided: rows.length };
}

async function edit_message(c, { id, subject, body, recipient }) {
  const { db, s, t } = c;
  const m = await need(db, 'messages', id, 'The message');
  if (!['draft', 'approved', 'rejected'].includes(m.status)) throw new UserError('This message was already sent or cancelled', 409);
  const next = { ...m, subject: m.channel === 'email' ? said(subject ?? m.subject, 3, 'Add a subject') : '', body: said(body ?? m.body, 20, 'The message is too short'), recipient: said(recipient ?? m.recipient, 5, 'Add where it goes') };
  if (!isEmail(next.recipient) && !isHttpUrl(next.recipient)) throw new UserError('The address must be an email or a web link');
  const errs = checkMessage(next.body, { needsName: false });
  if (errs.length) throw new UserError('The message ' + errs.join(', and '));
  const co = await need(db, 'companies', m.company_id, 'The company');
  await db.batch([
    stmt(db, "UPDATE approvals SET status = 'withdrawn', updated_at = ? WHERE ref_table = 'messages' AND ref_id = ? AND status = 'pending'", nowIso(t), id),
    stmt(db, "UPDATE messages SET subject = ?, body = ?, recipient = ?, status = 'draft', updated_at = ? WHERE id = ?", next.subject, next.body, next.recipient, nowIso(t), id),
    approvalFor(db, 'message', 'messages', id, `${co.name}: ${m.channel === 'email' ? 'email' : 'LinkedIn'} ${m.step === 1 ? 'first message' : 'follow-up ' + (m.step - 1)}`, messageSnapshot(next)),
    audit(db, s.actor, 'edited', 'messages', id, { before: m.body, after: next.body })
  ]);
  return { id };
}

async function send_message(c, { id }) {
  const { db, s, t } = c;
  const m = await need(db, 'messages', id, 'The message');
  if (m.status === 'sent') return { id, already: true };
  if (m.status !== 'approved') throw new UserError('Approve this exact message first', 409);
  const offer = await one(db, 'SELECT o.status FROM deals d LEFT JOIN offers o ON o.id = d.offer_id WHERE d.id = ?', m.deal_id);
  if (offer && offer.status && offer.status !== 'approved') throw new UserError('Approve the offer and its prices before contacting anyone', 409);
  if (m.due_on && m.due_on > istDate(t)) throw new UserError(`This follow-up is due on ${m.due_on}`, 409);
  if (m.step > 1 && !(await one(db, "SELECT 1 x FROM messages WHERE deal_id = ? AND channel = ? AND step = ? AND status = 'sent'", m.deal_id, m.channel, m.step - 1))) throw new UserError('The message before this one has not been sent', 409);
  const at = nowIso(t), today = istDate(t);
  await db.batch([
    stmt(db, "UPDATE messages SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?", at, at, id),
    insert(db, 'interactions', { id: newId('in'), company_id: m.company_id, deal_id: m.deal_id, kind: m.channel === 'email' ? 'email_sent' : 'linkedin_sent', body: (m.subject ? m.subject + '\n\n' : '') + m.body, at }),
    stmt(db, "UPDATE deals SET stage = 'Contacted', follow_up_on = ?, updated_at = ? WHERE id = ? AND stage IN ('New','Researched','Qualified','Outreach Drafted','Approved')", addDays(today, 4), at, m.deal_id),
    ...(m.step === 1 && m.channel === 'email' ? [stmt(db, "UPDATE messages SET due_on = CASE step WHEN 2 THEN ? WHEN 3 THEN ? END WHERE deal_id = ? AND channel = 'email' AND step > 1 AND status IN ('draft','approved')", addDays(today, 4), addDays(today, 10), m.deal_id)] : []),
    audit(db, s.actor, 'sent', 'messages', id, m.recipient)
  ]);
  return { id };
}

async function record_reply(c, { deal_id, body }) {
  const { db, s, t } = c;
  const d = await need(db, 'deals', deal_id, 'The deal');
  const id = newId('in');
  await db.batch([
    insert(db, 'interactions', { id, company_id: d.company_id, deal_id, contact_id: d.contact_id, kind: 'reply', body: said(body, 2, 'Paste what they said'), at: nowIso(t) }),
    stmt(db, "UPDATE deals SET stage = 'Replied', updated_at = ? WHERE id = ? AND stage = 'Contacted'", nowIso(t), deal_id),
    ...enqueue(db, { key: 'reply:' + id, kind: 'classify_reply', input: { interaction_id: id } }), audit(db, s.actor, 'reply_recorded', 'deals', deal_id)
  ]);
  return { id };
}

async function choose_opportunity(c, { id }) {
  const { db, s } = c;
  const o = await need(db, 'opportunities', id, 'The opportunity');
  if (o.status === 'selected' && await one(db, "SELECT 1 x FROM cycles WHERE opportunity_id = ? AND status = 'active'", id)) throw new UserError('This opportunity is already the active one', 409);
  await db.batch([
    stmt(db, "UPDATE approvals SET status = 'withdrawn' WHERE status = 'pending' AND (ref_id IN (SELECT offer_id FROM cycles WHERE status = 'active') OR ref_id IN (SELECT m.id FROM messages m JOIN deals d ON d.id = m.deal_id JOIN cycles y ON y.id = d.cycle_id WHERE y.status = 'active' AND m.status IN ('draft','approved')))"),
    stmt(db, "UPDATE messages SET status = 'cancelled' WHERE status IN ('draft','approved') AND deal_id IN (SELECT d.id FROM deals d JOIN cycles y ON y.id = d.cycle_id WHERE y.status = 'active' AND d.stage IN ('Researched','Qualified','Outreach Drafted','Approved'))"),
    stmt(db, "UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE status IN ('pending','ready','running','failed') AND cycle_id IN (SELECT id FROM cycles WHERE status = 'active')", nowIso()),
    stmt(db, "UPDATE opportunities SET status = 'scored' WHERE status = 'selected'"), stmt(db, "UPDATE opportunities SET status = 'selected', updated_at = ? WHERE id = ?", nowIso(), id),
    stmt(db, "UPDATE cycles SET status = 'stopped' WHERE status = 'active'")
  ]);
  return { cycle: await startCycle(db, { opportunity: id, actor: s.actor }) };
}

async function proposal_sent(c, { id }) {
  const { db, s, t } = c;
  const p = await need(db, 'proposals', id, 'The proposal');
  if (p.status !== 'approved') throw new UserError('Approve this exact proposal first', 409);
  await db.batch([stmt(db, "UPDATE proposals SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?", nowIso(t), nowIso(t), id),
    stmt(db, "UPDATE deals SET stage = 'Proposal Sent', monthly_value_inr = ?, updated_at = ? WHERE id = ? AND stage NOT IN ('Won','Lost')", p.monthly_inr, nowIso(t), p.deal_id), audit(db, s.actor, 'sent', 'proposals', id)]);
  return { id };
}

async function proposal_answer(c, { id, answer, evidence }) {
  const { db, s, t } = c;
  const p = await need(db, 'proposals', id, 'The proposal');
  if (p.status !== 'sent') throw new UserError('Only a sent proposal can be answered', 409);
  const today = istDate(t);
  if (answer === 'declined') {
    await db.batch([stmt(db, "UPDATE proposals SET status = 'declined', updated_at = ? WHERE id = ?", nowIso(t), id), stmt(db, "UPDATE deals SET stage = 'Lost', lost_reason = ?, updated_at = ? WHERE id = ? AND stage <> 'Won'", (evidence || 'Declined the proposal').slice(0, 300), nowIso(t), p.deal_id), audit(db, s.actor, 'declined', 'proposals', id)]);
    return { id };
  }
  if (answer !== 'accepted') throw new UserError('The answer is accepted or declined');
  const total = p.monthly_inr + p.setup_inr;
  await db.batch([
    stmt(db, "UPDATE proposals SET status = 'accepted', accepted_at = ?, acceptance_evidence = ?, updated_at = ? WHERE id = ?", nowIso(t), said(evidence, 5, 'Say how the client accepted, for example "email on 3 Jan"'), nowIso(t), id),
    stmt(db, "UPDATE deals SET stage = 'Negotiation', updated_at = ? WHERE id = ? AND stage <> 'Won'", nowIso(t), p.deal_id),
    ...(total ? [insert(db, 'invoices', { id: newId('iv'), company_id: p.company_id, proposal_id: id, number: `INV-${today.replace(/-/g, '')}-${id.slice(-5).toUpperCase()}`, period: today, amount_inr: total, status: 'issued', issued_on: today, due_on: addDays(today, 7) })] : []),
    audit(db, s.actor, 'accepted', 'proposals', id, evidence)
  ]);
  return { id };
}

async function record_payment(c, { invoice_id, amount_inr, reference, method, received_on }) {
  const { db, s, t } = c;
  const i = await need(db, 'invoices', invoice_id, 'The invoice');
  if (i.status !== 'issued') throw new UserError('This invoice is not open', 409);
  const amount = Number(amount_inr);
  if (!Number.isInteger(amount) || amount < 1) throw new UserError('The amount must be a whole number of rupees');
  const left = i.amount_inr - (await one(db, "SELECT coalesce(SUM(amount_inr),0) n FROM payments WHERE invoice_id = ? AND status = 'confirmed'", i.id)).n;
  if (amount > left) throw new UserError(`Only Rs ${left} is left to pay on this invoice`);
  const day = received_on || istDate(t);
  if (!isDate(day) || day > istDate(t)) throw new UserError('The payment date must be today or earlier');
  const refText = said(reference, 4, 'Add the bank or UPI reference so the payment can be checked');
  if (await one(db, 'SELECT 1 x FROM payments WHERE reference = ?', refText)) throw new UserError('A payment with this reference is already recorded', 409);
  const deal = await one(db, "SELECT deal_id FROM proposals WHERE company_id = ? AND status = 'accepted' ORDER BY accepted_at DESC LIMIT 1", i.company_id);
  const open = deal && await one(db, "SELECT id FROM deals WHERE id = ? AND stage <> 'Won'", deal.deal_id);
  const id = newId('pa');
  const wins = open && amount === left; // the first invoice is paid in full
  await db.batch([
    insert(db, 'payments', { id, invoice_id: i.id, company_id: i.company_id, amount_inr: amount, method: method ? String(method).slice(0, 60) : null, reference: refText, received_on: day }),
    ...(wins ? [stmt(db, "UPDATE deals SET stage = 'Won', won_at = ?, updated_at = ? WHERE id = ?", nowIso(t), nowIso(t), open.id), ...enqueue(db, { key: 'onboard:' + open.id, kind: 'onboard_customer', input: { deal_id: open.id } })] : []),
    audit(db, s.actor, 'payment_recorded', 'payments', id, { invoice: i.number, amount })
  ]);
  return { id, won: !!wins };
}

async function finish_intake(c, { customer_id, answers, permission_note }) {
  const { db, s, t } = c;
  const cu = await need(db, 'customers', customer_id, 'The client');
  const rows = await all(db, 'SELECT * FROM intake WHERE customer_id = ?', customer_id);
  const note = said(permission_note, 5, 'Note how the client agreed to share this');
  const q = [];
  for (const r of rows) { const a = answers && answers[r.id]; if (typeof a === 'string' && a.trim()) { r.answer = a.trim().slice(0, 4000); q.push(stmt(db, 'UPDATE intake SET answer = ?, permission_note = ?, updated_at = ? WHERE id = ?', r.answer, note, nowIso(t), r.id)); } }
  const left = rows.filter((r) => !r.answer).length;
  if (!q.length) throw new UserError('Fill in at least one answer');
  if (!left && cu.status === 'onboarding') q.push(stmt(db, "UPDATE customers SET status = 'active', updated_at = ? WHERE id = ?", nowIso(t), customer_id), ...enqueue(db, { key: 'plan:' + customer_id, kind: 'plan_month', input: { customer_id }, title: 'Plan the first month' }));
  await db.batch([...q, audit(db, s.actor, 'intake_saved', 'customers', customer_id, { left })]);
  return { left };
}

async function mark_delivered(c, { id, evidence }) {
  const { db, s, t } = c;
  const d = await need(db, 'deliverables', id, 'The deliverable');
  if (d.status !== 'in_review') throw new UserError('It must be finished and pass the quality check first', 409);
  const proof = said(evidence, 5, 'Say how it reached the client, for example "emailed on 4 Jan"');
  await db.batch([stmt(db, "UPDATE deliverables SET status = 'delivered', delivered_at = ?, evidence = evidence || char(10) || ?, updated_at = ? WHERE id = ?", nowIso(t), 'Handed over: ' + proof, nowIso(t), id), audit(db, s.actor, 'delivered', 'deliverables', id, proof)]);
  return { id };
}

async function return_work(c, { id, note }) {
  const { db, s, t } = c;
  const d = await need(db, 'deliverables', id, 'The deliverable');
  if (d.status !== 'in_review') throw new UserError('Only work in review can go back', 409);
  const n = (await one(db, "SELECT COUNT(*) n FROM tasks WHERE json_extract(input, '$.deliverable_id') = ?", id)).n + 1;
  await db.batch([stmt(db, "UPDATE deliverables SET status = 'planned', qa_status = NULL, qa_notes = ?, updated_at = ? WHERE id = ?", said(note, 5, 'Say what to change'), nowIso(t), id),
    ...enqueue(db, { key: `deliver:${id}:v${n}`, kind: 'deliver_work', input: { deliverable_id: id, change_request: note }, title: 'Redo: ' + d.title }), audit(db, s.actor, 'returned', 'deliverables', id, note)]);
  return { id };
}

async function cancel_subscription(c, { id }) {
  const { db, s, t } = c;
  const x = await need(db, 'subscriptions', id, 'The subscription');
  if (x.status === 'cancelled') throw new UserError('It is already cancelled', 409);
  const day = istDate(t);
  await db.batch([
    stmt(db, "UPDATE subscriptions SET status = 'cancelled', cancelled_on = ?, updated_at = ? WHERE id = ?", day, nowIso(t), id),
    stmt(db, "UPDATE customers SET status = 'churned', churned_on = ?, updated_at = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE customer_id = ? AND status = 'active')", day, nowIso(t), x.customer_id, x.customer_id),
    stmt(db, "UPDATE tasks SET status = 'cancelled' WHERE kind = 'deliver_work' AND status IN ('pending','ready') AND json_extract(input, '$.deliverable_id') IN (SELECT id FROM deliverables WHERE subscription_id = ? AND status = 'planned')", id), audit(db, s.actor, 'cancelled', 'subscriptions', id)
  ]);
  return { id };
}

async function reverse_payment(c, { id }) {
  const { db, s, t } = c;
  const p = await need(db, 'payments', id, 'The payment');
  await db.batch([stmt(db, "UPDATE payments SET status = 'reversed', updated_at = ? WHERE id = ?", nowIso(t), id), audit(db, s.actor, 'payment_reversed', 'payments', id, p.reference)]);
  return { id };
}

async function retry_task(c, { id }) {
  const { db, s, t } = c;
  const r = await need(db, 'tasks', id, 'The task');
  if (r.status !== 'failed' && !r.escalated_at) throw new UserError('Only a failed or stuck task can be retried', 409);
  await db.batch([stmt(db, "UPDATE tasks SET status = CASE WHEN status = 'failed' THEN 'ready' ELSE status END, attempts = 0, error = NULL, escalated_at = NULL, run_after = NULL, ready_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?", nowIso(t), nowIso(t), id), audit(db, s.actor, 'retried', 'tasks', id)]);
  return { id };
}

async function insight(c, { id, answer }) {
  const { db, s, t } = c;
  if (!['accepted', 'dismissed'].includes(answer)) throw new UserError('Accept or dismiss it');
  const i = await need(db, 'insights', id, 'The suggestion');
  const agent = { message: 'outreach-writer', segment: 'prospect-researcher', channel: 'prospect-researcher', stop: 'prospect-researcher', offer: 'offer-architect', price: 'offer-architect', cross_sell: 'offer-architect', new_niche: 'market-scout' }[i.kind] || 'market-scout';
  await db.batch([stmt(db, 'UPDATE insights SET status = ?, updated_at = ? WHERE id = ?', answer, nowIso(t), id),
    // What you accept is what the agent remembers next time.
    ...(answer === 'accepted' ? [stmt(db, 'INSERT INTO agent_memory (agent, key, value) VALUES (?,?,?) ON CONFLICT (agent, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', agent, 'learned:' + i.kind, `${i.title}. ${i.detail}`)] : []), audit(db, s.actor, answer, 'insights', id, i.title)]);
  return { id };
}

async function new_key(c, { label, role }) {
  if (!['owner', 'operator', 'viewer', 'agent'].includes(role)) throw new UserError('Pick a role');
  const key = 'hq_' + Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, '0')).join('');
  const id = newId('ak');
  await c.db.batch([insert(c.db, 'access_keys', { id, label: said(label, 2, 'Name this link, for example "My phone"').slice(0, 80), role, key_hash: await sha256(key), single_use: role === 'agent' ? 0 : 1 }), audit(c.db, c.s.actor, 'access_created', 'access_keys', id, { label, role })]);
  return { id, key, role };
}
async function revoke_key(c, { id }) {
  await need(c.db, 'access_keys', id, 'The access');
  if (id === c.s.key_id) throw new UserError('This is the device you are using. Sign out instead', 409);
  const at = nowIso(c.t);
  await c.db.batch([stmt(c.db, 'UPDATE access_keys SET revoked_at = ? WHERE id = ?', at, id), stmt(c.db, 'UPDATE sessions SET revoked_at = ? WHERE key_id = ?', at, id), audit(c.db, c.s.actor, 'access_revoked', 'access_keys', id)]);
  return { id };
}

async function schedule(c, { id, enabled }) {
  await need(c.db, 'schedules', id, 'The schedule');
  await c.db.batch([stmt(c.db, 'UPDATE schedules SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id), audit(c.db, c.s.actor, enabled ? 'schedule_on' : 'schedule_off', 'schedules', id)]);
  return { id };
}
async function run_schedule(c, { id }) {
  const x = await need(c.db, 'schedules', id, 'The schedule');
  const key = `${x.kind}:now:${nowIso(c.t).slice(0, 16)}`;
  await c.db.batch([...enqueue(c.db, { key, kind: x.kind }), audit(c.db, c.s.actor, 'run_now', 'schedules', id)]);
  return { task: taskId(key) };
}

const OPERATOR = {
  save: async (c, { entity, id, row }) => { if (entity === 'expenses' && c.s.role !== 'owner') throw new UserError('Only the owner can record costs', 403); return { id: await saveRow(c.db, c.s.actor, entity, id, row) }; },
  record_reply, finish_intake, return_work,
  import_leads: (c, { rows }) => importLeads(c.db, c.s.actor, rows)
};
const OWNER = {
  decide, edit_message, send_message, choose_opportunity, proposal_sent, proposal_answer, record_payment, reverse_payment, mark_delivered, cancel_subscription, retry_task, insight, new_key, revoke_key, schedule, run_schedule,
  remove: async (c, { entity, id }) => { await deleteRow(c.db, c.s.actor, entity, id); return { id }; },
  merge: async (c, { keep, other }) => { await mergeCompanies(c.db, c.s.actor, keep, other); return { id: keep }; },
  tick: (c) => tick(c.env, c.t)
};

export async function act(name, ctx, body) {
  const f = Object.hasOwn(OWNER, name) ? OWNER[name] : Object.hasOwn(OPERATOR, name) ? OPERATOR[name] : null;
  if (!f) throw new UserError('Unknown action', 404);
  if (ctx.s.role === 'viewer' || (ctx.s.role !== 'owner' && Object.hasOwn(OWNER, name))) throw new UserError('Your access does not allow this', 403);
  return f(ctx, body && typeof body === 'object' ? body : {});
}
