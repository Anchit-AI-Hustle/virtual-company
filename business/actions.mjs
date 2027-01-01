// What the owner can do from HQ. Every one is checked here and again by the database rules.

import { alertsOn, alertsOff, alertsTest } from './push.mjs';
import { all, one, stmt, insert, audit, newId, nowIso, istDate, addDays, approvalFor, messageSnapshot, sha256, parse, periodStart } from './lib.mjs';
import { UserError, saveRow, deleteRow, mergeCompanies, importLeads } from './crm.mjs';
import { enqueue, startCycle, tick, taskId } from './engine.mjs';
import { pageText } from './page.mjs';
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
  // A decided approval can never be changed, and a note on several messages may name one person. It
  // goes with the rewrite instead, where it can still be deleted.
  const q = rows.map((r) => stmt(db, 'UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, note = ?, updated_at = ? WHERE id = ?', answer, at, s.id, note && r.ref_table !== 'messages' ? String(note).slice(0, 1000) : null, at, r.id));
  for (const r of rows) {
    if (['offers', 'messages', 'proposals'].includes(r.ref_table)) q.push(stmt(db, `UPDATE ${r.ref_table} SET status = ?, updated_at = ? WHERE id = ?`, answer, at, r.ref_id));
    if (r.ref_table === 'offers') {
      const o = await one(db, "SELECT o.*, (SELECT id FROM cycles WHERE offer_id = o.id ORDER BY rowid DESC LIMIT 1) cycle FROM offers o WHERE o.id = ?", r.ref_id);
      if (answer === 'approved') {
        q.push(stmt(db, "UPDATE services SET status = 'active' WHERE offer_id = ?", o.id), stmt(db, "UPDATE services SET status = 'retired' WHERE offer_id IN (SELECT id FROM offers WHERE opportunity_id = ? AND id <> ?)", o.opportunity_id, o.id), stmt(db, "UPDATE offers SET status = 'retired' WHERE opportunity_id = ? AND id <> ? AND status = 'approved'", o.opportunity_id, o.id));
        // Open deals move to the version the owner approved, whichever one they were found under.
        q.push(stmt(db, "UPDATE deals SET offer_id = ?1, monthly_value_inr = CASE WHEN stage IN ('Proposal Sent','Negotiation') THEN monthly_value_inr ELSE coalesce((SELECT monthly_price_inr FROM services WHERE offer_id = ?1 AND tier = 'standard'), monthly_value_inr) END WHERE stage NOT IN ('Won','Lost') AND offer_id IN (SELECT id FROM offers WHERE opportunity_id = ?2)", o.id, o.opportunity_id));
        q.push(stmt(db, "UPDATE approvals SET status = 'withdrawn', updated_at = ? WHERE status = 'pending' AND ref_table = 'pages' AND ref_id IN (SELECT id FROM offers WHERE opportunity_id = ?)", at, o.opportunity_id));
        q.push(approvalFor(db, 'public_content', 'pages', o.id, `Put the page for ${o.name} online`, pageText(parse(o.content, {}))));
      } else {
        // Your reason goes to the Offer Architect with the old version, and a new one comes back.
        q.push(...enqueue(db, { key: `${o.cycle}:create_offer:v${o.version + 1}`, kind: 'create_offer', cycle: o.cycle, input: { opportunity_id: o.opportunity_id, change_request: note || 'The owner rejected the last version without a note' }, title: 'Rewrite the offer with your changes' }));
      }
    }
    if (r.ref_table === 'proposals' && answer === 'rejected') q.push(stmt(db, "INSERT INTO todos (id, title, company_id, deal_id, due_on, notes) SELECT ?, 'Prepare another proposal with a different plan, price or term, or mark the deal Lost', company_id, deal_id, ?, ? FROM proposals WHERE id = ?", newId('td'), istDate(t), note || null, r.ref_id));
    if (r.ref_table === 'requests' && answer === 'approved') q.push(insert(db, 'todos', { id: newId('td'), title: `Approved: ${r.title}`.slice(0, 300), notes: r.snapshot, due_on: istDate(t) }));
    q.push(audit(db, s.actor, answer, r.ref_table, r.ref_id, r.kind));
  }
  const msgs = rows.filter((r) => r.ref_table === 'messages').map((r) => r.ref_id);
  if (msgs.length && answer === 'approved') q.push(stmt(db, "UPDATE deals SET stage = 'Approved', updated_at = ? WHERE stage = 'Outreach Drafted' AND id IN (SELECT deal_id FROM messages WHERE step = 1 AND id IN (SELECT value FROM json_each(?)))", at, JSON.stringify(msgs)));
  if (msgs.length && answer === 'rejected') {
    const mine = JSON.stringify(msgs);
    // With a reason the writer tries again. Without one, a business with nothing left to send is let go.
    if (note) {
      const deals = await all(db, "SELECT DISTINCT d.id, coalesce((SELECT id FROM cycles WHERE id = d.cycle_id AND opportunity_id IS NOT NULL), (SELECT id FROM cycles WHERE status = 'active' ORDER BY rowid DESC LIMIT 1)) cycle FROM deals d JOIN messages m ON m.deal_id = d.id WHERE m.id IN (SELECT value FROM json_each(?))", mine);
      for (const cycle of new Set(deals.map((d) => d.cycle))) {
        const some = deals.filter((d) => d.cycle === cycle).map((d) => d.id);
        for (let i = 0; i < some.length; i += 20) q.push(...enqueue(db, { key: `redraft:${rows[0].id}:${cycle}:${i}`, kind: 'draft_outreach', cycle, input: { deal_ids: some.slice(i, i + 20), change_request: String(note).slice(0, 1000) }, title: 'Rewrite the messages you turned down' }));
      }
    } else q.push(stmt(db, "UPDATE deals SET stage = 'Lost', lost_reason = 'You turned down every message', updated_at = ? WHERE stage IN ('Qualified','Outreach Drafted','Approved') AND id IN (SELECT deal_id FROM messages WHERE id IN (SELECT value FROM json_each(?))) AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.deal_id = deals.id AND m.status IN ('draft','approved','sent'))", at, mine));
  }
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
    audit(db, s.actor, 'edited', 'messages', id)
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
  if (m.step > 1 && !m.due_on) throw new UserError('This follow-up has no date yet. It gets one when the first message on this channel is sent', 409);
  if (m.due_on && m.due_on > istDate(t)) throw new UserError(`This follow-up is due on ${m.due_on}`, 409);
  if (m.step > 1 && !(await one(db, "SELECT 1 x FROM messages WHERE deal_id = ? AND channel = ? AND step = ? AND status = 'sent'", m.deal_id, m.channel, m.step - 1))) throw new UserError('The message before this one has not been sent', 409);
  const at = nowIso(t), today = istDate(t);
  await db.batch([
    stmt(db, "UPDATE messages SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?", at, at, id),
    insert(db, 'interactions', { id: newId('in'), company_id: m.company_id, deal_id: m.deal_id, kind: m.channel === 'email' ? 'email_sent' : 'linkedin_sent', body: (m.subject ? m.subject + '\n\n' : '') + m.body, at }),
    stmt(db, "UPDATE deals SET stage = 'Contacted', follow_up_on = ?, updated_at = ? WHERE id = ? AND stage IN ('New','Researched','Qualified','Outreach Drafted','Approved')", addDays(today, 4), at, m.deal_id),
    // One line of follow-ups per business: by email if an email went out, otherwise on LinkedIn.
    ...(m.step === 1 && m.channel === 'linkedin' ? [stmt(db, "UPDATE messages SET due_on = ? WHERE deal_id = ? AND channel = 'linkedin' AND step = 2 AND status IN ('draft','approved') AND NOT EXISTS (SELECT 1 FROM messages e WHERE e.deal_id = messages.deal_id AND e.channel = 'email' AND e.status = 'sent')", addDays(today, 4), m.deal_id)] : []),
    ...(m.step === 1 && m.channel === 'email' ? [stmt(db, "UPDATE messages SET due_on = NULL WHERE deal_id = ? AND channel = 'linkedin' AND step = 2 AND status IN ('draft','approved')", m.deal_id), stmt(db, "UPDATE messages SET due_on = CASE step WHEN 2 THEN ? WHEN 3 THEN ? END WHERE deal_id = ? AND channel = 'email' AND step > 1 AND status IN ('draft','approved')", addDays(today, 4), addDays(today, 10), m.deal_id)] : []),
    audit(db, s.actor, 'sent', 'messages', id, m.channel)
  ]);
  return { id };
}

async function record_reply(c, { deal_id, body }) {
  const { db, s, t } = c;
  const d = await need(db, 'deals', deal_id, 'The deal');
  const id = newId('in');
  await db.batch([
    insert(db, 'interactions', { id, company_id: d.company_id, deal_id, contact_id: d.contact_id, kind: 'reply', body: said(body, 2, 'Paste what they said'), at: nowIso(t) }),
    stmt(db, "UPDATE deals SET stage = 'Replied', updated_at = ? WHERE id = ? AND stage IN ('New','Researched','Qualified','Outreach Drafted','Approved','Contacted')", nowIso(t), deal_id),
    ...enqueue(db, { key: 'reply:' + id, kind: 'classify_reply', input: { interaction_id: id } }), audit(db, s.actor, 'reply_recorded', 'deals', deal_id)
  ]);
  return { id };
}

async function choose_opportunity(c, { id }) {
  const { db, s } = c;
  const o = await need(db, 'opportunities', id, 'The opportunity');
  if (o.status === 'selected' && await one(db, "SELECT 1 x FROM cycles c WHERE opportunity_id = ? AND status = 'active' AND (offer_id IS NOT NULL OR EXISTS (SELECT 1 FROM tasks k WHERE k.cycle_id = c.id AND k.kind = 'create_offer' AND k.status IN ('pending','ready','running')))", id)) throw new UserError('This opportunity is already the active one', 409);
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
  await mayContact(db, p.company_id);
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
  // Only the invoice of an accepted proposal can win a deal or start a plan, and only paid in full.
  const deal = i.proposal_id && amount === left && await one(db, "SELECT d.id, d.stage, p.id proposal, (SELECT id FROM subscriptions WHERE proposal_id = p.id) sub, (SELECT customer_id FROM subscriptions WHERE proposal_id = p.id) customer FROM proposals p JOIN deals d ON d.id = p.deal_id WHERE p.id = ? AND p.status = 'accepted'", i.proposal_id);
  const wins = deal && deal.stage !== 'Won';
  const id = newId('pa');
  await db.batch([
    insert(db, 'payments', { id, invoice_id: i.id, company_id: i.company_id, amount_inr: amount, method: method ? String(method).slice(0, 60) : null, reference: refText, received_on: day }),
    ...(wins ? [stmt(db, "UPDATE deals SET stage = 'Won', won_at = ?, updated_at = ? WHERE id = ?", nowIso(t), nowIso(t), deal.id)] : []),
    ...(deal && !deal.sub ? enqueue(db, { key: 'onboard:' + deal.proposal, kind: 'onboard_customer', input: { deal_id: deal.id, proposal_id: deal.proposal } }) : []),
    // Paid again after a reversed payment: the plan that was held goes on.
    ...(deal && deal.sub ? resumePlan(db, deal.sub, deal.customer, t) : []),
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

const resumePlan = (db, sub, customer, t) => [
  stmt(db, "UPDATE subscriptions SET status = 'active', updated_at = ? WHERE id = ? AND status = 'paused'", nowIso(t), sub),
  stmt(db, "UPDATE customers SET status = CASE WHEN EXISTS (SELECT 1 FROM intake WHERE customer_id = ?1 AND answer IS NULL) THEN 'onboarding' ELSE 'active' END, updated_at = ?2 WHERE id = ?1 AND status = 'paused'", customer, nowIso(t))
];
const pausePlan = (db, sub, customer, t) => [stmt(db, "UPDATE subscriptions SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'active'", nowIso(t), sub), stmt(db, "UPDATE customers SET status = 'paused', updated_at = ? WHERE id = ? AND status <> 'churned'", nowIso(t), customer)];

async function pause_plan(c, { id, resume }) {
  const { db, s, t } = c;
  const x = await need(db, 'subscriptions', id, 'The plan');
  if (x.status !== (resume ? 'paused' : 'active')) throw new UserError(resume ? 'Only a paused plan can go on' : 'Only an active plan can be paused', 409);
  await db.batch([...(resume ? resumePlan : pausePlan)(db, id, x.customer_id, t), audit(db, s.actor, resume ? 'resumed' : 'paused', 'subscriptions', id)]);
  return { id };
}

// The same plan and price for another term. A different plan or price goes through a new proposal.
async function renew_plan(c, { id, term_months, evidence }) {
  const { db, s, t } = c;
  const x = await need(db, 'subscriptions', id, 'The plan');
  if (x.status !== 'active') throw new UserError('Only an active plan can be renewed', 409);
  const term = whole(term_months, 1, 24, 'The term'), proof = said(evidence, 5, 'Say how the client agreed, for example "email on 3 Jan"');
  const now = periodStart(x.started_on, istDate(t));
  const until = periodStart(x.started_on, x.renews_on > now ? x.renews_on : now, term);
  await db.batch([stmt(db, 'UPDATE subscriptions SET renews_on = ?, updated_at = ? WHERE id = ?', until, nowIso(t), id),
    stmt(db, "UPDATE todos SET status = 'done', updated_at = ? WHERE status = 'open' AND id LIKE 'td_renew_' || substr(?, 1, 30) || '%'", nowIso(t), id), audit(db, s.actor, 'renewed', 'subscriptions', id, { until, proof })]);
  return { id, until };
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
  if (p.status === 'reversed') throw new UserError('This payment is already reversed', 409);
  // If this was what won the client, the deal is not won any more and the plan is held.
  const won = await one(db, "SELECT d.id, b.id sub, b.customer_id customer FROM invoices i JOIN proposals r ON r.id = i.proposal_id JOIN deals d ON d.id = r.deal_id LEFT JOIN subscriptions b ON b.proposal_id = r.id WHERE i.id = ? AND NOT EXISTS (SELECT 1 FROM payments y JOIN invoices j ON j.id = y.invoice_id WHERE j.proposal_id = r.id AND y.status = 'confirmed' AND y.id <> ?)", p.invoice_id, id);
  await db.batch([stmt(db, "UPDATE payments SET status = 'reversed', updated_at = ? WHERE id = ?", nowIso(t), id),
    ...(won ? [stmt(db, "UPDATE deals SET stage = 'Negotiation', won_at = NULL, updated_at = ? WHERE id = ? AND stage = 'Won' AND NOT EXISTS (SELECT 1 FROM payments y JOIN invoices j ON j.id = y.invoice_id JOIN proposals r ON r.id = j.proposal_id WHERE r.deal_id = deals.id AND y.status = 'confirmed')", nowIso(t), won.id), ...(won.sub ? pausePlan(db, won.sub, won.customer, t) : [])] : []), audit(db, s.actor, 'payment_reversed', 'payments', id, p.reference)]);
  return { id };
}

async function void_invoice(c, { id, reason, new_amount_inr }) {
  const { db, s, t } = c;
  const i = await need(db, 'invoices', id, 'The invoice');
  if (i.status !== 'issued') throw new UserError('Only an open invoice can be cancelled', 409);
  if (await one(db, "SELECT 1 x FROM payments WHERE invoice_id = ? AND status = 'confirmed'", id)) throw new UserError('Money was received on this invoice. Mark the payment as reversed first', 409);
  const why = said(reason, 5, 'Say why it is cancelled');
  const again = new_amount_inr === undefined || new_amount_inr === '' || new_amount_inr === null ? null : whole(new_amount_inr, 1, 1e8, 'The new amount');
  const today = istDate(t), nid = newId('iv');
  await db.batch([stmt(db, "UPDATE invoices SET status = 'void', updated_at = ? WHERE id = ?", nowIso(t), id),
    ...(again ? [insert(db, 'invoices', { id: nid, company_id: i.company_id, proposal_id: i.proposal_id, subscription_id: i.subscription_id, number: `${i.number.replace(/-R\w+$/, '')}-R${nid.slice(-4).toUpperCase()}`, period: i.period, amount_inr: again, status: 'issued', issued_on: today, due_on: addDays(today, 7) })] : []),
    audit(db, s.actor, 'invoice_cancelled', 'invoices', id, { number: i.number, why, again })]);
  return { id: again ? nid : id };
}

const whole = (v, min, max, name) => { const n = Number(v); if (v === '' || v === null || !Number.isInteger(n) || n < min || n > max) throw new UserError(`${name} must be a whole number from ${min} to ${max}`); return n; };

async function create_proposal(c, { deal_id, tier, term_months, monthly_inr, setup_inr }) {
  const { db, s } = c;
  const d = await need(db, 'deals', deal_id, 'The deal');
  if (d.stage === 'Lost') throw new UserError('This deal is Lost. Move it back into the pipeline first', 409);
  if (!['starter', 'standard', 'premium'].includes(tier)) throw new UserError('Pick a plan');
  const input = { deal_id, tier, term_months: whole(term_months || 3, 1, 24, 'The term') };
  if (monthly_inr) input.monthly_inr = whole(monthly_inr, 1, 1e7, 'The monthly price');
  if (setup_inr !== undefined && setup_inr !== '') input.setup_inr = whole(setup_inr, 0, 1e7, 'The setup fee');
  await mayContact(db, d.company_id);
  if (await one(db, "SELECT 1 x FROM proposals WHERE deal_id = ? AND status IN ('draft','approved','sent')", deal_id)) throw new UserError('This deal already has an open proposal. Decide it, or record the answer to it, first', 409);
  if (!(await one(db, "SELECT 1 x FROM offers WHERE status = 'approved'"))) throw new UserError('Approve an offer and its prices first', 409);
  const n = (await one(db, "SELECT COUNT(*) n FROM tasks WHERE kind = 'draft_proposal' AND json_extract(input, '$.deal_id') = ?", deal_id)).n + 1;
  const key = `proposal:${deal_id}:v${n}`;
  await db.batch([stmt(db, "UPDATE tasks SET status = 'cancelled' WHERE kind = 'draft_proposal' AND status IN ('pending','ready','failed') AND json_extract(input, '$.deal_id') = ?", deal_id), ...enqueue(db, { key, kind: 'draft_proposal', input }), audit(db, s.actor, 'proposal_asked', 'deals', deal_id, input)]);
  return { task: taskId(key) };
}

async function mayContact(db, company) {
  const x = await one(db, "SELECT status FROM consents WHERE company_id = ? AND channel IN ('all','email') ORDER BY at DESC, rowid DESC LIMIT 1", company);
  if (x && x.status === 'opted_out') throw new UserError('This company asked not to be contacted', 409);
}

// Leads added by hand or from a file get the same written messages as researched ones.
async function draft_messages(c, { deal_id }) {
  const { db, s, t } = c;
  const d = await need(db, 'deals', deal_id, 'The deal');
  if (!['New', 'Researched', 'Qualified'].includes(d.stage)) throw new UserError('Messages were already written for this deal, or it has moved on', 409);
  if (!d.problem || d.problem.trim().length < 20) throw new UserError('Add the problem you found first, so the message can be specific', 409);
  await mayContact(db, d.company_id);
  const y = await one(db, "SELECT id, offer_id FROM cycles WHERE status = 'active' AND opportunity_id IS NOT NULL ORDER BY rowid DESC LIMIT 1");
  if (!y || !y.offer_id) throw new UserError('There is no offer yet to write about', 409);
  await db.batch([stmt(db, "UPDATE deals SET stage = 'Qualified', offer_id = coalesce(offer_id, ?), updated_at = ? WHERE id = ?", y.offer_id, nowIso(t), deal_id),
    ...enqueue(db, { key: 'draft:' + deal_id, kind: 'draft_outreach', cycle: y.id, input: { deal_ids: [deal_id] }, title: 'Write messages for ' + d.title }), audit(db, s.actor, 'messages_asked', 'deals', deal_id)]);
  return { id: deal_id };
}

// Anything else that needs the owner's yes first: money, a new connection, something public.
async function ask_owner(c, { kind, title, detail }) {
  if (!['financial', 'integration', 'public_content'].includes(kind)) throw new UserError('Pick what this is about');
  const id = newId('rq');
  await c.db.batch([approvalFor(c.db, kind, 'requests', id, said(title, 5, 'Say what you want approved').slice(0, 200), said(detail, 15, 'Explain what happens, what it costs and why')), audit(c.db, c.s.actor, 'asked_owner', 'requests', id, kind)]);
  return { id };
}

async function take_page_down(c, { id }) {
  const o = await need(c.db, 'offers', id, 'The offer');
  // Putting it back online is a new approval, ready in the queue.
  await c.db.batch([approvalFor(c.db, 'public_content', 'pages', id, `Put the page for ${o.name} back online`, pageText(parse(o.content, {}))), stmt(c.db, "INSERT INTO meta (k, v) VALUES ('page_off_' || ?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", id, nowIso(c.t)), audit(c.db, c.s.actor, 'page_taken_down', 'offers', id)]);
  return { id };
}

async function cancel_task(c, { id }) {
  const { db, s, t } = c;
  const r = await need(db, 'tasks', id, 'The task');
  if (!['pending', 'ready', 'failed'].includes(r.status)) throw new UserError('Only work that is waiting or failed can be cancelled', 409);
  await db.batch([stmt(db, "UPDATE tasks SET status = 'cancelled', updated_at = ?2 WHERE status IN ('pending','ready','failed') AND id IN (WITH RECURSIVE down(id) AS (SELECT ?1 UNION SELECT x.task_id FROM task_deps x JOIN down ON x.depends_on = down.id) SELECT id FROM down)", id, nowIso(t)), audit(db, s.actor, 'cancelled', 'tasks', id, r.kind)]);
  return { id };
}

async function retry_task(c, { id }) {
  const { db, s, t } = c;
  const r = await need(db, 'tasks', id, 'The task');
  if (r.status !== 'failed' && !r.escalated_at) throw new UserError('Only a failed or stuck task can be retried', 409);
  // Look at the evidence and websites again rather than at the old answers.
  const fresh = r.kind === 'select_opportunity' ? [stmt(db, "UPDATE opportunities SET evidence_checked_at = NULL, evidence_ok = NULL WHERE status = 'scored'")] : [];
  await db.batch([...fresh, stmt(db, "UPDATE tasks SET status = CASE WHEN status = 'failed' THEN 'ready' ELSE status END, attempts = 0, error = NULL, escalated_at = NULL, run_after = NULL, ready_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?", nowIso(t), nowIso(t), id), audit(db, s.actor, 'retried', 'tasks', id)]);
  return { id };
}

async function insight(c, { id, answer }) {
  const { db, s, t } = c;
  if (!['accepted', 'dismissed'].includes(answer)) throw new UserError('Accept or dismiss it');
  const i = await need(db, 'insights', id, 'The suggestion');
  const agent = { message: 'outreach-writer', segment: 'prospect-researcher', channel: 'prospect-researcher', stop: 'prospect-researcher', offer: 'offer-architect', price: 'offer-architect', cross_sell: 'offer-architect', new_niche: 'market-scout' }[i.kind] || 'market-scout';
  // Price, offer and add-on ideas come back as a new version of the offer, for you to approve or not.
  const y = answer === 'accepted' && ['price', 'offer', 'cross_sell'].includes(i.kind) && await one(db, "SELECT c.id, c.opportunity_id, (SELECT MAX(version) FROM offers WHERE opportunity_id = c.opportunity_id) v FROM cycles c WHERE c.status = 'active' AND c.offer_id IS NOT NULL ORDER BY c.rowid DESC LIMIT 1");
  const followThrough = y ? enqueue(db, { key: `${y.id}:create_offer:v${y.v + 1}`, kind: 'create_offer', cycle: y.id, input: { opportunity_id: y.opportunity_id, change_request: `${i.title}. ${i.detail}` }, title: 'Rework the offer: ' + i.title }) : [];
  await db.batch([stmt(db, 'UPDATE insights SET status = ?, updated_at = ? WHERE id = ?', answer, nowIso(t), id),
    // What you accept is what the agent remembers next time.
    ...(answer === 'accepted' ? [stmt(db, 'INSERT INTO agent_memory (agent, key, value) VALUES (?,?,?) ON CONFLICT (agent, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', agent, `learned:${i.kind}:${id.slice(-6)}`, `${i.title}. ${i.detail}`), ...followThrough] : []), audit(db, s.actor, answer, 'insights', id, i.title)]);
  return { id };
}

async function new_key(c, { label, role }) {
  if (!['owner', 'operator', 'viewer', 'agent'].includes(role)) throw new UserError('Pick a role');
  const key = 'hq_' + Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, '0')).join('');
  const id = newId('ak');
  await c.db.batch([insert(c.db, 'access_keys', { id, label: said(label, 2, 'Name this link, for example "My phone"').slice(0, 80), role, key_hash: await sha256(key), single_use: role === 'agent' ? 0 : 1 }), audit(c.db, c.s.actor, 'access_created', 'access_keys', id, { label, role })]);
  return { id, key, role };
}
// Lets in the device that shows this number, as the owner. See pairing() in api.mjs.
async function pair_device(c, { code }) {
  const n = String(code || '').replace(/\D/g, '');
  const p = n.length === 8 && await one(c.db, 'SELECT * FROM pairings WHERE code = ? AND expires_at > ?', n, nowIso(c.t));
  if (!p) throw new UserError('That number is not waiting. Check it, or get a new one on the other device', 404);
  const id = newId('ak');
  await c.db.batch([insert(c.db, 'access_keys', { id, label: p.device, role: 'owner', key_hash: p.key_hash, single_use: 1 }), stmt(c.db, 'DELETE FROM pairings WHERE code = ?', n), audit(c.db, c.s.actor, 'access_created', 'access_keys', id, { label: p.device, role: 'owner', by: 'number' })]);
  return { id, device: p.device };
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
  record_reply, finish_intake, return_work, draft_messages, ask_owner,
  import_leads: (c, { rows }) => importLeads(c.db, c.s.actor, rows)
};
const OWNER = {
  decide, edit_message, send_message, choose_opportunity, proposal_sent, proposal_answer, record_payment, reverse_payment, mark_delivered, cancel_subscription, pause_plan, renew_plan, void_invoice, create_proposal, take_page_down, retry_task, cancel_task, insight, new_key, pair_device, revoke_key, schedule, run_schedule,
  remove: async (c, { entity, id }) => { await deleteRow(c.db, c.s.actor, entity, id); return { id }; },
  merge: async (c, { keep, other }) => { await mergeCompanies(c.db, c.s.actor, keep, other); return { id: keep }; },
  alerts_on: alertsOn, alerts_off: alertsOff, alerts_test: alertsTest,
  tick: (c) => tick(c.env, c.t)
};

export async function act(name, ctx, body) {
  const f = Object.hasOwn(OWNER, name) ? OWNER[name] : Object.hasOwn(OPERATOR, name) ? OPERATOR[name] : null;
  if (!f) throw new UserError('Unknown action', 404);
  if (ctx.s.role === 'viewer' || (ctx.s.role !== 'owner' && Object.hasOwn(OWNER, name))) throw new UserError('Your access does not allow this', 403);
  return f(ctx, body && typeof body === 'object' ? body : {});
}
