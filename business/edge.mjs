// The rule-based jobs. No AI and no guessing: they check links, rank, move deals, prepare
// proposals, open client workspaces, prepare invoices and write the reviews.
// Each returns { writes: [{table, stmt}], after: [new tasks], output, again }.

import { all, one, stmt, insert, newId, nowIso, istDate, addDays, parse, periodStart, inr, approvalFor, proposalSnapshot, stopContact } from './lib.mjs';
import { rankProspect, classifyReply } from './rules.mjs';
import { enqueue, batchTasks, startCycle, taskId } from './engine.mjs';
import { numbers, dueInvoices } from './finance.mjs';

const w = (table, s) => ({ table, stmt: s });
const todo = (db, id, title, extra = {}) => w('todos', insert(db, 'todos', { id: 'td_' + id, title, ...extra }, { ignore: true }));
const report = (db, kind, period, body) => w('reports', stmt(db, 'INSERT INTO reports (id, kind, period, body) VALUES (?,?,?,?) ON CONFLICT (id) DO UPDATE SET body = excluded.body, created_at = excluded.created_at', `${kind}:${period}`, kind, period, JSON.stringify(body)));

// Is there a page at this link? A redirect or a "robots not welcome" answer still means yes.
export async function linkStatus(env, link) {
  try {
    const f = env.FETCH || fetch;
    const r = await f(link, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; link-check)' } });
    if (r.body && r.body.cancel) r.body.cancel().catch(() => {});
    if (r.status === 404 || r.status === 410) return 'missing';
    if (r.status >= 500) return 'error';
    return 'live';
  } catch { return 'unreachable'; }
}

async function statuses(env, links) {
  const out = {};
  const queue = [...new Set(links)];
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) { const l = queue.shift(); out[l] = await linkStatus(env, l); } }));
  return out;
}

// Work for a plan that was cancelled or paused is not late.
const LIVE_WORK = "NOT EXISTS (SELECT 1 FROM subscriptions b WHERE b.id = deliverables.subscription_id AND b.status <> 'active')";

const J = {};

J.select_opportunity = async ({ db, env, task, input, t }) => {
  // Strongest first, and history counts: an older idea can win if it scores higher.
  const rows = await all(db, "SELECT * FROM opportunities WHERE status = 'scored' ORDER BY total DESC, slug ASC LIMIT 40");
  const next = rows.filter((r) => !r.evidence_checked_at).slice(0, 4);
  if (next.length && !rows.some((r, i) => r.evidence_ok >= 2 && !rows.slice(0, i).some((x) => !x.evidence_checked_at))) {
    const links = next.map((r) => [...new Set(parse(r.evidence, []).map((e) => e.url))].slice(0, 6));
    const live = await statuses(env, links.flat());
    return { again: true, writes: next.map((r, i) => w('opportunities', stmt(db, 'UPDATE opportunities SET evidence_checked_at = ?, evidence_ok = ? WHERE id = ?', nowIso(t), links[i].filter((l) => live[l] === 'live').length, r.id))) };
  }
  const best = rows.find((r) => r.evidence_ok >= 2);
  if (!best) throw new Error('No opportunity has two working evidence links');
  // The monthly look for fresh ideas only compares. The owner decides whether to switch.
  if (input.compare) {
    const now = await one(db, "SELECT name, total FROM opportunities WHERE status = 'selected' ORDER BY updated_at DESC LIMIT 1");
    const better = !now || best.total > now.total;
    return { writes: better ? [todo(db, `compare_${best.id}`, `${best.name} scores ${best.total} of 100${now ? `, above ${now.name} at ${now.total}` : ''}. Compare them under Opportunities`, { due_on: istDate(t) })] : [], output: { best: best.name, score: best.total, current: now ? now.name : null, better } };
  }
  return {
    writes: [w('opportunities', stmt(db, "UPDATE opportunities SET status = 'selected', updated_at = ? WHERE id = ?", nowIso(t), best.id)), w('cycles', stmt(db, 'UPDATE cycles SET opportunity_id = ?, updated_at = ? WHERE id = ?', best.id, nowIso(t), task.cycle_id))],
    output: { selected: best.name, score: best.total, runner_up: (rows.find((r) => r.id !== best.id && r.evidence_ok >= 2) || {}).name || null }
  };
};

J.qualify_prospects = async ({ db, env, task, input, t }) => {
  const rows = await all(db, 'SELECT d.*, c.website, c.website_status, c.name FROM deals d JOIN companies c ON c.id = d.company_id WHERE d.cycle_id = ? AND d.batch = ? ORDER BY d.rank_score DESC, d.id', task.cycle_id, input.batch);
  const open = rows.filter((r) => !r.website_status).slice(0, 8);
  if (open.length) {
    const live = await statuses(env, open.map((r) => r.website));
    return { again: true, writes: open.map((r) => w('companies', stmt(db, 'UPDATE companies SET website_status = ?, website_checked_at = ? WHERE id = ?', live[r.website], nowIso(t), r.company_id))) };
  }
  const good = rows.filter((r) => ['Researched', 'Qualified'].includes(r.stage) && r.website_status === 'live' && r.fit_score >= 3);
  const held = rows.filter((r) => r.stage === 'Researched' && !good.includes(r));
  const down = held.filter((r) => r.website_status !== 'live');
  const round = input.round || 0;
  // A site can be down for a moment. Look again after half an hour, three times, before giving up on it.
  if (down.length && round < 3) return {
    again: 30, writes: down.map((r) => w('companies', stmt(db, 'UPDATE companies SET website_status = NULL WHERE id = ?', r.company_id))),
    after: [stmt(db, "UPDATE tasks SET input = json_set(input, '$.round', ?) WHERE id = ?", round + 1, task.id)]
  };
  // What cannot be used leaves the pipeline with the reason, so it does not block the next batch.
  const lose = held.map((r) => w('deals', stmt(db, "UPDATE deals SET stage = 'Lost', lost_reason = ?, updated_at = ? WHERE id = ? AND stage = 'Researched'", r.website_status !== 'live' ? `Held back: website ${r.website_status}` : 'Held back: low fit', nowIso(t), r.id)));
  if (!good.length) return {
    writes: [...lose, todo(db, `batch_${task.id}`, `None of the ${rows.length} businesses in batch ${input.batch} could be used. A new batch starts by itself`, { due_on: istDate(t) })],
    after: [stmt(db, "UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE cycle_id = ? AND status = 'pending' AND json_extract(input, '$.batch') = ?", nowIso(t), task.cycle_id, input.batch)],
    output: { checked: rows.length, qualified: 0 }
  };
  const next = taskId(`${task.cycle_id}:b${input.batch}:draft_outreach`);
  return {
    writes: [...lose, ...good.map((r) => w('deals', stmt(db, "UPDATE deals SET stage = 'Qualified', rank_score = ?, updated_at = ? WHERE id = ? AND stage = 'Researched'", rankProspect({ fit: r.fit_score, ability_to_pay: r.pay_score, reachability: r.reach_score }), nowIso(t), r.id)))],
    after: [stmt(db, "UPDATE tasks SET input = json_set(input, '$.deal_ids', json(?)) WHERE id = ? AND status = 'pending'", JSON.stringify(good.map((r) => r.id)), next)],
    output: { checked: rows.length, qualified: good.length, held_back: rows.filter((r) => !good.includes(r)).map((r) => `${r.name}: ${r.website_status !== 'live' ? 'website ' + r.website_status : 'low fit'}`) }
  };
};

const stopFollowUps = (db, deal, t) => stopContact(db, 'id', deal, t).map(([table, x]) => w(table, x));

J.classify_reply = async ({ db, input, t }) => {
  const r = await one(db, 'SELECT i.*, d.stage, c.name FROM interactions i JOIN deals d ON d.id = i.deal_id JOIN companies c ON c.id = i.company_id WHERE i.id = ?', input.interaction_id);
  if (!r) throw new Error('The reply is no longer in the records');
  const { label, confidence } = classifyReply(r.body);
  const writes = [w('interactions', stmt(db, 'UPDATE interactions SET classification = ?, confidence = ?, updated_at = ? WHERE id = ?', label, confidence, nowIso(t), r.id))];
  const after = [];
  const move = (stage, reason = null) => writes.push(w('deals', stmt(db, "UPDATE deals SET stage = ?, lost_reason = coalesce(?, lost_reason), updated_at = ? WHERE id = ? AND stage NOT IN ('Won','Lost','Proposal Sent','Negotiation')", stage, reason, nowIso(t), r.deal_id)));
  if (label !== 'auto_reply') writes.push(...stopFollowUps(db, r.deal_id, t), w('messages', stmt(db, "UPDATE messages SET outcome = 'replied' WHERE deal_id = ? AND status = 'sent'", r.deal_id)));
  if (label === 'opt_out') {
    writes.push(w('consents', insert(db, 'consents', { id: newId('cs'), company_id: r.company_id, channel: 'all', status: 'opted_out', basis: 'Asked in a reply on ' + istDate(t) })));
    move('Lost', 'Asked not to be contacted');
  } else if (label === 'not_interested') move('Lost', 'Not interested');
  else if (label === 'interested') { move('Interested'); after.push(...enqueue(db, { key: 'proposal:' + r.deal_id, kind: 'draft_proposal', input: { deal_id: r.deal_id }, title: 'Prepare a proposal for ' + r.name }));
    if (/\?/.test(r.body)) writes.push(todo(db, 'reply_' + r.id, `${r.name} is interested and also asked a question. Answer it with the proposal`, { company_id: r.company_id, deal_id: r.deal_id, due_on: istDate(t) })); }
  else if (label === 'question') { move('Interested'); writes.push(todo(db, 'reply_' + r.id, `Answer the question from ${r.name}`, { company_id: r.company_id, deal_id: r.deal_id, due_on: istDate(t) })); }
  else if (label !== 'auto_reply') { move('Replied'); writes.push(todo(db, 'reply_' + r.id, `Read the reply from ${r.name} and decide the next step`, { company_id: r.company_id, deal_id: r.deal_id, due_on: istDate(t) })); }
  return { writes, after, output: { label, confidence } };
};

const fill = (text, map) => text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (map[k.toLowerCase()] ?? m));

J.draft_proposal = async ({ db, input }) => {
  const d = await one(db, 'SELECT d.*, c.name FROM deals d JOIN companies c ON c.id = d.company_id WHERE d.id = ?', input.deal_id);
  if (!d) throw new Error('The deal is no longer in the records');
  const offer = await one(db, "SELECT * FROM offers WHERE status = 'approved' AND (?1 IS NULL OR id = ?1 OR opportunity_id = (SELECT opportunity_id FROM offers WHERE id = ?1)) ORDER BY id = (SELECT offer_id FROM cycles WHERE status = 'active' ORDER BY rowid DESC LIMIT 1) DESC, updated_at DESC LIMIT 1", d.offer_id);
  if (!offer) throw new Error('The offer and its prices need your approval before a proposal can go out');
  const tier = ['starter', 'standard', 'premium'].includes(input.tier) ? input.tier : 'standard';
  const s = await one(db, 'SELECT * FROM services WHERE offer_id = ? AND tier = ?', offer.id, tier);
  const c = parse(offer.content, {});
  const term = input.term_months || 3;
  // A price agreed in negotiation. Like every proposal it still needs the owner's yes.
  const monthly = input.monthly_inr ?? s.monthly_price_inr, setup = input.setup_inr ?? s.setup_fee_inr;
  const problem = d.problem || c.problem;
  const body = [
    fill(c.proposal_template, { company: d.name, problem, tier, price: inr(monthly), setup: inr(setup), term: String(term), deliverables: parse(s.deliverables, []).map((x) => '- ' + x).join('\n') }),
    d.problem ? `What we found\n${d.problem}${d.source_url ? '\nSource: ' + d.source_url : ''}` : `The problem\n${problem}`,
    `What you get each month (${tier})\n${parse(s.deliverables, []).map((x) => '- ' + x).join('\n')}`,
    `Price\n${inr(monthly)} a month for ${term} month${term > 1 ? 's' : ''}${setup ? `, plus ${inr(setup)} once to set up` : ''}.`,
    `Not included\n${c.exclusions.map((x) => '- ' + x).join('\n')}`, `Service levels\n${c.slas.map((x) => '- ' + x).join('\n')}`
  ].join('\n\n');
  if (/\{\{/.test(body)) throw new Error('The proposal template has a field the system cannot fill');
  const p = { id: newId('pr'), deal_id: d.id, company_id: d.company_id, service_id: s.id, title: `${c.name} for ${d.name}`, body, monthly_inr: monthly, setup_inr: setup, term_months: term };
  return { writes: [w('proposals', insert(db, 'proposals', p)), w('deals', stmt(db, 'UPDATE deals SET offer_id = coalesce(offer_id, ?) WHERE id = ?', offer.id, d.id)), w('approvals', approvalFor(db, 'proposal', 'proposals', p.id, `Proposal: ${p.title}, ${inr(p.monthly_inr)} a month`, proposalSnapshot(p)))], output: { proposal_id: p.id, company: d.name } };
};

J.onboard_customer = async ({ db, input, t }) => {
  const p = await one(db, "SELECT p.*, c.name FROM proposals p JOIN companies c ON c.id = p.company_id WHERE p.id = ? AND p.status = 'accepted'", input.proposal_id);
  if (!p) throw new Error('No accepted proposal for this client');
  const s = await one(db, 'SELECT s.*, o.content FROM services s JOIN offers o ON o.id = s.offer_id WHERE s.id = ?', p.service_id);
  const c = parse(s.content, {});
  const today = istDate(t);
  const cu = 'cu_' + p.company_id.slice(3), sub = 'su_' + p.id.slice(3);
  return {
    writes: [
      w('customers', insert(db, 'customers', { id: cu, company_id: p.company_id, deal_id: p.deal_id, started_on: today }, { ignore: true })),
      w('subscriptions', insert(db, 'subscriptions', { id: sub, customer_id: cu, service_id: s.id, proposal_id: p.id, monthly_inr: p.monthly_inr, started_on: today, renews_on: periodStart(today, today, p.term_months) }, { ignore: true })),
      // A new plan for a client we already have replaces the old one from today.
      w('deliverables', stmt(db, "UPDATE deliverables SET title = title || ' (previous plan)' WHERE status = 'planned' AND subscription_id IN (SELECT id FROM subscriptions WHERE customer_id = ? AND id <> ? AND status <> 'cancelled')", cu, sub)),
      w('subscriptions', stmt(db, "UPDATE subscriptions SET status = 'cancelled', cancelled_on = ?, updated_at = ? WHERE customer_id = ? AND id <> ? AND status <> 'cancelled'", today, nowIso(t), cu, sub)),
      w('customers', stmt(db, "UPDATE customers SET status = CASE WHEN EXISTS (SELECT 1 FROM intake WHERE customer_id = ?1 AND answer IS NULL) THEN 'onboarding' ELSE 'active' END, churned_on = NULL WHERE id = ?1 AND status IN ('churned','paused')", cu)),
      // The first invoice covers the first month, so the monthly run does not bill it again.
      w('invoices', stmt(db, "UPDATE invoices SET subscription_id = ?, period = ?, updated_at = ? WHERE proposal_id = ? AND subscription_id IS NULL AND status <> 'void'", sub, today, nowIso(t), p.id)),
      w('documents', insert(db, 'documents', { id: 'dc_on_' + cu, kind: 'onboarding', ref_table: 'customers', ref_id: cu, title: `Welcome plan for ${p.name}`, body: fill(c.onboarding_document, { company: p.name, tier: s.tier, deliverables: parse(s.deliverables, []).map((x) => '- ' + x).join('\n') }) }, { ignore: true })),
      ...c.onboarding.map((q, i) => w('intake', insert(db, 'intake', { id: `in_${cu}_${i}`, customer_id: cu, question: q }, { ignore: true })))
    ],
    output: { customer_id: cu, company: p.name, waiting_for: 'client information' }
  };
};

J.plan_month = async ({ db, input, t }) => {
  const today = istDate(t);
  const subs = await all(db, "SELECT s.*, v.deliverables, c.name FROM subscriptions s JOIN customers u ON u.id = s.customer_id JOIN companies c ON c.id = u.company_id JOIN services v ON v.id = s.service_id WHERE s.status = 'active' AND u.status = 'active' AND (?1 IS NULL OR u.id = ?1)", input.customer_id || null);
  const writes = [], after = [];
  for (const s of subs) {
    const period = periodStart(s.started_on, today);
    if (period >= s.renews_on) continue; // the agreed term is over, work waits for the renewal
    parse(s.deliverables, []).forEach((d, i, a) => {
      const id = `dv_${s.id.slice(3)}_${period}_${i}`;
      writes.push(w('deliverables', insert(db, 'deliverables', { id, customer_id: s.customer_id, subscription_id: s.id, period, title: d, due_on: addDays(period, Math.round(((i + 1) * 25) / a.length)) }, { ignore: true })));
      after.push(...enqueue(db, { key: `deliver:${id}`, kind: 'deliver_work', input: { deliverable_id: id }, title: `${d} for ${s.name}` }));
    });
  }
  return { writes, after, output: { clients: subs.length, deliverables: writes.length } };
};

J.client_report = async ({ db, t }) => {
  const today = istDate(t);
  const subs = await all(db, "SELECT s.*, c.name, u.company_id, v.tier FROM subscriptions s JOIN customers u ON u.id = s.customer_id JOIN companies c ON c.id = u.company_id LEFT JOIN services v ON v.id = s.service_id WHERE s.status = 'active'");
  const items = await all(db, `SELECT customer_id, subscription_id, period, title, status, evidence, delivered_at, due_on, ${LIVE_WORK} live FROM deliverables`);
  const writes = [];
  for (const s of subs) {
    const current = periodStart(s.started_on, today);
    const before = periodStart(s.started_on, today, -1);
    if (current > s.started_on) {
      const mine = items.filter((x) => x.subscription_id === s.id && x.period === before);
      const done = mine.filter((x) => x.status === 'delivered');
      writes.push(w('documents', insert(db, 'documents', { id: `dc_rp_${s.id}_${before}`, kind: 'client_report', ref_table: 'customers', ref_id: s.customer_id, title: `${s.name}: month from ${before}`, body: `${done.length} of ${mine.length} items delivered.\n\n` + mine.map((x) => (x.status === 'delivered' ? `Delivered: ${x.title}\nProof: ${x.evidence}` : `Not delivered: ${x.title} (${x.status.replace('_', ' ')})`)).join('\n\n') }, { ignore: true })));
      if (mine.length && done.length === mine.length && s.tier && s.tier !== 'premium') writes.push(todo(db, `grow_${s.id}_${before}`, `${s.name} had a full month delivered: consider offering the next plan up`, { company_id: s.company_id, due_on: today }));
    }
    if (s.renews_on <= addDays(today, 14)) writes.push(todo(db, `renew_${s.id}_${s.renews_on}${s.renews_on <= today ? '_over' : ''}`, s.renews_on <= today ? `${s.name}: the term ended on ${s.renews_on}. Work and invoices wait until you renew or cancel the plan` : `${s.name} renews on ${s.renews_on}. Ask if they want to go on`, { company_id: s.company_id, due_on: s.renews_on }));
  }
  for (const x of items.filter((x) => x.live && x.status !== 'delivered' && x.due_on < today)) writes.push(todo(db, `late_${x.customer_id}_${x.period}_${x.title.slice(0, 30)}`, `Late delivery: ${x.title}, due ${x.due_on}`, { due_on: today }));
  return { writes, output: { clients: subs.length, written: writes.length } };
};

J.issue_invoices = async ({ db, t }) => {
  const today = istDate(t);
  const due = await dueInvoices(db, today);
  const late = await all(db, "SELECT i.*, c.name FROM invoices i JOIN companies c ON c.id = i.company_id WHERE i.status = 'issued' AND i.due_on < ? AND i.amount_inr > (SELECT coalesce(SUM(amount_inr),0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed')", today);
  return {
    writes: [
      ...due.map((s) => w('invoices', insert(db, 'invoices', { id: newId('iv'), company_id: s.company_id, subscription_id: s.id, number: `INV-${s.period.replace(/-/g, '')}-${s.id.slice(-5).toUpperCase()}`, period: s.period, amount_inr: s.monthly_inr, status: 'issued', issued_on: today, due_on: addDays(today, 7) }, { ignore: true }))),
      ...late.map((i) => todo(db, 'late_' + i.id, `${i.name} has not paid ${i.number} (${inr(i.amount_inr)}, due ${i.due_on})`, { company_id: i.company_id, due_on: today }))
    ], output: { issued: due.length, late: late.length }
  };
};

J.finance_report = async ({ db, t }) => {
  const today = istDate(t);
  const month = today.slice(0, 8) + '01';
  return { writes: [report(db, 'finance', today, { month: await numbers(db, { from: month, to: today, t }), all: await numbers(db, { t }) })], output: { day: today } };
};

export const MIN_SAMPLE = 10; // below this many contacted businesses a comparison is noise
export async function comparisons(db) {
  const g = (col) => `SELECT ${col} k, COUNT(DISTINCT d.id) contacted, COUNT(DISTINCT CASE WHEN i.id IS NOT NULL THEN d.id END) replied, COUNT(DISTINCT CASE WHEN d.stage = 'Won' THEN d.id END) won, COUNT(DISTINCT CASE WHEN d.stage = 'Lost' THEN d.id END) lost
    FROM deals d JOIN companies c ON c.id = d.company_id JOIN messages m ON m.deal_id = d.id AND m.status = 'sent' LEFT JOIN interactions i ON i.deal_id = d.id AND i.kind = 'reply' AND coalesce(i.classification,'') <> 'auto_reply' LEFT JOIN offers o ON o.id = d.offer_id GROUP BY 1 HAVING k IS NOT NULL ORDER BY replied * 1.0 / contacted DESC`;
  const [segments, messages, channels, offers] = (await db.batch([g('c.industry'), g('m.angle'), g('m.channel'), g('o.name')].map((s) => db.prepare(s)))).map((r) => r.results);
  return { segments, messages, channels, offers };
}

J.growth_review = async ({ db, t }) => {
  const week = periodWeek(istDate(t));
  const c = await comparisons(db);
  const n = await numbers(db, { t });
  const list = [];
  const add = (kind, title, detail, sample) => list.push(w('insights', insert(db, 'insights', { id: newId('is'), kind, title, detail, sample, week }, { ignore: true })));
  const rate = (r) => Math.round((r.replied / r.contacted) * 100);
  for (const [key, kind, label] of [['segments', 'segment', 'customer type'], ['messages', 'message', 'message'], ['channels', 'channel', 'channel'], ['offers', 'offer', 'offer']]) {
    const ok = c[key].filter((r) => r.contacted >= MIN_SAMPLE);
    if (ok.length > 1 && rate(ok[0]) > rate(ok.at(-1))) add(kind, `Best ${label}: ${ok[0].k}`, `${rate(ok[0])}% replied (${ok[0].replied} of ${ok[0].contacted}) against ${rate(ok.at(-1))}% for ${ok.at(-1).k}. Point the next batch at the first.`, ok[0].contacted);
    for (const r of ok) if (r.replied === 0) add('stop', `No replies from ${label} ${r.k}`, `${r.contacted} contacted, none replied. Leave it out of the next batch.`, r.contacted);
  }
  if (n.proposals >= 5 && n.win_rate < 15) add('price', 'Proposals are not closing', `${n.proposals_won} of ${n.proposals} proposals were won. Ask the ones who said no whether price was the reason, then review the starter price.`, n.proposals);
  if (n.proposals >= 5 && n.win_rate > 60) add('price', 'Prices may be low', `${n.win_rate}% of proposals were won. Consider a higher standard price for new clients.`, n.proposals);
  if (n.customers >= 3) add('cross_sell', 'Offer more to current clients', `${n.customers} clients pay ${inr(n.arpc)} a month on average. Review what they ask for beyond the plan and price an add-on.`, n.customers);
  const second = await one(db, "SELECT name, total FROM opportunities WHERE status = 'scored' AND evidence_ok >= 2 ORDER BY total DESC LIMIT 1");
  if (second && n.contacted >= 30 && n.replied === 0) add('new_niche', `Try ${second.name}`, `${n.contacted} businesses contacted without a reply. This is the next best scored opportunity (${second.total} of 100).`, n.contacted);
  return { writes: list, output: { insights: list.length, contacted: n.contacted, enough_data: n.contacted >= MIN_SAMPLE } };
};

export const periodWeek = (d) => { const x = new Date(d + 'T00:00:00Z'); return addDays(d, -((x.getUTCDay() + 6) % 7)); };

async function overview(db, t) {
  const today = istDate(t);
  const since = nowIso(t - 86400000);
  const [ap, opp, pros, rep, todos, stuck, ex] = (await db.batch([
    stmt(db, "SELECT kind, COUNT(*) n FROM approvals WHERE status = 'pending' GROUP BY kind"),
    stmt(db, 'SELECT name, total FROM opportunities WHERE created_at > ? ORDER BY total DESC LIMIT 5', since),
    stmt(db, "SELECT d.id, c.name, d.rank_score FROM stage_history h JOIN deals d ON d.id = h.deal_id JOIN companies c ON c.id = d.company_id WHERE h.to_stage = 'Qualified' AND h.at > ? ORDER BY d.rank_score DESC LIMIT 15", since),
    stmt(db, "SELECT i.id, c.name, i.classification, substr(i.body,1,200) body FROM interactions i JOIN companies c ON c.id = i.company_id WHERE i.kind = 'reply' AND i.at > ? LIMIT 20", since),
    stmt(db, "SELECT id, title, due_on FROM todos WHERE status = 'open' AND (due_on IS NULL OR due_on <= ?) ORDER BY due_on LIMIT 20", today),
    stmt(db, "SELECT id, title, error FROM tasks WHERE status = 'failed' OR (escalated_at IS NOT NULL AND status NOT IN ('done','cancelled')) LIMIT 10"),
    stmt(db, "SELECT title, due_on FROM deliverables WHERE status <> 'delivered' AND due_on < ? AND " + LIVE_WORK + ' LIMIT 10', today)
  ])).map((r) => r.results);
  return { day: today, approvals: ap, new_opportunities: opp, new_prospects: pros, replies: rep, todos, stuck, delivery_exceptions: ex };
}

function priorities(n) {
  const out = [];
  if (n.late_invoices) out.push(`Collect ${n.late_invoices} late invoice${n.late_invoices > 1 ? 's' : ''}`);
  if ((n.stage.Interested || 0) > 0) out.push(`Move ${n.stage.Interested} interested lead${n.stage.Interested > 1 ? 's' : ''} to a proposal`);
  if ((n.stage['Outreach Drafted'] || 0) > 0) out.push(`Approve messages for ${n.stage['Outreach Drafted']} businesses`);
  if ((n.stage.Approved || 0) > 0) out.push(`Send the approved messages to ${n.stage.Approved} businesses`);
  if (n.contacted >= 15 && n.reply_rate !== null && n.reply_rate < 5) out.push('Replies are below 5%: change the opening line in the next batch');
  if (!out.length) out.push('Keep research moving so the pipeline does not run dry');
  return out;
}

J.morning_review = async ({ db, t }) => {
  const o = await overview(db, t);
  const month = await numbers(db, { from: o.day.slice(0, 8) + '01', to: o.day, t });
  return { writes: [report(db, 'morning', o.day, { ...o, month, recommendations: priorities(await numbers(db, { t })) })], output: { day: o.day } };
};
J.friday_review = async ({ db, t }) => {
  const day = istDate(t), from = addDays(day, -6);
  const n = await numbers(db, { from, to: day, t });
  return { writes: [report(db, 'friday', day, { from, to: day, week: n, before: await numbers(db, { from: addDays(from, -7), to: addDays(from, -1), t }), next: priorities(n) })], output: { day } };
};
J.monday_plan = async ({ db, t }) => {
  const day = istDate(t);
  const n = await numbers(db, { t });
  const [work, goals, tests] = (await db.batch([
    stmt(db, "SELECT id, agent, title, status FROM tasks WHERE status IN ('pending','ready','running') ORDER BY created_at LIMIT 25"),
    stmt(db, "SELECT v.title, v.due_on, c.name FROM deliverables v JOIN customers u ON u.id = v.customer_id JOIN companies c ON c.id = u.company_id WHERE v.status <> 'delivered' AND v.due_on <= ? AND " + LIVE_WORK.replaceAll('deliverables.', 'v.') + ' ORDER BY v.due_on', addDays(day, 6)),
    stmt(db, "SELECT title, detail FROM insights WHERE status = 'accepted' ORDER BY updated_at DESC LIMIT 5")
  ])).map((r) => r.results);
  const goal = 15, need = Math.max(0, goal - n.customers);
  return { writes: [report(db, 'monday', day, {
    targets: { clients_goal: goal, clients_now: n.customers, clients_to_go: need, contact: Math.min(100, Math.max(15, n.stage.Approved || 0)), prospects: 15, proposals: n.stage.Interested || 0 },
    assignments: work, campaigns: priorities(n), delivery: goals, experiments: tests.length ? tests : [{ title: 'Compare two opening angles', detail: `Results count once each has ${MIN_SAMPLE} businesses contacted.` }]
  })], output: { day } };
};

J.replenish = async ({ db, t }) => {
  const c = await one(db, "SELECT * FROM cycles WHERE status = 'active' ORDER BY rowid DESC LIMIT 1");
  if (!c) return { output: { started: await startCycle(db) } };
  // Work behind a failed step does not count as moving: the next batch goes on without it.
  const s = await one(db, `WITH RECURSIVE blocked(id) AS (SELECT id FROM tasks WHERE status = 'failed' AND cycle_id = ?1 UNION SELECT x.task_id FROM task_deps x JOIN blocked b ON x.depends_on = b.id) SELECT (SELECT COUNT(*) FROM tasks WHERE cycle_id = ?1 AND kind IN ('discover_opportunities','select_opportunity','create_offer','research_prospects','qualify_prospects','draft_outreach') AND status IN ('pending','ready','running') AND id NOT IN (SELECT id FROM blocked)) busy,
    (SELECT COUNT(*) FROM deals WHERE stage IN ('Researched','Qualified','Outreach Drafted','Approved')) waiting, (SELECT coalesce(MAX(batch),0) FROM deals WHERE cycle_id = ?1) batch,
    (SELECT status FROM offers WHERE id = ?2) offer, (SELECT MAX(created_at) FROM tasks WHERE kind = 'discover_opportunities') scouted, (SELECT COUNT(*) FROM insights WHERE kind = 'new_niche' AND status = 'accepted' AND updated_at > coalesce((SELECT MAX(created_at) FROM tasks WHERE kind = 'discover_opportunities'),'')) niches`, c.id, c.offer_id);
  const after = [], output = { waiting: s.waiting, busy: s.busy };
  if (!s.busy && !c.opportunity_id) {
    await db.batch([stmt(db, "UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE cycle_id = ? AND status IN ('pending','ready','failed')", nowIso(t), c.id), stmt(db, "UPDATE cycles SET status = 'stopped' WHERE id = ?", c.id)]);
    return { output: { restarted: await startCycle(db) } };
  }
  if (!s.busy && s.offer === 'approved' && s.waiting < 8) { after.push(...batchTasks(db, c.id, s.batch + 1)); output.new_batch = s.batch + 1; }
  // Fresh ideas once a month, or as soon as you accept a new direction. They are only scored and
  // compared: nothing launches until you choose it.
  if (s.scouted && (s.niches || s.scouted < nowIso(t - 30 * 86400000)) && !s.busy) { after.push(...enqueue(db, { key: 'scout:' + istDate(t), kind: 'discover_opportunities' }), ...enqueue(db, { key: 'compare:' + istDate(t), kind: 'select_opportunity', input: { compare: true }, deps: [taskId('scout:' + istDate(t))], title: 'Compare the new ideas with the current one' })); output.scouting = true; }
  return { after, output };
};

J.integrity_check = async ({ db, t }) => {
  const r = await one(db, `SELECT
    (SELECT COUNT(*) FROM messages m WHERE status IN ('approved','sent') AND NOT EXISTS (SELECT 1 FROM approvals a JOIN sessions s ON s.id = a.decided_by AND s.role = 'owner' WHERE a.ref_table = 'messages' AND a.ref_id = m.id AND a.status = 'approved' AND a.snapshot = m.channel || char(10) || m.recipient || char(10) || m.subject || char(10) || m.body)) unapproved_messages,
    (SELECT COUNT(*) FROM offers o WHERE status = 'approved' AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.ref_id = o.id AND a.status = 'approved' AND a.snapshot = o.content)) unapproved_offers,
    (SELECT COUNT(*) FROM deals d WHERE stage = 'Won' AND NOT EXISTS (SELECT 1 FROM payments y JOIN invoices i ON i.id = y.invoice_id JOIN proposals p ON p.id = i.proposal_id WHERE p.deal_id = d.id AND p.status = 'accepted' AND y.status = 'confirmed')) won_without_payment,
    (SELECT COUNT(*) FROM deliverables WHERE status = 'delivered' AND length(coalesce(evidence,'')) < 10) delivered_without_proof,
    (SELECT COUNT(*) FROM invoices i WHERE status = 'issued' AND amount_inr < (SELECT coalesce(SUM(amount_inr),0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed')) overpaid_invoices,
    (SELECT COUNT(*) - COUNT(DISTINCT domain) FROM companies WHERE domain IS NOT NULL) duplicate_companies`);
  const bad = Object.entries(r).filter(([, v]) => v > 0);
  const day = istDate(t);
  return { writes: [report(db, 'integrity', day, r), ...bad.map(([k, v]) => todo(db, `check_${k}_${day}`, `Records check: ${v} ${k.replace(/_/g, ' ')}`, { due_on: day }))], output: { ok: !bad.length, ...r } };
};

export const BACKUP_TABLES = ['cycles', 'tasks', 'task_deps', 'task_runs', 'schedules', 'agent_memory', 'reports', 'sessions', 'approvals', 'opportunities', 'offers', 'companies', 'contacts', 'deals', 'stage_history', 'interactions', 'todos', 'consents', 'messages', 'services', 'proposals', 'customers', 'subscriptions', 'invoices', 'payments', 'expenses', 'documents', 'intake', 'deliverables', 'insights', 'audit_log', 'meta'];
export async function dump(db, tables = BACKUP_TABLES) {
  const rows = (await db.batch(tables.map((x) => db.prepare(`SELECT * FROM ${x}`)))).map((r) => r.results);
  return Object.fromEntries(tables.map((x, i) => [x, rows[i]]));
}
const PART = 8; // tables per step, so no single run does the whole database at once
J.backup = async ({ db, env, task, input, t }) => {
  if (!env.ANSWERS) throw new Error('No storage is connected for backups');
  const day = input.day || istDate(t), part = input.part || 0, bytes = input.bytes || 0;
  const tables = BACKUP_TABLES.slice(part * PART, (part + 1) * PART), parts = Math.ceil(BACKUP_TABLES.length / PART);
  const text = JSON.stringify(await dump(db, tables)), key = `backup/${day}.${part + 1}-of-${parts}.json`;
  await env.ANSWERS.put(key, text, { expirationTtl: 30 * 86400 });
  const back = await env.ANSWERS.get(key);
  if (!back || back.length !== text.length) throw new Error('The backup could not be read back');
  if (part + 1 < parts) return { again: true, after: [stmt(db, "UPDATE tasks SET input = json_set(input, '$.day', ?, '$.part', ?, '$.bytes', ?) WHERE id = ?", day, part + 1, bytes + text.length, task.id)] };
  return { output: { day, parts, bytes: bytes + text.length } };
};

export async function runEdge(env, task, t) {
  if (!J[task.kind]) throw new Error('No handler for ' + task.kind);
  return J[task.kind]({ db: env.DB, env, task, input: parse(task.input, {}), t });
}
